import { useEffect, useRef, useState } from 'react'
import { X, FileText, ScanLine, Camera, Loader2 } from 'lucide-react'
import { newLocalPaperId, saveLocalPaper, type LocalPaper } from '../lib/paperStore'
import { extractDocxText, extractPdfDocument, ocrImageText, parsePaperText, paperCourseFromTitle } from '../lib/paperParser'
import { PkgGate } from './PkgGate'
import { PAPER_ACCEPT, isImageFile } from '../lib/filetypes'
import './PaperImport.css'

const IS_MOBILE = typeof navigator !== 'undefined' && /Android|iPhone|iPad/i.test(navigator.userAgent)
const hasNativeOcr = () => typeof window !== 'undefined' && Boolean((window as unknown as { ZlkOcr?: { recognize?: unknown } }).ZlkOcr?.recognize)
const ocrMissingMessage = (scan: boolean) => {
  if (!IS_MOBILE) return scan ? '扫描件需要 OCR 包' : '需要 OCR 包'
  if (hasNativeOcr()) return '没认出文字，换张清晰点的图试试'
  return scan ? '扫描件需要 OCR 模型' : '需要 OCR 模型'
}

const extensionOf = (file: File) => file.name.split('.').pop()?.toLowerCase() ?? ''
const isPaperImage = (file: File) => isImageFile(file.name, file.type)

const readDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result))
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(file)
})

/** 导入真题：选文件/多张照片 → 自动切题 → 直接入库并打开那张卷子，不再在导入页里铺一屏题目 */
export function PaperImport({ onClose, onImported }: { onClose: () => void; onImported: (paper: LocalPaper, notice?: string) => void }) {
  const [raw, setRaw] = useState('')
  const noticeRef = useRef('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pkgGate, setPkgGate] = useState(false)
  const pendingFiles = useRef<File[]>([])
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  // busy 是 state，双击时第二次点击发生在重渲染之前，靠它拦不住；必须用同步的 ref 硬锁
  const runningRef = useRef(false)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (pkgGate) setPkgGate(false)
      else if (!busy) onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [busy, onClose, pkgGate])

  /** 解析并入库；成功返回卷子，失败返回 null（错误已写进 error）。不再在这里关弹层 */
  const persist = async (text: string, name: string, kind: LocalPaper['sourceKind']): Promise<LocalPaper | null> => {
    const parsed = parsePaperText(text, name.replace(/\.[^.]+$/, '') || '导入真题')
    const count = parsed.sections.reduce((sum, section) => sum + section.questions.length, 0)
    if (!parsed.sections.length || !count) {
      setError(parsed.report.warnings[0] ?? '没认出题号')
      return null
    }
    const paper: LocalPaper = {
      id: newLocalPaperId(),
      title: parsed.title.trim() || '导入真题',
      course: paperCourseFromTitle(parsed.title),
      createdAt: Date.now(),
      sections: parsed.sections,
      sourceName: name,
      sourceKind: kind,
    }
    try {
      await saveLocalPaper(paper)
      return paper
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败')
      return null
    }
  }

  const ingest = async (picked: File[]) => {
    if (runningRef.current || !picked.length) return
    runningRef.current = true
    pendingFiles.current = picked
    setBusy(true)
    setError('')
    setNotice('')
    noticeRef.current = ''
    let saved: LocalPaper | null = null
    const file = picked[0]
    try {
      const extension = extensionOf(file)
      let text = ''
      let kind: LocalPaper['sourceKind'] = 'txt'
      if (picked.length > 1 || isPaperImage(file)) {
        // 多张/单张照片走同一条 OCR 管线；多选只允许图片，避免把 PDF/Word 混在一起算错
        if (!picked.every(isPaperImage)) throw new Error('一次多选只支持图片')
        kind = 'image'
        const pages: string[] = []
        const emptyPages: number[] = []
        for (let index = 0; index < picked.length; index += 1) {
          if (picked.length > 1) setNotice(`正在识别第 ${index + 1}/${picked.length} 张…`)
          let pageText = ''
          try {
            const dataUrl = await readDataUrl(picked[index])
            pageText = await ocrImageText(dataUrl)
          } catch (reason) {
            const message = reason instanceof Error ? reason.message : '识别失败'
            throw new Error(picked.length > 1 ? `第 ${index + 1} 张：${message}` : message)
          }
          if (pageText.trim()) pages.push(pageText.trim())
          else emptyPages.push(index + 1)
        }
        if (!pages.length) throw new Error(ocrMissingMessage(false))
        if (emptyPages.length) noticeRef.current = `第 ${emptyPages.join('、')} 张没认出文字`
        text = pages.join('\n\n')
        setNotice(noticeRef.current)
      } else if (extension === 'pdf') {
        const result = await extractPdfDocument(file, { onNotice: message => { noticeRef.current = message; setNotice(message) } })
        text = result.text
        kind = 'pdf'
        if (!text.trim()) throw new Error(ocrMissingMessage(true))
      } else if (extension === 'docx') {
        text = await extractDocxText(file)
        kind = 'docx'
      } else if (extension === 'txt' || extension === 'md') {
        text = await file.text()
      } else {
        throw new Error('只支持 PDF / Word / 文本 / 图片')
      }
      if (!text.trim()) throw new Error(ocrMissingMessage(true))
      saved = await persist(text, file.name, kind)
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : '读取失败'
      setError(message)
      // 只有 Windows 桌面有 B 包可下；安卓走原生 OCR 桥，不弹 Windows 包
      if (message.includes('OCR') && /Windows NT/i.test(navigator.userAgent)) {
        pendingFiles.current = picked
        setPkgGate(true)
      }
    } finally {
      // 先收尾再关弹层：顺序反了就是在组件卸载后 setBusy
      runningRef.current = false
      setBusy(false)
    }
    if (saved) { onImported(saved, noticeRef.current); onClose() }
  }

  const applyPasted = async () => {
    if (runningRef.current) return
    if (!raw.trim()) { setError('先粘贴题目文字'); return }
    runningRef.current = true
    setBusy(true)
    setError('')
    noticeRef.current = ''
    let saved: LocalPaper | null = null
    try {
      saved = await persist(raw, '粘贴的试卷.txt', 'txt')
    } finally {
      runningRef.current = false
      setBusy(false)
    }
    if (saved) { onImported(saved, noticeRef.current); onClose() }
  }

  return <div className="paper-import-mask" role="dialog" aria-modal="true" aria-label="导入真题">
    <div className="paper-import-sheet">
      <header>
        <div><b>导入真题</b></div>
        <button type="button" className="paper-import-close" onClick={onClose} aria-label="关闭"><X size={20} /></button>
      </header>

      <div className="paper-import-empty">
        <div className="paper-import-pick-row">
          <button type="button" className="paper-import-pick" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 size={22} className="is-spin" /> : <FileText size={22} />}
            <b>{busy ? '正在读题…' : '选 PDF / Word / 图片'}</b>
          </button>
          {IS_MOBILE && <button type="button" className="paper-import-camera" onClick={() => cameraRef.current?.click()} disabled={busy} aria-label="拍照导入">
            <Camera size={22} />
            <b>拍照</b>
          </button>}
        </div>
        <input ref={fileRef} hidden type="file" multiple accept={PAPER_ACCEPT} onChange={event => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (files.length) void ingest(files)
        }} />
        {IS_MOBILE && <input ref={cameraRef} hidden type="file" accept="image/*" capture="environment" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void ingest([file])
        }} />}
        <div className="paper-import-or">或直接粘贴题目</div>
        <textarea value={raw} maxLength={200000} aria-label="粘贴试卷文字" onChange={event => setRaw(event.target.value)} placeholder={'一、选择题\n1. 下列哪项属于…\nA. 甲  B. 乙\n答案：A'} />
        <button type="button" className="paper-import-paste" onClick={() => void applyPasted()} disabled={busy}><ScanLine size={17} />识别粘贴文字</button>
      </div>

      {!!error && <p className="paper-import-error">{error}</p>}
      {!error && !!notice && <p className="paper-import-note">{notice}</p>}
    </div>
    {pkgGate && <PkgGate pkg="ocr" onClose={() => setPkgGate(false)} onDone={() => {
      setPkgGate(false)
      if (pendingFiles.current.length) void ingest(pendingFiles.current)
    }} />}
  </div>
}