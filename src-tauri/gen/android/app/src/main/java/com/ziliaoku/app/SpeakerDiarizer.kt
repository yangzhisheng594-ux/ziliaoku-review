package com.ziliaoku.app

import android.app.Activity
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.k2fsa.sherpa.onnx.FastClusteringConfig
import com.k2fsa.sherpa.onnx.OfflineSpeakerDiarization
import com.k2fsa.sherpa.onnx.OfflineSpeakerDiarizationConfig
import com.k2fsa.sherpa.onnx.OfflineSpeakerSegmentationModelConfig
import com.k2fsa.sherpa.onnx.OfflineSpeakerSegmentationPyannoteModelConfig
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * 录音结束后的「谁在说话」：pyannote 找换人点，CAM++ 算声纹，快聚类分组。
 *
 * 为什么是离线跑而不是边说边分：
 *   sherpa-onnx 的说话人分离需要拿到**整段音频**做全局聚类，才能保证同一个人
 *   从头到尾是同一个编号。流式识别做不到这件事（0.8.15 之前那个按静音间隔
 *   轮换「说话人一二三四」的假标签，就是这么来的）。所以这里做成录音结束后
 *   点一下按钮，等几秒到几十秒，把文稿重新贴标签。
 *
 * 输入是 LocalAsr 采集时顺手落盘的 16kHz / 16bit / 单声道裸 PCM。
 * 不直接吃 m4a：解码 AAC 要另开 MediaCodec，还会掉精度，不如录的时候多写一份。
 *
 * 与 WebView 的约定（见 src/lib/nativeDiarization.ts）：
 *   JS → 原生：isAvailable() / isRunning() / run(pcmPath, seconds) / cancel()
 *   原生 → JS：window.__nativeDiarEvent({ type: progress|result|error|state })
 */
class SpeakerDiarizer(private val activity: Activity, private val webViewProvider: () -> WebView?) {
  companion object {
    private const val SAMPLE_RATE = 16000
    private const val ASSET_DIR = "diar"
    /**
     * 一次最多分这么多秒。16kHz 单声道 float 是每秒 64KB，
     * 15 分钟 = 57MB 常驻内存，再加 40MB 模型，中端机也扛得住；
     * 整节课 45 分钟一次塞进去要 170MB，容易被系统直接杀掉。
     */
    private const val MAX_SECONDS = 15 * 60
    /** 短于这个长度没有分轨的意义（也分不出来） */
    private const val MIN_SECONDS = 3
  }

  private val main = Handler(Looper.getMainLooper())

  @Volatile private var engine: OfflineSpeakerDiarization? = null
  @Volatile private var loadedFromFiles = false
  @Volatile private var running = false
  @Volatile private var cancelled = false
  @Volatile private var downloading = false

  private val localModelDir: File get() = File(activity.filesDir, "diar")

  private fun resolveModelSource(): DiarModelSource? {
    val local = localModelDir
    val segFile = File(local, "segmentation.onnx")
    val embFile = File(local, "embedding.onnx")
    val assetNames = try { activity.assets.list(ASSET_DIR) ?: emptyArray() } catch (_: Exception) { emptyArray() }
    return DiarModelLogic.resolveSource(
      localDirAbsolutePath = local.absolutePath,
      segFileReady = segFile.isFile && segFile.length() > 0,
      embFileReady = embFile.isFile && embFile.length() > 0,
      segAssetReady = assetNames.contains("segmentation.onnx"),
      embAssetReady = assetNames.contains("embedding.onnx"),
    )
  }

  /** 本地模型文件或包内 assets 有完整双模型即算可用。 */
  fun isAvailable(): Boolean = resolveModelSource() != null

  fun modelStatusJson(): String = try {
    val source = resolveModelSource()
    JSONObject()
      .put("available", source != null)
      .put("detail", when {
        source == null -> "本机未找到说话人分离模型（可填模型直链下载到应用目录）"
        source.fromFiles -> "已就绪：使用应用私有目录下载的模型（${localModelDir.absolutePath}）"
        else -> "已就绪：使用安装包内置模型"
      })
      .toString()
  } catch (_: Exception) { "{\"available\":false,\"detail\":\"状态读取失败\"}" }

  inner class Bridge {
    @JavascriptInterface fun isAvailable(): Boolean = this@SpeakerDiarizer.isAvailable()
    @JavascriptInterface fun isRunning(): Boolean = running
    @JavascriptInterface fun modelStatus(): String = modelStatusJson()

    /**
     * 前端传 JSON：{"segmentation":"https://…onnx","embedding":"https://…onnx"}
     * 下载到 filesDir/diar 下的 .part 临时文件，下完原子 rename，失败不留半个坏文件。
     */
    @JavascriptInterface fun downloadModel(urlsJson: String) {
      if (downloading) { emit("error", "message" to "声纹模型正在下载中，请稍候"); return }
      downloading = true
      Thread({ downloadModels(urlsJson) }, "ziliaoku-diar-download").start()
    }

    /**
     * @param pcmPath LocalAsr 采集时落盘的裸 PCM（16k / 16bit / mono）
     * @param seconds 这段录音有多少秒，只用来判断要不要提示截断
     */
    @JavascriptInterface fun run(pcmPath: String, seconds: Int) {
      if (running) { emit("error", "message" to "上一次分轨还没结束"); return }
      if (!isAvailable()) { emit("error", "message" to "分轨模型缺失"); return }
      running = true
      cancelled = false
      Thread({ work(pcmPath, seconds) }, "ziliaoku-diarization").start()
    }

    @JavascriptInterface fun cancel() { cancelled = true }
  }

  private fun work(path: String, seconds: Int) {
    val started = System.currentTimeMillis()
    try {
      val file = File(path)
      android.util.Log.w("ZiliaokuDiar", "pcm=$path exists=${file.isFile} size=${file.length()} dir=${file.parentFile?.let { p -> p.list()?.joinToString(",") }}")
      if (!file.isFile || file.length() < MIN_SECONDS * SAMPLE_RATE * 2L) {
        // 暂停期间不写 PCM，所以「录了 12 秒」不等于有 12 秒波形
        emit("error", "message" to "有效人声不足 ${MIN_SECONDS} 秒（暂停时不录），分不出说话人"); return
      }
      emit("state", "stage" to "loading")
      val sd = ensure() ?: run { emit("error", "message" to "分轨引擎启动失败"); return }

      val totalSamples = (file.length() / 2).toInt()
      val limit = minOf(totalSamples, SAMPLE_RATE * MAX_SECONDS)
      val floats = FloatArray(limit)
      RandomAccessFile(file, "r").use { raf ->
        val bytes = ByteArray(limit * 2)
        var read = 0
        while (read < bytes.size) {
          val n = raf.read(bytes, read, bytes.size - read)
          if (n <= 0) break
          read += n
        }
        val buffer = ByteBuffer.wrap(bytes, 0, read).order(ByteOrder.LITTLE_ENDIAN)
        val count = read / 2
        for (index in 0 until count) floats[index] = buffer.short.toFloat() / 32768f
      }

      emit("state", "stage" to "processing")
      /**
       * 这里只能用不带回调的 process()。
       *
       * 一开始用 processWithCallback 传 Kotlin lambda，真机第一次点就 SIGABRT：
       *   W sherpa-onnx: Failed to get the callback. Ignore it.
       *   F art: AssertNoPendingExceptionForNewException
       * 原因是 so 里的 JNI 只认两种方法名：invoke(IIJ)Ljava/lang/Integer;（老 Kotlin 编译出来的 lambda 类）
       * 和擦除版 invoke(Object,Object,Object)Object。Kotlin 2.x 的 lambda 走 invokedynamic，
       * 两个都拿不到，JNI 里 ExceptionClear 没兜干净，异常回到 Java 层就被 ART abort。
       * 这个 so 是旧版本，改不了 JNI 源码，所以直接放弃回调；进度由前端自己爬。
       */
      val segments = sd.process(floats)

      if (cancelled) { emit("state", "stage" to "idle"); return }

      val array = JSONArray()
      segments.forEach { segment ->
        array.put(
          JSONObject()
            .put("start", Math.round(segment.start * 1000f))
            .put("end", Math.round(segment.end * 1000f))
            .put("speaker", segment.speaker),
        )
      }
      val speakers = segments.map { it.speaker }.distinct().size
      emit(
        "result",
        "segments" to array,
        "speakers" to speakers,
        "truncated" to (totalSamples > limit),
        "elapsedMs" to (System.currentTimeMillis() - started),
        "coveredSeconds" to (limit / SAMPLE_RATE),
        "reportedSeconds" to seconds,
      )
    } catch (error: Throwable) {
      emit("error", "message" to "分轨失败：${error.message ?: "未知错误"}")
    } finally {
      running = false
      emit("state", "stage" to "idle")
    }
  }

  /** 模型 40MB，加载两三秒；失败返回 null 而不是抛出去，前端只需要一句提示。 */
  private fun downloadModels(urlsJson: String) {
    try {
      val obj = JSONObject(urlsJson)
      val segUrl = obj.optString("segmentation", "").trim()
      val embUrl = obj.optString("embedding", "").trim()
      if (!DiarModelLogic.isValidModelUrl(segUrl) || !DiarModelLogic.isValidModelUrl(embUrl)) {
        emit("error", "message" to "模型下载地址无效：两个地址都必须以 https:// 或 http:// 开头且不含空格")
        return
      }
      localModelDir.mkdirs()
      fetchToFile(segUrl, File(localModelDir, "segmentation.onnx"), "segmentation 分割模型")
      fetchToFile(embUrl, File(localModelDir, "embedding.onnx"), "embedding 声纹模型")
      emit("download_done")
    } catch (error: Throwable) {
      emit("error", "message" to "声纹模型下载失败：${error.message ?: "网络错误"}")
    } finally {
      downloading = false
    }
  }

  private fun fetchToFile(urlString: String, target: File, label: String) {
    val tmp = File(target.parentFile, target.name + ".part")
    if (tmp.exists()) tmp.delete()
    emit("download", "message" to "开始下载$label…")
    val conn = (java.net.URL(urlString).openConnection() as java.net.HttpURLConnection).apply {
      connectTimeout = 15000
      readTimeout = 60000
      instanceFollowRedirects = true
    }
    try {
      conn.connect()
      if (conn.responseCode !in 200..299) throw IllegalStateException("$label 服务器返回 HTTP ${conn.responseCode}")
      val total = conn.contentLengthLong
      conn.inputStream.use { input ->
        tmp.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          var read: Int
          var received = 0L
          while (input.read(buffer).also { read = it } != -1) {
            output.write(buffer, 0, read)
            received += read
            if (total > 0 && received % (4 * 1024 * 1024) < buffer.size) {
              val pct = (received * 100 / total).toInt()
              emit("download", "message" to "$label 下载中 $pct%（${received / 1024 / 1024} MB）", "progress" to pct)
            }
          }
        }
      }
      if (tmp.length() <= 0) throw IllegalStateException("$label 下载下来是空文件")
      if (target.exists() && !target.delete()) throw IllegalStateException("无法覆盖旧的 $label 文件")
      if (!tmp.renameTo(target)) throw IllegalStateException("保存$label 到目标路径失败")
      emit("download", "message" to "$label 下载完成（${target.length() / 1024 / 1024} MB）")
    } finally {
      conn.disconnect()
      if (tmp.exists()) tmp.delete()
    }
  }

  private fun ensure(): OfflineSpeakerDiarization? {
    val source = resolveModelSource() ?: return null
    val cached = engine
    if (cached != null && loadedFromFiles == source.fromFiles) return cached
    synchronized(this) {
      engine?.let { if (loadedFromFiles == source.fromFiles) return it }
      engine?.let { runCatching { it.release() }; engine = null }
      return try {
        val cores = Runtime.getRuntime().availableProcessors()
        val config = OfflineSpeakerDiarizationConfig(
          segmentation = OfflineSpeakerSegmentationModelConfig(
            pyannote = OfflineSpeakerSegmentationPyannoteModelConfig(model = source.segmentationModel, windowShiftRatio = 0.1f),
            numThreads = (cores / 4).coerceIn(1, 2),
          ),
          embedding = SpeakerEmbeddingExtractorConfig(
            model = source.embeddingModel,
            numThreads = (cores / 2).coerceIn(2, 4),
          ),
          clustering = FastClusteringConfig(numClusters = -1, threshold = 0.6f),
          minDurationOn = 0.2f,
          minDurationOff = 0.5f,
        )
        // 已用 javap 验证：assetManager 传 null 时 sherpa-onnx 走 newFromFile 按绝对文件路径加载模型。
        val manager = if (source.fromFiles) null else activity.assets
        OfflineSpeakerDiarization(assetManager = manager, config = config).also { engine = it; loadedFromFiles = source.fromFiles }
      } catch (error: Throwable) {
        null
      }
    }
  }

  fun release() {
    cancelled = true
    val current = engine ?: return
    engine = null
    try { current.release() } catch (_: Exception) { /* 已释放 */ }
  }

  private fun emit(type: String, vararg pairs: Pair<String, Any?>) {
    val webView = webViewProvider() ?: return
    val payload = JSONObject().put("type", type)
    for ((key, value) in pairs) payload.put(key, value ?: JSONObject.NULL)
    val script = "window.__nativeDiarEvent && window.__nativeDiarEvent($payload);"
    main.post { webView.evaluateJavascript(script, null) }
  }
}
