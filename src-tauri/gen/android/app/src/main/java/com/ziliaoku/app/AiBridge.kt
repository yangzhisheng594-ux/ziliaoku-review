package com.ziliaoku.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.ziliaoku.app.floating.FloatingBallLogic
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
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

  private fun httpError(code: Int, response: String): String {
    val detail = try {
      val obj = JSONObject(response)
      val error = obj.opt("error")
      when (error) {
        is JSONObject -> error.optString("message", "")
        is String -> error
        else -> obj.optString("message", "")
      }
    } catch (_: Throwable) {
      response.replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim()
    }.take(180)
    val suffix = if (detail.isNotBlank()) "：$detail" else ""
    return when (code) {
      401, 403 -> "ERR:模型接口拒绝访问（HTTP $code）$suffix，检查 API Key"
      404 -> "ERR:模型接口地址不对（HTTP 404）$suffix"
      429 -> "ERR:模型接口限流或额度不足（HTTP 429）$suffix"
      else -> "ERR:模型接口报错（HTTP $code）$suffix"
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
      finish(token, "ERR:当前页面不允许调用模型接口")
      return
    }
    val tid = turnId.trim().takeIf { it.matches(Regex("^[A-Za-z0-9_-]{6,64}$")) } ?: ""
    val cid = callId.trim().ifBlank { FloatingBallLogic.newCallId() }
    traceStage(cid, "native-recv", "token=$token turn=${tid.ifBlank { "-" }} body=${body.length}B")
    Thread {
      var text = ""
      var ok = false // 这一轮真的成功了：流式成功时 sendRequest 返回空串，不能拿「text 为空」当失败判据
      var delivered = false // 已经往外推过字（流式）：中途断了不能再换入口重来，否则半截话会从头再说一遍
      // 本机网关三个入口（公网隧道 / 家里局域网 / 回环）同一套 Key，主入口连不上就自动换下一个
      val failures = ArrayList<Pair<String, String>>()
      for (candidate in gatewayCandidates(url)) {
        if (cancelledTokens.contains(token)) break // 4.4.21：用户已按停止，别再换下一个入口白撞
        val label = FloatingBallLogic.gatewayLabel(candidate)
        traceStage(cid, "entry", "label=$label host=$candidate delivered=$delivered")
        try {
          val out = sendRequest(candidate, body, tid, cid, token) { payload ->
            if (payload.isNotEmpty()) {
              delivered = true
              chunk(token, payload)
            }
          }
          // HTTP 层失败时 sendRequest 返回 "ERR:…"（不抛异常）；这不算成功，要接着换下一个入口，
          // 否则「局域网 502/401」会把公网隧道挡在后面，出门就只剩局域网一条死路。
          if (FloatingBallLogic.isEntryFailure(out)) {
            failures.add(label to out.removePrefix("ERR:").trim())
            traceStage(cid, "error", "http-fail label=$label detail=${out.removePrefix("ERR:").trim().take(120)}")
            android.util.Log.w("ZlkAi", "gateway http-fail $candidate: ${out.take(120)}")
            if (delivered) { text = out; break }
            continue
          }
          text = out
          ok = true
          traceStage(cid, "native-done", "label=$label chars=${out.length} delivered=$delivered")
          break
        } catch (e: Throwable) {
          // 不吞原因：每个入口的地址 + 异常类进日志，人话原因汇总进「没连上」文案
          failures.add(label to FloatingBallLogic.errorBrief(e))
          traceStage(cid, "error", "label=$label type=${e.javaClass.simpleName} msg=${(e.message ?: "").take(120)} delivered=$delivered")
          android.util.Log.w("ZlkAi", "gateway fail $candidate (${e.javaClass.name}: ${e.message})")
          if (delivered) {
            text = "ERR:回答到一半断了（$label${FloatingBallLogic.errorBrief(e)}），再问一次试试。"
            break
          }
        }
      }
      if (cancelledTokens.remove(token)) {
        // 4.4.21：这一轮是用户按停止掐断的，不是连不上。回一个明确的取消标记，界面据此显示「已停止」。
        traceStage(cid, "cancelled", "user-stop")
        finish(token, "ERR:cancelled")
        return@Thread
      }
      if (!ok) {
        text = "ERR:" + FloatingBallLogic.allFailedMessage(failures)
        traceStage(cid, "error", "all-failed ${failures.joinToString(";") { it.first + it.second }}")
      }
      finish(token, text)
    }.start()
  }

  /** P2：查询面板类接口（取回某一轮对话的存档 /agent/turn/<id>），返回响应原文。 */
  @JavascriptInterface
  fun get(url: String, token: Int) {
    if (!trusted()) {
      finish(token, "ERR:当前页面不允许查询")
      return
    }
    Thread {
      var text = ""
      val failures = ArrayList<Pair<String, String>>()
      for (candidate in gatewayCandidates(url)) {
        try {
          text = sendGet(candidate)
          break
        } catch (e: Throwable) {
          failures.add(FloatingBallLogic.gatewayLabel(candidate) to FloatingBallLogic.errorBrief(e))
        }
      }
      if (text.isEmpty()) text = "ERR:" + FloatingBallLogic.allFailedMessage(failures)
      finish(token, text)
    }.start()
  }

  private fun sendGet(url: String): String {
    val target = URL(url)
    val scheme = target.protocol.lowercase()
    if (scheme != "http" && scheme != "https") return "ERR:地址不对"
    val conn = target.openConnection() as HttpURLConnection
    conn.connectTimeout = FloatingBallLogic.connectTimeoutMs(url)
    conn.readTimeout = 15_000
    conn.requestMethod = "GET"
    val key = decrypt(prefs.getString("apiKeyEnc", "") ?: "")
    if (key.isNotBlank()) conn.setRequestProperty("Authorization", "Bearer $key")
    val code = conn.responseCode
    val stream = if (code in 200..299) conn.inputStream else conn.errorStream
    val response = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
    conn.disconnect()
    return if (code in 200..299) response else httpError(code, response)
  }

  private fun gatewayCandidates(url: String): List<String> = FloatingBallLogic.gatewayCandidates(url)

  /** 发一次请求；网络层失败抛异常（调用方换入口），拿到 HTTP 响应则返回内容或简短错误（流式正常收尾返回空串）。 */
  private fun sendRequest(
    url: String,
    body: String,
    turnId: String,
    callId: String = "",
    token: Int = -1,
    onChunk: ((String) -> Unit)?,
  ): String {
    val target = URL(url)
    val scheme = target.protocol.lowercase()
    if (scheme != "http" && scheme != "https") return "ERR:暂时答不了，稍后再试。"
    if (body.length > 400_000) return "ERR:内容太长"
    val conn = target.openConnection() as HttpURLConnection
    conn.connectTimeout = FloatingBallLogic.connectTimeoutMs(url)
    // 4.4.21：等响应头只给 20 秒（隧道会排队，不能让它拖 2 分钟）；拿到头之后才放宽到 120 秒给冷启动。
    conn.readTimeout = FloatingBallLogic.HEADER_WAIT_MS
    conn.requestMethod = "POST"
    conn.doOutput = true
    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
    if (turnId.isNotBlank()) conn.setRequestProperty("X-Zlk-Turn", turnId)
    val key = decrypt(prefs.getString("apiKeyEnc", "") ?: "")
    if (key.isNotBlank()) conn.setRequestProperty("Authorization", "Bearer $key")
    val t0 = System.currentTimeMillis()
    if (token >= 0) live[token] = conn
    traceStage(callId, "post", "connectTimeout=${conn.connectTimeout}ms readTimeout=${conn.readTimeout}ms body=${body.length}B")
    try {
      conn.outputStream.use { it.write(body.toByteArray(StandardCharsets.UTF_8)) }
      val code = conn.responseCode
      val ctype = (conn.contentType ?: "").lowercase()
      traceStage(callId, "headers", "http=$code ctype=${ctype.take(60)} after=${System.currentTimeMillis() - t0}ms")
      if (code !in 200..299) {
        val response = conn.errorStream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
        return httpError(code, response)
      }
      conn.readTimeout = 120_000
      if (onChunk != null && ctype.contains("text/event-stream")) {
        var firstAt = 0L
        var chunks = 0
        val result = conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { reader ->
          FloatingBallLogic.readSse(
            readLine = { reader.readLine() },
            onPayload = { payload ->
              if (chunks == 0) {
                firstAt = System.currentTimeMillis()
                traceStage(callId, "first-chunk", "after=${firstAt - t0}ms payload=${payload.length}B")
              }
              chunks++
              onChunk(payload)
            },
            onLine = { line ->
              if (line.contains("[DONE]")) traceStage(callId, "done-marker", "chunks=$chunks after=${System.currentTimeMillis() - t0}ms")
            },
            beforeFirstMs = 120_000,
          )
        }
        traceStage(callId, "stream-end", "chunks=${result.chunks} done=${result.sawDone} total=${System.currentTimeMillis() - t0}ms")
        return ""
      }
      val response = conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
      traceStage(callId, "stream-end", "non-stream bytes=${response.length} total=${System.currentTimeMillis() - t0}ms")
      return response
    } finally {
      conn.disconnect()
      if (token >= 0) live.remove(token)
    }
  }

  private companion object {
    const val KEY_ALIAS = "zlk_class_ai_key_v1"
    const val TRACE_TAG = "ZlkTrace"
  }
}