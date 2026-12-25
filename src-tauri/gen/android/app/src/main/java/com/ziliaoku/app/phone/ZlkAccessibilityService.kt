package com.ziliaoku.app.phone

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Bitmap
import android.graphics.Path
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import com.ziliaoku.app.floating.FloatingBallService
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * P0 手机操控：无障碍读屏（控件树）+ 手势（点按 / 滑动 / 返回）。
 * 不做虚拟屏、OCR、拟人节奏（后续 P1/P2）。
 * 只被 PhoneA11yBridge（window.ZlkPhone）调用；没有常驻监听，按需快照。
 */
class ZlkAccessibilityService : AccessibilityService() {

  @Volatile private var lastPackage: String? = null
  private val main = Handler(Looper.getMainLooper())

  override fun onServiceConnected() {
    super.onServiceConnected()
    instance = this
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  override fun onInterrupt() {}

  @Volatile private var lastFullscreen: Boolean? = null

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    val pkg = event?.packageName?.toString()
    if (!pkg.isNullOrEmpty()) lastPackage = pkg
    // 4.4.3：只判断当前活动应用窗口是否铺满整屏（给悬浮胶囊「全屏时隐藏」用），不读也不保存窗口内容
    try {
      val type = event?.eventType
      if (type == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED || type == AccessibilityEvent.TYPE_WINDOWS_CHANGED) detectFullscreen()
    } catch (_: Throwable) { /* 检测失败不影响读屏/手势 */ }
  }

  private fun detectFullscreen() {
    val list = windows ?: return
    val dm = resources.displayMetrics
    val sw = dm.widthPixels
    val sh = dm.heightPixels
    var full = false
    for (win in list) {
      if (!win.isActive) continue
      val rootNode = win.root ?: continue
      val wp = rootNode.packageName?.toString() ?: ""
      // 资料哭自己的窗口（悬浮卡片 / 主界面）不算全屏
      if (wp == packageName) break
      val r = Rect()
      rootNode.getBoundsInScreen(r)
      // 活动应用窗口铺满整屏（含状态栏/挖孔区域）才视为全屏：视频、游戏、全屏网页；分屏/小窗不算
      if (win.type == AccessibilityWindowInfo.TYPE_APPLICATION && r.left <= 0 && r.top <= 0 && r.right >= sw && r.bottom >= sh) full = true
      break
    }
    if (lastFullscreen != full) {
      lastFullscreen = full
      FloatingBallService.setSystemFullscreen(full)
    }
  }

  /** 当前屏快照 → JSON。ok=false 时 error 为 no_window / accessibility_disabled。 */
  fun snapshotJson(): String {
    val out = JSONObject()
    val root = rootInActiveWindow ?: windows?.firstOrNull { it.isActive }?.root
    if (root == null) {
      return out.put("ok", false).put("error", "no_window").put("message", "当前没有可读的窗口").toString()
    }
    val pkg = root.packageName?.toString() ?: lastPackage ?: ""
    val elements = JSONArray()
    val visited = intArrayOf(0)
    collect(root, elements, visited)
    val dm = resources.displayMetrics
    out.put("ok", true)
    out.put("pkg", pkg)
    out.put("app", appLabel(pkg))
    out.put("w", dm.widthPixels)
    out.put("h", dm.heightPixels)
    out.put("count", elements.length())
    out.put("truncated", elements.length() >= MAX_ELEMENTS)
    out.put("elements", elements)
    return out.toString()
  }

  /**
   * 4.4.4：真截屏（Android 11+ 无障碍 takeScreenshot，需要在 XML 里声明 canTakeScreenshot）。
   * 成功回调整屏 Bitmap（已转 ARGB_8888，硬件缓冲已释放）；不支持 / 受保护页面 / 出错回调 null。
   */
  fun takeScreenShot(callback: (Bitmap?) -> Unit) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) { callback(null); return }
    try {
      takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : AccessibilityService.TakeScreenshotCallback {
        override fun onSuccess(screenshot: AccessibilityService.ScreenshotResult) {
          var bmp: Bitmap? = null
          try {
            val hb = screenshot.hardwareBuffer
            bmp = Bitmap.wrapHardwareBuffer(hb, screenshot.colorSpace)?.copy(Bitmap.Config.ARGB_8888, false)
            hb.close()
          } catch (_: Throwable) { bmp = null }
          callback(bmp)
        }

        override fun onFailure(errorCode: Int) { callback(null) }
      })
    } catch (_: Throwable) { callback(null) }
  }

  fun tapJson(x: Float, y: Float): String = dispatchGestureOnMain { path ->
    path.moveTo(x, y)
    GestureDescription.Builder()
      .addStroke(GestureDescription.StrokeDescription(path, 0, TAP_MS))
      .build()
  }

  fun swipeJson(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Int): String {
    val dur = durationMs.coerceIn(100, 3000).toLong()
    return dispatchGestureOnMain { path ->
      path.moveTo(x1, y1)
      path.lineTo(x2, y2)
      GestureDescription.Builder()
        .addStroke(GestureDescription.StrokeDescription(path, 0, dur))
        .build()
    }
  }

  fun backJson(): String = try {
    JSONObject().put("ok", performGlobalAction(GLOBAL_ACTION_BACK)).toString()
  } catch (_: Exception) {
    JSONObject().put("ok", false).put("error", "back_failed").toString()
  }

  private fun collect(node: AccessibilityNodeInfo?, out: JSONArray, visited: IntArray) {
    if (node == null || visited[0] > MAX_VISITED || out.length() >= MAX_ELEMENTS) return
    visited[0] += 1
    val text = node.text?.toString()?.trim().orEmpty()
    val desc = node.contentDescription?.toString()?.trim().orEmpty()
    val clickable = node.isClickable
    val editable = node.isEditable
    val scrollable = node.isScrollable
    if ((text.isNotEmpty() || desc.isNotEmpty() || clickable || editable || scrollable) && node.isVisibleToUser) {
      val r = Rect()
      node.getBoundsInScreen(r)
      if (r.width() > 0 && r.height() > 0) {
        val o = JSONObject()
        o.put("i", out.length() + 1)
        if (text.isNotEmpty()) o.put("text", text.take(200))
        if (desc.isNotEmpty()) o.put("desc", desc.take(200))
        val cls = node.className?.toString()?.substringAfterLast('.') ?: ""
        if (cls.isNotEmpty()) o.put("cls", cls)
        o.put("b", JSONArray().put(r.left).put(r.top).put(r.right).put(r.bottom))
        if (clickable) o.put("click", true)
        if (editable) o.put("edit", true)
        if (scrollable) o.put("scroll", true)
        out.put(o)
      }
    }
    for (i in 0 until node.childCount) {
      if (out.length() >= MAX_ELEMENTS) return
      collect(node.getChild(i), out, visited)
    }
  }

  private fun appLabel(pkg: String): String = try {
    val pm = packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  } catch (_: Exception) {
    pkg
  }

  /** 手势必须在主线程下发；等系统回完成/取消，最多等 [GESTURE_WAIT_MS]。 */
  private fun dispatchGestureOnMain(build: (Path) -> GestureDescription?): String {
    val latch = CountDownLatch(1)
    val accepted = AtomicBoolean(false)
    main.post {
      try {
        val g = build(Path())
        if (g != null) {
          accepted.set(dispatchGesture(g, object : GestureResultCallback() {
            override fun onCompleted(gestureDescription: GestureDescription?) { latch.countDown() }
            override fun onCancelled(gestureDescription: GestureDescription?) { latch.countDown() }
          }, null))
        }
        if (!accepted.get()) latch.countDown()
      } catch (_: Exception) {
        latch.countDown()
      }
    }
    val done = try { latch.await(GESTURE_WAIT_MS, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { false }
    return JSONObject().put("ok", accepted.get()).put("done", done).toString()
  }

  companion object {
    private const val MAX_ELEMENTS = 80
    private const val MAX_VISITED = 2500
    private const val TAP_MS = 60L
    private const val GESTURE_WAIT_MS = 1500L

    @Volatile var instance: ZlkAccessibilityService? = null
      private set
  }
}