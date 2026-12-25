/**
 * P3 真流式：把 OpenAI 兼容的 SSE 增量（每行 `data: {...}`）累积成一份等价于非流式 chat.completion 的 JSON。
 * 这样上层的 parseChatCompletion / agentLoop / 工具调用一行都不用改：
 * 过程里每个正文增量喂给界面（一个字一个字出），结束后拿累积结果走原来的解析。
 * 纯逻辑，不碰 DOM / 网络，方便单测。
 */

type SseToolCallPiece = { index?: number; id?: string; function?: { name?: string; arguments?: string } }
type SseDelta = { content?: unknown; tool_calls?: SseToolCallPiece[] }
type SseChunk = { error?: string | { message?: string; code?: string }; choices?: Array<{ delta?: SseDelta }> }

function textOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content.map(part => {
      if (typeof part === 'string') return part
      if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text
      return ''
    }).join('')
  }
  return ''
}

export class SseChatAccumulator {
  private content = ''
  private calls: { id: string; name: string; arguments: string }[] = []
  private error = ''
  private done = false

  /** 喂入一条 data 负载（已去掉 `data:` 前缀），返回本次新增的正文增量；没有新增返回空串。 */
  feed(payload: string): string {
    const text = payload.trim()
    if (!text) return ''
    if (text === '[DONE]') { this.done = true; return '' }
    let chunk: SseChunk
    try { chunk = JSON.parse(text) as SseChunk } catch { return '' }
    if (!chunk || typeof chunk !== 'object') return ''
    if (chunk.error) {
      const err = chunk.error
      const msg = typeof err === 'string' ? err : (err.message || '模型服务端报错')
      const code = typeof err === 'object' && err.code ? ` (${err.code})` : ''
      this.error = `模型接口报错：${msg.slice(0, 240)}${code}`
      return ''
    }
    const delta = chunk.choices?.[0]?.delta
    if (!delta || typeof delta !== 'object') return ''
    if (Array.isArray(delta.tool_calls)) {
      for (const piece of delta.tool_calls) {
        if (!piece || typeof piece !== 'object') continue
        const index = typeof piece.index === 'number' && piece.index >= 0 ? piece.index : this.calls.length
        while (this.calls.length <= index) this.calls.push({ id: '', name: '', arguments: '' })
        const slot = this.calls[index]
        if (typeof piece.id === 'string' && piece.id) slot.id = piece.id
        const fn = piece.function
        if (fn && typeof fn === 'object') {
          if (typeof fn.name === 'string' && fn.name) slot.name += fn.name
          if (typeof fn.arguments === 'string' && fn.arguments) slot.arguments += fn.arguments
        }
      }
    }
    const piece = textOfContent(delta.content)
    if (piece) { this.content += piece; return piece }
    return ''
  }

  get streamedText(): string { return this.content }
  get isDone(): boolean { return this.done }
  get errorMessage(): string { return this.error }

  /** 收尾：拼出等价于非流式响应的 JSON 文本（parseChatCompletion 可直接解析）；中途报过错就抛出来。 */
  toCompletionJson(): string {
    if (this.error) throw new Error(this.error)
    const toolCalls = this.calls.filter(call => call.name).map((call, index) => ({
      id: call.id || `call_stream_${index}`,
      type: 'function',
      function: { name: call.name, arguments: call.arguments || '{}' },
    }))
    const message: Record<string, unknown> = { role: 'assistant', content: this.content }
    if (toolCalls.length) message.tool_calls = toolCalls
    return JSON.stringify({ choices: [{ message }] })
  }
}