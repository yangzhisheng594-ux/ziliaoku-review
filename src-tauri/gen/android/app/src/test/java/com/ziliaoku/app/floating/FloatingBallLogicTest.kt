package com.ziliaoku.app.floating

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FloatingBallLogicTest {
  private val cards = mapOf(
    "courses" to FloatingBallLogic.CardDigest("今日课表 · 2 节段", listOf("1-2节 · 水产动物生理学 @三教A101", "3-4节 · 大学英语 @二教B203")),
    "next_course" to FloatingBallLogic.CardDigest("下一节：大学英语", listOf("3-4节 @二教B203", "15:45 下课 · 后续还剩 0 节")),
    "deadline" to FloatingBallLogic.CardDigest("截止雷达 · 2 项", listOf("剩2天 · 水产动物生理学实验报告", "逾期1天 · 英语听力作业")),
    "exam_countdown" to FloatingBallLogic.CardDigest("距考试：水产动物生理学", listOf("日期 2027-01-08 09:00", "还剩 15 天")),
    "todo" to FloatingBallLogic.CardDigest("待办清单 · 未完成 2", listOf("[今天] 交实验报告", "复习第三章")),
    "review" to FloatingBallLogic.CardDigest("今日复习 · 到期 5 题", listOf("有 5 道错题/复习卡到期待巩固")),
    "recent_notes" to FloatingBallLogic.CardDigest("最近笔记（仅标题）", listOf("生理学第三章笔记")),
  )

  @Test fun normalizeStyleDefaultsToMika() {
    assertEquals("mika", FloatingBallLogic.normalizeStyle(null))
    assertEquals("mika", FloatingBallLogic.normalizeStyle("unknown"))
    assertEquals("pocket", FloatingBallLogic.normalizeStyle("pocket"))
    assertEquals("mika", FloatingBallLogic.normalizeStyle("mika"))
  }

  @Test fun actionQueriesNeverAnsweredLocally() {
    assertTrue(FloatingBallLogic.isActionQuery("加待办：周五交实验报告"))
    assertTrue(FloatingBallLogic.isActionQuery("记一笔 餐饮 12.5"))
    assertTrue(FloatingBallLogic.isActionQuery("记住：我晚上效率高"))
    assertTrue(FloatingBallLogic.isActionQuery("帮我发帖到云端"))
    assertFalse(FloatingBallLogic.isActionQuery("今天有什么课？"))
    assertNull(FloatingBallLogic.localAnswer("加待办：周五交实验报告", cards))
  }

  @Test fun localAnswerRoutesReadOnlyQuestions() {
    assertEquals("今日课表 · 2 节段\n· 1-2节 · 水产动物生理学 @三教A101\n· 3-4节 · 大学英语 @二教B203", FloatingBallLogic.localAnswer("今天有什么课？", cards))
    assertTrue(FloatingBallLogic.localAnswer("下一节课是什么", cards)!!.contains("下一节：大学英语"))
    assertTrue(FloatingBallLogic.localAnswer("截止雷达", cards)!!.contains("剩2天"))
    assertTrue(FloatingBallLogic.localAnswer("考试倒计时", cards)!!.contains("还剩 15 天"))
    assertTrue(FloatingBallLogic.localAnswer("我有哪些没做完的待办？", cards)!!.contains("交实验报告"))
    assertTrue(FloatingBallLogic.localAnswer("今天复习到期多少", cards)!!.contains("5 道"))
    assertTrue(FloatingBallLogic.localAnswer("最近笔记", cards)!!.contains("生理学第三章笔记"))
  }

  @Test fun localAnswerReturnsNullWhenUnknownOrMissingCard() {
    assertNull(FloatingBallLogic.localAnswer("帮我写一首诗", cards))
    assertEquals("本机还没同步课表，回资料哭打开一次再问我。", FloatingBallLogic.localAnswer("今天有什么课", emptyMap()))
    assertNull(FloatingBallLogic.localAnswer("   ", cards))
  }

  @Test fun typewriterStepKeepsOneCharPaceAndCatchesUp() {
    // 没落后 / 落后很少：0 或 1 字（16ms 一拍 ≈ 60 字/秒，跟得上引擎 1–4 字一个事件）
    assertEquals(0, FloatingBallLogic.typewriterStep(0))
    assertEquals(1, FloatingBallLogic.typewriterStep(1))
    assertEquals(1, FloatingBallLogic.typewriterStep(4))
    // 隧道一次冲进来一整段：按 1/5 追，至少 2 字，最多 12 字
    assertEquals(2, FloatingBallLogic.typewriterStep(5))
    assertEquals(2, FloatingBallLogic.typewriterStep(10))
    assertEquals(12, FloatingBallLogic.typewriterStep(200))
    assertEquals(12, FloatingBallLogic.typewriterStep(9999))
  }

  @Test fun sanitizeReplyStripsLeadingFillerAndKeepsContent() {
    assertEquals("今天没课。", FloatingBallLogic.sanitizeReply("我靠，今天没课。"))
    assertEquals("在。", FloatingBallLogic.sanitizeReply("  卧槽！在。 "))
    assertEquals("再说一次？", FloatingBallLogic.sanitizeReply("我靠"))
  }

  @Test fun systemPromptEmbedsDigestAndGuardRail() {
    val digest = FloatingBallLogic.cardDigest(cards)
    assertTrue(digest.contains("[courses] 今日课表"))
    assertTrue(digest.contains("[deadline] 截止雷达"))
    val prompt = FloatingBallLogic.buildSystemPrompt(digest)
    assertTrue(prompt.contains("今日课表"))
    assertTrue(prompt.contains("不要假装已执行"))
    assertTrue(prompt.contains("80 字"))
    assertTrue(prompt.contains("不寒暄"))
    assertTrue(FloatingBallLogic.buildSystemPrompt("").contains("暂无快照"))
    // 4.1.7 人格层：没传/空串时不追加；传了就原样接在短答提示词后面
    assertFalse(FloatingBallLogic.buildSystemPrompt("").contains("<persona"))
    val withPersona = FloatingBallLogic.buildSystemPrompt("", "<persona name=\"我的风格\">- 干练：先说结果</persona>")
    assertTrue(withPersona.endsWith("<persona name=\"我的风格\">- 干练：先说结果</persona>"))
    assertTrue(withPersona.contains("80 字"))
  }

  @Test fun chatCompletionsUrlMatchesWebRule() {
    assertEquals("", FloatingBallLogic.chatCompletionsUrl("  "))
    assertEquals("http://127.0.0.1:7777/v1/chat/completions", FloatingBallLogic.chatCompletionsUrl("http://127.0.0.1:7777/v1"))
    assertEquals("http://127.0.0.1:7777/v1/chat/completions", FloatingBallLogic.chatCompletionsUrl("http://127.0.0.1:7777/v1/"))
    assertEquals("https://api.deepseek.com/v1/chat/completions", FloatingBallLogic.chatCompletionsUrl("https://api.deepseek.com"))
    assertEquals("http://192.168.1.101:7777/v1/chat/completions", FloatingBallLogic.chatCompletionsUrl("http://192.168.1.101:7777/v1/chat/completions"))
  }

  @Test fun screenSnapshotTextDedupesTruncatesAndSkipsOwnApp() {
    val snap = FloatingBallLogic.screenSnapshotText("com.tencent.mm", "微信", listOf("  张三  ", "张三", "", "今晚一起吃饭吗？"))
    assertTrue(snap.startsWith("App：微信 · com.tencent.mm"))
    assertEquals(1, Regex("张三").findAll(snap).count())
    assertTrue(snap.contains("今晚一起吃饭吗？"))
    assertEquals("", FloatingBallLogic.screenSnapshotText("com.ziliaoku.app", "资料哭", listOf("个人信息")))
    assertEquals("", FloatingBallLogic.screenSnapshotText("com.x", "X", listOf("  ", "")))
    assertTrue(FloatingBallLogic.screenSnapshotText("com.x", "X", listOf("a".repeat(200)), maxChars = 30).length <= 31)
  }

  @Test fun gatewayCandidatesKeepPathAndFallBackToTunnel() {
    val lan = "http://192.168.1.101:7777/v1/chat/completions"
    val list = FloatingBallLogic.gatewayCandidates(lan)
    assertEquals(lan, list.first())
    assertTrue(list.contains("https://aijiayouzhan.com/v1/chat/completions"))
    assertEquals(listOf("https://api.deepseek.com/v1/chat/completions"), FloatingBallLogic.gatewayCandidates("https://api.deepseek.com/v1/chat/completions"))
  }

  @Test fun gatewayFailuresAreNamedAndExplained() {
    val lan = "http://192.168.1.101:7777/v1/chat/completions"
    val tunnel = "https://aijiayouzhan.com/v1/chat/completions"
    assertEquals("局域网", FloatingBallLogic.gatewayLabel(lan))
    assertEquals("公网隧道", FloatingBallLogic.gatewayLabel(tunnel))
    assertEquals("本机", FloatingBallLogic.gatewayLabel("http://127.0.0.1:7777/v1/chat/completions"))
    assertEquals("接口", FloatingBallLogic.gatewayLabel("https://api.deepseek.com/v1/chat/completions"))
    assertTrue(FloatingBallLogic.isLocalGatewayUrl(lan))
    assertFalse(FloatingBallLogic.isLocalGatewayUrl("https://api.deepseek.com/v1/chat/completions"))
    // 只有公网隧道给 15 秒连接超时，局域网/本机 1.5 秒，离开 Wi-Fi 时尽快换到公网
    assertEquals(15_000, FloatingBallLogic.connectTimeoutMs(tunnel))
    assertEquals(1_500, FloatingBallLogic.connectTimeoutMs(lan))
    // HTTP 层失败（sendRequest 返回 ERR:…）也要当这一路失败，继续换下一个入口
    assertTrue(FloatingBallLogic.isEntryFailure("ERR:模型接口地址不对（HTTP 404）"))
    assertFalse(FloatingBallLogic.isEntryFailure("{\"choices\":[]}"))
    assertEquals("超时", FloatingBallLogic.errorBrief(java.net.SocketTimeoutException("read timed out")))
    assertEquals("连不上", FloatingBallLogic.errorBrief(java.net.ConnectException("refused")))
    assertEquals("网络错误", FloatingBallLogic.errorBrief(java.io.IOException("boom")))
    val msg = FloatingBallLogic.allFailedMessage(listOf("局域网" to "超时", "公网隧道" to "超时"))
    assertEquals("没连上，稍后再试。（局域网超时；公网隧道超时）", msg)
    assertEquals("没连上，稍后再试。", FloatingBallLogic.allFailedMessage(emptyList()))
    // 界面失败提示不能当对话历史喂给模型（模型会照着复读）
    assertTrue(FloatingBallLogic.isFailedReplyText(msg))
    assertTrue(FloatingBallLogic.isFailedReplyText("这一轮没能完成：没连上，稍后再试。"))
    assertTrue(FloatingBallLogic.isFailedReplyText("已停止。"))
    assertFalse(FloatingBallLogic.isFailedReplyText("能听到，你直接说就行。"))
  }

  @Test fun turnIdAndSseParsingForStreamingAndRecovery() {
    val id = FloatingBallLogic.newTurnId(1798195712755L)
    assertTrue(id.matches(Regex("^[A-Za-z0-9_-]{6,64}$")))
    assertTrue(FloatingBallLogic.newTurnId() != FloatingBallLogic.newTurnId())
    // SSE 行过滤：注释行、空行、[DONE] 都不要，只认 data:
    assertNull(FloatingBallLogic.ssePayload(": keep-alive"))
    assertNull(FloatingBallLogic.ssePayload(""))
    assertNull(FloatingBallLogic.ssePayload("data: [DONE]"))
    assertEquals("{\"choices\":[]}", FloatingBallLogic.ssePayload("data: {\"choices\":[]}"))
    // 正文增量：普通、空串（role 首包）、转义换行、引号、unicode、null content
    assertEquals("几片", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"index\":0,\"delta\":{\"content\":\"几片\"},\"finish_reason\":null}]}"))
    assertEquals("", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"index\":0,\"delta\":{\"role\":\"assistant\",\"content\":\"\"}}]}"))
    assertEquals("第一行\n第二行 \"引号\"", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"delta\":{\"content\":\"第一行\\n第二行 \\\"引号\\\"\"}}]}"))
    assertEquals("好", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"delta\":{\"content\":\"\\u597d\"}}]}"))
    assertEquals("", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"delta\":{\"content\":null}}]}"))
    // reasoning_content 不能误当成正文
    assertEquals("正文", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"delta\":{\"reasoning_content\":\"想想\",\"content\":\"正文\"}}]}"))
    assertEquals("", FloatingBallLogic.sseContentDelta("{\"choices\":[{\"delta\":{\"reasoning_content\":\"想想\"}}]}"))
  }

  @Test fun traceHelpersStaySingleLineAndSearchable() {
    val id = FloatingBallLogic.newCallId(1798208133077L, "ab12")
    assertTrue(id.matches(Regex("^c[0-9a-z]{9,}$")))
    assertTrue(id.endsWith("ab12"))
    assertTrue(FloatingBallLogic.newCallId() != FloatingBallLogic.newCallId())
    // 一行一条：换行/制表压成空格、连续空格合并、超长截断到 200 字，阶段与 callId 始终可检索
    val line = FloatingBallLogic.traceLine("c1", "first-chunk", "a\nb\t\tc " + "x".repeat(400), 1798208133077L)
    assertTrue(line.startsWith("[ZlkTrace] 1798208133077 c1 first-chunk a b c"))
    assertFalse(line.contains("\n"))
    assertEquals("[ZlkTrace] 1798208133077 - error", FloatingBallLogic.traceLine("", "error", "\n\n", 1798208133077L))
    assertTrue(line.length <= "[ZlkTrace] ".length + 13 + 1 + 2 + 1 + 11 + 1 + 200)
  }

  @Test fun readSseStopsAtDoneWithoutWaitingForEof() {
    // 隧道常见：发完 [DONE] 不关连接。必须见到终态就收，绝不能再读下一行
    val lines = ArrayDeque(listOf(
      "data: {\"choices\":[{\"delta\":{\"content\":\"甲\"}}]}",
      "",
      "data: [DONE]",
    ))
    var reads = 0
    val out = StringBuilder()
    val result = FloatingBallLogic.readSse(
      readLine = { reads++; if (lines.isEmpty()) error("不该再读：已经到 [DONE] 了") else lines.removeFirst() },
      onPayload = { out.append(it) },
      now = { 0L },
    )
    assertEquals(1, result.chunks)
    assertTrue(result.sawDone)
    assertEquals(3, reads) // 读了三行就停；如果读第四行，上面的 readLine 会抛「不该再读」
    assertTrue(out.startsWith("{\"choices\""))
  }

  @Test fun readSseTreatsKeepAliveAsNoProgress() {
    // 只发保活（注释/空行）：按「多久没内容」判超时，不能无限等
    var t = 0L
    val lines = ArrayDeque(listOf(": zlk-loading", "", ": ping", "", ": ping", "", ": ping", "", ": ping"))
    var thrown: Throwable? = null
    try {
      FloatingBallLogic.readSse(
        readLine = { t += 12_000; if (lines.isEmpty()) null else lines.removeFirst() },
        onPayload = { },
        beforeFirstMs = 45_000,
        now = { t },
      )
    } catch (e: Throwable) { thrown = e }
    assertTrue(thrown is java.net.SocketTimeoutException)
  }

  @Test fun readSseAcceptsColdStartThenData() {
    // 首块之前允许长等待（35B 冷启动 28–33 秒），zlk-ready 与真内容都算进展
    var t = 0L
    val lines = ArrayDeque(listOf(
      ": zlk-loading", "",
      ": zlk-ready", "",
      "data: {\"choices\":[{\"delta\":{\"content\":\"好\"}}]}", "",
      "data: [DONE]",
    ))
    val result = FloatingBallLogic.readSse(
      readLine = { t += 3_000; if (lines.isEmpty()) null else lines.removeFirst() },
      onPayload = { },
      beforeFirstMs = 45_000,
      afterFirstMs = 15_000,
      now = { t },
    )
    assertEquals(1, result.chunks)
    assertTrue(result.sawDone)
  }

  @Test fun readSseSurvivesSixtySecondColdStartWithKeepAlive() {
    // 实测 4.4.18：冷启动 first-chunk 到 60.6 秒。网关每 5 秒发一条 : zlk-wait，读到就证明连接活着，
    // 120 秒的首块容忍必须撑住这种真实冷启动，不能在中途把还在加载的模型掐了。
    var t = 0L
    val lines = ArrayDeque(listOf(": zlk-loading", ""))
    repeat(11) { lines.addAll(listOf(": zlk-wait", "")) }
    lines.addAll(listOf(
      ": zlk-ready", "",
      "data: {\"choices\":[{\"delta\":{\"content\":\"好\"}}]}", "",
      "data: [DONE]",
    ))
    val result = FloatingBallLogic.readSse(
      readLine = { t += 5_000; if (lines.isEmpty()) null else lines.removeFirst() },
      onPayload = { },
      now = { t },
    )
    assertEquals(1, result.chunks)
    assertTrue(result.sawDone)
  }

  @Test fun readSseRecognizesDoneWithoutSpaceOrWithExtraSpaces() {
    // 4.4.22：终止标记按 data 负载判断，`data:[DONE]`、`data:   [DONE]`、带 \r 都必须认出来。
    // 以前只比对整行 "data: [DONE]"，无空格写法会被当保活，最后只能干等到读超时。
    for (doneLine in listOf("data:[DONE]", "data:    [DONE]", "data: [DONE]\r")) {
      val lines = ArrayDeque(listOf(
        "data: {\"choices\":[{\"delta\":{\"content\":\"甲\"}}]}",
        doneLine,
      ))
      var t = 0L
      val result = FloatingBallLogic.readSse(
        readLine = { t += 1_000; if (lines.isEmpty()) null else lines.removeFirst() },
        onPayload = { },
        now = { t },
      )
      assertTrue("没认出终止标记：$doneLine", result.sawDone)
      assertEquals(1, result.chunks)
    }
    // [DONE] 不应被当成正文增量
    assertNull(FloatingBallLogic.ssePayload("data:[DONE]"))
    assertEquals("[DONE]", FloatingBallLogic.sseDataPayload("data:[DONE]"))
  }

  @Test fun readSseWatchCanBeSharedWithOutsideGuard() {
    // 4.4.22：readLine 阻塞时循环里的 overLimit 检查不到；外部看门狗线程共用同一个 SseWatch 才能判停。
    var t = 0L
    val watch = FloatingBallLogic.SseWatch(beforeFirstMs = 30_000, afterFirstMs = 15_000, now = { t })
    t = 31_000
    assertTrue(watch.overLimit())
    watch.onData()
    assertFalse(watch.overLimit())
    t = 31_000 + 16_000
    assertTrue(watch.overLimit())
  }

  @Test fun gatewayCandidatesTryLanBeforeTunnel() {
    // 4.4.21：真机抓到公网隧道会给请求排队（52 秒还没送到网关）。手机已经选局域网时，
    // 换路顺序必须是 局域网 → 公网，不能把公网插在局域网前面。
    // 4.4.23：去掉 127.0.0.1 回环候选（手机上它是手机自己，白等 1.5 秒）。
    val list = FloatingBallLogic.gatewayCandidates("http://192.168.1.101:7777/v1/chat/completions")
    assertEquals(
      listOf(
        "http://192.168.1.101:7777/v1/chat/completions",
        "https://aijiayouzhan.com/v1/chat/completions",
      ),
      list,
    )
  }

  @Test fun headerWaitIsTwentySeconds() {
    // 等响应头不能吃 120 秒冷启动预算：隧道排队时要在 20 秒内换路，用户不用干等两分钟。
    assertEquals(20_000, FloatingBallLogic.HEADER_WAIT_MS)
  }

  @Test fun gatewayOnlyFallsBackWhenRequestNeverSent() {
    // 4.4.22 P0-1：只有连接阶段失败（请求肯定没送到）才换下一个入口；
    // 收到 HTTP 响应（4xx/5xx）或连上之后才失败（等头超时/读超时/断流）都不重发，免得单 slot 被重复 POST 占满。
    assertTrue(FloatingBallLogic.gatewayNextEntryAllowed(FloatingBallLogic.GatewayAttempt.CONNECT_FAILED))
    assertFalse(FloatingBallLogic.gatewayNextEntryAllowed(FloatingBallLogic.GatewayAttempt.HTTP_RESPONSE))
    assertFalse(FloatingBallLogic.gatewayNextEntryAllowed(FloatingBallLogic.GatewayAttempt.FAILED_AFTER_SEND))
    assertFalse(FloatingBallLogic.gatewayNextEntryAllowed(FloatingBallLogic.GatewayAttempt.OK))
    val wrapped = FloatingBallLogic.GatewayNotDelivered(java.net.ConnectException("Connection refused"))
    assertEquals("连不上", FloatingBallLogic.errorBrief(wrapped.cause))
    assertEquals("超时", FloatingBallLogic.errorBrief(FloatingBallLogic.GatewayNotDelivered(java.net.SocketTimeoutException("connect timed out")).cause))
  }

  @Test fun gatewayLanAddressIsConfigurableNotHardcoded() {
    // 4.4.26 P2-⑤：家里电脑换了 IP 只改 .env.local 的 VITE_ZLK_GATEWAY_LAN，代码不用动
    val url = "http://192.168.2.50:7777/v1/chat/completions"
    assertEquals(
      listOf(url, "https://aijiayouzhan.com/v1/chat/completions"),
      FloatingBallLogic.gatewayCandidates(url, lanBase = "http://192.168.2.50:7777"),
    )
    assertEquals("局域网", FloatingBallLogic.gatewayLabel(url, lanBase = "http://192.168.2.50:7777"))
    // 不在配置里的任意 http://主机:7777 也照样认成局域网网关，并给公网兜底
    val other = "http://10.0.0.8:7777/v1/chat/completions"
    assertEquals(
      listOf(other, "https://aijiayouzhan.com/v1/chat/completions"),
      FloatingBallLogic.gatewayCandidates(other, lanBase = "http://192.168.2.50:7777"),
    )
    assertEquals("局域网", FloatingBallLogic.gatewayLabel(other, lanBase = "http://192.168.2.50:7777"))
    // 别的服务（不是 7777 端口）仍然是「接口」，不乱加兜底入口
    val deepseek = "https://api.deepseek.com/v1/chat/completions"
    assertEquals(listOf(deepseek), FloatingBallLogic.gatewayCandidates(deepseek, lanBase = "http://192.168.2.50:7777"))
    assertEquals("接口", FloatingBallLogic.gatewayLabel(deepseek, lanBase = "http://192.168.2.50:7777"))
    // 公网隧道入口仍然排第二，本机回环仍叫「本机」
    assertEquals("公网隧道", FloatingBallLogic.gatewayLabel("https://aijiayouzhan.com/v1/chat/completions"))
    assertEquals("本机", FloatingBallLogic.gatewayLabel("http://127.0.0.1:7777/v1/chat/completions"))
  }
}