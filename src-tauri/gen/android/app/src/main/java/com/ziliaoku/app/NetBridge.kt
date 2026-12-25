package com.ziliaoku.app

import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * 崩溃报警原生 HTTP 桥：企业微信 / 飞书 webhook 不允许浏览器跨域，WebView 里的 fetch 会先发
 * OPTIONS 预检并被 403 拦掉；这里用系统 HTTPS 栈在后台线程发 POST，完成后回调前端。
 */
class NetBridge(private val webView: WebView) {
  @JavascriptInterface
  fun postJson(url: String, body: String, token: Int) {
    Thread {
      val text = try {
        if (!url.startsWith("https://qyapi.weixin.qq.com/") && !url.startsWith("https://open.feishu.cn/")) {
          "ERR:unsupported"
        } else {
          val conn = URL(url).openConnection() as HttpURLConnection
          conn.connectTimeout = 8000
          conn.readTimeout = 8000
          conn.requestMethod = "POST"
          conn.doOutput = true
          conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
          conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
          val code = conn.responseCode
          val stream = if (code in 200..299) conn.inputStream else conn.errorStream
          val response = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
          conn.disconnect()
          Log.d("ZiliaokuNet", "crash webhook HTTP $code")
          if (code in 200..299) response else "ERR:HTTP $code"
        }
      } catch (e: Throwable) {
        Log.w("ZiliaokuNet", "crash webhook failed: ${e.javaClass.simpleName} ${e.message}")
        "ERR:" + (e.message ?: e.javaClass.simpleName)
      }
      webView.post {
        webView.evaluateJavascript(
          "window.__zlkNetCallback && window.__zlkNetCallback($token, ${JSONObject.quote(text)})",
          null
        )
      }
    }.start()
  }
}