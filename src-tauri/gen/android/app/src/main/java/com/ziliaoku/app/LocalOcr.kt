package com.ziliaoku.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import android.webkit.JavascriptInterface
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.chinese.ChineseTextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * 安卓离线 OCR：ML Kit 中文识别（bundled 模型随 APK，断网可用，不依赖 Play 服务）。
 * JS 约定见 src/lib/paperParser.ts：window.ZlkOcr.recognize(dataUrl) → { lines: [{ text, score, box }] }。
 * 返回的 box 是原图像素坐标四边形，交给前端 orderOcrLines 做双栏/通栏版面还原。
 */
class LocalOcr {
  private var recognizer: TextRecognizer? = null
  private val lock = Any()

  private fun engine(): TextRecognizer = synchronized(lock) {
    recognizer ?: TextRecognition.getClient(ChineseTextRecognizerOptions.Builder().build()).also { recognizer = it }
  }

  private fun decodeDataUrl(dataUrl: String): Bitmap? {
    return try {
      val comma = dataUrl.indexOf(',')
      val payload = if (dataUrl.startsWith("data:") && comma >= 0) dataUrl.substring(comma + 1) else dataUrl
      val bytes = Base64.decode(payload, Base64.DEFAULT)
      // 手机原图动辄 1200 万～5000 万像素，先读尺寸再按 inSampleSize 降采样，避免整张解码 OOM
      val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
      val longest = maxOf(bounds.outWidth, bounds.outHeight)
      if (longest <= 0) return null
      var sample = 1
      while (longest / (sample * 2) >= 2400) sample *= 2
      val options = BitmapFactory.Options().apply { inSampleSize = sample }
      BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    } catch (_: Throwable) {
      null
    }
  }

  private fun scaledForOcr(bitmap: Bitmap): Bitmap {
    val maxSide = maxOf(bitmap.width, bitmap.height)
    if (maxSide <= 2400) return bitmap
    val ratio = 2400f / maxSide
    val width = maxOf(1, (bitmap.width * ratio).toInt())
    val height = maxOf(1, (bitmap.height * ratio).toInt())
    return Bitmap.createScaledBitmap(bitmap, width, height, true)
  }

  @JavascriptInterface
  fun isAvailable(): Boolean = true

  @JavascriptInterface
  fun recognize(dataUrl: String): String {
    val lines = JSONArray()
    val original = decodeDataUrl(dataUrl) ?: return JSONObject()
      .put("lines", lines)
      .put("error", "图片解码失败")
      .toString()
    var scaled: Bitmap? = null
    try {
      scaled = scaledForOcr(original)
      val scaleX = original.width.toFloat() / scaled.width
      val scaleY = original.height.toFloat() / scaled.height
      val image = InputImage.fromBitmap(scaled, 0)
      val result = Tasks.await(engine().process(image), 90, TimeUnit.SECONDS)
      for (block in result.textBlocks) {
        for (line in block.lines) {
          val rect = line.boundingBox ?: continue
          val text = line.text.trim()
          if (text.isEmpty()) continue
          val box = JSONArray()
            .put(JSONArray().put(rect.left * scaleX).put(rect.top * scaleY))
            .put(JSONArray().put(rect.right * scaleX).put(rect.top * scaleY))
            .put(JSONArray().put(rect.right * scaleX).put(rect.bottom * scaleY))
            .put(JSONArray().put(rect.left * scaleX).put(rect.bottom * scaleY))
          lines.put(JSONObject()
            .put("text", text)
            .put("score", line.confidence?.toDouble() ?: 0.9)
            .put("box", box))
        }
      }
      return JSONObject().put("lines", lines).toString()
    } catch (error: Throwable) {
      return JSONObject()
        .put("lines", lines)
        .put("error", error.message ?: "OCR 识别失败")
        .toString()
    } finally {
      if (scaled != null && scaled !== original) scaled.recycle()
      original.recycle()
    }
  }

  fun release() {
    synchronized(lock) {
      try { recognizer?.close() } catch (_: Throwable) {}
      recognizer = null
    }
  }

  inner class Bridge {
    @JavascriptInterface
    fun isAvailable(): Boolean = this@LocalOcr.isAvailable()

    @JavascriptInterface
    fun recognize(dataUrl: String): String = this@LocalOcr.recognize(dataUrl)
  }
}