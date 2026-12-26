package com.ziliaoku.app

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.ziliaoku.app.floating.FloatingBallLogic
import com.ziliaoku.app.gateway.GatewayTransport
import org.json.JSONObject
import java.net.HttpURLConnection
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 课堂 AI 整理的原生桥：
 * 1) 用 Android Keystore 的 AES-GCM 加密保存 API Key，明文不进 SharedPreferences；
 * 2) 用 HttpURLConnection 发 OpenAI 兼容请求，避开 WebView 的 CORS 预检。
 * 不打印请求体、响应体或 Key。
 */
class AiBridge(
  private val context: Context,
  private val webView: WebView,
  private val trusted: () -> Boolean,
) {
  private val prefs = context.getSharedPreferences("zlk_class_ai", Context.MODE_PRIVATE)
  /** 4.4.19：正在跑的连接，按 JS 回调 token 记，取消时直接 disconnect。 */
  private val live = java.util.concurrent.ConcurrentHashMap<Int, HttpURLConnection>()
  // 4.4.21：用户点停止的 token 记一下，收尾时不要把「自己掐断的连接」报成「没连上」。
  private val cancelledTokens = java.util.concurrent.ConcurrentHashMap.newKeySet<Int>()

  private fun secretKey(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    (keyStore.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(
      KeyGenParameterSpec.Builder(
        KEY_ALIAS,
        KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
      )
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build(),
    )
    return generator.generateKey()
  }

  private fun encrypt(plain: String): String {
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, secretKey())
    val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
    val body = Base64.encodeToString(cipher.doFinal(plain.toByteArray(StandardCharsets.UTF_8)), Base64.NO_WRAP)
    return "$iv.$body"
  }

  private fun decrypt(stored: String): String {
    if (stored.isBlank()) return ""
    return try {
      val parts = stored.split(".", limit = 2)
      if (parts.size != 2) return ""
      val iv = Base64.decode(parts[0], Base64.NO_WRAP)
      val body = Base64.decode(parts[1], Base64.NO_WRAP)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv))
      String(cipher.doFinal(body), StandardCharsets.UTF_8)
    } catch (_: Throwable) {
      ""
    }
  }

  @JavascriptInterface
  fun getConfig(): String {
    if (!trusted()) return "{}"
    val obj = JSONObject()
    obj.put("endpoint", prefs.getString("endpoint", "") ?: "")
    obj.put("model", prefs.getString("model", "") ?: "")
    obj.put("apiKey", decrypt(prefs.getString("apiKeyEnc", "") ?: ""))
    return obj.toString()
  }

  @JavascriptInterface
  fun setConfig(json: String): Boolean {
    if (!trusted()) return false
    return try {
      val obj = JSONObject(json)
      val endpoint = obj.optString("endpoint", "").trim().take(500)
      val model = obj.optString("model", "").trim().take(200)
      val apiKey = obj.optString("apiKey", "").trim().take(1000)
      val editor = prefs.edit().putString("endpoint", endpoint).putString("model", model)
      if (apiKey.isEmpty()) editor.remove("apiKeyEnc")
      else editor.putString("apiKeyEnc", encrypt(apiKey))
      editor.apply()
      true
    } catch (_: Throwable) {
      false
    }
  }

  /** 4.4.28：设备配对时上报的手机名（系统设置里的设备名，如「志五的一加 13」；WebView 的缩减 UA 认不出型号）。 */
  @JavascriptInterface
  fun deviceName(): String {
    if (!trusted()) return ""
    val fallback = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
    return try {
      val fromSettings = Settings.Global.getString(context.contentResolver, Settings.Global.DEVICE_NAME)?.trim().orEmpty()
      (fromSettings.ifEmpty { fallback }).take(40)
    } catch (_: Throwable) {
      fallback.take(40)
    }
  }

  private fun finish(token: Int, text: String) {
    webView.post {
      webView.evaluateJavascript(
        "window.__zlkAiCallback && window.__zlkAiCallback($token, ${JSONObject.quote(text)})",
        null,
      )
    }
  }

  /**
   * 4.4.25 P1-7：结构化错误回给 JS（window.__zlkAiError(token, {kind,http,entry,phase,delivered,message})）。
   * 老页面没有 __zlkAiError 就退回旧的 ERR: 文案回调。
   */
  private fun finishError(token: Int, failure: GatewayTransport.Failure) {
    val json = JSONObject.quote(failure.toJson())
    val fallback = JSONObject.quote("ERR:" + failure.message.ifBlank { "模型请求失败" })
    webView.post {
      webView.evaluateJavascript(
        "window.__zlkAiError ? window.__zlkAiError($token, $json) : (window.__zlkAiCallback && window.__zlkAiCallback($token, $fallback))",
        null,
      )
    }
  }

  /** P3：流式时把一条 SSE data 负载推给网页（网页侧累积成整段，收尾时 __zlkAiCallback 回空串）。 */
  private fun chunk(token: Int, payload: String) {
    webView.post {
      webView.evaluateJavascript(
        "window.__zlkAiChunk && window.__zlkAiChunk($token, ${JSONObject.quote(payload)})",
        null,
      )
    }
  }

  /** 4.4.18：JS 侧阶段日志落到 logcat（tag=ZlkTrace），让 Window/classAi/原生同一套时间线可对比。 */
  @JavascriptInterface
  fun trace(callId: String, stage: String, detail: String) {
    if (!trusted()) return
    android.util.Log.d(TRACE_TAG, FloatingBallLogic.traceLine(callId, stage, detail))
  }

  /** 4.4.19 规则4：取消就真的断开连接，不让旧请求占着电脑上的模型 slot。 */
  @JavascriptInterface
  fun cancel(token: Int) {
    if (!trusted()) return
    cancelledTokens.add(token)
    val conn = live.remove(token)
    if (conn != null) {
      android.util.Log.d(TRACE_TAG, "[ZlkTrace] - cancel token=$token")
      try { conn.disconnect() } catch (_: Throwable) { }
    }
  }

  private fun traceStage(callId: String, stage: String, detail: String = "") {
    if (callId.isBlank()) return
    android.util.Log.d(TRACE_TAG, FloatingBallLogic.traceLine(callId, stage, detail))
  }

  @JavascriptInterface
  fun request(url: String, body: String, token: Int, turnId: String, callId: String) {
    if (!trusted()) {
      finishError(token, GatewayTransport.Failure(kind = GatewayTransport.KIND_BAD_REQUEST, message = "当前页面不允许调用模型接口"))
      return
    }
    val tid = turnId.trim().takeIf { it.matches(Regex("^[A-Za-z0-9_-]{6,64}$")) } ?: ""
    val cid = callId.trim().ifBlank { FloatingBallLogic.newCallId() }
    traceStage(cid, "native-recv", "token=$token turn=${tid.ifBlank { "-" }} body=${body.length}B")
    val key = decrypt(prefs.getString("apiKeyEnc", "") ?: "")
    Thread {
      // 4.4.25 P2：和原生悬浮卡共用唯一传输层 GatewayTransport（候选入口 / 等头超时 / 看门狗 / [DONE] / 结构化失败）
      val outcome = GatewayTransport.post(
        url = url,
        body = body,
        apiKey = key,
        turnId = tid,
        callId = cid,
        onPayload = { payload -> chunk(token, payload) },
        onConn = { conn -> if (conn != null) live[token] = conn else live.remove(token) },
        isCancelled = { cancelledTokens.contains(token) },
        trace = { stage, detail -> traceStage(cid, stage, detail) },
      )
      if (cancelledTokens.remove(token)) {
        // 4.4.21：用户按停止掐断的，不是连不上；4.4.25 起回结构化 cancelled。
        traceStage(cid, "cancelled", "user-stop")
        finishError(token, GatewayTransport.Failure(kind = GatewayTransport.KIND_CANCELLED, message = "已取消本次请求", phase = "stream"))
        return@Thread
      }
      when (outcome) {
        is GatewayTransport.Outcome.Ok -> {
          traceStage(cid, "native-done", "label=${outcome.entry} chars=${outcome.text.length} delivered=${outcome.delivered}")
          // 流式成功回空串（正文由 __zlkAiChunk 累积）；非流式回整包原文
          finish(token, if (outcome.delivered) "" else outcome.text)
        }
        is GatewayTransport.Outcome.Err -> finishError(token, outcome.failure)
      }
    }.start()
  }

  /** P2：查询面板类接口（取回某一轮对话的存档 /agent/turn/<id>），返回响应原文。 */
  @JavascriptInterface
  fun get(url: String, token: Int) {
    if (!trusted()) {
      finish(token, "ERR:当前页面不允许查询")
      return
    }
    val key = decrypt(prefs.getString("apiKeyEnc", "") ?: "")
    Thread {
      val started = System.currentTimeMillis()
      when (val out = GatewayTransport.get(url, key)) {
        is GatewayTransport.Outcome.Ok -> {
          traceStage("gateway-get", "get-ok", "token=$token host=${out.entry} ms=${System.currentTimeMillis() - started} bytes=${out.text.length}")
          finish(token, out.text)
        }
        is GatewayTransport.Outcome.Err -> {
          traceStage("gateway-get", "get-fail", "token=$token host=${out.failure.entry ?: "-"} ms=${System.currentTimeMillis() - started} kind=${out.failure.kind} msg=${out.failure.message.take(80)}")
          finish(token, "ERR:" + out.failure.message)
        }
      }
    }.start()
  }

  /** 4.4.25：认证 POST（只给网关的非模型接口用，比如 POST /agent/cancel/<callId>），响应原文回给 JS。 */
  @JavascriptInterface
  fun post(url: String, body: String, token: Int) {
    if (!trusted()) {
      finish(token, "ERR:当前页面不允许调用接口")
      return
    }
    val key = decrypt(prefs.getString("apiKeyEnc", "") ?: "")
    val cid = FloatingBallLogic.newCallId()
    Thread {
      when (val out = GatewayTransport.post(url, body, key, callId = cid)) {
        is GatewayTransport.Outcome.Ok -> finish(token, out.text)
        is GatewayTransport.Outcome.Err -> finish(token, "ERR:" + out.failure.message)
      }
    }.start()
  }

  private companion object {
    const val KEY_ALIAS = "zlk_class_ai_key_v1"
    const val TRACE_TAG = "ZlkTrace"
  }
}