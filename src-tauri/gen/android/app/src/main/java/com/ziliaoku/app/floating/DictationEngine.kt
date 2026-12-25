package com.ziliaoku.app.floating

import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Handler
import android.os.Looper
import android.os.Process
import com.k2fsa.sherpa.onnx.EndpointConfig
import com.k2fsa.sherpa.onnx.EndpointRule
import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.OnlineModelConfig
import com.k2fsa.sherpa.onnx.OnlineRecognizer
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig
import com.k2fsa.sherpa.onnx.OnlineStream
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig
import java.io.BufferedInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.ZipInputStream
import kotlin.concurrent.thread

/**
 * 4.4.5：语音转文字模型仓库（和录音转写共用 filesDir/models/asr 同一份模型，下载一次两边都能用）。
 * 4.4.4 的输入框听写走系统 SpeechRecognizer，但这台手机没有可用的系统识别服务
 * （只有别的 App 占位用的 RecognitionService），长按只会报错，所以改成自带离线流式引擎 + 按需下载模型。
 */
object AsrModelStore {
  const val SIZE = 126_635_746L
  val URLS = listOf(
    "https://gh-proxy.com/https://github.com/yangzhisheng594-ux/zlk-assets/releases/download/pkgs/asr-1.0.100-android-arm64.zip",
    "https://github.com/yangzhisheng594-ux/zlk-assets/releases/download/pkgs/asr-1.0.100-android-arm64.zip",
  )
  private val FILES = listOf("encoder.int8.onnx", "decoder.onnx", "joiner.int8.onnx", "tokens.txt")

  @Volatile var downloading = false
    private set

  fun dir(context: Context): File = File(context.filesDir, "models/asr")

  fun installed(context: Context): Boolean =
    FILES.all { File(dir(context), it).let { f -> f.isFile && f.length() > 0L } }

  /** 下载 + 解压到 filesDir/models/asr；onProgress/onDone 在后台线程回调，调用方自己 post 到主线程。 */
  fun download(context: Context, onProgress: (Long, Long) -> Unit, onDone: (Boolean, String) -> Unit) {
    if (installed(context)) { onDone(true, ""); return }
    synchronized(this) {
      if (downloading) return
      downloading = true
    }
    thread(name = "zlk-asr-model", isDaemon = true) {
      val part = File(context.filesDir, "asr-model.zip.part")
      var ok = false
      var lastError = "下载失败，检查网络后重试"
      for (url in URLS) {
        if (ok) break
        try {
          val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            connectTimeout = 20000
            readTimeout = 30000
            instanceFollowRedirects = true
            setRequestProperty("User-Agent", "ziliaoku-android/1.0.100")
          }
          try {
            if (connection.responseCode !in 200..299) error("HTTP ${connection.responseCode}")
            val total = if (SIZE > 0) SIZE else connection.contentLengthLong
            var received = 0L
            var lastEmit = 0L
            connection.inputStream.use { input ->
              part.outputStream().use { output ->
                val buffer = ByteArray(256 * 1024)
                while (true) {
                  val read = input.read(buffer)
                  if (read <= 0) break
                  output.write(buffer, 0, read)
                  received += read
                  val now = System.currentTimeMillis()
                  if (now - lastEmit > 300) {
                    lastEmit = now
                    onProgress(received, total)
                  }
                }
              }
            }
            if (received < 1024) error("下载内容为空")
            unzip(part, context)
            ok = true
          } finally {
            connection.disconnect()
          }
        } catch (t: Throwable) {
          lastError = t.message ?: lastError
        }
      }
      part.delete()
      downloading = false
      onDone(ok, lastError)
    }
  }

  private fun unzip(zip: File, context: Context) {
    val staging = File(context.filesDir, "models/asr-staging")
    staging.deleteRecursively()
    staging.mkdirs()
    val buffer = ByteArray(256 * 1024)
    ZipInputStream(BufferedInputStream(zip.inputStream())).use { input ->
      while (true) {
        val entry = input.nextEntry ?: break
        if (entry.isDirectory) continue
        val name = entry.name.removePrefix("asr/")
        if (name.contains("..")) continue
        val output = File(staging, name)
        output.parentFile?.mkdirs()
        output.outputStream().use { out ->
          while (true) {
            val read = input.read(buffer)
            if (read <= 0) break
            out.write(buffer, 0, read)
          }
        }
      }
    }
    if (!FILES.all { File(staging, it).let { f -> f.isFile && f.length() > 0L } }) {
      staging.deleteRecursively()
      error("模型解压不完整，换网络重试")
    }
    val target = dir(context)
    target.deleteRecursively()
    if (!staging.renameTo(target)) {
      staging.copyRecursively(target, overwrite = true)
      staging.deleteRecursively()
    }
  }
}

/**
 * 4.4.5：悬浮卡片用的本机离线流式语音识别（sherpa-onnx zipformer，和录音页同一套模型，不依赖系统语音服务）。
 * 按住期间 100ms 一块边录边出字（onPartial），松开后收尾出定稿（onFinal）；没手指的「说话」靠静音自动收尾。
 * 所有回调都在主线程；每次 start 返回一个 session，用来丢弃上一段过期的回调。
 */
class DictationEngine(private val context: Context) {
  interface Listener {
    fun onState(session: Int, state: String)
    fun onPartial(session: Int, text: String)
    fun onFinal(session: Int, text: String)
    fun onError(session: Int, message: String)
    /** 4.4.6：每 100ms 一块的音量（0..1），给底部语音声波动画用。 */
    fun onLevel(session: Int, level: Float) {}
  }

  companion object {
    /** 扇形「说话」没有手指按着：开口后静音这么久就自动收尾。 */
    const val AUTO_STOP_SILENCE_MS = 1400L
    /** 扇形「说话」一直没开口：最多等这么久。 */
    const val AUTO_STOP_NO_SPEECH_MS = 6000L
    const val MAX_MS = 60_000L
    private const val SAMPLE_RATE = 16000
    private const val SPEECH_RMS = 0.02f
  }

  private val main = Handler(Looper.getMainLooper())

  @Volatile private var recognizer: OnlineRecognizer? = null
  private var worker: Thread? = null
  @Volatile private var active = false
  @Volatile private var stopRequested = false
  @Volatile private var cancelled = false
  private var nextSession = 0

  /**
   * 开始一段识别。返回 >=0 的 session；负数表示没开始：
   * -2 模型没装 / -3 没有麦克风权限 / -4 上一段还在跑 / -5 语音引擎起不来。
   */
  fun start(listener: Listener, autoStopSilenceMs: Long = 0): Int {
    if (active) return -4
    if (!AsrModelStore.installed(context)) return -2
    if (androidx.core.content.ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) return -3
    active = true
    stopRequested = false
    cancelled = false
    val session = ++nextSession
    if (recognizer == null) main.post { listener.onState(session, "loading") }
    worker = thread(name = "zlk-dictation-$session") { runSession(session, listener, autoStopSilenceMs) }
    return session
  }

  fun isActive(): Boolean = active

  /** 松手：收尾出定稿。 */
  fun stop() {
    if (active) stopRequested = true
  }

  /** 取消：这段不要了，不回调。 */
  fun cancel() {
    if (active) {
      cancelled = true
      stopRequested = true
    }
  }

  /** 服务销毁时释放（连加载好的模型一起释放）。 */
  fun release() {
    cancel()
    val w = worker
    try { w?.join(1800) } catch (_: InterruptedException) { /* 忽略 */ }
    if (w?.isAlive != true) {
      runCatching { recognizer?.release() }
      recognizer = null
    }
    worker = null
  }

  private fun runSession(session: Int, listener: Listener, autoStopSilenceMs: Long) {
    Process.setThreadPriority(Process.THREAD_PRIORITY_URGENT_AUDIO)
    val engine = ensureRecognizer() ?: run {
      active = false
      if (!cancelled) main.post { listener.onError(session, "语音引擎启动失败") }
      return
    }
    if (cancelled) { active = false; return }
    if (stopRequested) {
      active = false
      stopRequested = false
      main.post { listener.onFinal(session, "") }
      return
    }
    main.post { listener.onState(session, "listening") }
    var stream: OnlineStream? = null
    var record: AudioRecord? = null
    var emitted = ""
    val committed = StringBuilder()
    try {
      stream = engine.createStream()
      val minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
      val bufferSize = maxOf(minBuffer, SAMPLE_RATE * 2)
      record = AudioRecord(
        MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize,
      )
      if (record.state != AudioRecord.STATE_INITIALIZED) {
        active = false
        main.post { listener.onError(session, "麦克风打不开") }
        return
      }
      record.startRecording()
      val buf = ByteArray(SAMPLE_RATE / 10 * 2)
      val startedAt = System.currentTimeMillis()
      var lastVoiceAt = 0L
      var spoke = false
      while (!stopRequested && !cancelled) {
        val read = record.read(buf, 0, buf.size)
        if (read <= 0) {
          if (read < 0) Thread.sleep(10)
          continue
        }
        val now = System.currentTimeMillis()
        if (now - startedAt >= MAX_MS) break
        val rms = chunkRms(buf, read)
        main.post { listener.onLevel(session, (rms / 0.10f).coerceIn(0f, 1f)) }
        if (autoStopSilenceMs > 0) {
          if (rms > SPEECH_RMS) {
            spoke = true
            lastVoiceAt = now
          }
          if (spoke && now - lastVoiceAt >= autoStopSilenceMs) break
          if (!spoke && now - startedAt >= AUTO_STOP_NO_SPEECH_MS) break
        }
        val count = read / 2
        val floats = FloatArray(count)
        val pcm = ByteBuffer.wrap(buf, 0, read).order(ByteOrder.LITTLE_ENDIAN)
        for (index in 0 until count) floats[index] = pcm.getShort(index * 2) / 32768f
        stream.acceptWaveform(floats, SAMPLE_RATE)
        while (engine.isReady(stream)) engine.decode(stream)
        if (engine.isEndpoint(stream)) {
          val seg = engine.getResult(stream).text.trim()
          if (seg.isNotEmpty()) committed.append(seg)
          engine.reset(stream)
        }
        val text = (committed.toString() + engine.getResult(stream).text.trim()).trim()
        if (text.isNotEmpty() && text != emitted) {
          emitted = text
          main.post { listener.onPartial(session, text) }
        }
      }
      if (cancelled) { active = false; return }
      stream.inputFinished()
      while (engine.isReady(stream)) engine.decode(stream)
      val tail = engine.getResult(stream).text.trim()
      val total = (committed.toString() + tail).trim()
      active = false
      main.post { listener.onFinal(session, total) }
    } catch (_: Throwable) {
      active = false
      if (!cancelled) main.post { listener.onError(session, "语音识别出错") }
    } finally {
      runCatching { record?.stop() }
      runCatching { record?.release() }
      runCatching { stream?.release() }
      active = false
      stopRequested = false
      cancelled = false
    }
  }

  private fun chunkRms(buf: ByteArray, read: Int): Float {
    val pcm = ByteBuffer.wrap(buf, 0, read).order(ByteOrder.LITTLE_ENDIAN)
    val count = read / 2
    var sum = 0.0
    for (index in 0 until count) {
      val value = pcm.getShort(index * 2) / 32768.0
      sum += value * value
    }
    return kotlin.math.sqrt(sum / maxOf(1, count)).toFloat()
  }

  private fun ensureRecognizer(): OnlineRecognizer? {
    recognizer?.let { return it }
    synchronized(this) {
      recognizer?.let { return it }
      if (!AsrModelStore.installed(context)) return null
      return try {
        val dir = AsrModelStore.dir(context).absolutePath
        val cores = Runtime.getRuntime().availableProcessors()
        val config = OnlineRecognizerConfig(
          featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80),
          modelConfig = OnlineModelConfig(
            transducer = OnlineTransducerModelConfig(
              encoder = "$dir/encoder.int8.onnx",
              decoder = "$dir/decoder.onnx",
              joiner = "$dir/joiner.int8.onnx",
            ),
            tokens = "$dir/tokens.txt",
            modelType = "zipformer2",
            numThreads = (cores / 2).coerceIn(2, 4),
            provider = "cpu",
          ),
          endpointConfig = EndpointConfig(
            rule1 = EndpointRule(false, 2.4f, 0f),
            rule2 = EndpointRule(true, 1.2f, 0f),
            rule3 = EndpointRule(false, 0f, 20f),
          ),
          enableEndpoint = true,
        )
        val created = OnlineRecognizer(null, config)
        recognizer = created
        created
      } catch (_: Throwable) {
        null
      }
    }
  }
}