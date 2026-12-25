/**
 * 小组件真实观感预览：按原生 widget_card_layout.xml / widget_quick_grid_layout.xml 的同一套配色、圆角、字号与行列还原。
 * 桌面卡片上显示的标题/三行内容/底部提示直接取快照里真实数据，所以用户添加前看到的就是桌面上会看到的那张卡。
 */
import { Upload, Search, Mic, CalendarDays } from 'lucide-react'
import type { WidgetCardData, WidgetKind } from './lib/widgetBridge'

export const WIDGET_META: Record<WidgetKind, { name: string; desc: string; size: string; span: '4x2' | '4x1' | '2x2' }> = {
  quick_grid: { name: '四宫格快捷入口', desc: '导入资料 / 全局搜索 / 一键录音 / 今日课表', size: '2×2', span: '2x2' },
  deadline: { name: '截止雷达', desc: '最紧急的 3 条截止与考试倒计时', size: '4×2', span: '4x2' },
  next_course: { name: '下一节课', desc: '下一门课的时间、教室与剩余节数', size: '4×1', span: '4x1' },
  courses: { name: '今日课表', desc: '今天的课程节次、地点一屏看完', size: '4×2', span: '4x2' },
  quick_record: { name: '一键录音', desc: '点一下直接开始课堂录音（E01）', size: '4×1', span: '4x1' },
  continue_read: { name: '继续阅读', desc: '直达上次读到的那份资料', size: '4×1', span: '4x1' },
  tomorrow_courses: { name: '明日课表', desc: '提前看明天几节课、在哪上', size: '4×2', span: '4x2' },
  week_progress: { name: '学期进度', desc: '第几周、还剩几节课、资料与笔记统计', size: '4×2', span: '4x2' },
  exam_countdown: { name: '考试倒计时', desc: '离下一场考试还有几天', size: '4×1', span: '4x1' },
  todo: { name: '待办清单', desc: '未完成待办直接显示在桌面', size: '4×2', span: '4x2' },
  review: { name: '今日复习', desc: '今天到期该刷的错题/复习卡数量', size: '4×2', span: '4x2' },
  library_stats: { name: '资料库统计', desc: '资料、笔记、录音、复习卡总览', size: '4×2', span: '4x2' },
  recent_notes: { name: '最近笔记', desc: '只显示笔记标题，不曝光正文（C01）', size: '4×2', span: '4x2' },
  agent: { name: 'Agent 主动提醒', desc: '最新一条学习早报或临期提醒', size: '4×2', span: '4x2' },
}

export const WIDGET_DEFAULT_ORDER: WidgetKind[] = [
  'quick_grid', 'deadline', 'next_course', 'courses', 'quick_record', 'continue_read', 'tomorrow_courses',
  'week_progress', 'exam_countdown', 'todo', 'review', 'library_stats', 'recent_notes', 'agent',
]

export function WidgetPreview({ kind, data }: { kind: WidgetKind; data: WidgetCardData }) {
  const meta = WIDGET_META[kind]
  if (kind === 'quick_grid') {
    return (
      <div className={`wv-preview wv-${meta.span}`} aria-label={`${meta.name}预览（${meta.size}）`}>
        <div className="wv-card wv-grid-card">
          <div className="wv-title">资料哭 · 快捷入口</div>
          <div className="wv-grid-btns">
            <span className="wv-grid-btn"><Upload size={15} />导入资料</span>
            <span className="wv-grid-btn"><Search size={15} />全局搜索</span>
            <span className="wv-grid-btn"><Mic size={15} />一键录音</span>
            <span className="wv-grid-btn"><CalendarDays size={15} />今日课表</span>
          </div>
        </div>
      </div>
    )
  }
  const compact = meta.span === '4x1'
  return (
    <div className={`wv-preview wv-${meta.span}`} aria-label={`${meta.name}预览（${meta.size}）`}>
      <div className={`wv-card ${compact ? 'is-compact' : ''}`}>
        <div className="wv-title">{data.title}</div>
        {compact ? (
          <div className="wv-compact-row">
            <span className="wv-line">{data.lines[0] || ''}</span>
            <span className="wv-footer">{data.footer}</span>
          </div>
        ) : (
          <>
            <div className="wv-lines">
              {data.lines.slice(0, 3).map((line, i) => <span key={i} className="wv-line">{line}</span>)}
            </div>
            <div className="wv-footer">{data.footer}</div>
          </>
        )}
      </div>
    </div>
  )
}