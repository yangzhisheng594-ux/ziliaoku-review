package com.ziliaoku.app.floating

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.util.Base64
import android.webkit.JavascriptInterface
import org.json.JSONObject
import java.io.File

/**
 * 前端 ZlkFloatBall 桥：权限申请、开关系统悬浮球、查询状态、取出「转回完整 Agent」的待办原话。
 * 所有方法先校验调用方是 App 自己的可信页面（MainActivity.trustedCaller）。
 */
class FloatingBallBridge(
  private val context: Context,
  private val trusted: () -> Boolean,
) {
  private val prefs = context.getSharedPreferences(FloatingBallService.PREFS, Context.MODE_PRIVATE)

  @JavascriptInterface
  fun canDraw(): Boolean {
    if (!trusted()) return false
    return runCatching { Settings.canDrawOverlays(context) }.getOrDefault(false)
  }

  @JavascriptInterface
  fun requestPermission() {
    if (!trusted()) return
    runCatching {
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:" + context.packageName),
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }
  }

  @JavascriptInterface
  fun start(style: String): Boolean {
    if (!trusted()) return false
    if (!canDraw()) return false
    val normalized = FloatingBallLogic.normalizeStyle(style)
    // 4.4.3：启动悬浮球 = 胶囊模式「一直显示」，和胶囊页/磁贴用同一个键
    prefs.edit().putString("style", normalized).putBoolean("enabled", true)
      .putString(FloatingBallService.KEY_CAPSULE_MODE, "always").apply()
    return runCatching {
      FloatingBallService.start(context, normalized)
      true
    }.getOrDefault(false)
  }

  @JavascriptInterface
  fun stop(): Boolean {
    if (!trusted()) return false
    return runCatching {
      prefs.edit().putBoolean("enabled", false)
        .putString(FloatingBallService.KEY_CAPSULE_MODE, "off").apply()
      FloatingBallService.stop(context)
      true
    }.getOrDefault(false)
  }

  @JavascriptInterface
  fun status(): String {
    if (!trusted()) return "{}"
    return runCatching {
      val obj = JSONObject()
      obj.put("running", FloatingBallService.isRunning())
      obj.put("style", FloatingBallLogic.normalizeStyle(prefs.getString("style", FloatingBallLogic.STYLE_MIKA)))
      obj.put("canDraw", Settings.canDrawOverlays(context))
      obj.toString()
    }.getOrDefault("{}")
  }

  @JavascriptInterface
  fun consumePendingQuery(): String {
    if (!trusted()) return ""
    val q = prefs.getString(FloatingBallService.KEY_PENDING_QUERY, "") ?: ""
    if (q.isNotBlank()) prefs.edit().remove(FloatingBallService.KEY_PENDING_QUERY).apply()
    return q
  }

  /** 4.1.7 人格页保存后同步过来：空字符串表示没有自定义人格 / 不覆盖温度。 */
  @JavascriptInterface
  fun setAgentPersona(layer: String, temperature: String) {
    if (!trusted()) return
    prefs.edit()
      .putString(FloatingBallService.KEY_PERSONA_LAYER, layer.take(8000))
      .putString(FloatingBallService.KEY_PERSONA_TEMPERATURE, temperature.take(8))
      .apply()
  }

  /**
   * 4.4.0：个人 Agent › 悬浮胶囊 设置同步到原生悬浮窗。
   * 静置不透明度 / 卡片大小 / 贴边隐藏 / 全屏隐藏 / 长按说话 / 固定四格入口 / 显示方式。
   */
  @JavascriptInterface
  fun setCapsuleConfig(json: String) {
    if (!trusted()) return
    runCatching {
      val o = JSONObject(json)
      val oldSize = prefs.getString(FloatingBallService.KEY_CAPSULE_CARD_SIZE, "normal")
      val size = o.optString("cardSize", "normal").let {
        if (it == "small" || it == "normal" || it == "large" || it == "xlarge") it else "normal"
      }
      val allowed = listOf("askScreen", "talk", "type", "favorites", "newChat", "teach", "openApp")
      val defaults = listOf("askScreen", "talk", "type", "favorites")
      val picked = mutableListOf<String>()
      val arr = o.optJSONArray("entries")
      if (arr != null) {
        for (i in 0 until arr.length()) {
          val id = arr.optString(i, "")
          if (id in allowed && id !in picked) picked.add(id)
          if (picked.size >= 4) break
        }
      }
      for (d in defaults) if (picked.size < 4 && d !in picked) picked.add(d)
      // 4.4.3：只有 off / always 两态，旧 tasks 或非法值一律归一成 always（和 mikaSettings.normalizeCapsuleMode 一致）
      val mode = if (o.optString("mode", "always") == "off") "off" else "always"
      val editor = prefs.edit()
        .putInt(FloatingBallService.KEY_CAPSULE_IDLE_OPACITY, o.optInt("idleOpacity", 40).coerceIn(10, 100))
        .putString(FloatingBallService.KEY_CAPSULE_CARD_SIZE, size)
        .putBoolean(FloatingBallService.KEY_CAPSULE_HIDE_AT_EDGE, o.optBoolean("hideAtEdge", true))
        .putBoolean(FloatingBallService.KEY_CAPSULE_HIDE_FULLSCREEN, o.optBoolean("hideFullscreen", false))
        .putBoolean(FloatingBallService.KEY_CAPSULE_HOLD_TO_TALK, o.optBoolean("holdToTalk", true))
        .putString(FloatingBallService.KEY_CAPSULE_ENTRIES, picked.take(4).joinToString(","))
        .putString(FloatingBallService.KEY_CAPSULE_MODE, mode)
        .putBoolean("enabled", mode != "off")
      // 卡片大小换档后丢掉上次拖出来的旧尺寸，下次展开按新档位算大小
      if (oldSize != size) editor.remove("panel_w").remove("panel_h").remove("panel_size_schema")
      editor.apply()
      FloatingBallService.onCapsuleConfigChanged()
    }
  }

  @JavascriptInterface
  fun getCapsuleMode(): String {
    if (!trusted()) return ""
    return FloatingBallService.capsuleMode(prefs)
  }

  /** 4.4.3：快捷设置磁贴真正启用/停用原生 CapsuleTileService 组件；成功返回 true。 */
  @JavascriptInterface
  fun setTileEnabled(on: Boolean): Boolean {
    if (!trusted()) return false
    return runCatching {
      val component = ComponentName(context, CapsuleTileService::class.java)
      val state = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DISABLED
      context.packageManager.setComponentEnabledSetting(component, state, PackageManager.DONT_KILL_APP)
      true
    }.getOrDefault(false)
  }

  @JavascriptInterface
  fun isTileEnabled(): Boolean {
    if (!trusted()) return false
    return runCatching {
      val state = context.packageManager.getComponentEnabledSetting(ComponentName(context, CapsuleTileService::class.java))
      state != PackageManager.COMPONENT_ENABLED_STATE_DISABLED
    }.getOrDefault(false)
  }

  /** 4.4.3：外观页自定义 Logo 同步给原生悬浮球；空串 = 删除自定义图，恢复默认沙僧头像。 */
  @JavascriptInterface
  fun setCustomAvatar(dataUrl: String): Boolean {
    if (!trusted()) return false
    return runCatching {
      val file = File(context.filesDir, FloatingBallService.AVATAR_FILE)
      val raw = dataUrl.trim()
      if (raw.isEmpty()) {
        if (file.exists()) file.delete()
        FloatingBallService.onAvatarChanged()
        return true
      }
      val marker = ";base64,"
      val idx = raw.indexOf(marker)
      if (!raw.startsWith("data:image/") || idx < 0) return false
      val bytes = Base64.decode(raw.substring(idx + marker.length), Base64.DEFAULT)
      if (bytes.isEmpty() || bytes.size > 3 * 1024 * 1024) return false
      file.outputStream().use { it.write(bytes) }
      FloatingBallService.onAvatarChanged()
      true
    }.getOrDefault(false)
  }

  @JavascriptInterface
  fun getChatHistory(): String {
    if (!trusted()) return "[]"
    return prefs.getString(FloatingBallService.KEY_CHAT_HISTORY, "[]") ?: "[]"
  }

  @JavascriptInterface
  fun saveChatHistory(json: String) {
    if (!trusted()) return
    val safe = json.take(200_000)
    prefs.edit().putString(FloatingBallService.KEY_CHAT_HISTORY, safe).apply()
  }
}