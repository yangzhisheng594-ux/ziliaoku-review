import { useCallback, useEffect, useState } from 'react'
import { BellRing, Check, FileSearch, Plus, Radar, Trash2, UploadCloud, Volume2 } from 'lucide-react'
import {
  buildDeadlineRadar, formatDaysLeft, RADAR_SOURCE_LABELS, radarRiskLabel, ymdFromLocalDate,
  type CustomDeadline, type RadarItem,
} from './lib/agent/deadlineRadar'
import { detectKeqing, KEQING_KIND_LABELS, keqingHighlightTerms, mergeKeqingEvents, type KeqingEvent } from './lib/agent/keqing'
import {
  buildRadarInputsAsync, loadCustomDeadlines, saveCustomDeadlines,
  loadKeqingEvents, saveKeqingEvents, loadKeqingHighlights, saveKeqingHighlights, loadRecentTranscripts,
} from './lib/agent/localAgentData'
import { loadTodos, saveTodos } from './lib/tools'
import { getDocuments, loadDocumentBlob, putNote, type DocumentRecord } from './lib/storage'
import { generateKeqingAnswer } from './lib/agent/keqingAnswer'
import { extractDocumentSections } from './lib/searchExtract'
import { getAll, type Recording } from './lib/localStore'
import { cloudClient } from './lib/cloud/cloudClient'
import {
  cancelDiarization, isNativeDiarizationBridgePresent, nativeDiarModelStatus,
  runDiarizationOnPcm, startNativeDiarModelDownload, subscribeDiarEvents, type DiarSegment,
} from './lib/nativeDiarization'
import './nextPages.css'

type PdfHit = { page: number; hits: string[] }

export function RadarPage({ onOpenPdfPage }: { onOpenPdfPage?: (docId: string, page: number) => void } = {}) {
  const [tab, setTab] = useState<'radar' | 'keqing' | 'voiceprint'>('radar')
  const [radar, setRadar] = useState<RadarItem[]>([])
  const [custom, setCustom] = useState<CustomDeadline[]>(() => loadCustomDeadlines())
  const [customTitle, setCustomTitle] = useState('')
  const [customDate, setCustomDate] = useState(ymdFromLocalDate(new Date(Date.now() + 3 * 86400000)))
  const [customCourse, setCustomCourse] = useState('')
  const [msg, setMsg] = useState('')

  const [keqing, setKeqing] = useState<KeqingEvent[]>(() => loadKeqingEvents())
  const [pasteText, setPasteText] = useState('')
  const [courseName, setCourseName] = useState('')
  const [transcriptSources, setTranscriptSources] = useState<{ id: string; title: string; transcript: string; createdAt: number }[]>([])
  const [selectedTranscript, setSelectedTranscript] = useState('')

  const [highlightTerms, setHighlightTerms] = useState<string[]>(() => loadKeqingHighlights())
  const [newTerm, setNewTerm] = useState('')
  const [pdfs, setPdfs] = useState<DocumentRecord[]>([])
  const [selectedPdfId, setSelectedPdfId] = useState('')
  const [pdfHits, setPdfHits] = useState<PdfHit[]>([])
  const [pdfHitsDocId, setPdfHitsDocId] = useState('')
  const [scanningPdf, setScanningPdf] = useState(false)
  const [kqAnswers, setKqAnswers] = useState<Record<string, { text: string; via: 'cloud' | 'direct' }>>({})
  const [kqAnsweringId, setKqAnsweringId] = useState('')

  const [diarStatus, setDiarStatus] = useState(() => nativeDiarModelStatus())
  const [segUrl, setSegUrl] = useState('')
  const [embUrl, setEmbUrl] = useState('')
  const [pcmRecordings, setPcmRecordings] = useState<Recording[]>([])
  const [selectedPcm, setSelectedPcm] = useState('')
  const [diarSeconds, setDiarSeconds] = useState(600)
  const [diarState, setDiarState] = useState('')
  const [diarSegments, setDiarSegments] = useState<DiarSegment[]>([])
  const [cloudAudio, setCloudAudio] = useState<File | null>(null)
  const [cloudDiarResult, setCloudDiarResult] = useState<string>('')
  const [cloudDiarBusy, setCloudDiarBusy] = useState(false)
  const [radarRefreshing, setRadarRefreshing] = useState(false)
  const [keqingOnlyPending, setKeqingOnlyPending] = useState(false)

  const refreshRadar = useCallback(async () => {
    const inputs = await buildRadarInputsAsync()
    setRadar(buildDeadlineRadar(inputs, new Date()))
    setCustom(loadCustomDeadlines())
    setKeqing(loadKeqingEvents())
  }, [])

  useEffect(() => { void refreshRadar() }, [refreshRadar])
  useEffect(() => {
    void loadRecentTranscripts().then(setTranscriptSources)
    void getDocuments().then(docs => {
      const list = docs.filter(d => !d.deletedAt && (d.extension === 'pdf' || d.name.toLowerCase().endsWith('.pdf'))).slice(0, 50)
      setPdfs(list)
      if (list.length) setSelectedPdfId(list[0].id)
    }).catch(() => {})
    void getAll<Recording>('recordings').then(list => {
      const withPcm = list.filter(r => r.pcmPath)
      setPcmRecordings(withPcm)
      if (withPcm.length) setSelectedPcm(withPcm[0].pcmPath || '')
    }).catch(() => {})

    const unsubscribe = subscribeDiarEvents({
      onSegmentProgress: stage => setDiarState(`处理中：${stage}`),
      onDownloadProgress: m => setDiarState(m),
      onDownloadDone: () => {
        setDiarState('模型下载完成！')
        setDiarStatus(nativeDiarModelStatus())
      },
      onResult: r => {
        setDiarSegments(r.segments)
        setDiarState(`分轨完成：识别出 ${r.speakers} 位说话人，共 ${r.segments.length} 段${r.truncated ? '（已截取前段分析）' : ''}`)
      },
      onError: m => setDiarState(`出错：${m}`),
    })
    return unsubscribe
  }, [])

  const addCustom = () => {
    if (!customTitle.trim()) { setMsg('请先填写事项名称'); return }
    if (!customDate) { setMsg('请选择截止日期'); return }
    const item: CustomDeadline = {
      id: `cd-${Date.now()}`, title: customTitle.trim(), date: customDate,
      ...(customCourse.trim() ? { course: customCourse.trim() } : {}), createdAt: Date.now(),
    }
    const next = [item, ...custom]
    saveCustomDeadlines(next)
    setCustomTitle('')
    setMsg('已加入截止雷达')
    void refreshRadar()
  }

  const completeRadarTodo = (refId: string) => {
    saveTodos(loadTodos().map(t => t.id === refId ? { ...t, done: true, doneAt: Date.now() } : t))
    void refreshRadar()
  }

  const runDetectKeqing = (text: string, sourceCourse?: string) => {
    if (!text.trim()) { setMsg('请先粘贴课堂文稿或选择一条录音'); return }
    const found = detectKeqing(text, { now: new Date(), course: sourceCourse || courseName.trim() || undefined })
    const merged = mergeKeqingEvents(loadKeqingEvents(), found, Date.now())
    saveKeqingEvents(merged)
    const terms = keqingHighlightTerms(merged)
    const nextTerms = Array.from(new Set([...highlightTerms, ...terms])).slice(0, 60)
    setHighlightTerms(nextTerms)
    saveKeqingHighlights(nextTerms)
    setMsg(found.length ? `识别到 ${found.length} 条课醒候选（考试/作业/截止/报名/点名/划重点），已去重合并` : '这段文本里没识别出明确的作业/考试/截止时间表达')
    void refreshRadar()
  }

  const keqingToTodo = (ev: KeqingEvent) => {
    const todo = {
      id: `todo-kq-${ev.id}`, title: `【课醒】${ev.summary}`.slice(0, 60),
      due: ev.dueDate || ymdFromLocalDate(new Date(Date.now() + 86400000)),
      done: false, createdAt: Date.now(),
    }
    saveTodos([todo, ...loadTodos().filter(t => t.id !== todo.id)])
    const next = keqing.map(e => e.id === ev.id ? { ...e, handled: 'todo' as const } : e)
    saveKeqingEvents(next)
    setKeqing(next)
    setMsg('已转成待办，可在待办列表与截止雷达中查看')
    void refreshRadar()
  }

  const ignoreKeqing = (ev: KeqingEvent) => {
    const next = keqing.map(e => e.id === ev.id ? { ...e, handled: 'ignored' as const } : e)
    saveKeqingEvents(next)
    setKeqing(next)
    void refreshRadar()
  }

  const keqingToDeadline = (ev: KeqingEvent) => {
    const item: CustomDeadline = {
      id: `cd-kq-${ev.id}`, title: `【课醒】${ev.summary}`.slice(0, 60),
      date: ev.dueDate || ymdFromLocalDate(new Date(Date.now() + 86400000)),
      createdAt: Date.now(), ...(ev.course ? { course: ev.course } : {}),
    }
    const prev = loadCustomDeadlines().filter(c => c.id !== item.id)
    saveCustomDeadlines([item, ...prev])
    const next = keqing.map(e => e.id === ev.id ? { ...e, handled: 'deadline' as const } : e)
    saveKeqingEvents(next)
    setKeqing(next)
    setMsg('已加入截止雷达提醒（自定义截止项），并同步进主动提醒候选')
    void refreshRadar()
  }

  const runKeqingAnswer = async (ev: KeqingEvent) => {
    if (kqAnsweringId) return
    setKqAnsweringId(ev.id)
    setMsg(`正在为「${ev.summary.slice(0, 24)}」生成参考解答…`)
    try {
      const res = await generateKeqingAnswer(ev)
      setKqAnswers(prev => ({ ...prev, [ev.id]: res }))
      setMsg(`参考解答已生成（${res.via === 'cloud' ? '本机云端模型中转' : '本机课堂 AI Key'}）`)
    } catch (err) {
      setMsg(`生成解答失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setKqAnsweringId('')
    }
  }

  const saveKeqingAnswerNote = async (ev: KeqingEvent, text: string) => {
    try {
      await putNote({
        id: `note-kq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: `课醒参考：${ev.summary}`.slice(0, 50),
        content: `${ev.quote ? `课堂原话：${ev.quote}\n\n` : ''}${text}`,
        updatedAt: Date.now(), documentId: null,
      })
      setMsg('已存成笔记，可到「我的笔记」查看')
    } catch (err) {
      setMsg(`存笔记失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const scanPdfHighlights = async () => {
    const doc = pdfs.find(d => d.id === selectedPdfId)
    if (!doc) { setMsg('请先选择一份 PDF 资料'); return }
    if (!highlightTerms.length) { setMsg('请先识别课醒或手动添加重点关键词'); return }
    setScanningPdf(true)
    setPdfHits([])
    setMsg(`正在读取「${doc.name}」PDF 页文本并匹配 ${highlightTerms.length} 个重点词…`)
    try {
      const blob = await loadDocumentBlob(doc)
      const sections = await extractDocumentSections(blob, doc.name, doc.extension)
      const hitsByPage = new Map<number, Set<string>>()
      for (const sec of sections) {
        if (sec.locator.kind !== 'pdf') continue
        const matched = highlightTerms.filter(term => sec.content.includes(term))
        if (matched.length) {
          const page = sec.locator.page
          const bucket = hitsByPage.get(page) || new Set<string>()
          matched.forEach(m => bucket.add(m))
          hitsByPage.set(page, bucket)
        }
      }
      const result: PdfHit[] = Array.from(hitsByPage.entries()).sort((a, b) => a[0] - b[0]).map(([page, set]) => ({ page, hits: Array.from(set) }))
      setPdfHits(result)
      setPdfHitsDocId(doc.id)
      setMsg(result.length ? `在《${doc.name}》中找到 ${result.length} 页命中重点词` : `在这份 PDF 里没搜到这些词（扫描版无文字层 PDF 需先 OCR）`)
    } catch (err) {
      setMsg(`读取 PDF 失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setScanningPdf(false)
    }
  }

  const counts = {
    overdue: radar.filter(r => r.overdue).length,
    urgent: radar.filter(r => !r.overdue && r.daysLeft <= 2).length,
    week: radar.filter(r => !r.overdue && r.daysLeft > 2 && r.daysLeft <= 7).length,
  }

  return (
    <section className="np-page" data-page="radar">
      <div className="np-head">
        <div>
          <h1><Radar size={22} />Deadline 雷达 · 课醒 · 声纹</h1>
          <p>把考试、待办、自定义截止和课醒里老师口头布置的作业汇到一张雷达；课醒支持从课堂录音转写识别「下周五交作业/下周三考试/划重点」，一键转待办并在 PDF 资料里定位重点页。</p>
        </div>
      </div>
      <div className="np-tabs">
        <button type="button" className={`np-tab ${tab === 'radar' ? 'is-active' : ''}`} onClick={() => setTab('radar')}>Deadline 雷达</button>
        <button type="button" className={`np-tab ${tab === 'keqing' ? 'is-active' : ''}`} onClick={() => setTab('keqing')}>课醒识别（{keqing.filter(k => !k.handled).length} 未处理）</button>
        <button type="button" className={`np-tab ${tab === 'voiceprint' ? 'is-active' : ''}`} onClick={() => setTab('voiceprint')}><Volume2 size={13} style={{ verticalAlign: -2, marginRight: 4 }} />声纹说话人</button>
      </div>

      {msg && <div className="np-banner is-info">{msg}</div>}

      {tab === 'radar' && (
        <div>
          <div className="np-grid-stats">
            <div className="np-stat"><small>已逾期</small><b style={{ color: 'var(--wr-danger, #c93939)' }}>{counts.overdue}</b></div>
            <div className="np-stat"><small>48 小时内紧急</small><b style={{ color: 'var(--c-b45309)' }}>{counts.urgent}</b></div>
            <div className="np-stat"><small>3–7 天内</small><b style={{ color: 'var(--c-b45309)' }}>{counts.week}</b></div>
            <div className="np-stat"><small>合计在追踪</small><b>{radar.length}</b></div>
          </div>

          <div className="np-card">
            <div className="np-between">
              <h3 style={{ margin: 0 }}>加一条自定义截止（大作业 / 实验 / 竞赛）</h3>
              <button type="button" className="np-btn" disabled={radarRefreshing} onClick={() => {
                setRadarRefreshing(true)
                void refreshRadar().then(() => setMsg('雷达已重新汇总最新待办、考试、课醒与自定义截止')).finally(() => setRadarRefreshing(false))
              }}>{radarRefreshing ? '刷新中…' : '刷新雷达'}</button>
            </div>
            <div className="np-row" style={{ marginTop: 10 }}>
              <input className="np-input" style={{ flex: 2, minWidth: 180 }} placeholder="事项名称" value={customTitle} onChange={e => setCustomTitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addCustom() }} />
              <input type="date" className="np-input" value={customDate} onChange={e => setCustomDate(e.target.value)} />
              <input className="np-input" style={{ width: 130 }} placeholder="课程（可选）" value={customCourse} onChange={e => setCustomCourse(e.target.value)} />
              <button type="button" className="np-btn is-primary" onClick={addCustom}><Plus size={14} />添加</button>
            </div>
          </div>

          {radar.length === 0 && <p className="np-muted">近期没有任何截止事项。去加一条自定义截止，或添加待办/考试后回来看。</p>}
          {radar.map(item => (
            <div key={item.id} className="np-card">
              <div className="np-between">
                <div className="np-row">
                  <span className={`np-badge risk-${item.risk}`}>{item.overdue ? '已逾期' : radarRiskLabel(item.risk)}</span>
                  <span className="np-badge">{RADAR_SOURCE_LABELS[item.source] || item.source}</span>
                  <b>{item.title}</b>
                </div>
                <span className="np-muted">{item.dueDate} · {formatDaysLeft(item)}</span>
              </div>
              {item.note && <p className="np-muted" style={{ margin: '6px 0' }}>{item.note}</p>}
              {(item.source === 'todo' || item.source === 'custom') && (
                <button type="button" className="np-btn" style={{ marginTop: 6 }} onClick={() => {
                  if (item.source === 'todo') completeRadarTodo(item.refId || item.id)
                  else {
                    const next = custom.filter(c => c.id !== (item.refId || ''))
                    saveCustomDeadlines(next)
                    void refreshRadar()
                  }
                }}><Check size={14} />{item.source === 'todo' ? '勾掉完成' : '移除自定义项'}</button>
              )}
            </div>
          ))}
        </div>
      )}

      {tab === 'keqing' && (
        <div>
          <div className="np-card">
            <h3><BellRing size={16} style={{ verticalAlign: -3, marginRight: 5 }} />课堂「课醒」事件识别</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>本地规则解析，不花 Token。识别老师上课说的「下周五交实验报告」「12月30号期末考试」「今天要点名」「这部分考试重点画一下」等句子，并解析中文相对日期。</p>
            {transcriptSources.length > 0 && (
              <div className="np-row" style={{ marginBottom: 10 }}>
                <select className="np-select" style={{ flex: 1 }} value={selectedTranscript} onChange={e => setSelectedTranscript(e.target.value)}>
                  <option value="">— 选择一条课堂录音文稿 —</option>
                  {transcriptSources.map(t => <option key={t.id} value={t.id}>{t.title}（{new Date(t.createdAt).toLocaleDateString('zh-CN')}）</option>)}
                </select>
                <button type="button" className="np-btn" onClick={() => {
                  const found = transcriptSources.find(t => t.id === selectedTranscript)
                  if (found) { setPasteText(found.transcript); runDetectKeqing(found.transcript) }
                }}>识别所选录音</button>
              </div>
            )}
            <textarea className="np-textarea" placeholder="或粘贴课件/群公告/课堂转写文本…" value={pasteText} onChange={e => setPasteText(e.target.value)} />
            <div className="np-row" style={{ marginTop: 8 }}>
              <input className="np-input" placeholder="课程名（可选）" value={courseName} onChange={e => setCourseName(e.target.value)} />
              <button type="button" className="np-btn is-primary" onClick={() => runDetectKeqing(pasteText)}>立即识别课醒</button>
            </div>
          </div>

          <div className="np-row" style={{ justifyContent: 'space-between' }}>
            <p className="np-muted" style={{ margin: 0 }}>{keqing.length > 0 ? `共 ${keqing.length} 条课醒记录，${keqing.filter(k => !k.handled).length} 条未处理` : ''}</p>
            {keqing.length > 0 && <button type="button" className="np-btn" onClick={() => setKeqingOnlyPending(v => !v)}>{keqingOnlyPending ? '显示全部（含已处理）' : '只看未处理'}</button>}
          </div>
          {keqing.length === 0 && <p className="np-muted">还没有课醒记录：在上方粘贴课堂文字，或选择一条课堂录音文稿，点「立即识别课醒」。</p>}
          {keqing.slice().reverse().filter(ev => !keqingOnlyPending || !ev.handled).map(ev => (
            <div key={ev.id} className="np-card" style={{ opacity: ev.handled === 'ignored' ? 0.55 : 1 }}>
              <div className="np-between">
                <div className="np-row">
                  <span className={`np-badge ${ev.kind === 'exam' || ev.kind === 'assignment' ? 'risk-high' : ev.kind === 'keypoint' ? 'risk-medium' : ''}`}>{KEQING_KIND_LABELS[ev.kind]}</span>
                  {ev.course && <span className="np-badge">{ev.course}</span>}
                  <span className="np-muted">置信度 {Math.round(ev.confidence * 100)}%{ev.dueDate ? ` · 到期 ${ev.dueDate}` : ''}</span>
                  {ev.handled && <span className="np-badge risk-low">{ev.handled === 'todo' ? '已转待办' : ev.handled === 'deadline' ? '已加雷达提醒' : '已忽略'}</span>}
                </div>
                <div className="np-row">
                  {!ev.handled && (
                    <>
                      {(ev.kind === 'assignment' || ev.kind === 'exam' || ev.kind === 'deadline' || ev.kind === 'signup') && <button type="button" className="np-btn is-primary" onClick={() => keqingToTodo(ev)}>转成待办</button>}
                      {(ev.kind === 'assignment' || ev.kind === 'exam' || ev.kind === 'deadline' || ev.kind === 'signup') && <button type="button" className="np-btn" onClick={() => keqingToDeadline(ev)}>加入雷达提醒</button>}
                      <button type="button" className="np-btn" onClick={() => ignoreKeqing(ev)}>忽略</button>
                    </>
                  )}
                  <button type="button" className="np-btn" disabled={Boolean(kqAnsweringId)} onClick={() => void runKeqingAnswer(ev)}>{kqAnsweringId === ev.id ? '生成解答中…' : kqAnswers[ev.id] ? '重新生成解答' : 'AI 参考解答'}</button>
                </div>
              </div>
              <p style={{ marginBottom: kqAnswers[ev.id] ? 8 : 0 }}>{ev.summary}</p>
              {kqAnswers[ev.id] && (
                <div className="np-banner is-info" style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                  <div style={{ marginBottom: 6 }}><small>{kqAnswers[ev.id].via === 'cloud' ? '云端模型中转生成（用户主动触发）' : '本机模型生成（用户主动触发）'} · 仅供参考</small></div>
                  {kqAnswers[ev.id].text}
                  <div className="np-row" style={{ marginTop: 8 }}>
                    <button type="button" className="np-btn" onClick={() => { void navigator.clipboard?.writeText(kqAnswers[ev.id].text).then(() => setMsg('解答已复制')).catch(() => setMsg('复制失败，可手动选中复制')) }}>复制解答</button>
                    <button type="button" className="np-btn" onClick={() => void saveKeqingAnswerNote(ev, kqAnswers[ev.id].text)}>存为笔记</button>
                  </div>
                </div>
              )}
            </div>
          ))}
          {keqing.length > 0 && <button type="button" className="np-btn is-danger" onClick={() => { saveKeqingEvents([]); setKeqing([]); void refreshRadar() }}><Trash2 size={14} />清空课醒记录</button>}

          <div className="np-card" style={{ marginTop: 14 }}>
            <h3><FileSearch size={16} style={{ verticalAlign: -3, marginRight: 5 }} />重点标红页定位（本地 PDF）</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>把课醒抓到的「划重点」关键词（也可手动加词）拿去搜资料库里的 PDF 页文本，直接告诉你在第几页。</p>
            <div className="np-row" style={{ marginBottom: 10 }}>
              {highlightTerms.map(term => (
                <span key={term} className="np-badge" style={{ gap: 4 }}>{term}
                  <button type="button" style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, color: 'inherit' }} onClick={() => {
                    const next = highlightTerms.filter(t => t !== term)
                    setHighlightTerms(next); saveKeqingHighlights(next)
                  }}>×</button>
                </span>
              ))}
              <input className="np-input" style={{ width: 140 }} placeholder="手动加重点词" value={newTerm} onChange={e => setNewTerm(e.target.value)} />
              <button type="button" className="np-btn" disabled={!newTerm.trim()} onClick={() => {
                const next = Array.from(new Set([...highlightTerms, newTerm.trim()])).slice(0, 60)
                setHighlightTerms(next); saveKeqingHighlights(next); setNewTerm('')
              }}>加词</button>
            </div>
            <div className="np-row">
              <select className="np-select" style={{ flex: 1, minWidth: 200 }} value={selectedPdfId} onChange={e => setSelectedPdfId(e.target.value)}>
                {pdfs.map(d => <option key={d.id} value={d.id}>{d.course ? `[${d.course}] ` : ''}{d.name}</option>)}
              </select>
              <button type="button" className="np-btn is-primary" disabled={scanningPdf || !pdfs.length} onClick={() => void scanPdfHighlights()}>{scanningPdf ? '检索中…' : '在 PDF 中定位重点页'}</button>
            </div>
            {pdfHits.length > 0 && (
              <div className="np-stack" style={{ marginTop: 12 }}>
                {pdfHits.map(h => (
                  <div key={h.page} className="np-banner np-between" style={{ marginBottom: 0 }}>
                    <span><b>第 {h.page} 页</b> · 命中：{h.hits.join('、')}</span>
                    <button type="button" className="np-btn" disabled={!onOpenPdfPage || !pdfHitsDocId} onClick={() => onOpenPdfPage?.(pdfHitsDocId, h.page)}>打开第 {h.page} 页 ›</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'voiceprint' && (
        <div>
          <div className="np-card">
            <h3>本机离线声纹分轨（sherpa-onnx）</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>当前安装包为了瘦身未内置声纹模型，支持把模型文件下载到应用私有目录后从文件路径加载（不走 APK assets）。{!isNativeDiarizationBridgePresent() && '（当前不在已挂载新版桥的安卓 APP 内，显示的是桥接状态预览）'}</p>
            <div className={`np-banner ${diarStatus.available ? 'is-info' : 'is-warn'}`}>
              模型状态：{diarStatus.available ? '✅ 已就绪可用' : `未就绪 — ${diarStatus.detail}`}
            </div>
            <div className="np-stack">
              <label className="np-label">segmentation 模型下载地址（pyannote segmentation onnx 直链）<input className="np-input" placeholder="https://…/segmentation-3.0.onnx" value={segUrl} onChange={e => setSegUrl(e.target.value)} /></label>
              <label className="np-label">embedding 模型下载地址（speaker embedding onnx 直链）<input className="np-input" placeholder="https://…/3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx" value={embUrl} onChange={e => setEmbUrl(e.target.value)} /></label>
              <div className="np-row">
                <button type="button" className="np-btn is-primary" disabled={!segUrl.trim() || !embUrl.trim()} onClick={() => {
                  try { startNativeDiarModelDownload(segUrl, embUrl); setDiarState('开始下载声纹模型…') } catch (e) { setDiarState(e instanceof Error ? e.message : String(e)) }
                }}>下载模型到本机</button>
                <button type="button" className="np-btn" onClick={() => setDiarStatus(nativeDiarModelStatus())}>刷新模型状态</button>
              </div>
            </div>

            <div style={{ marginTop: 16 }}>
              <b style={{ fontSize: 13 }}>对录音 PCM 做说话人分轨</b>
              {pcmRecordings.length > 0 ? (
                <>
                  <div className="np-row" style={{ marginTop: 8 }}>
                    <select className="np-select" style={{ flex: 1 }} value={selectedPcm} onChange={e => setSelectedPcm(e.target.value)}>
                      {pcmRecordings.map(r => <option key={r.id} value={r.pcmPath}>{r.title}</option>)}
                    </select>
                    <input type="number" className="np-input" style={{ width: 110 }} value={diarSeconds} min={10} max={3600} onChange={e => setDiarSeconds(Number(e.target.value) || 600)} title="最多分析秒数" />
                    <button type="button" className="np-btn is-primary" disabled={!diarStatus.available || !selectedPcm} onClick={() => { setDiarState('开始声纹分轨…'); runDiarizationOnPcm(selectedPcm, diarSeconds) }}>开始本机分轨</button>
                    <button type="button" className="np-btn" onClick={() => { cancelDiarization(); setDiarState('已请求取消分轨') }}>取消</button>
                  </div>
                  {diarState && <div className="np-banner is-info" style={{ marginTop: 10 }}>{diarState}</div>}
                  {diarSegments.length > 0 && (
                    <div className="np-card" style={{ maxHeight: 260, overflowY: 'auto', marginTop: 10 }}>
                      {diarSegments.map((s, i) => <div key={i} className="np-muted" style={{ fontFamily: 'monospace' }}>说话人 {s.speaker + 1}：{(s.start / 1000).toFixed(1)}s – {(s.end / 1000).toFixed(1)}s</div>)}
                    </div>
                  )}
                </>
              ) : (
                <p className="np-muted">本机暂无可定位 PCM 文件的录音（手机安卓端课堂录音会自动保留原始 PCM 供离线分轨）。</p>
              )}
            </div>
          </div>

          <div className="np-card">
            <h3><UploadCloud size={16} style={{ verticalAlign: -3, marginRight: 5 }} />云端声纹服务（2.0 云中转）</h3>
            <p className="np-muted" style={{ marginTop: 0 }}>把音频文件发到云端配置的声纹接口分轨。云端未配置声纹服务时会如实提示 503，不会假装已分轨。</p>
            <input type="file" accept="audio/*,.pcm" onChange={e => setCloudAudio(e.target.files?.[0] || null)} />
            <div className="np-row" style={{ marginTop: 10 }}>
              <button type="button" className="np-btn is-primary" disabled={!cloudAudio || cloudDiarBusy} onClick={() => {
                if (!cloudAudio) return
                if (cloudAudio.size > 28 * 1024 * 1024) { setCloudDiarResult('文件过大：云端声纹请求体上限约 40 MB（base64 后），请上传不超过 28 MB 的音频片段（建议 3–5 分钟内的课堂片段）'); return }
                setCloudDiarBusy(true)
                setCloudDiarResult('正在上传音频并等待声纹服务分轨（最长约 3 分钟）…')
                const reader = new FileReader()
                reader.onerror = () => { setCloudDiarBusy(false); setCloudDiarResult('读取本地音频文件失败，请重选文件') }
                reader.onload = () => {
                  const base64 = String(reader.result || '').split(',')[1] || ''
                  cloudClient.voiceprintDiarize({ audioBase64: base64 })
                    .then(res => setCloudDiarResult(JSON.stringify(res, null, 2)))
                    .catch(err => setCloudDiarResult(`云端声纹不可用：${err instanceof Error ? err.message : String(err)}`))
                    .finally(() => setCloudDiarBusy(false))
                }
                reader.readAsDataURL(cloudAudio)
              }}>{cloudDiarBusy ? '云端分轨处理中…' : '上传到云端分轨'}</button>
            </div>
            {cloudDiarResult && <pre className="np-banner" style={{ whiteSpace: 'pre-wrap', marginTop: 10, marginBottom: 0 }}>{cloudDiarResult}</pre>}
          </div>
        </div>
      )}
    </section>
  )
}
