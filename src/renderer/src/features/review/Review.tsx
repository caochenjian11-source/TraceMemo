import React, { useState } from 'react'
import type { Contact, Message } from '../../../../shared/types'
import { ComplaintAnalysis } from './ComplaintAnalysis'
import { classify, dayRange } from './rules'
import { ReviewMessage } from './ReviewMessage'
import './review.css'

interface Props {
  contact: Contact | null
  ready: boolean
  onArchive: () => void
  onAISettings?: () => void
  modelLabel?: string
}

export function Review({
  contact,
  ready,
  onArchive,
  onAISettings,
  modelLabel
}: Props): React.ReactElement {
  const today = new Date()
  const [day, setDay] = useState(
    new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
  )
  const [rows, setRows] = useState<Message[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [marks, setMarks] = useState<Record<number, string>>({})
  const [pending, setPending] = useState(false)
  const hits = React.useMemo(
    () =>
      (rows ?? [])
        .map((m, i) => ({
          m,
          i,
          tags: classify(
            m.type === '语音' && m.voiceTranscript ? { ...m, content: m.voiceTranscript } : m
          )
        }))
        .filter((h) => h.tags.length),
    [rows]
  )

  async function load(): Promise<void> {
    if (!contact || !day || !ready || busy) return
    setBusy(true)
    setError(false)
    setRows(null)
    setMarks({})
    try {
      const [start, end] = dayRange(day)
      const result = await window.api.getMessages(contact.md5, start, end)
      setRows(
        result
          .filter((m) => m.createTime != null && m.createTime >= start && m.createTime <= end)
          .sort((a, b) => (a.createTime ?? 0) - (b.createTime ?? 0))
      )
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="qc">
      <div className="qc-top">
        <div>
          <h2>疑似投诉复核</h2>
          <p>仅筛选收到的消息。规则命中是待核实线索，请结合原文和上下文判断。</p>
        </div>
        <div className="qc-top">
          {onAISettings && <button onClick={onAISettings}>AI 配置</button>}
          <button onClick={onArchive}>选择聊天会话</button>
        </div>
      </div>
      {modelLabel && <p>默认 AI 模型　{modelLabel}。筛选使用本地规则，点击 AI 复核时才向模型发送单条消息。</p>}
      {!ready ? (
        <p>请在设置中连接个人微信数据。</p>
      ) : !contact ? (
        <p>先在「聊天记录」中选择会话，再打开「服务质检」。</p>
      ) : (
        <>
          <div className="qc-top qc-panel">
            <strong>{contact.remark || contact.m_nsNickName || contact.m_nsUsrName}</strong>
            <input
              type="date"
              aria-label="查询日期"
              value={day}
              disabled={busy}
              onChange={(e) => {
                setDay(e.target.value)
                setRows(null)
                setMarks({})
                setError(false)
              }}
            />
            <button className="main" onClick={() => void load()} disabled={busy || !day}>
              {busy ? '读取中…' : '读取并筛选'}
            </button>
          </div>
          {error && <p role="alert">读取失败，请检查数据连接后重试。</p>}
          {rows && (
            <>
              <div className="qc-counts" aria-label="当前会话当日筛选结果">
                {[
                  ['读取消息', rows.length],
                  ['规则命中', hits.length],
                  ['待复核', hits.filter((h) => !marks[h.i]).length],
                  ['已确认消息', hits.filter((h) => marks[h.i] === '确认为投诉').length],
                  ['已排除', hits.filter((h) => marks[h.i] === '排除').length]
                ].map(([label, count]) => (
                  <div key={label}><small>{label}</small><strong>{count}</strong></div>
                ))}
              </div>
              <div className="qc-top">
                <label>
                  <input
                    type="checkbox"
                    checked={pending}
                    onChange={(e) => setPending(e.target.checked)}
                  />{' '}
                  只看待复核
                </label>
              </div>
              <p>标记仅在当前页面保留，重新读取或离开页面会清空。命中条数不等于投诉件数。</p>
              {!hits.length && (
                <p>{rows.length ? '本次读取的消息未命中规则。' : '没有读到当天消息。'}</p>
              )}
              {hits
                .filter((h) => !pending || !marks[h.i])
                .map(({ m, i, tags }) => (
                  <article className="qc-panel" key={i}>
                    <div className="qc-top">
                      <b>{tags.join(' / ')}</b>
                      <span>
                        {m.name || m.senderId || '对方'} · {m.datetime}
                      </span>
                    </div>
                    <blockquote>
                      <ReviewMessage message={m} />
                    </blockquote>
                    <details>
                      <summary>查看上下文</summary>
                      {rows.slice(Math.max(0, i - 2), i + 3).map((x, j) => (
                        <div className="qc-context" key={j}>
                          <div className="qc-meta">
                            {x.isSender ? '我' : x.name || '对方'} · {x.datetime}　
                          </div>
                          <ReviewMessage message={x} />
                        </div>
                      ))}
                    </details>
                    {modelLabel && (
                      <ComplaintAnalysis
                        text={(m.type === '语音' && m.voiceTranscript ? m.voiceTranscript : m.content) || ''}
                        model={modelLabel}
                      />
                    )}
                    <div className="qc-marks">
                      {['待复核', '确认为投诉', '排除'].map((v) => (
                        <button
                          key={v}
                          aria-pressed={(marks[i] || '待复核') === v}
                          onClick={() => setMarks({ ...marks, [i]: v === '待复核' ? '' : v })}
                        >
                          {v}
                        </button>
                      ))}
                    </div>
                  </article>
                ))}
            </>
          )}
        </>
      )}
    </section>
  )
}
