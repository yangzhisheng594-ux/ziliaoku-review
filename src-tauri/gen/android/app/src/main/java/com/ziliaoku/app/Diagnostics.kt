package com.ziliaoku.app

import android.app.Activity
import android.app.ApplicationExitInfo
import android.os.Build
import android.util.Log
import android.webkit.JavascriptInterface
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import android.content.Context
import org.json.JSONObject

/**
 * 诊断日志：把「闪退 / 无响应 / 异常退出」这三类系统级证据留在手机本地，用户自己能看、能导出。
 *
 * 为什么不用 logcat：
 *   Android 4.1 起 READ_LOGS 只给系统应用，普通 App 执行 `logcat` 拿不到别的进程日志。
 *   但排障真正要的三件事各自有正规入口：
 *     1. 闪退堆栈 —— 自己进程的 UncaughtExceptionHandler，能拿到完整 stacktrace。
 *     2. 被系统杀掉 / ANR / 低内存 —— Android 11+ 的 ApplicationExitInfo，无需权限。
 *     3. JS 报错 —— WebView 里 window.onerror 就够，JS 侧自己记。
 *
 * 全部只写 filesDir，不出手机；用户点「导出」才走系统分享。
 * 崩溃报警：同一次崩溃额外写一份 pending-crash.json，下次启动由前端取走上报并确认删除。
 */
class Diagnostics(private val activity: Activity) {

  companion object {
    private const val CRASH_FILE = "last-crash.txt"
    private const val PENDING_CRASH_FILE = "pending-crash.json"
    private const val PREFS = "ziliaoku-diag"
    private const val LAST_EXIT_SEEN = "lastExitSeen"
    private const val TAG = "ZiliaokuDiag"

    @Volatile private var installed = false

    private fun versionName(context: Context): String = try {
      context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "未知"
    } catch (_: Throwable) { "未知" }

    /** 崩溃报警的公共技术字段：版本、机型、系统，不带任何用户资料。 */
    private fun basePayload(context: Context): JSONObject = JSONObject()
      .put("kind", "native-android")
      .put("time", System.currentTimeMillis())
      .put("version", versionName(context))
      .put("device", "${Build.MANUFACTURER} ${Build.MODEL}")
      .put("os", "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")

    /** 在 Application/Activity 最早的位置装一次；重复调用无副作用。 */
    fun install(context: Context) {
      if (installed) return
      installed = true
      // 首次安装这套机制时把游标设在当前时间，不去翻以前留下的老账
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      if (prefs.getLong(LAST_EXIT_SEEN, 0L) == 0L) prefs.edit().putLong(LAST_EXIT_SEEN, System.currentTimeMillis()).apply()
      val previous = Thread.getDefaultUncaughtExceptionHandler()
      Thread.setDefaultUncaughtExceptionHandler { thread, error ->
        try {
          val stamp = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.CHINA).format(Date())
          val stack = Log.getStackTraceString(error)
          val body = buildString {
            append("时间：").append(stamp).append('\n')
            append("线程：").append(thread.name).append('\n')
            append(stack)
          }
          File(context.filesDir, CRASH_FILE).writeText(body)
          val payload = basePayload(context)
            .put("thread", thread.name)
            .put("message", error.message ?: error.javaClass.name)
            .put("stack", stack.take(4000))
          File(context.filesDir, PENDING_CRASH_FILE).writeText(payload.toString())
        } catch (ignored: Throwable) {
          // 记录失败不能影响崩溃本身的处理
        }
        previous?.uncaughtException(thread, error)
      }
    }

    private fun reasonName(code: Int): String = when (code) {
      ApplicationExitInfo.REASON_EXIT_SELF -> "主动退出"
      ApplicationExitInfo.REASON_SIGNALED -> "被信号杀死"
      ApplicationExitInfo.REASON_LOW_MEMORY -> "内存不足被系统杀"
      ApplicationExitInfo.REASON_CRASH -> "崩溃"
      ApplicationExitInfo.REASON_CRASH_NATIVE -> "原生崩溃"
      ApplicationExitInfo.REASON_ANR -> "无响应（ANR）"
      ApplicationExitInfo.REASON_INITIALIZATION_FAILURE -> "启动失败"
      ApplicationExitInfo.REASON_USER_REQUESTED -> "用户手动结束"
      ApplicationExitInfo.REASON_OTHER -> "其他"
      else -> "原因码 $code"
    }
  }

  private fun exitHistory(limit: Int = 6): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "（安卓 10 及以下拿不到系统退出记录）"
    return try {
      val manager = activity.getSystemService(Context.ACTIVITY_SERVICE) as android.app.ActivityManager
      val list = manager.getHistoricalProcessExitReasons(activity.packageName, 0, limit)
      if (list.isEmpty()) return "（没有异常退出记录）"
      val format = SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)
      list.joinToString("\n") { info ->
        val whenText = format.format(Date(info.timestamp))
        val reason = reasonName(info.reason)
        // 系统 description 常带 "[UNKNOWN]"/"[ISOLATED NOT NEEDED]" 这种内部标记，去掉再看
        val desc = info.description
          ?.replace(Regex("^\\[[^\\]]*\\]\\s*"), "")
          ?.take(80)
          ?.replace('\n', ' ')
          .orEmpty()
        "· $whenText  $reason${if (desc.isNotEmpty()) "（$desc）" else ""}"
      }
    } catch (error: Throwable) {
      "（读取失败：${error.message ?: error.javaClass.simpleName}）"
    }
  }

  private fun lastCrash(): String = try {
    val file = File(activity.filesDir, CRASH_FILE)
    if (!file.isFile) "（本机还没记录到闪退）"
    else file.readText().take(6000)
  } catch (error: Throwable) {
    "（读取失败：${error.message}）"
  }

  private fun memory(): String {
    val runtime = Runtime.getRuntime()
    val max = runtime.maxMemory() / (1024 * 1024)
    val used = (runtime.totalMemory() - runtime.freeMemory()) / (1024 * 1024)
    return "已用 ${used}MB / 上限 ${max}MB"
  }

  /** 一次性拼好给前端显示，纯文本，前端不用解析。 */
  fun buildReport(): String {
    val packageInfo = try {
      activity.packageManager.getPackageInfo(activity.packageName, 0)
    } catch (error: Throwable) {
      null
    }
    val versionName = packageInfo?.versionName ?: "未知"
    val versionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      packageInfo?.longVersionCode?.toString() ?: "未知"
    } else {
      @Suppress("DEPRECATION") packageInfo?.versionCode?.toString() ?: "未知"
    }
    return buildString {
      appendLine("【应用】资料哭 $versionName（code $versionCode）")
      appendLine("【系统】Android ${Build.VERSION.RELEASE}（API ${Build.VERSION.SDK_INT}）")
      appendLine("【机型】${Build.MANUFACTURER} ${Build.MODEL} / ${Build.SUPPORTED_ABIS.firstOrNull() ?: "?"}")
      appendLine("【内存】${memory()}")
      appendLine()
      appendLine("【最近一次闪退】")
      appendLine(lastCrash())
      appendLine()
      appendLine("【系统记录的异常退出】")
      appendLine(exitHistory())
    }
  }

  inner class Bridge {
    @JavascriptInterface fun report(): String = try {
      buildReport()
    } catch (error: Throwable) {
      "诊断信息生成失败：${error.message ?: error.javaClass.simpleName}"
    }

    /** 清掉闪退记录，别让一次老问题永远挂在新版本头上。 */
    @JavascriptInterface fun clear(): Boolean = try {
      File(activity.filesDir, CRASH_FILE).delete()
      File(activity.filesDir, PENDING_CRASH_FILE).delete()
      true
    } catch (error: Throwable) {
      false
    }

    /**
     * 崩溃报警用：取一条还没上报的崩溃（Java 未捕获异常优先；否则看系统退出记录里的
     * 崩溃 / 原生崩溃 / ANR）。没有就返回空字符串。前端上报成功后再调 ackCrash()。
     */
    @JavascriptInterface fun pendingCrash(): String = try {
      val pending = File(activity.filesDir, PENDING_CRASH_FILE)
      val result = if (pending.isFile && pending.length() > 0) {
        pending.readText()
      } else {
        detectExitCrash()
      }
      Log.d(TAG, "pendingCrash -> ${result.length} chars")
      result
    } catch (error: Throwable) {
      Log.w(TAG, "pendingCrash failed: ${error.javaClass.simpleName} ${error.message}")
      ""
    }

    @JavascriptInterface fun ackCrash(): Boolean = try {
      // 同步推进退出记录游标：同一次 Java 闪退既会写 pending-crash.json，也会进系统退出记录，
      // 不推进的话下一次启动会把同一场崩溃再报一遍。
      activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(LAST_EXIT_SEEN, System.currentTimeMillis()).apply()
      File(activity.filesDir, PENDING_CRASH_FILE).delete()
      Log.d(TAG, "ackCrash ok")
      true
    } catch (error: Throwable) {
      false
    }

    private fun detectExitCrash(): String {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return ""
      val prefs = activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val seen = prefs.getLong(LAST_EXIT_SEEN, 0L)
      val manager = activity.getSystemService(Context.ACTIVITY_SERVICE) as? android.app.ActivityManager ?: return ""
      val list = try { manager.getHistoricalProcessExitReasons(activity.packageName, 0, 5) } catch (_: Throwable) { emptyList() }
      Log.d(TAG, "exit list " + list.joinToString(",") { "${it.reason}@${it.timestamp}" } + " seen=$seen")
      val crashReasons = setOf(
        ApplicationExitInfo.REASON_CRASH,
        ApplicationExitInfo.REASON_CRASH_NATIVE,
        ApplicationExitInfo.REASON_ANR,
        ApplicationExitInfo.REASON_INITIALIZATION_FAILURE,
      )
      val latest = list.filter { it.reason in crashReasons && it.timestamp > seen }.maxByOrNull { it.timestamp } ?: return ""
      prefs.edit().putLong(LAST_EXIT_SEEN, latest.timestamp).apply()
      val desc = latest.description?.replace(Regex("^\\[[^\\]]*\\]\\s*"), "")?.take(200).orEmpty()
      val payload = basePayload(activity)
        .put("kind", "native-exit")
        .put("time", latest.timestamp)
        .put("message", "异常退出：${reasonName(latest.reason)}${if (desc.isNotBlank()) "（$desc）" else ""}")
        .put("stack", "reason=${latest.reason} status=${latest.status} importance=${latest.importance}")
      val text = payload.toString()
      File(activity.filesDir, PENDING_CRASH_FILE).writeText(text)
      return text
    }
  }
}
