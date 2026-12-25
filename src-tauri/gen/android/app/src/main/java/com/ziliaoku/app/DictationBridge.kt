package com.ziliaoku.app

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.ContextCompat
import com.ziliaoku.app.floating.AsrModelStore
import com.ziliaoku.app.floating.DictationEngine
import org.json.JSONObject

/**
 * 4.4.4：App 内悬浮球输入框「长按说话」。
 * 4.4.7：不再走系统 SpeechRecognizer（这台手机没有可用系统识别服务，只会静默报错），
 * 改成和原生悬浮卡片同一套本机离线流式引擎（DictationEngine / sherpa-onnx），
 * 100ms 分块实时 partial + 音量 level 回传前端画豆包式语音特效。
 * 事件：window.__zlkDictationEvent({type:'state'|'level'|'partial'|'final'|'error', text?, level?, message?})
 */
class DictationBridge(private val activity: Activity, private val webView: () -> WebView?) {
  private val main = Handler(Looper.getMainLooper())
  private var engine: DictationEngine? = null
  private var session = -1
  private var active = false

  private fun emit(o: JSONObject) {
    val wv = webView() ?: return
    val js = "window.__zlkDictationEvent && window.__zlkDictationEvent($o)"
    main.post { runCatching { wv.evaluateJavascript(js, null) } }
  }

  private fun fail(message: String) {
    active = false
    session = -1
    emit(JSONObject().put("type", "error").put("message", message))
  }

  private fun listener(): DictationEngine.Listener = object : DictationEngine.Listener {
    override fun onState(s: Int, state: String) {
      if (s != session || !active) return
      emit(JSONObject().put("type", "state").put("text", state))
    }

    override fun onLevel(s: Int, level: Float) {
      if (s != session || !active) return
      emit(JSONObject().put("type", "level").put("level", level.toDouble()))
    }

    override fun onPartial(s: Int, text: String) {
      if (s != session || !active) return
      emit(JSONObject().put("type", "partial").put("text", text))
    }

    override fun onFinal(s: Int, text: String) {
      if (s != session || !active) return
      active = false
      session = -1
      emit(JSONObject().put("type", "final").put("text", text))
    }

    override fun onError(s: Int, message: String) {
      if (s != session || !active) return
      fail(message)
    }
  }

  fun release() {
    main.post {
      active = false
      session = -1
      runCatching { engine?.release() }
      engine = null
    }
  }

  inner class Bridge {
    @JavascriptInterface
    fun available(): Boolean = true

    @JavascriptInterface
    fun start(): Boolean {
      if (active) return true
      if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
        emit(JSONObject().put("type", "error").put("message", "需要麦克风权限，先打字吧"))
        return false
      }
      if (!AsrModelStore.installed(activity)) {
        emit(JSONObject().put("type", "error").put("message", "还没装语音模型：先在悬浮球卡片底部点「点此下载语音模型」"))
        return false
      }
      main.post {
        val eng = engine ?: DictationEngine(activity).also { engine = it }
        val s = eng.start(listener(), autoStopSilenceMs = 0L)
        if (s < 0) {
          val msg = when (s) {
            -2 -> "还没装语音模型：先在悬浮球卡片底部点「点此下载语音模型」"
            -3 -> "需要麦克风权限，先打字吧"
            else -> "语音暂时用不了，先打字吧"
          }
          emit(JSONObject().put("type", "error").put("message", msg))
        } else {
          session = s
          active = true
        }
      }
      return true
    }

    @JavascriptInterface
    fun stop() {
      main.post { if (active) runCatching { engine?.stop() } }
    }

    @JavascriptInterface
    fun cancel() {
      main.post {
        if (active) runCatching { engine?.cancel() }
        active = false
        session = -1
      }
    }
  }
}