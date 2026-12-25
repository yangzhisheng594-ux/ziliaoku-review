package com.ziliaoku.app.proactive

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProactiveLogicTest {
  private val now = 1_700_000_000_000L

  private fun cand(id: String, fireAt: Long = now - 1_000) =
    NativeCandidate(id = id, title = "标题$id", body = "正文$id", fireAtMs = fireAt, page = "radar")

  private val cfg = ProactiveGateConfig(
    enabled = true, quietStartMin = 22 * 60 + 30, quietEndMin = 7 * 60 + 30,
    dailyBudget = 5, cooldownMs = 240 * ProactiveLogic.MINUTE_MS,
  )

  @Test fun `总开关关闭时即使到点也不发`() {
    val off = cfg.copy(enabled = false)
    assertTrue(ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("a")), off, emptyMap(), 0).isEmpty())
  }

  @Test fun `跨午夜免打扰 23 点与 7 点拦截但中午与边界放行`() {
    assertTrue(ProactiveLogic.isQuietMinute(23 * 60, 22 * 60 + 30, 7 * 60 + 30))
    assertTrue(ProactiveLogic.isQuietMinute(7 * 60 + 29, 22 * 60 + 30, 7 * 60 + 30))
    assertFalse(ProactiveLogic.isQuietMinute(7 * 60 + 30, 22 * 60 + 30, 7 * 60 + 30))
    assertFalse(ProactiveLogic.isQuietMinute(12 * 60, 22 * 60 + 30, 7 * 60 + 30))
    assertTrue(ProactiveLogic.isQuietMinute(22 * 60 + 30, 22 * 60 + 30, 7 * 60 + 30))
    // 不跨午夜区间 13:00-14:00
    assertTrue(ProactiveLogic.isQuietMinute(13 * 60 + 30, 13 * 60, 14 * 60))
    assertFalse(ProactiveLogic.isQuietMinute(14 * 60, 13 * 60, 14 * 60))
  }

  @Test fun `未到 fireAtMs 的候选跳过且同批按时间先后并受单次上限限制`() {
    val future = cand("future", fireAt = now + 60_000)
    val picked = ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("later", now - 500), future, cand("earlier", now - 5000)), cfg, emptyMap(), 0, maxPerBatch = 1)
    assertEquals(1, picked.size)
    assertEquals("earlier", picked[0].id)
  }

  @Test fun `同主题冷却期内不重发冷却过后可再发`() {
    val lastFired = mapOf("a" to now - 10 * ProactiveLogic.MINUTE_MS)
    assertTrue(ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("a")), cfg, lastFired, 0).isEmpty())
    val afterCooldown = mapOf("a" to now - 5 * ProactiveLogic.HOUR_MS)
    assertEquals(1, ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("a")), cfg, afterCooldown, 0).size)
  }

  @Test fun `每日预算用完或只剩少量额度时严格截断`() {
    assertTrue(ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("a"), cand("b")), cfg, emptyMap(), 5).isEmpty())
    val oneLeft = ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("a"), cand("b"), cand("c")), cfg, emptyMap(), 4)
    assertEquals(1, oneLeft.size)
  }

  @Test fun `通知 ID 按候选稳定且不互相覆盖`() {
    val ids = (1..40).map { "cand-$it-${it * 13}" }.map { ProactiveLogic.notificationIdFor(it) }
    assertTrue(ids.all { it in 40_000..439_999 })
    assertEquals(40, ids.toSet().size) // 40 个候选哈希无碰撞
    assertEquals(ProactiveLogic.notificationIdFor("same"), ProactiveLogic.notificationIdFor("same"))
    assertTrue(ProactiveLogic.notificationIdFor("a") != ProactiveLogic.notificationIdFor("b"))
  }

  @Test fun `onceOnly 早报复习提醒绝不重弹且错过宽限期不补弹`() {
    val morning = NativeCandidate("morning:2026-12-24", "早报", "内容", now - 5 * ProactiveLogic.MINUTE_MS, "agent", onceOnly = true)
    // 到点后 5 分钟内：首次能发
    assertEquals(1, ProactiveLogic.pickDue(now, 7 * 60 + 35, listOf(morning), cfg, emptyMap(), 0).size)
    // 已发过：即便过了冷却 5 小时也绝不再弹
    val fired5hAgo = mapOf("morning:2026-12-24" to now - 5 * ProactiveLogic.HOUR_MS)
    assertTrue(ProactiveLogic.pickDue(now, 13 * 60, listOf(morning), cfg, fired5hAgo, 0).isEmpty())
    // 未发过但已迟到 2 小时（超过 30 分钟宽限期）：不补弹过时早安
    val staleMorning = morning.copy(fireAtMs = now - 2 * ProactiveLogic.HOUR_MS)
    assertTrue(ProactiveLogic.pickDue(now, 9 * 60 + 30, listOf(staleMorning), cfg, emptyMap(), 0).isEmpty())
  }

  @Test fun `重复 id 同轮去重且过期历史被裁剪`() {
    val picked = ProactiveLogic.pickDue(now, 10 * 60, listOf(cand("dup"), cand("dup")), cfg, emptyMap(), 0)
    assertEquals(1, picked.size)
    val pruned = ProactiveLogic.pruneHistory(mapOf("old" to now - 10 * 24 * ProactiveLogic.HOUR_MS, "new" to now), now)
    assertEquals(setOf("new"), pruned.keys)
  }
}
