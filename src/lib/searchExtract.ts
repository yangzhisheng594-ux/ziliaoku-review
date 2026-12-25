/**
 * 文件正文提取（R01 全局搜索用）。
 * 只读本地 Blob，不联网、不落临时文件；任何格式失败都返回空数组，不阻塞其它资料入索引。
 */
import * as pdfjs from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import JSZip from 'jszip'
import type { SearchLocator } from './searchIndex'
import { epubCfiForChapter } from './epubCfi'

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc

export type ExtractSection = { content: string; locator: SearchLocator }

const MAX_PDF_BYTES = 180 * 1024 * 1024
const MAX_ZIP_BYTES = 100 * 1024 * 1024
const MAX_TEXT_BYTES = 20 * 1024 * 1024

function cleanText(raw: string): string {
  return raw.replace(/\u0000/g, '').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim()
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
}

function htmlToText(html: string): string {
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(html, 'text/html')
      doc.querySelectorAll('script,style,noscript').forEach(node => node.remove())
      return cleanText(doc.body?.textContent ?? '')
    } catch { /* 退回正则 */ }
  }
  return cleanText(decodeHtmlEntities(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')))
}

function safeDecode(value: string): string {
  try { return decodeURIComponent(value) } catch { return value }
}

function dirOf(path: string): string {
  const at = path.lastIndexOf('/')
  return at < 0 ? '' : path.slice(0, at)
}

function joinPath(base: string, href: string): string {
  if (!base) return href.replace(/^\.\//, '')
  const segs = (base + '/' + href).split('/')
  const out: string[] = []
  for (const seg of segs) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  return out.join('/')
}

async function extractPdf(blob: Blob): Promise<ExtractSection[]> {
  if (blob.size > MAX_PDF_BYTES) return []
  const data = new Uint8Array(await blob.arrayBuffer())
  const task = pdfjs.getDocument({ data })
  try {
    const pdf = await task.promise
    const sections: ExtractSection[] = []
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber)
      const content = await page.getTextContent()
      let line = ''
      const lines: string[] = []
      for (const item of content.items as Array<{ str?: string; hasEOL?: boolean }>) {
        if (typeof item.str !== 'string') continue
        line += item.str
        if (item.hasEOL) { lines.push(line); line = '' } else if (item.str && !/\s$/.test(item.str)) line += ' '
      }
      if (line) lines.push(line)
      const text = cleanText(lines.join('\n'))
      if (text) sections.push({ content: text, locator: { kind: 'pdf', page: pageNumber } })
      // 主动释放每页缓存，长期后台索引不攒内存
      page.cleanup()
    }
    return sections
  } finally {
    await task.destroy().catch(() => undefined)
  }
}

async function extractEpub(blob: Blob): Promise<ExtractSection[]> {
  if (blob.size > MAX_ZIP_BYTES) return []
  const zip = await JSZip.loadAsync(blob)
  const containerFile = zip.file('META-INF/container.xml')
  let opfPath = ''
  if (containerFile) {
    const xml = await containerFile.async('string')
    opfPath = xml.match(/full-path="([^"]+)"/i)?.[1] ?? ''
  }
  if (!opfPath) opfPath = Object.keys(zip.files).find(name => name.toLowerCase().endsWith('.opf')) ?? ''
  if (!opfPath) return []
  const opfFile = zip.file(opfPath)
  if (!opfFile) return []
  const opf = await opfFile.async('string')
  const opfDir = dirOf(opfPath)
  const manifest = new Map<string, { href: string; type: string }>()
  for (const item of opf.matchAll(/<item\b[^>]*>/gi)) {
    const tag = item[0]
    const id = tag.match(/\bid="([^"]+)"/i)?.[1]
    const href = tag.match(/\bhref="([^"]+)"/i)?.[1]
    const type = tag.match(/\bmedia-type="([^"]+)"/i)?.[1] ?? ''
    if (id && href) manifest.set(id, { href: joinPath(opfDir, safeDecode(href)), type })
  }
  const spineIds = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/gi)].map(match => match[1])
  const sections: ExtractSection[] = []
  for (let index = 0; index < Math.min(spineIds.length, 120); index += 1) {
    const entry = manifest.get(spineIds[index])
    if (!entry) continue
    if (entry.type && !/x?html|xml/i.test(entry.type)) continue
    const page = zip.file(entry.href)
    if (!page) continue
    const text = htmlToText(await page.async('string'))
    if (text) sections.push({ content: text, locator: { kind: 'epub', chapter: index, cfi: epubCfiForChapter(index) } })
  }
  return sections
}

function xmlText(xml: string): string {
  return cleanText(xml
    .replace(/<w:tab\b[^>]*\/>/gi, ' ')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'"))
}

async function extractOffice(blob: Blob, extension: string): Promise<ExtractSection[]> {
  if (blob.size > MAX_ZIP_BYTES) return []
  const zip = await JSZip.loadAsync(blob)
  if (extension === 'docx' || extension === 'docm') {
    const file = zip.file('word/document.xml')
    if (!file) return []
    const text = xmlText(await file.async('string'))
    return text ? [{ content: text, locator: { kind: 'office', section: 0 } }] : []
  }
  if (extension === 'pptx' || extension === 'pptm') {
    const slides = Object.keys(zip.files)
      .filter(name => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0))
    const sections: ExtractSection[] = []
    for (let index = 0; index < slides.length; index += 1) {
      const file = zip.file(slides[index])
      if (!file) continue
      const text = xmlText(await file.async('string'))
      if (text) sections.push({ content: text, locator: { kind: 'office', section: index + 1 } })
    }
    return sections
  }
  if (extension === 'xlsx' || extension === 'xlsm') {
    const shared = zip.file('xl/sharedStrings.xml')
    const content = shared ? xmlText(await shared.async('string')) : ''
    return content ? [{ content, locator: { kind: 'office', section: 0 } }] : []
  }
  return []
}

export async function extractDocumentSections(blob: Blob, name: string, extension: string): Promise<ExtractSection[]> {
  const ext = extension.toLowerCase()
  try {
    if (ext === 'pdf') return await extractPdf(blob)
    if (ext === 'epub') return await extractEpub(blob)
    if (ext === 'docx' || ext === 'docm' || ext === 'pptx' || ext === 'pptm' || ext === 'xlsx' || ext === 'xlsm') {
      return await extractOffice(blob, ext)
    }
    // 文本类扩展名走 Blob.text；图片/音视频/压缩包不进正文索引（文件名和课程仍可搜）
    if (/^(txt|md|markdown|json|xml|html?|csv|tsv|log|yaml|yml|tex|srt|ass|vtt)$/i.test(ext) || /\btext\//i.test(blob.type)) {
      if (blob.size > MAX_TEXT_BYTES) return []
      const text = cleanText(await blob.text())
      return text ? [{ content: text, locator: { kind: 'text', offset: 0 } }] : []
    }
    return []
  } catch (error) {
    console.warn('[search-extract] skip', name, String(error))
    return []
  }
}