/**
 * 3.0 课醒「答案生成」（旧需求清单：点名本地识别，答案生成进 3.0）：
 * 课醒原文只做本地规则提取；参考解答由用户主动点击按钮后生成，绝不后台偷跑模型。
 * 优先走 2.0 云端模型中转（本机服务端已挂免费本地模型，Key 不下发手机），未登录云端时走本机「课堂 AI」配置的 Key。
 */
import type { ChatMessage } from './contextCompactor'
import { createModelRequester } from './modelClient'
import { readClassAiConfig } from '../classAi'
import { readCloudSettings, readCloudToken } from '../cloud/cloudClient'
import { loadAgentSettings } from './localAgentData'
import { KEQING_KIND_LABELS, type KeqingEvent } from './keqing'

export function buildKeqingAnswerMessages(ev: Pick<KeqingEvent, 'kind' | 'summary' | 'quote' | 'course' | 'dueDate'>): ChatMessage[] {
  return [
    {
      role: 'system',
      content:
        '你是大学课程助教。根据老师在课堂上的原话或通知摘要，给出实用的「参考解答 / 准备清单 / 解题与复习方向」。' +
        '规则：1) 只依据给出的课堂信息作答，老师没说的硬性要求（分值、字数、截止时间）不要编造；' +
        '2) 如果是考试/复习重点，给知识框架、高频考点和易错点提纲；如果是作业/实验报告，给解题步骤、报告结构或实验准备清单；' +
        '3) 若原话信息不足，先给可执行的通用模板，并列出需要向老师/同学确认的 2–3 个问题；' +
        '4) 中文作答，条理清晰，控制在 350 字以内，方便直接查看或存成笔记。',
    },
    {
      role: 'user',
      content: [
        `类型：${KEQING_KIND_LABELS[ev.kind] || ev.kind}`,
        ev.course ? `课程：${ev.course}` : '',
        ev.dueDate ? `解析出的时间：${ev.dueDate}` : '',
        `摘要：${ev.summary}`,
        ev.quote ? `课堂原话片段：${ev.quote}` : '',
      ].filter(Boolean).join('\n'),
    },
  ]
}

export async function generateKeqingAnswer(ev: KeqingEvent): Promise<{ text: string; via: 'cloud' | 'direct' }> {
  const cs = readCloudSettings()
  const token = readCloudToken()
  const wantCloud = loadAgentSettings().modelMode === 'cloud' || cs.modelMode === 'cloud'
  const canCloud = Boolean(cs.baseUrl && token)
  if (wantCloud && !canCloud) {
    throw new Error('已选云端中转但还没登录或填服务器地址：请到「云端中心」登录，或在下方切换/配置本机课堂 AI Key')
  }
  if (!wantCloud && !readClassAiConfig().apiKey && !canCloud) {
    // 本机没 Key 但本机云端可用时也优先用云端兜底，减少用户重复配置
    if (!canCloud) throw new Error('还没可用模型：请先在「设置 → 课堂 AI」填 Key，或到「云端中心」登录本机云服务器（本机已配好模型中转，填局域网地址即可用）')
  }
  const useCloud = wantCloud ? canCloud : Boolean(canCloud && !readClassAiConfig().apiKey)
  const req = useCloud
    ? createModelRequester({ mode: 'cloud', cloudBaseUrl: cs.baseUrl, cloudToken: token })
    : createModelRequester({ mode: 'direct' })
  const res = await req(buildKeqingAnswerMessages(ev), undefined, { toolChoice: 'none' })
  const text = (res.content || '').trim()
  if (!text) throw new Error('模型这次返回了空内容，请再点一次重试')
  return { text, via: useCloud ? 'cloud' : 'direct' }
}
