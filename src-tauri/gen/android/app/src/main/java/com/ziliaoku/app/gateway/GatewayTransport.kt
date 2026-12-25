package com.ziliaoku.app.gateway

import com.ziliaoku.app.floating.FloatingBallLogic
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/**
 * 4.4.25 P2：唯一模型网关传输层 —— 窗口链路（AiBridge，JS Agent）和原生悬浮卡（FloatingBallService）都走这一份。
 * 以前两边各抄了一套 HttpURLConnection / 候选入口 / 看门狗 / 错误文案，改一处忘一处。
 * 这里只保留一份规则：
 * - 候选入口按 gatewayCandidates 顺序（局域网 → 公网隧道）；只有连接阶段失败（请求肯定没送到）才换入口；
 * - 等响应头 20s（HEADER_WAIT_MS），拿到头后流式按 SseWatch 看门狗判停，[DONE] 即收尾；
 * - 失败一律归类成结构化 Failure（kind / http / entry / phase / delivered / message），和 TS 侧 AgentError 对齐；
 * - 取消由调用方 disconnect 连接（本层通过 isCancelled() 把结果标成 cancelled，不当网络错报）。
 */
object GatewayTransport {
  const val KIND_CANCELLED = "cancelled"
  const val KIND_NOT_DELIVERED = "not_delivered"
  const val KIND_TIMEOUT = "timeout"
  const val KIND_STREAM_BROKEN = "stream_broken"
  const val KIND_AUTH = "auth"
  const val KIND_RATE_LIMITED = "rate_limited"
  const val KIND_BAD_REQUEST = "bad_request"
  const val KIND_SERVER = "server"
  const val KIND_UNKNOWN = "unknown"

  /** 4.4.25 P1-7：结构化失败（kind/http/entry/phase/delivered/message），走 __zlkAiError 回给 JS。 */
  data class Failure(
    val kind: String,
    val message: String,
    val http: Int? = null,
    val entry: String? = null,
    val phase: String? = null,
    val delivered: Boolean = false,
  ) {
    fun toJson(): String = JSONObject().apply {
      put("kind", kind)
      put("message", message.take(300))
      if (http != null) put("http", http)
      if (!entry.isNullOrBlank()) put("entry", entry)
      if (!phase.isNullOrBlank()) put("phase", phase)
      put("delivered", delivered)
    }.toString()
  }

  sealed class Outcome {
    /** text：流式 = 累积正文；非流式 = 响应原文。delivered = 是否已经出过正文。 */
    class Ok(val text: String, val entry: String, val delivered: Boolean) : Outcome()
    class Err(val failure: Failure, val failures: List<Pair<String, String>> = emptyList()) : Outcome()
  }

  private class NotDelivered(val error: Throwable) : Exception(error)
  private class Failed(val failure: Failure) : Exception(failure.message)

  fun kindForHttp(code: Int): String = when (code) {
    401, 403 -> KIND_AUTH
    429 -> KIND_RATE_LIMITED
    in 400..499 -> KIND_BAD_REQUEST
    in 500..599 -> KIND_SERVER
    else -> KIND_UNKNOWN
  }

  /** HTTP 非 2xx → 结构化失败：按状态码给不同人话文案（401 / 429 / 409 / 5xx 各不相同）。 */
  fun httpFailure(code: Int, response: String, entry: String): Failure {
    val detail = try {
      val obj = JSONObject(response)
      val error = obj.opt("error")
      when (error) {
        is JSONObject -> error.optString("message", "")
        is String -> error
        else -> obj.optString("message", "")
      }
    } catch (_: Throwable) {
      response.replace(Regex("<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim()
    }.take(180)
    val suffix = if (detail.isNotBlank()) "：$detail" else ""
    val msg = when (code) {
      401, 403 -> "模型接口拒绝访问（HTTP $code）$suffix"
      404 -> "模型接口地址不对（HTTP 404）$suffix"
      429 -> "请求太频繁，被限流了（HTTP 429）$suffix"
      409 -> "电脑上还在处理这次调用（HTTP 409）$suffix"
      in 500..599 -> "模型接口报错（HTTP $code）$suffix"
      else -> "模型接口报错（HTTP $code）$suffix"
    }
    return Failure(kind = kindForHttp(code), message = msg, http = code, entry = entry, phase = "headers", delivered = true)
  }

  /**
   * POST 到模型网关（自动按候选顺序换入口）。
   * @param onPayload 非空 = 想要流式：响应是 text/event-stream 时每条 data 负载回调一次（不含 [DONE]）
   * @param onConn 连接登记回调：开始送 null，结束时 null（AiBridge 用来记 live 连接，取消时 disconnect）
   * @param isCancelled 该次请求是否已被用户取消
   * @param trace 阶段日志（stage, detail）
   */
  fun post(
    url: String,
    body: String,
    apiKey: String,
    turnId: String = "",
    callId: String = "",
    onPayload: ((String) -> Unit)? = null,
    onConn: ((HttpURLConnection?) -> Unit)? = null,
    isCancelled: () -> Boolean = { false },
    trace: (String, String) -> Unit = { _, _ -> },
  ): Outcome {
    val failures = ArrayList<Pair<String, String>>()
    for (candidate in FloatingBallLogic.gatewayCandidates(url)) {
      if (isCancelled()) {
        trace("cancelled", "cancel-before-entry")
        return Outcome.Err(Failure(kind = KIND_CANCELLED, message = "已取消本次请求", phase = "connect"), failures)
      }
      val label = FloatingBallLogic.gatewayLabel(candidate)
      try {
        return postOnce(candidate, label, body, apiKey, turnId, callId, onPayload, onConn, isCancelled, trace)
      } catch (e: NotDelivered) {
        // 连接阶段失败（DNS/拒绝连接/连接超时）：请求肯定没送到，允许换下一个入口
        val cause = e.error
        failures.add(label to FloatingBallLogic.errorBrief(cause))
        trace("error", "connect-fail label=$label type=${cause.javaClass.simpleName} msg=${(cause.message ?: "").take(120)}")
      } catch (e: Failed) {
        val f = e.failure
        if (f.kind != KIND_CANCELLED) trace("error", "fail label=$label kind=${f.kind} phase=${f.phase ?: "-"} http=${f.http ?: "-"} delivered=${f.delivered} msg=${f.message.take(120)}")
        return Outcome.Err(f, failures)
      } catch (e: Throwable) {
        trace("error", "unknown label=$label type=${e.javaClass.simpleName} msg=${(e.message ?: "").take(120)}")
        return Outcome.Err(Failure(kind = KIND_UNKNOWN, message = "模型请求失败：${(e.message ?: e.javaClass.simpleName).take(120)}", entry = label, phase = "connect"), failures)
      }
    }
    return Outcome.Err(Failure(kind = KIND_NOT_DELIVERED, message = FloatingBallLogic.allFailedMessage(failures), phase = "connect", delivered = false), failures)
  }

  /** 面板类 GET（查轮次存档 /agent/turn/<id> 等）：主入口失败就换下一个入口；非 2xx 直接按结构化失败返回。 */
  fun get(url: String, apiKey: String, readTimeoutMs: Int = 15_000): Outcome {
    val failures = ArrayList<Pair<String, String>>()
    for (candidate in FloatingBallLogic.gatewayCandidates(url)) {
      val label = FloatingBallLogic.gatewayLabel(candidate)
      val conn = try { URL(candidate).openConnection() as HttpURLConnection } catch (e: Throwable) {
        failures.add(label to FloatingBallLogic.errorBrief(e)); continue
      }
      try {
        conn.connectTimeout = FloatingBallLogic.connectTimeoutMs(candidate)
        conn.readTimeout = readTimeoutMs
        conn.requestMethod = "GET"
        if (apiKey.isNotBlank()) conn.setRequestProperty("Authorization", "Bearer $apiKey")
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val response = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() }.orEmpty()
        if (code in 200..299) return Outcome.Ok(response, label, false)
        return Outcome.Err(httpFailure(code, response, label), failures)
      } catch (e: Throwable) {
        failures.add(label to FloatingBallLogic.errorBrief(e))
      } finally {
        runCatching { conn.disconnect() }
      }
    }
    return Outcome.Err(Failure(kind = KIND_NOT_DELIVERED, message = FloatingBallLogic.allFailedMessage(failures), phase = "connect"), failures)
  }

  private fun postOnce(
    candidate: String,
    label: String,
    body: String,
    apiKey: String,
    turnId: String,
    callId: String,
    onPayload: ((String) -> Unit)?,
    onConn: ((HttpURLConnection?) -> Unit)?,
    isCancelled: () -> Boolean,
    trace: (String, String) -> Unit,
  ): Outcome {
    val target = runCatching { URL(candidate) }.getOrNull()
      ?: throw Failed(Failure(kind = KIND_BAD_REQUEST, message = "接口地址不对", entry = label, phase = "connect"))
    val scheme = target.protocol.lowercase()
    if (scheme != "http" && scheme != "https") throw Failed(Failure(kind = KIND_BAD_REQUEST, message = "接口地址不对", entry = label, phase = "connect"))
    if (body.length > 400_000) throw Failed(Failure(kind = KIND_BAD_REQUEST, message = "内容太长", entry = label, phase = "connect"))
    val conn = target.openConnection() as HttpURLConnection
    conn.connectTimeout = FloatingBallLogic.connectTimeoutMs(candidate)
    // 4.4.21：等响应头只给 20 秒（隧道会排队，不能让它拖 2 分钟）；拿到头之后才放宽到 120 秒给冷启动。
    conn.readTimeout = FloatingBallLogic.HEADER_WAIT_MS
    conn.requestMethod = "POST"
    conn.doOutput = true
    conn.setRequestProperty("Content-Type", "application/json; charset=utf-8")
    if (turnId.isNotBlank()) conn.setRequestProperty("X-Zlk-Turn", turnId)
    if (callId.isNotBlank()) conn.setRequestProperty("X-Zlk-Call", callId)
    if (apiKey.isNotBlank()) conn.setRequestProperty("Authorization", "Bearer $apiKey")
    val t0 = System.currentTimeMillis()
    trace("entry", "label=$label host=$candidate")
    trace("post", "connectTimeout=${conn.connectTimeout}ms readTimeout=${conn.readTimeout}ms body=${body.length}B")
    onConn?.invoke(conn)
    try {
      // 4.4.22 P0-1：单独走连接阶段；连不上 = 请求肯定没送到，抛 NotDelivered 让外层换下一个入口
      try { conn.connect() } catch (e: Throwable) { throw NotDelivered(e) }
      try {
        conn.outputStream.use { it.write(body.toByteArray(StandardCharsets.UTF_8)) }
      } catch (e: Throwable) {
        throw NotDelivered(e)
      }
      val code = try {
        conn.responseCode
      } catch (e: Throwable) {
        // 连上了但等响应头超时 / 被掐断：请求已送到，不换入口重发
        if (isCancelled()) throw Failed(Failure(kind = KIND_CANCELLED, message = "已取消本次请求", entry = label, phase = "headers", delivered = false))
        val brief = FloatingBallLogic.errorBrief(e)
        throw Failed(Failure(kind = KIND_TIMEOUT, message = "等电脑回话超时了（$label$brief），稍后再试。", entry = label, phase = "headers", delivered = false))
      }
      val ctype = (conn.contentType ?: "").lowercase()
      trace("headers", "http=$code ctype=${ctype.take(60)} after=${System.currentTimeMillis() - t0}ms")
      if (code !in 200..299) {
        val response = runCatching { conn.errorStream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } }.getOrNull().orEmpty()
        throw Failed(httpFailure(code, response, label))
      }
      conn.readTimeout = 120_000
      if (onPayload != null && ctype.contains("text/event-stream")) {
        return readStream(conn, label, t0, onPayload, isCancelled, trace)
      }
      val response = try {
        conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { it.readText() }
      } catch (e: Throwable) {
        if (isCancelled()) throw Failed(Failure(kind = KIND_CANCELLED, message = "已取消本次请求", entry = label, phase = "stream", delivered = false))
        val brief = FloatingBallLogic.errorBrief(e)
        throw Failed(Failure(kind = KIND_TIMEOUT, message = "电脑那边的连接断了（$label$brief），稍后再试。", entry = label, phase = "stream", delivered = false))
      }
      trace("stream-end", "non-stream bytes=${response.length} total=${System.currentTimeMillis() - t0}ms")
      return Outcome.Ok(response, label, false)
    } finally {
      onConn?.invoke(null)
      runCatching { conn.disconnect() }
    }
  }

  private fun readStream(
    conn: HttpURLConnection,
    label: String,
    t0: Long,
    onPayload: (String) -> Unit,
    isCancelled: () -> Boolean,
    trace: (String, String) -> Unit,
  ): Outcome {
    val sb = StringBuilder()
    var chunks = 0
    // 4.4.22：看门狗线程按 SseWatch 判停，超时直接断连接，打断阻塞的 readLine()
    val watch = FloatingBallLogic.SseWatch()
    val guard = Thread {
      try {
        while (true) {
          Thread.sleep(500)
          if (watch.overLimit()) {
            trace("error", "sse-stall idle=${watch.idleMs()}ms disconnect")
            runCatching { conn.disconnect() }
            break
          }
        }
      } catch (_: InterruptedException) { }
    }
    guard.isDaemon = true
    guard.start()
    try {
      val result = try {
        conn.inputStream.bufferedReader(StandardCharsets.UTF_8).use { reader ->
          FloatingBallLogic.readSse(
            readLine = { reader.readLine() },
            onPayload = { payload ->
              if (chunks == 0) trace("first-chunk", "after=${System.currentTimeMillis() - t0}ms payload=${payload.length}B")
              chunks++
              val piece = FloatingBallLogic.sseContentDelta(payload)
              if (piece.isNotEmpty()) sb.append(piece)
              onPayload(payload)
            },
            onLine = { line ->
              if (line.contains("[DONE]")) trace("done-marker", "chunks=$chunks after=${System.currentTimeMillis() - t0}ms")
            },
            beforeFirstMs = 120_000,
            watch = watch,
          )
        }
      } finally {
        guard.interrupt()
      }
      trace("stream-end", "chunks=${result.chunks} done=${result.sawDone} chars=${sb.length} total=${System.currentTimeMillis() - t0}ms")
      return Outcome.Ok(sb.toString(), label, chunks > 0)
    } catch (e: Throwable) {
      if (isCancelled()) {
        throw Failed(Failure(kind = KIND_CANCELLED, message = "已取消本次请求", entry = label, phase = "stream", delivered = chunks > 0))
      }
      val timeout = watch.overLimit() || (e is java.net.SocketTimeoutException && chunks == 0)
      val brief = FloatingBallLogic.errorBrief(e)
      val kind: String
      val msg: String
      when {
        chunks > 0 -> { kind = KIND_STREAM_BROKEN; msg = "回答到一半断了（$label$brief），再问一次试试。" }
        timeout -> { kind = KIND_TIMEOUT; msg = "等电脑回话超时了（$label$brief），稍后再试。" }
        else -> { kind = KIND_STREAM_BROKEN; msg = "电脑那边的连接断了（$label$brief），稍后再试。" }
      }
      throw Failed(Failure(kind = kind, message = msg, entry = label, phase = "stream", delivered = chunks > 0))
    }
  }
}