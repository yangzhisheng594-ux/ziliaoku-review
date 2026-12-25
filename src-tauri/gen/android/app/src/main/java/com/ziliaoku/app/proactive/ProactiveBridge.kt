package com.ziliaoku.app.proactive

import android.app.Activity
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import com.ziliaoku.app.MainActivity
import org.json.JSONObject
import java.util.Calendar

/**
 * 4.0 后台主动提醒：不依赖 WebView 存活。
 * 前端把设置和真实数据算出的候选提醒（JSON）推给 configure(json)，原生存 SharedPreferences，
 * 并用 AlarmManager.setAndAllowWhileIdle（非精确闹钟，无需 SCHEDULE_EXACT_ALARM 权限）每 15 分钟唤醒一次，
 * 进程被系统杀掉后只要闹钟到点（或手机重启收到 BOOT_COMPLETED）就由 BroadcastReceiver 直接弹系统通知。
 */
class ProactiveBridge(private val activity: Activity, private val trustedCaller: () -> Boolean) {
  @JavascriptInterface
  fun configure(json: String): Boolean {
    if (!trustedCaller()) return false
    return ProactiveAlarms.saveConfig(activity.applicationContext, json)
  }

  @JavascriptInterface
  fun status(): String = ProactiveAlarms.statusJson(activity.applicationContext).toString()

  /** 手动立即按当前规则检查一次（仍受开关/免打扰/预算/冷却约束，返回本次发出的条数）。 */
  @JavascriptInterface
  fun runOnce(): Int {
    if (!trustedCaller()) return 0
    val n = ProactiveAlarms.runTick(activity.applicationContext)
    ProactiveAlarms.scheduleNext(activity.applicationContext)
    return n
  }
}

class ProactiveAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == ProactiveAlarms.ACTION_TICK || intent.action == Intent.ACTION_BOOT_COMPLETED) {
      runCatching { ProactiveAlarms.runTick(context.applicationContext) }
      ProactiveAlarms.scheduleNext(context.applicationContext)
    }
  }
}

object ProactiveAlarms {
  const val ACTION_TICK = "com.ziliaoku.app.PROACTIVE_TICK"
  private const val PREFS = "zlk_proactive_bg_v1"
  private const val KEY_CONFIG = "config_json"
  private const val KEY_HISTORY = "history_json"
  private const val KEY_DAY = "day_key"
  private const val KEY_DAY_COUNT = "day_count"
  private const val KEY_LAST_TICK = "last_tick_at"
  private const val KEY_LAST_RESULT = "last_tick_result"
  private const val ALARM_REQ_CODE = 3201
  private const val TICK_INTERVAL_MS = 15 * 60_000L
  private const val CHANNEL_ID = "zlk_proactive_bg"

  private fun alarmPendingIntent(context: Context, create: Boolean): PendingIntent? {
    val intent = Intent(context, ProactiveAlarmReceiver::class.java).setAction(ACTION_TICK)
    val flags = (if (create) PendingIntent.FLAG_UPDATE_CURRENT else PendingIntent.FLAG_NO_CREATE) or PendingIntent.FLAG_IMMUTABLE
    return PendingIntent.getBroadcast(context, ALARM_REQ_CODE, intent, flags)
  }

  private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun saveConfig(context: Context, json: String): Boolean {
    if (json.isBlank() || json.length > 256 * 1024) return false
    return try {
      val root = JSONObject(json)
      val candidates = root.optJSONArray("candidates")
      if (candidates != null && candidates.length() > 80) return false
      val ok = prefs(context).edit().putString(KEY_CONFIG, json).commit()
      if (ok) scheduleNext(context)
      ok
    } catch (_: Exception) { false }
  }

  fun isEnabled(context: Context): Boolean = try {
    val raw = prefs(context).getString(KEY_CONFIG, null) ?: return false
    JSONObject(raw).optBoolean("enabled", false)
  } catch (_: Exception) { false }

  fun scheduleNext(context: Context) {
    val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = alarmPendingIntent(context, true) ?: return
    if (isEnabled(context)) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, System.currentTimeMillis() + TICK_INTERVAL_MS, pi)
    } else {
      am.cancel(pi)
      alarmPendingIntent(context, false)?.cancel()
    }
  }

  fun statusJson(context: Context): JSONObject {
    val raw = prefs(context).getString(KEY_CONFIG, null)
    var candidates = 0
    if (!raw.isNullOrBlank()) runCatching { candidates = JSONObject(raw).optJSONArray("candidates")?.length() ?: 0 }
    val active = runCatching { alarmPendingIntent(context, false) != null }.getOrDefault(false)
    return JSONObject()
      .put("supported", true)
      .put("enabled", isEnabled(context))
      .put("candidateCount", candidates)
      .put("alarmActive", active)
      .put("dayCount", prefs(context).getInt(KEY_DAY_COUNT, 0))
      .put("lastTickAt", prefs(context).getLong(KEY_LAST_TICK, 0L))
      .put("lastResult", prefs(context).getString(KEY_LAST_RESULT, "") ?: "")
  }

  private fun markTick(context: Context, result: String, nowMs: Long) {
    prefs(context).edit().putLong(KEY_LAST_TICK, nowMs).putString(KEY_LAST_RESULT, result).apply()
  }

  private fun dayAndMinute(nowMs: Long): Pair<String, Int> {
    val cal = Calendar.getInstance().apply { timeInMillis = nowMs }
    val y = cal.get(Calendar.YEAR)
    val m = cal.get(Calendar.MONTH) + 1
    val d = cal.get(Calendar.DAY_OF_MONTH)
    val key = String.format("%04d-%02d-%02d", y, m, d)
    val minute = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    return Pair(key, minute)
  }

  fun runTick(context: Context): Int {
    val p = prefs(context)
    val raw = p.getString(KEY_CONFIG, null)
    val nowMs = System.currentTimeMillis()
    if (raw == null) { markTick(context, "尚未同步过配置", nowMs); return 0 }
    val (todayKey, minuteOfDay) = dayAndMinute(nowMs)
    val config = try {
      val root = JSONObject(raw)
      ProactiveGateConfig(
        enabled = root.optBoolean("enabled", false),
        quietStartMin = ProactiveLogic.hmToMinutes(root.optString("quietStart", "22:30"), 22 * 60 + 30),
        quietEndMin = ProactiveLogic.hmToMinutes(root.optString("quietEnd", "07:30"), 7 * 60 + 30),
        dailyBudget = root.optInt("dailyBudget", 5).coerceIn(1, 50),
        cooldownMs = (root.optLong("cooldownMinutes", 240L).coerceIn(5, 1440L)) * ProactiveLogic.MINUTE_MS,
      )
    } catch (_: Exception) { markTick(context, "配置解析失败", nowMs); return 0 }
    if (!config.enabled) { markTick(context, "总开关未开启，后台检查暂停", nowMs); return 0 }

    val root = try { JSONObject(raw) } catch (_: Exception) { markTick(context, "配置解析失败", nowMs); return 0 }
    val arr = root.optJSONArray("candidates")
    val candidates = mutableListOf<NativeCandidate>()
    if (arr != null) {
      for (i in 0 until arr.length()) {
        val row = arr.optJSONObject(i) ?: continue
        val id = row.optString("id", "").trim()
        val title = row.optString("title", "").trim()
        if (id.isEmpty() || title.isEmpty()) continue
        val fireAt = row.optLong("fireAtMs", 0L)
        if (fireAt <= 0) continue
        val page = row.optString("page", "agent").ifBlank { "agent" }
        candidates.add(NativeCandidate(id, title, row.optString("body", "").take(800), fireAt, page, row.optBoolean("onceOnly", false)))
      }
    }

    // 通知权限没开时不消费候选与预算，免得用户开了权限发现「早就提醒过了」
    if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) {
      markTick(context, "未授予系统通知权限：本次未弹也不耗预算", nowMs)
      return 0
    }

    val dayCount = if (p.getString(KEY_DAY, "") == todayKey) p.getInt(KEY_DAY_COUNT, 0) else 0
    val history = mutableMapOf<String, Long>()
    p.getString(KEY_HISTORY, null)?.let { hRaw ->
      runCatching {
        val obj = JSONObject(hRaw)
        val keys = obj.keys()
        while (keys.hasNext()) {
          val k = keys.next()
          history[k] = obj.optLong(k, 0L)
        }
      }
    }

    val due = ProactiveLogic.pickDue(nowMs, minuteOfDay, candidates, config, history, dayCount, maxPerBatch = 2)
    if (due.isEmpty()) {
      if (dayCount != p.getInt(KEY_DAY_COUNT, 0)) p.edit().putString(KEY_DAY, todayKey).putInt(KEY_DAY_COUNT, 0).apply()
      markTick(context, "后台心跳正常：当前无到点候选（免打扰/冷却中或未触发）", nowMs)
      return 0
    }

    val mgr = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      mgr.createNotificationChannel(NotificationChannel(CHANNEL_ID, "个人 Agent 主动提醒", NotificationManager.IMPORTANCE_DEFAULT))
    }

    var sentCount = 0
    due.forEach { c ->
      val stableId = ProactiveLogic.notificationIdFor(c.id)
      val openIntent = Intent(context, MainActivity::class.java).apply {
        putExtra("zlkOpenPage", c.page.take(32))
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        data = Uri.parse("ziliaoku://proactive/${Uri.encode(c.id)}")
      }
      val pi = PendingIntent.getActivity(
        context, stableId, openIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val n = NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle(c.title.take(40))
        .setContentText(c.body.lineSequence().firstOrNull()?.take(80) ?: c.title.take(80))
        .setStyle(NotificationCompat.BigTextStyle().bigText(c.body.take(600)))
        .setAutoCancel(true)
        .setContentIntent(pi)
        .build()
      runCatching { mgr.notify(stableId, n); sentCount += 1; history[c.id] = nowMs }
    }

    val nextHistory = JSONObject()
    ProactiveLogic.pruneHistory(history, nowMs).forEach { (k, v) -> nextHistory.put(k, v) }
    p.edit()
      .putString(KEY_DAY, todayKey)
      .putInt(KEY_DAY_COUNT, dayCount + sentCount) // 成功发出才计入日预算
      .putString(KEY_HISTORY, nextHistory.toString())
      .apply()
    markTick(context, if (sentCount > 0) "已弹出 $sentCount 条系统提醒" else "通知发送未成功（检查系统通知权限）", nowMs)
    return sentCount
  }
}
