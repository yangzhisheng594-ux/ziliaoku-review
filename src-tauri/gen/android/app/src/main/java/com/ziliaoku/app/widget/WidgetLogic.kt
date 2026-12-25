package com.ziliaoku.app.widget

/**
 * 桌面小组件纯逻辑（零 Android / org.json 依赖，供 JVM JUnit 直测）。
 * 3.0 第二批扩到 14 种：原 5 种保留 requestCode 不变，新增课表/阅读/笔记/录音/四宫格等真实数据组件。
 */
data class WidgetCard(val title: String, val lines: List<String>, val footer: String, val targetDocId: String = "")

object WidgetLogic {
  val KINDS = listOf(
    "deadline", "courses", "todo", "review", "agent",
    "next_course", "tomorrow_courses", "week_progress",
    "continue_read", "library_stats", "recent_notes",
    "quick_record", "exam_countdown", "quick_grid",
  )

  /** 四宫格 4 个独立按钮的目标页与 requestCode。 */
  val GRID_BUTTON_PAGES = listOf("import", "search", "record", "timetable")

  fun isAllowedWidgetKind(kind: String): Boolean = kind in KINDS

  /** 固定 requestCode，避免不同小组件/按钮 PendingIntent 互相覆盖。 */
  fun requestCodeFor(kind: String): Int = when (kind) {
    "deadline" -> 2101
    "courses" -> 2102
    "todo" -> 2103
    "review" -> 2104
    "agent" -> 2105
    "next_course" -> 2111
    "tomorrow_courses" -> 2112
    "week_progress" -> 2113
    "continue_read" -> 2114
    "library_stats" -> 2115
    "recent_notes" -> 2116
    "quick_record" -> 2117
    "exam_countdown" -> 2118
    "quick_grid" -> 2119
    else -> 2199
  }

  fun gridRequestCodeFor(index: Int): Int = 2121 + index.coerceIn(0, 3)

  fun targetPageFor(kind: String): String = when (kind) {
    "deadline", "exam_countdown" -> "radar"
    "courses", "next_course", "tomorrow_courses", "week_progress" -> "timetable"
    "todo" -> "tools"
    "review" -> "review"
    "agent" -> "agent"
    "recent_notes" -> "notes"
    "continue_read", "library_stats" -> "documents"
    "quick_record" -> "record"
    else -> "home"
  }

  /** 一键录音小组件点卡片直接让录音器尝试开始录音（仍需过麦克风/模型检查）。 */
  fun autoRecordFor(kind: String): Boolean = kind == "quick_record"

  fun gridAutoRecordFor(index: Int): Boolean = index == 2

  /** 页脚新鲜度提示：让桌面用户在 App 被杀、系统只重绘缓存快照时也能看出数据更新时间。 */
  fun freshnessFooter(baseFooter: String, savedAtMs: Long, nowMs: Long): String {
    if (savedAtMs <= 0L) return cleanLine(baseFooter, 32)
    val hm = java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA).format(java.util.Date(savedAtMs))
    val stale = nowMs - savedAtMs > 6 * 60 * 60_000L
    return cleanLine("$hm 更新${if (stale) " · 较旧" else ""}${if (baseFooter.isBlank()) "" else " · 点开看详情"}", 32)
  }

  /** 去掉换行/多余空白，限长，保证桌面卡片不换行撑爆。 */
  fun cleanLine(raw: String, maxLen: Int = 38): String {
    val collapsed = raw.replace(Regex("[\\r\\n\\t]+"), " ").replace(Regex(" {2,}"), " ").trim()
    return if (collapsed.length <= maxLen) collapsed else collapsed.take((maxLen - 1).coerceAtLeast(1)) + "…"
  }

  /** 把任意长度的行列表归一成固定 3 槽位（不足补空串，超出截断）。 */
  fun normalizeLines(lines: List<String>, slots: Int = 3, maxLen: Int = 38): List<String> {
    if (slots <= 0) return emptyList()
    val cleaned = lines.map { cleanLine(it, maxLen) }.take(slots)
    if (cleaned.size >= slots) return cleaned
    return cleaned + List(slots - cleaned.size) { "" }
  }
}
