package com.ziliaoku.app.widget

import android.content.Context
import org.json.JSONObject

/**
 * 小组件快照持久化：SharedPreferences 存前端传来的 JSON 字符串，
 * 读取时逐卡解析并过 WidgetLogic 归一化；JSON 损坏兜底回默认文案，绝不闪退。
 */
object WidgetStore {
  private const val PREFS = "zlk_widget_snapshots_v1"
  private const val KEY_JSON = "snapshot_json"
  private const val KEY_SAVED_AT = "saved_at_ms"

  fun save(context: Context, json: String): Boolean {
    if (json.isBlank() || json.length > 64 * 1024) return false
    return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_JSON, json).putLong(KEY_SAVED_AT, System.currentTimeMillis()).commit()
  }

  fun lastSavedAt(context: Context): Long =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(KEY_SAVED_AT, 0L)

  private fun defaults(kind: String): WidgetCard {
    val title = when (kind) {
      "deadline" -> "截止雷达"
      "courses" -> "今日课表"
      "todo" -> "待办清单"
      "review" -> "今日复习"
      "agent" -> "Agent 提醒"
      "next_course" -> "下一节课"
      "tomorrow_courses" -> "明日课表"
      "week_progress" -> "本周进度"
      "continue_read" -> "继续阅读"
      "library_stats" -> "资料统计"
      "recent_notes" -> "最近笔记"
      "quick_record" -> "一键录音"
      "exam_countdown" -> "考试倒计时"
      else -> "Agent 提醒"
    }
    return WidgetCard(title, listOf("打开资料哭同步最新数据"), "点击查看详情 ›")
  }

  fun loadCard(context: Context, kind: String): WidgetCard {
    val fallback = defaults(kind)
    return try {
      val raw = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_JSON, null) ?: return fallback
      val root = JSONObject(raw)
      val node = root.optJSONObject(kind) ?: return fallback
      val linesArr = node.optJSONArray("lines")
      val rawLines = mutableListOf<String>()
      if (linesArr != null) for (i in 0 until linesArr.length()) rawLines.add(linesArr.optString(i, ""))
      WidgetCard(
        title = WidgetLogic.cleanLine(node.optString("title", fallback.title), 24).ifEmpty { fallback.title },
        lines = WidgetLogic.normalizeLines(rawLines),
        footer = WidgetLogic.cleanLine(node.optString("footer", fallback.footer), 32),
        targetDocId = WidgetLogic.cleanLine(node.optString("targetDocId", ""), 80),
      )
    } catch (_: Exception) {
      fallback
    }
  }
}
