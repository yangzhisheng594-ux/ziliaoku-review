package com.ziliaoku.app.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetLogicTest {
  @Test fun `槽位不足补齐三行超出截断并压缩换行`() {
    val short = WidgetLogic.normalizeLines(listOf("第一节 课"), slots = 3)
    assertEquals(3, short.size)
    assertEquals("", short[2])
    val long = WidgetLogic.normalizeLines(listOf("a", "b\nc", "d", "e"), slots = 3)
    assertEquals(3, long.size)
    assertEquals("b c", long[1])
    val oversized = WidgetLogic.cleanLine("这".repeat(60), maxLen = 10)
    assertEquals(10, oversized.length)
    assertTrue(oversized.endsWith("…"))
  }

  @Test fun `十四种组件 requestCode 互不相同且深链页面映射合法`() {
    assertEquals(14, WidgetLogic.KINDS.size)
    val codes = WidgetLogic.KINDS.map { WidgetLogic.requestCodeFor(it) }
    assertEquals(14, codes.toSet().size)
    val gridCodes = (0..3).map { WidgetLogic.gridRequestCodeFor(it) }
    assertEquals(4, gridCodes.toSet().size)
    assertTrue(gridCodes.none { it in codes })
    assertFalse(WidgetLogic.isAllowedWidgetKind("evil"))
    assertTrue(WidgetLogic.isAllowedWidgetKind("quick_grid"))
    assertEquals("radar", WidgetLogic.targetPageFor("deadline"))
    assertEquals("radar", WidgetLogic.targetPageFor("exam_countdown"))
    assertEquals("agent", WidgetLogic.targetPageFor("agent"))
    assertEquals("notes", WidgetLogic.targetPageFor("recent_notes"))
    assertEquals("record", WidgetLogic.targetPageFor("quick_record"))
  }

  @Test fun `页脚新鲜度提示显示更新时间并对超6小时数据标注较旧`() {
    val t = 1_700_000_000_000L
    assertEquals(WidgetLogic.freshnessFooter("点击查看详情", 0L, t), "点击查看详情")
    assertTrue(WidgetLogic.freshnessFooter("点击查看详情", t - 10 * 60_000L, t).contains("更新"))
    assertTrue(!WidgetLogic.freshnessFooter("点击查看详情", t - 10 * 60_000L, t).contains("较旧"))
    assertTrue(WidgetLogic.freshnessFooter("点击查看详情", t - 7 * 3_600_000L, t).contains("较旧"))
  }

  @Test fun `一键录音与四宫格录音按钮触发自动录音而普通课表不触发`() {
    assertTrue(WidgetLogic.autoRecordFor("quick_record"))
    assertFalse(WidgetLogic.autoRecordFor("courses"))
    assertFalse(WidgetLogic.autoRecordFor("continue_read"))
    assertTrue(WidgetLogic.gridAutoRecordFor(2))
    assertFalse(WidgetLogic.gridAutoRecordFor(0))
    assertEquals("import", WidgetLogic.GRID_BUTTON_PAGES[0])
    assertEquals("record", WidgetLogic.GRID_BUTTON_PAGES[2])
    assertNotEquals(WidgetLogic.targetPageFor("continue_read"), WidgetLogic.targetPageFor("recent_notes"))
  }
}
