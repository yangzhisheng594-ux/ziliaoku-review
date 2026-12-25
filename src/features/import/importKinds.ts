import { PICKER_EXTENSIONS } from '../../lib/filetypes'

/** 导入中心只认这几种业务类型，具体 MIME/扩展名映射留在各自适配层。 */
export type ImportKind = 'pdf' | 'word' | 'ppt' | 'sheet' | 'image' | 'text' | 'all'

export type ImportKindSpec = {
  id: ImportKind
  label: string
  hint: string
  badge: string
  extensions: string[]
}

const ext = (...items: string[]) => items

export const IMPORT_KINDS: ImportKindSpec[] = [
  { id: 'pdf', label: 'PDF', hint: '课件、试卷、讲义', badge: 'PDF', extensions: ext('pdf') },
  { id: 'word', label: 'Word', hint: 'doc / docx / wps', badge: 'DOC', extensions: ext('doc', 'docx', 'docm', 'dot', 'dotx', 'wps', 'rtf', 'odt') },
  { id: 'ppt', label: 'PPT', hint: 'ppt / pptx / pps', badge: 'PPT', extensions: ext('ppt', 'pptx', 'pptm', 'pps', 'ppsx', 'dps', 'odp') },
  { id: 'sheet', label: '表格', hint: 'Excel / CSV', badge: 'XLS', extensions: ext('xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'et', 'ods') },
  { id: 'image', label: '图片', hint: 'png / jpg / webp', badge: 'IMG', extensions: ext('png', 'jpg', 'jpeg', 'jfif', 'webp', 'gif', 'bmp', 'heic', 'heif', 'avif', 'tif', 'tiff') },
  { id: 'text', label: '文本', hint: 'txt / md / json', badge: 'TXT', extensions: ext('txt', 'md', 'markdown', 'json', 'xml', 'yaml', 'yml', 'log', 'tex') },
  { id: 'all', label: '全部文件', hint: '其他格式也能导入', badge: 'ALL', extensions: PICKER_EXTENSIONS },
]

export function importKindSpec(kind: ImportKind): ImportKindSpec {
  return IMPORT_KINDS.find(item => item.id === kind) ?? IMPORT_KINDS[IMPORT_KINDS.length - 1]
}

export function importAccept(kind: ImportKind): string {
  return importKindSpec(kind).extensions.map(item => `.${item}`).join(',')
}
