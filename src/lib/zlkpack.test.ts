import { describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { backupFileName, sha256Hex, validateZlkpack } from './zlkpack'

type PackFile = { path: string; bytes: Uint8Array }

async function makeZip(files: PackFile[], extra?: (zip: JSZip) => void): Promise<Blob> {
  const zip = new JSZip()
  const manifestFiles = []
  for (const file of files) {
    manifestFiles.push({ path: file.path, size: file.bytes.length, sha256: await sha256Hex(file.bytes) })
    zip.file(file.path, file.bytes)
  }
  zip.file('manifest.json', new TextEncoder().encode(JSON.stringify({
    format: 'zlkpack', version: 1, appVersion: '1.1.26', createdAt: 1, counts: {}, files: manifestFiles,
  })))
  extra?.(zip)
  return zip.generateAsync({ type: 'blob' })
}

function baseFiles(): PackFile[] {
  const library = {
    documents: [{
      id: 'd1', name: '课件.pdf', extension: 'pdf', size: 4, hash: 'h1', importedAt: 1, lastReadAt: null,
      progress: 0, shelfIds: [], course: '水产', deletedAt: null, starredAt: null, pinnedAt: null,
      blobPath: 'documents/d1.bin', coverPath: null,
    }],
    shelves: [],
    notes: [{
      id: 'n1', title: '页锚笔记', content: '内容', updatedAt: 2, documentId: 'd1',
      anchor: { kind: 'pdf', page: 3, fileHash: 'h1' },
    }],
  }
  return [
    { path: 'library.json', bytes: new TextEncoder().encode(JSON.stringify(library)) },
    { path: 'documents/d1.bin', bytes: new Uint8Array([1, 2, 3, 4]) },
    { path: 'learning/questions.json', bytes: new TextEncoder().encode(JSON.stringify([])) },
  ]
}

describe('.zlkpack 备份校验（R03）', () => {
  it('完整备份包校验通过，保留页锚和文件哈希', async () => {
    const contents = await validateZlkpack(await makeZip(baseFiles()))
    expect(contents.manifest.format).toBe('zlkpack')
    expect(contents.library.documents).toHaveLength(1)
    expect(contents.library.notes[0]?.anchor).toMatchObject({ kind: 'pdf', page: 3, fileHash: 'h1' })
    expect(contents.blobs.get('documents/d1.bin')?.length).toBe(4)
  })

  it('文件被篡改导致 SHA-256 不符时拒绝', async () => {
    const zip = await makeZip(baseFiles())
    const loaded = await JSZip.loadAsync(await zip.arrayBuffer())
    loaded.file('documents/d1.bin', new Uint8Array([9, 9, 9, 9]))
    const broken = await loaded.generateAsync({ type: 'blob' })
    await expect(validateZlkpack(broken)).rejects.toThrow(/SHA-256/)
  })

  it('缺少文件、含多余文件、非 ZIP、笔记引用不存在资料都拒绝', async () => {
    const zip = await JSZip.loadAsync(await (await makeZip(baseFiles())).arrayBuffer())
    zip.remove('documents/d1.bin')
    await expect(validateZlkpack(await zip.generateAsync({ type: 'blob' }))).rejects.toThrow(/缺少文件/)

    const withExtra = await makeZip(baseFiles(), target => target.file('extra.txt', 'x'))
    await expect(validateZlkpack(withExtra)).rejects.toThrow(/多余文件/)

    await expect(validateZlkpack(new Blob(['not a zip']))).rejects.toThrow(/ZIP/)

    const badRefFiles = baseFiles()
    const library = {
      documents: [],
      shelves: [],
      notes: [{ id: 'n1', title: '坏引用', content: '', updatedAt: 1, documentId: 'missing-doc' }],
    }
    badRefFiles[0] = { path: 'library.json', bytes: new TextEncoder().encode(JSON.stringify(library)) }
    await expect(validateZlkpack(await makeZip(badRefFiles))).rejects.toThrow(/不存在的资料/)
  })

  it('local.json：白名单本机数据可恢复，未知键与坏 JSON 拒绝', async () => {
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    const okFiles = [...baseFiles(), { path: 'local.json', bytes: encode({ 'ziliaoku-ledger-v1': '[]', 'ziliaoku-parcels-v1': '[{"id":"p1"}]' }) }]
    const contents = await validateZlkpack(await makeZip(okFiles))
    expect(contents.local).toEqual({ 'ziliaoku-ledger-v1': '[]', 'ziliaoku-parcels-v1': '[{"id":"p1"}]' })

    const unknownFiles = [...baseFiles(), { path: 'local.json', bytes: encode({ 'evil-key': '[]' }) }]
    await expect(validateZlkpack(await makeZip(unknownFiles))).rejects.toThrow(/不支持的本地数据项/)

    const brokenFiles = [...baseFiles(), { path: 'local.json', bytes: encode({ 'ziliaoku-ledger-v1': '{bad' }) }]
    await expect(validateZlkpack(await makeZip(brokenFiles))).rejects.toThrow(/已损坏/)
  })

  it('备份文件名按日期生成', () => {
    expect(backupFileName(new Date(2026, 11, 18))).toBe('资料哭备份-20261218.zlkpack')
  })
})