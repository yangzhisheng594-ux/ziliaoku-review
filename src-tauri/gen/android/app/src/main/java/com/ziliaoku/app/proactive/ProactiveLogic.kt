package com.ziliaoku.app.proactive

/**
 * 4.0 原生后台主动提醒纯逻辑（零 Android / org.json 依赖，JVM JUnit 直接测）。
 * 输入候选提醒列表（由前端按真实本地数据生成并同步进 SharedPreferences），
 * 按开关、免打扰时段（支持跨午夜）、每日预算、单主题冷却窗口筛选本轮该弹的系统通知。
 */
data class NativeCandidate(
  val id: String,
  val title: String,
  val body: String,
  val fireAtMs: Long,
  val page: String = "agent",
  /** true 表示定点单次提醒（如早报/晚复习提醒）：同一 id 绝不重弹，且迟到超过宽限期不再补弹旧文案 */
  val onceOnly: Boolean = false,
)

data class ProactiveGateConfig(
  val enabled: Boolean,
  val quietStartMin: Int,
  val quietEndMin: Int,
  val dailyBudget: Int,
  val cooldownMs: Long,
)

object ProactiveLogic {
  const val MINUTE_MS: Long = 60_000L
  const val HOUR_MS: Long = 60 * MINUTE_MS
  const val ONCE_LATE_GRACE_MS: Long = 30 * MINUTE_MS

  fun hmToMinutes(hm: String, fallback: Int): Int {
    val m = Regex("^(\\d{1,2}):(\\d{2})$").matchEntire(hm.trim()) ?: return fallback
    val h = m.groupValues[1].toInt()
    val min = m.groupValues[2].toInt()
    if (h !in 0..23 || min !in 0..59) return fallback
    return h * 60 + min
  }

  fun isQuietMinute(minuteOfDay: Int, quietStartMin: Int, quietEndMin: Int): Boolean {
    val cur = Math.floorMod(minuteOfDay, 24 * 60)
    val start = Math.floorMod(quietStartMin, 24 * 60)
    val end = Math.floorMod(quietEndMin, 24 * 60)
    if (start == end) return false
    if (start > end) return cur >= start || cur < end
    return cur >= start && cur < end
  }

  fun pickDue(
    nowMs: Long,
    minuteOfDay: Int,
    candidates: List<NativeCandidate>,
    config: ProactiveGateConfig,
    firedAtById: Map<String, Long>,
    firedTodayCount: Int,
    maxPerBatch: Int = 2,
  ): List<NativeCandidate> {
    if (!config.enabled || maxPerBatch <= 0) return emptyList()
    if (isQuietMinute(minuteOfDay, config.quietStartMin, config.quietEndMin)) return emptyList()
    val remaining = (config.dailyBudget - maxOf(0, firedTodayCount)).coerceAtLeast(0)
    if (remaining <= 0) return emptyList()
    val cap = minOf(remaining, maxPerBatch)
    val out = mutableListOf<NativeCandidate>()
    val seenIds = HashSet<String>()
    for (c in candidates.filter { it.id.isNotBlank() && it.fireAtMs in 1..nowMs }.sortedBy { it.fireAtMs }) {
      if (out.size >= cap) break
      if (!seenIds.add(c.id)) continue
      val last = firedAtById[c.id]
      if (c.onceOnly) {
        if (last != null) continue // 早报/晚复习每天一次，绝不因冷却结束重弹
        if (nowMs - c.fireAtMs > ONCE_LATE_GRACE_MS) continue // 手机关机错过超 30 分钟不深夜补弹「早安」
      } else if (last != null && nowMs - last < config.cooldownMs) continue
      out.add(c)
    }
    return out
  }

  /** 稳定非负通知 ID：同候选更新自己的通知，不同候选互不覆盖（旧实现按 0/1 序号会顶掉上一条未读通知） */
  fun notificationIdFor(candidateId: String): Int =
    (candidateId.hashCode().toUInt() % 400_000u).toInt() + 40_000

  fun pruneHistory(history: Map<String, Long>, nowMs: Long, maxAgeMs: Long = 7 * 24 * HOUR_MS): Map<String, Long> {
    val fresh = history.filterValues { ts -> ts > 0 && nowMs - ts <= maxAgeMs }
    if (fresh.size <= 300) return fresh.toMap()
    return fresh.entries.sortedByDescending { it.value }.take(300).associate { it.key to it.value }
  }
}
