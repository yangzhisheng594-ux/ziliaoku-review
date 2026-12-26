package com.ziliaoku.app.floating

import com.ziliaoku.app.BuildConfig

/**
 * 4.0 悬浮球 Agent 纯逻辑（不依赖 Android 框架，可跑 JVM 单测）：
 * - 皮肤归一化（mika 灵动胶囊 / pocket 头像悬浮球）
 * - 小组件快照 → 摘要文本（喂给模型 system prompt）
 * - 只读本地直答（课表 / 截止 / 待办 / 复习），写操作识别后转回完整 Agent
 * - OpenAI 兼容 chat/completions 地址拼接（与前端 chatCompletionsUrl 同规则）
 */
object FloatingBallLogic {
  const val STYLE_MIKA = "mika"
  const val STYLE_POCKET = "pocket"

  data class CardDigest(val title: String, val lines: List<String>, val footer: String = "")

  fun normalizeStyle(raw: String?): String = if (raw == STYLE_POCKET) STYLE_POCKET else STYLE_MIKA

  private val DIGEST_ORDER = listOf(
    "deadline", "courses", "next_course", "todo", "review", "exam_countdown",
    "continue_read", "week_progress", "library_stats", "recent_notes", "agent",
  )

  fun cardDigest(cards: Map<String, CardDigest>): String {
    val sb = StringBuilder()
    for (kind in DIGEST_ORDER) {
      val c = cards[kind] ?: continue
      if (c.title.isBlank() && c.lines.isEmpty()) continue
      sb.append("[").append(kind).append("] ").append(c.title)
      if (c.lines.isNotEmpty()) sb.append("：").append(c.lines.take(3).joinToString(" / "))
      sb.append('\n')
    }
    return sb.toString().trim()
  }

  private val ACTION_WORDS = listOf(
    "加待办", "添加待办", "加个待办", "记一笔", "记账", "记住", "忘记", "忘了",
    "发帖", "发布", "新建", "加一条", "完成待办", "改期", "加考试", "加个考试", "删除", "写笔记", "提醒我",
  )

  fun isActionQuery(query: String): Boolean {
    val q = query.trim()
    if (q.isEmpty()) return false
    return ACTION_WORDS.any { q.contains(it) }
  }

  private fun cardText(c: CardDigest): String {
    val sb = StringBuilder(c.title)
    for (line in c.lines.take(3)) {
      if (line.isBlank()) continue
      sb.append('\n').append("· ").append(line)
    }
    return sb.toString()
  }

  /** 本地直答：只处理只读查询，命中返回文本，否则返回 null 交给模型或完整 Agent。 */
  fun localAnswer(query: String, cards: Map<String, CardDigest>): String? {
    val q = query.trim()
    if (q.isEmpty() || isActionQuery(q)) return null
    val lower = q.lowercase()
    val kind = when {
      q.contains("下一节") || q.contains("下节课") -> "next_course"
      q.contains("课表") || q.contains("有什么课") || q.contains("几节课") || q.contains("今天有课") || q.contains("明天有课") -> "courses"
      q.contains("考试") || q.contains("倒计时") -> "exam_countdown"
      q.contains("截止") || lower.contains("deadline") || q.contains("还有几天") -> "deadline"
      q.contains("待办") || q.contains("没做完") || q.contains("没完成") -> "todo"
      q.contains("复习") || q.contains("到期") || q.contains("错题") -> "review"
      q.contains("笔记") -> "recent_notes"
      q.contains("继续读") || q.contains("读到哪") -> "continue_read"
      else -> return null
    }
    val card = cards[kind]
    if (card == null || card.title.isBlank()) {
      return when (kind) {
        "courses", "next_course" -> "本机还没同步课表，回资料哭打开一次再问我。"
        "deadline" -> "本机还没同步截止提醒，回资料哭打开一次再问我。"
        "todo" -> "本机还没同步待办，回资料哭打开一次再问我。"
        "review" -> "本机还没同步复习数据，回资料哭打开一次再问我。"
        "exam_countdown" -> "本机还没同步考试倒计时，回资料哭打开一次再问我。"
        "recent_notes" -> "本机还没同步笔记，回资料哭打开一次再问我。"
        "continue_read" -> "本机还没同步阅读进度，回资料哭打开一次再问我。"
        else -> null
      }
    }
    return cardText(card)
  }

  fun buildSystemPrompt(digestText: String, persona: String = ""): String {
    val snapshot = digestText.ifBlank { "（本机暂无快照，提醒用户打开一次资料哭 App 刷新小组件数据）" }
    val base = "你是资料哭悬浮球里的轻量学习助手。\n" +
      "回答规则：最多 2 句话、总共不超过 80 字；能 1 句说完就 1 句；直接给结论或答案，不复述问题，不解释过程，不寒暄，不自我介绍。\n" +
      "严禁使用“我靠、卧槽、哈哈、嗯”等感叹词、口头禅或脏话。\n" +
      "以下是本机最新的学习快照，回答时优先据此：\n$snapshot\n" +
      "涉及新增/修改/删除数据（加待办、记账、记住、发帖等）时，不要假装已执行，告诉用户会转交完整 Agent 并请确认。"
    // 4.1.7 人格页保存的人格层（App 启动/保存时经 FloatingBallBridge.setAgentPersona 同步到 prefs）
    return if (persona.isBlank()) base else "$base\n\n$persona"
  }

  /**
   * 4.4.0「问这一屏」：把无障碍读屏拿到的当前页面文字压成短快照喂给模型。
   * 不读资料哭自己；去重、去空、单条截断，最多 60 条 / maxChars 字。
   */
  fun screenSnapshotText(pkg: String, app: String, rawTexts: List<String>, maxChars: Int = 1800): String {
    if (pkg == "com.ziliaoku.app") return ""
    val seen = HashSet<String>()
    val lines = mutableListOf<String>()
    for (raw in rawTexts) {
      val cleaned = raw.replace(Regex("\\s+"), " ").trim()
      if (cleaned.isEmpty()) continue
      val short = if (cleaned.length > 120) cleaned.take(120) + "…" else cleaned
      if (!seen.add(short)) continue
      lines.add(short)
      if (lines.size >= 60) break
    }
    if (lines.isEmpty()) return ""
    val header = listOf(app.trim(), pkg.trim()).filter { it.isNotEmpty() }.joinToString(" · ")
    val body = lines.joinToString("\n")
    val out = if (header.isEmpty()) body else "App：$header\n$body"
    return if (out.length > maxChars) out.take(maxChars) + "…" else out
  }

  private val LEAD_FILLER = Regex("^(我靠|卧槽|我操|我草|妈的|tmd|md|靠)[，,。.!！?？、\\s]*", RegexOption.IGNORE_CASE)

  /** 模型回复统一收口：去掉开头的口头禅/感叹词（如「我靠」），压掉多余空行。 */
  fun sanitizeReply(raw: String): String {
    var text = raw.replace("\r\n", "\n").trim()
    text = text.replace(LEAD_FILLER, "").trimStart()
    text = text.replace(Regex("\\n{3,}"), "\n\n").trim()
    return text.ifBlank { "再说一次？" }
  }

  fun chatCompletionsUrl(endpoint: String): String {
    val e = endpoint.trim().trimEnd('/')
    if (e.isEmpty()) return ""
    return when {
      e.endsWith("/chat/completions") -> e
      e.endsWith("/v1") -> "$e/chat/completions"
      else -> "$e/v1/chat/completions"
    }
  }

  /**
   * 本机网关两个入口（家里局域网 / 公网隧道）同一套 Key；主入口连不上时按顺序换下一个。
   * 4.4.21：局域网排第一。公网隧道实测会给请求排队（真机 00:13:04 那轮 52 秒还没到网关），
   * 在家却先绕公网等于自找「一直转圈」；离开 Wi-Fi 时局域网 1.5 秒就连不上，代价很小。
   * 4.4.23：去掉 127.0.0.1 候选——在手机上是手机自己，只会白等 1.5 秒再报「本机超时」。
   */
  fun gatewayCandidates(url: String, lanBase: String = BuildConfig.ZLK_GATEWAY_LAN): List<String> {
    val u = url.trim()
    val lan = lanBase.trim().trimEnd('/').removeSuffix("/v1").lowercase().ifEmpty { "http://192.168.1.101:7777" }
    val bases = listOf(lan, "https://aijiayouzhan.com")
    for (base in bases) {
      if (u.lowercase().startsWith("$base/")) {
        val rest = u.substring(base.length)
        return listOf(u) + bases.filter { it != base }.map { it + rest }
      }
    }
    // 4.4.26 P2-⑤：配置里填的局域网地址不是默认 IP —— 只要是 http://主机:7777 也自动给公网兜底
    val m = Regex("^(https?://[A-Za-z0-9.-]+:7777)(/.*)?$", RegexOption.IGNORE_CASE).matchEntire(u)
    if (m != null && !m.groupValues[1].lowercase().contains("127.0.0.1")) {
      return listOf(u, "https://aijiayouzhan.com" + m.groupValues[2])
    }
    return listOf(u)
  }

  /** 本机网关入口的人话名字；不是网关入口的一律叫「接口」。4.4.26：局域网按任意 http://主机:7777 认。 */
  fun gatewayLabel(url: String, lanBase: String = BuildConfig.ZLK_GATEWAY_LAN): String {
    val u = url.trim().lowercase()
    val lan = lanBase.trim().trimEnd('/').removeSuffix("/v1").lowercase().ifEmpty { "http://192.168.1.101:7777" }
    return when {
      u.startsWith("https://aijiayouzhan.com/") -> "公网隧道"
      u.startsWith("http://127.0.0.1:7777/") -> "本机"
      u.startsWith("$lan/") -> "局域网"
      Regex("^http://[a-z0-9.-]+:7777(/|$)").containsMatchIn(u) -> "局域网"
      else -> "接口"
    }
  }

  /** 是不是家里电脑的本机模型网关：只有它要关思考、限输出长度（其它服务商不认这些参数）。 */
  fun isLocalGatewayUrl(url: String): Boolean = gatewayLabel(url) != "接口"

  /** 连接超时：公网隧道要过 Cloudflare 边缘 + TLS 握手（实测 0.5–3 秒），给 15 秒；局域网/本机 4 秒，离开 Wi-Fi 时不用干等。 */
  fun connectTimeoutMs(url: String): Int = if (url.trim().lowercase().startsWith("https://")) 15_000 else 1_500

  /**
   * 4.4.21：等响应头最多 20 秒。公网隧道会把请求排队（实测 52 秒都没送到网关），
   * 原来等头也吃 readTimeout=120 秒，用户就只能干看「还在想」两分钟。
   * 这段只兜「要头」，拿到头之后按多久没字节算（冷启动仍给 120 秒）。
   */
  const val HEADER_WAIT_MS: Int = 20_000

  /** 这一路的返回算不算失败：sendRequest 用 "ERR:…" 表达 HTTP 层失败，不能当成功直接 break。 */
  fun isEntryFailure(text: String): Boolean = text.startsWith("ERR:")

  /** 4.4.22 P0-1：连接阶段就失败（DNS 失败/拒绝连接/连接超时）——请求肯定没送到，才允许换下一个入口重发。 */
  class GatewayNotDelivered(cause: Throwable) : Exception(cause)

  /** 4.4.22 P0-1：一次入口尝试的结局。 */
  enum class GatewayAttempt { OK, HTTP_RESPONSE, CONNECT_FAILED, FAILED_AFTER_SEND }

  /**
   * 4.4.22 P0-1：网关换入口规则 —— 只有连接阶段失败（请求肯定没送到）才换下一个入口；
   * 收到 HTTP 响应（哪怕 4xx/5xx）或连上之后才失败（等头超时/读超时/断流）都不重发，
   * 免得单 slot 被同一个问题的多个 POST 排队占满（以前一次提问最多 3×3=9 个 POST）。
   */
  fun gatewayNextEntryAllowed(attempt: GatewayAttempt): Boolean = attempt == GatewayAttempt.CONNECT_FAILED

  /** 网络异常 → 一句人话原因（给「没连上」文案用；异常类名另写日志）。 */
  fun errorBrief(error: Throwable?): String = when (error) {
    null -> "连不上"
    is java.net.SocketTimeoutException -> "超时"
    is java.net.ConnectException -> "连不上"
    is java.net.UnknownHostException -> "域名解析失败"
    is javax.net.ssl.SSLException -> "加密握手失败"
    else -> "网络错误"
  }

  /** 全部入口都失败时的文案：开头保持「没连上」（TS 层据此自动重试），括号里写明每个入口为什么没成。 */
  fun allFailedMessage(failures: List<Pair<String, String>>): String {
    if (failures.isEmpty()) return "没连上，稍后再试。"
    return "没连上，稍后再试。（" + failures.joinToString("；") { it.first + it.second } + "）"
  }

  /** 界面上的失败提示气泡，不是模型说的话：绝不能作为对话历史喂给模型，否则模型会照着复读。 */
  fun isFailedReplyText(text: String): Boolean {
    val t = text.trim()
    return t == "已停止。" ||
      t.startsWith("这一轮没能完成") ||
      t.startsWith("没连上，稍后再试") ||
      t.startsWith("没答上来，稍后再试") ||
      t.startsWith("暂时答不了，稍后再试") ||
      t.startsWith("回答到一半断了") ||
      t.startsWith("上一轮的问题没送到电脑") ||
      t.startsWith("上一轮在电脑上只算到一半") ||
      t.startsWith("上一轮的结果还没取回来")
  }

  /**
   * 4.4.29：原生悬浮卡逐字上屏，每次画几个字。
   * 引擎每个 SSE 事件只有 1–4 个字（实测平均 1.54），按 16ms 节奏吐 1 个字就够顺；
   * 落后多了（隧道一次冲进来一整段）按 1/5 追赶，最多 12 字，避免尾巴拖太久。
   */
  fun typewriterStep(backlog: Int): Int {
    if (backlog <= 0) return 0
    if (backlog <= 4) return 1
    return minOf(12, maxOf(2, backlog / 5))
  }

  /** P2：一轮问答的存档 id（放进 X-Zlk-Turn 请求头，电脑端存成 turns/<id>.json，被杀重开凭它取回结果）。 */
  fun newTurnId(now: Long = System.currentTimeMillis()): String {
    val tail = java.util.UUID.randomUUID().toString().replace("-", "").take(6)
    return "t" + java.lang.Long.toString(now, 36) + tail
  }

  /** P3：SSE 一行 → data 负载原文（含 [DONE]，只做去空白）；不是 data 行或空负载返回 null。 */
  fun sseDataPayload(line: String): String? {
    val t = line.trim()
    if (!t.startsWith("data:")) return null
    val payload = t.substring(5).trim()
    return payload.ifEmpty { null }
  }

  /** P3：SSE 一行 → data 负载；非 data 行、空负载、[DONE] 都返回 null。 */
  fun ssePayload(line: String): String? {
    val payload = sseDataPayload(line) ?: return null
    return if (payload == "[DONE]") null else payload
  }

  /** P3：从一条 SSE data 负载里取正文增量（choices[0].delta.content）；手写解析，不依赖 org.json。 */
  fun sseContentDelta(payload: String): String {
    val deltaKey = payload.indexOf("\"delta\"")
    if (deltaKey < 0) return ""
    val braceStart = payload.indexOf('{', deltaKey)
    if (braceStart < 0) return ""
    val contentKey = payload.indexOf("\"content\"", braceStart)
    if (contentKey < 0) return ""
    var i = contentKey + "\"content\"".length
    while (i < payload.length && payload[i].isWhitespace()) i++
    if (i >= payload.length || payload[i] != ':') return ""
    i++
    while (i < payload.length && payload[i].isWhitespace()) i++
    if (i >= payload.length || payload[i] != '"') return ""
    return readJsonString(payload, i + 1)
  }

  private fun readJsonString(s: String, start: Int): String {
    val sb = StringBuilder()
    var i = start
    while (i < s.length) {
      val c = s[i]
      if (c == '"') return sb.toString()
      if (c == '\\') {
        i++
        if (i >= s.length) break
        when (val e = s[i]) {
          'n' -> sb.append('\n')
          't' -> sb.append('\t')
          'r' -> sb.append('\r')
          'b' -> sb.append('\b')
          'f' -> sb.append('\u000C')
          '"' -> sb.append('"')
          '\\' -> sb.append('\\')
          '/' -> sb.append('/')
          'u' -> {
            if (i + 4 < s.length) {
              val code = s.substring(i + 1, i + 5).toIntOrNull(16)
              if (code != null) { sb.append(code.toChar()); i += 4 } else sb.append('u')
            }
          }
          else -> sb.append(e)
        }
      } else {
        sb.append(c)
      }
      i++
    }
    return sb.toString()
  }

  /** 4.4.18 追踪：一次模型调用的 id（与 TS 侧 newCallId 同规则），纯函数便于单测。 */
  fun newCallId(now: Long = System.currentTimeMillis(), tail: String = java.util.UUID.randomUUID().toString().replace("-", "").take(4)): String {
    return "c" + java.lang.Long.toString(now, 36) + tail.lowercase()
  }

  /** 4.4.18 追踪：一行日志（毫秒时间戳 + callId + 阶段 + 元信息），压掉换行、超长截断；不含正文。 */
  fun traceLine(callId: String, stage: String, detail: String = "", now: Long = System.currentTimeMillis()): String {
    val d = detail.replace(Regex("[\\r\\n\\t]+"), " ").replace(Regex(" {2,}"), " ").trim().take(200)
    val id = callId.ifBlank { "-" }
    return "[ZlkTrace] $now $id ${stage.ifBlank { "-" }}" + if (d.isNotEmpty()) " $d" else ""
  }

  /**
   * 4.4.19 流式停顿看门狗（学 Mika：保活不算进展）。
   * 只有带内容的 data 行（以及电脑端明确说「模型已就绪」的 zlk-ready 标记）算进展；
   * 注释行、空行、event/id/retry 行这类保活最多把等待撑到 limit，超时就当网络超时处理（换入口/重试），不再无限干等。
   * 首块之前给 [beforeFirstMs]（家里 35B 冷启动实测会到 60 秒，保活由网关每 5 秒发一次，所以这里给 120 秒），出字之后只给 [afterFirstMs]。
   */
  class SseWatch(
    private val beforeFirstMs: Long = 120_000L,
    private val afterFirstMs: Long = 15_000L,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
  ) {
    private var lastAt = now()
    private var sawData = false
    val limitMs: Long get() = if (sawData) afterFirstMs else beforeFirstMs
    fun onData() { lastAt = now(); sawData = true }
    fun idleMs(): Long = now() - lastAt
    fun overLimit(): Boolean = limitMs > 0 && idleMs() > limitMs
  }

  data class SseReadResult(val chunks: Int, val chars: Int, val sawDone: Boolean, val elapsedMs: Long)

  /**
   * 4.4.19 读 SSE（两条链路共用，纯逻辑可单测）：
   * 1) 见到 data: [DONE] 立刻收尾，不等对端关连接（隧道常常发完终态还静默挂着）；
   * 2) 只有真内容算进展，只来保活就按 SseWatch 判超时；
   * 3) 超时按「多久没有新内容」算，不按整轮总时长；
   * 4) 取消由调用方 disconnect 连接（本函数读到 null/异常自然退出）。
   */
  fun readSse(
    readLine: () -> String?,
    onPayload: (String) -> Unit,
    beforeFirstMs: Long = 120_000L,
    afterFirstMs: Long = 15_000L,
    now: () -> Long = { System.nanoTime() / 1_000_000 },
    onLine: ((String) -> Unit)? = null,
    watch: SseWatch? = null,
  ): SseReadResult {
    val started = now()
    // 4.4.22：调用方可传入同一个 watch，用独立线程在看门狗超时时 disconnect()，真正打断阻塞的 readLine()
    val w = watch ?: SseWatch(beforeFirstMs, afterFirstMs, now)
    var chunks = 0
    var chars = 0
    var sawDone = false
    while (true) {
      val line = readLine() ?: break
      onLine?.invoke(line)
      // 4.4.22：终止标记统一按 data 负载判断，兼容 `data:[DONE]`、`data:   [DONE]`、CRLF
      val raw = sseDataPayload(line)
      if (raw == "[DONE]") { sawDone = true; break }
      if (line.contains("zlk-ready")) w.onData()
      if (raw == null) {
        if (w.overLimit()) throw java.net.SocketTimeoutException("SSE 停住 ${w.idleMs() / 1000} 秒没有新内容（只收到保活）")
        continue
      }
      w.onData()
      chunks++
      chars += raw.length
      onPayload(raw)
    }
    return SseReadResult(chunks, chars, sawDone, now() - started)
  }
}