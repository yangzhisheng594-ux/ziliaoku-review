import { useState } from 'react'
import { ChevronLeft, MessageCircle, ThumbsUp, Trash2 } from 'lucide-react'
import { myCommentEntries, removeMyComment, type MyCommentEntry } from './lib/paperComments'
import './MyCommentsPage.css'

function when(at: number) {
  const date = new Date(at)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 「我」页里的留言本：自己在每道题下说过的话、在别人楼下回过的，都在这儿，能删。 */
export function MyCommentsPage({ onBack }: { onBack: () => void }) {
  const [entries, setEntries] = useState<MyCommentEntry[]>(() => myCommentEntries())
  const [confirmKey, setConfirmKey] = useState('')

  const drop = (entry: MyCommentEntry) => {
    if (confirmKey !== entry.key) { setConfirmKey(entry.key); return }
    removeMyComment(entry)
    setEntries(myCommentEntries())
    setConfirmKey('')
  }

  return <section className="my-comments-page">
    <button type="button" className="back-link" onClick={onBack}><ChevronLeft size={18} />返回</button>
    <header className="my-comments-head">
      <h2>我的留言</h2>
      <small>{entries.length} 条 · 只存在本机</small>
    </header>
    {entries.length ? <div className="my-comments-list">
      {entries.map(entry => <article className="my-comment-card" key={entry.key}>
        <header>
          <span className="my-comment-from">
            {entry.docTitle || '真题'} · 第 {entry.questionNo || '—'} 题
            {entry.replyId !== undefined && ' · 回复'}
          </span>
          <time>{when(entry.at)}</time>
        </header>
        <p>{entry.text}</p>
        <footer>
          {entry.replyId === undefined && <>
            <span className="my-comment-stat"><ThumbsUp size={13} />{entry.likes}</span>
            <span className="my-comment-stat"><MessageCircle size={13} />{entry.replyCount}</span>
          </>}
          <button
            type="button"
            className={`my-comment-del${confirmKey === entry.key ? ' is-confirm' : ''}`}
            onClick={() => drop(entry)}
          ><Trash2 size={13} />{confirmKey === entry.key ? '再点一次删除' : '删除'}</button>
        </footer>
      </article>)}
    </div> : <div className="my-comments-empty">
      <MessageCircle size={26} />
      <b>还没留过言</b>
    </div>}
  </section>
}
