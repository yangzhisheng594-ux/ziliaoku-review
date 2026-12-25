package com.ziliaoku.app.phone

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

/**
 * window.ZlkPhone：P0 手机操控桥（读屏 / 点按 / 滑动 / 返回 / 打开 App / 列 App）。
 * 全部方法先过 trustedCaller()；无障碍服务没连上时统一返回 accessibility_disabled。
 * 无常驻界面入口：无障碍开关只在系统设置 → 无障碍 → 资料哭 手机操控 里由用户自己开。
 */
class PhoneA11yBridge(private val context: Context, private val trustedCaller: () -> Boolean) {

  private fun service(): ZlkAccessibilityService? = ZlkAccessibilityService.instance

  private fun untrusted(): String = JSONObject().put("ok", false).put("error", "untrusted").toString()

  private fun notEnabled(): String = JSONObject()
    .put("ok", false)
    .put("error", "accessibility_disabled")
    .put("message", "无障碍没开：去系统设置 → 无障碍 → 资料哭 手机操控 打开")
    .toString()

  /** 4.3.0 权限页用："1" = 无障碍服务已在系统设置里勾上；"0" = 未开启（不触发任何操作） */
  @JavascriptInterface
  fun isAccessibilityEnabled(): String {
    if (!trustedCaller()) return "0"
    return try {
      val expected = "${context.packageName}/${ZlkAccessibilityService::class.java.name}"
      val enabled = Settings.Secure.getString(context.contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: ""
      if (enabled.split(':').any { it.equals(expected, ignoreCase = true) || it.equals(ZlkAccessibilityService::class.java.name, ignoreCase = true) }) "1" else "0"
    } catch (_: Exception) {
      "0"
    }
  }

  /** 4.3.0 权限页「去开启」：打开系统无障碍设置页（只跳系统页，App 内不提供操控面板） */
  @JavascriptInterface
  fun openAccessibilitySettings() {
    if (!trustedCaller()) return
    Handler(Looper.getMainLooper()).post {
      try {
        context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      } catch (_: Exception) {
        android.widget.Toast.makeText(context, "请到系统设置 → 无障碍 → 资料哭 手机操控", android.widget.Toast.LENGTH_LONG).show()
      }
    }
  }

  @JavascriptInterface
  fun observe(): String {
    if (!trustedCaller()) return untrusted()
    val svc = service() ?: return notEnabled()
    return try {
      svc.snapshotJson()
    } catch (_: Exception) {
      JSONObject().put("ok", false).put("error", "observe_failed").toString()
    }
  }

  @JavascriptInterface
  fun tap(x: Double, y: Double): String {
    if (!trustedCaller()) return untrusted()
    val svc = service() ?: return notEnabled()
    return svc.tapJson(x.toFloat(), y.toFloat())
  }

  @JavascriptInterface
  fun swipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int): String {
    if (!trustedCaller()) return untrusted()
    val svc = service() ?: return notEnabled()
    return svc.swipeJson(x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(), durationMs)
  }

  @JavascriptInterface
  fun back(): String {
    if (!trustedCaller()) return untrusted()
    val svc = service() ?: return notEnabled()
    return svc.backJson()
  }

  @JavascriptInterface
  fun launchApp(pkg: String): String {
    if (!trustedCaller()) return untrusted()
    return try {
      val intent = context.packageManager.getLaunchIntentForPackage(pkg)
      if (intent == null) {
        JSONObject().put("ok", false).put("error", "app_not_found").put("package", pkg).toString()
      } else {
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        context.startActivity(intent)
        JSONObject().put("ok", true).put("package", pkg).toString()
      }
    } catch (e: Exception) {
      JSONObject().put("ok", false).put("error", "launch_failed").put("message", e.message ?: "").toString()
    }
  }

  @JavascriptInterface
  fun listApps(): String {
    if (!trustedCaller()) return untrusted()
    return try {
      val pm = context.packageManager
      val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      val entries = pm.queryIntentActivities(intent, 0)
        .map { it.activityInfo.applicationInfo }
        .distinctBy { it.packageName }
        .filter { it.packageName != context.packageName }
        .map { JSONObject().put("name", pm.getApplicationLabel(it).toString()).put("pkg", it.packageName) }
        .sortedBy { it.optString("name").lowercase() }
      JSONObject().put("ok", true).put("apps", JSONArray(entries)).toString()
    } catch (_: Exception) {
      JSONObject().put("ok", false).put("error", "list_failed").toString()
    }
  }
}