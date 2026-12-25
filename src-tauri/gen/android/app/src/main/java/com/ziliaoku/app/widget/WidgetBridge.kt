package com.ziliaoku.app.widget

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.webkit.JavascriptInterface
import androidx.core.app.NotificationCompat
import com.ziliaoku.app.MainActivity

/**
 * 前端 ZlkWidget 桥：所有接口先过 trustedCaller()（仅允许资料哭自身页面调用）。
 * - update(json)：写入快照并立即刷新所有已放到桌面的小组件
 * - canPin() / pin(kind)：一键请求系统固定小组件到桌面（API 26+）
 * - notify(title, body)：发送本地通知（点击打开 Agent 页），供 4.0 主动提醒调用
 */
class WidgetBridge(private val activity: Activity, private val trustedCaller: () -> Boolean) {
  @JavascriptInterface
  fun update(json: String): Boolean {
    if (!trustedCaller()) return false
    if (!WidgetStore.save(activity, json)) return false
    runCatching { WidgetUpdater.updateAll(activity) }
    return true
  }

  @JavascriptInterface
  fun canPin(): Boolean {
    if (!trustedCaller()) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return try {
      val mgr = activity.getSystemService(Context.APPWIDGET_SERVICE) as AppWidgetManager
      mgr.isRequestPinAppWidgetSupported
    } catch (_: Exception) { false }
  }

  @JavascriptInterface
  fun pin(kind: String): Boolean {
    if (!trustedCaller()) return false
    if (!WidgetLogic.isAllowedWidgetKind(kind)) return false
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
    return try {
      val mgr = activity.getSystemService(Context.APPWIDGET_SERVICE) as AppWidgetManager
      mgr.requestPinAppWidget(ComponentName(activity, WidgetUpdater.providerClassFor(kind)), null, null)
    } catch (_: Exception) { false }
  }

  @JavascriptInterface
  fun notify(title: String, body: String): Boolean {
    if (!trustedCaller()) return false
    return try {
      val mgr = activity.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      val channelId = "zlk_agent_notice"
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        mgr.createNotificationChannel(NotificationChannel(channelId, "个人 Agent 提醒", NotificationManager.IMPORTANCE_DEFAULT))
      }
      val intent = Intent(activity, MainActivity::class.java).apply {
        putExtra("zlkOpenPage", "agent")
        flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
      val pi = PendingIntent.getActivity(
        activity, 2109, intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
      val notification = NotificationCompat.Builder(activity, channelId)
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle(WidgetLogic.cleanLine(title, 40))
        .setContentText(WidgetLogic.cleanLine(body, 80))
        .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(500)))
        .setAutoCancel(true)
        .setContentIntent(pi)
        .build()
      mgr.notify((System.currentTimeMillis() % 100000).toInt() + 30000, notification)
      true
    } catch (_: Throwable) { false }
  }
}
