import * as React from 'react'
import type { Contact, Message } from '../../../../shared/types'
import { normalizeJumpMessageId } from '../../components/chat/messageJump'
import { ReviewMessage } from '../review/ReviewMessage'
import { monitorId, loadImportantContext } from './importantJump'
import './important.scss'

const filters = {
  all: ['全部消息', {}],
  unread: ['未读', { read: false }],
  urgent: ['紧急', { level: 'urgent' }],
  new: ['待处理', { status: 'new' }],
  done: ['已处理', { status: 'done' }],
  ignored: ['已忽略', { status: 'ignored' }]
} as const
type Filter = keyof typeof filters
export type InboxStart = { filter: Filter; id?: string }
const keys = Object.keys(filters) as Filter[]
const levels = { urgent: '紧急', important: '重要', normal: '普通' }
const types = { image: '图片', text: '文字', voice: '语音' }
type Item = {
  id: string
  groupName: string
  conversationId: string
  senderName: string
  timestamp: number
  level: keyof typeof levels
  type: keyof typeof types
  title: string
  summary: string
  status: 'new' | 'done' | 'ignored'
  read: boolean
  ruleNames: string[]
  repeatCount: number
}
type Detail = Item & {
  accountId: string
  text: string
  ocrText: string
  transcript: string
  reason: string
  hits: { ruleName: string; matchedKeywords?: string[] }[]
}
type Page = { items: Item[]; total: number; unread: number }
type Counts = Record<Filter, number>
const limit = 25
const time = (millis: number, full = false) =>
  new Date(millis).toLocaleString('zh-CN', {
    year: full ? 'numeric' : undefined,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: full ? '2-digit' : undefined,
    hour12: false
  })
async function inbox<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const result = await window.api.extensionPageRequest({
    extensionId: monitorId,
    method: 'extension.request',
    params: { method: 'inbox.' + method, params }
  })
  if (!result.ok) throw Error('无法读取或更新记录，请在「监控规则」确认监控已开启。')
  return result.result as T
}
const getList = (params: Record<string, unknown>) =>
  inbox<Page>('list', { unreadFirst: false, ...params })
const errorText = (e: unknown) => (e instanceof Error ? e.message : '读取失败，请重试')
function useSummary() {
  const [summary, setSummary] = React.useState<{ counts: Counts; items: Item[]; at: number }>()
  const [error, setError] = React.useState('')
  const token = React.useRef(0)
  const refresh = React.useCallback(async () => {
    const n = ++token.current
    try {
      const [all, urgent, fresh, done, ignored] = await Promise.all(
        (['all', 'urgent', 'new', 'done', 'ignored'] as const).map((key) =>
          getList({ ...filters[key][1], limit: key === 'all' ? 10 : 1 })
        )
      )
      if (n !== token.current) return
      setSummary({
        counts: {
          all: all.total,
          unread: all.unread,
          urgent: urgent.total,
          new: fresh.total,
          done: done.total,
          ignored: ignored.total
        },
        items: all.items,
        at: Date.now()
      })
      setError('')
    } catch (e) {
      if (n === token.current) setError(errorText(e))
    }
  }, [])
  React.useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, 30000)
    return () => {
      clearInterval(timer)
      token.current++
    }
  }, [refresh])
  return { summary, error, refresh }
}
type Base = { configure: () => void; contacts: Contact[] }
const group = (r: Item, contacts: Contact[]) =>
  contacts.find((c) => c.m_nsUsrName === r.conversationId)?.m_nsNickName ||
  r.groupName ||
  '未命名群聊'
function Entry({
  row,
  contacts,
  active,
  onClick
}: {
  row: Item
  contacts: Contact[]
  active?: boolean
  onClick: () => void
}) {
  return (
    <button
      className={'im-entry ' + (active ? 'selected' : '')}
      aria-pressed={active}
      onClick={onClick}
    >
      <span className="im-line">
        {!row.read && <i aria-label="未读" />}
        <strong>{group(row, contacts)}</strong>
        <time>{time(row.timestamp)}</time>
      </span>
      <span className="im-snippet">
        {row.senderName || '群成员'} · {row.summary || row.title || types[row.type] || '消息'}
      </span>
      <span className="im-tags">
        <b data-tone={row.level}>{levels[row.level]}</b>
        {filters[row.status]?.[0]}
        {row.repeatCount > 1 && ' · 重复 ' + row.repeatCount + ' 次'}
      </span>
    </button>
  )
}
export function MessageOverview({
  configure,
  contacts,
  open
}: { open: (start: InboxStart) => void } & Base) {
  const { summary, error, refresh } = useSummary()
  return (
    <div className="im-ui im-overview">
      <div className="im-line">
        <div>
          <h2>数据概览</h2>
          <small>重要消息监控 · 当前保留的记录{summary && ' · 更新于 ' + time(summary.at)}</small>
        </div>
        <button onClick={() => void refresh()}>刷新</button>
      </div>
      {error ? (
        <p role="alert">
          {error} <button onClick={configure}>监控配置</button>
        </p>
      ) : !summary ? (
        <p>正在读取…</p>
      ) : (
        <>
          <div className="im-metrics">
            {keys.map((k) => (
              <button
                key={k}
                aria-label={filters[k][0] + ' ' + summary.counts[k] + ' 条'}
                onClick={() => open({ filter: k })}
              >
                <small>{filters[k][0]}</small>
                <strong data-kind={k}>{summary.counts[k]}</strong>
              </button>
            ))}
          </div>
          <p className="im-note">
            按监控记录计数。紧急是规则设定的等级，不代表已确认投诉。未读和处理状态可以重叠。
          </p>
          <div className="im-line">
            <h3>最近命中</h3>
            <button onClick={() => open({ filter: 'all' })}>查看全部 →</button>
          </div>
          <div className="im-recent">
            {summary.items.map((row) => (
              <Entry
                key={row.id}
                row={row}
                contacts={contacts}
                onClick={() => open({ filter: 'all', id: row.id })}
              />
            ))}
            {!summary.items.length && (
              <p>
                暂无命中记录。<button onClick={configure}>查看监控配置</button>
              </p>
            )}
          </div>
        </>
      )}
    </div>
  )
}
export function ImportantWorkspace({
  contacts,
  configure,
  start,
  jump,
  manage
}: Base & { start: InboxStart; jump: (id: string) => void; manage: () => void }) {
  const { summary, error, refresh } = useSummary()
  const [filter, setFilter] = React.useState<Filter>(start.filter)
  const [search, setSearch] = React.useState('')
  const [kind, setKind] = React.useState('')
  const [room, setRoom] = React.useState('')
  const [level, setLevel] = React.useState('')
  const [offset, setOffset] = React.useState(0)
  const [page, setPage] = React.useState<Page>()
  const [selected, select] = React.useState(start.id || '')
  const [notice, setNotice] = React.useState('')
  const [revision, reload] = React.useReducer((x: number) => x + 1, 0)
  const [fault, setFault] = React.useState('')
  const groups = React.useMemo(
    () => contacts.filter((c) => c.type === 'group' || c.m_nsUsrName?.endsWith('@chatroom')),
    [contacts]
  )
  function reset() {
    setPage(undefined)
    setOffset(0)
    select('')
    setNotice('')
  }
  function choose(k: Filter) {
    reset()
    setFilter(k)
    setKind('')
    setRoom('')
    setLevel('')
    setSearch('')
    reload()
  }
  const change = React.useCallback(() => {
    reload()
    void refresh()
  }, [refresh])
  React.useEffect(() => {
    let live = true
    const load = async () => {
      try {
        const data = await getList({
          query: search.trim(),
          type: kind,
          conversationId: room,
          level,
          ...filters[filter][1],
          offset,
          limit
        })
        if (!live) return
        if (offset && offset >= data.total) {
          setOffset(Math.max(0, offset - limit))
          return
        }
        setPage(data)
        setFault('')
      } catch (e) {
        if (live) setFault(errorText(e))
      }
    }
    const timer = setTimeout(() => void load(), search ? 230 : 0)
    const poll = setInterval(() => {
      if (!document.hidden) void load()
    }, 15000)
    return () => {
      live = false
      clearTimeout(timer)
      clearInterval(poll)
    }
  }, [offset, search, filter, kind, room, level, revision])
  return (
    <div className="im-ui im-inbox">
      <nav aria-label="消息分类">
        <h2>重要消息</h2>
        {keys.map((k) => (
          <button key={k} aria-pressed={k === filter} onClick={() => choose(k)}>
            {filters[k][0]}
            <span data-kind={k}>{summary?.counts[k] ?? '–'}</span>
          </button>
        ))}
        <div className="im-nav-end">
          <button onClick={configure}>监控配置</button>
          <button onClick={manage}>收件箱管理</button>
        </div>
      </nav>
      <section className="im-list">
        <div className="im-controls">
          <input
            type="search"
            placeholder="搜索群名、发送人、正文"
            aria-label="搜索重要消息"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              reset()
            }}
          />
          <select
            aria-label="群聊"
            value={room}
            onChange={(e) => {
              setRoom(e.target.value)
              reset()
            }}
          >
            <option value="">全部群聊</option>
            {groups.map((c) => (
              <option key={c.md5} value={c.m_nsUsrName}>
                {c.m_nsNickName || c.remark || c.m_nsUsrName}
              </option>
            ))}
          </select>
          <select
            aria-label="等级"
            disabled={filter === 'urgent'}
            value={filter === 'urgent' ? 'urgent' : level}
            onChange={(e) => {
              setLevel(e.target.value)
              reset()
            }}
          >
            <option value="">全部等级</option>
            {Object.entries(levels).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          <select
            aria-label="消息类型"
            value={kind}
            onChange={(e) => {
              setKind(e.target.value)
              reset()
            }}
          >
            <option value="">全部类型</option>
            {Object.entries(types).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </div>
        <div className="im-line im-strip">
          <small>{page ? '共 ' + page.total + ' 条' : '正在读取'}</small>
          <button onClick={change}>刷新</button>
          <button
            disabled={!page?.unread}
            onClick={async () => {
              if (!window.confirm('将所有群聊的全部监控记录标为已读？')) return
              try {
                await inbox('markRead', { all: true })
                change()
              } catch (e) {
                setNotice(errorText(e))
              }
            }}
          >
            全部已读
          </button>
        </div>
        {(fault || error || notice) && <p role="alert">{fault || error || notice}</p>}
        <div className="im-scroll" key={filter + offset}>
          {page?.items.map((row) => (
            <Entry
              key={row.id}
              row={row}
              contacts={groups}
              active={selected === row.id}
              onClick={() => {
                select(row.id)
                setNotice('')
              }}
            />
          ))}
          {page && !page.items.length && <p className="im-empty">暂无符合条件的消息</p>}
        </div>
        {page && page.total > limit && (
          <div className="im-line im-strip">
            <button
              disabled={!offset}
              onClick={() => {
                select('')
                setOffset(offset - limit)
              }}
            >
              上一页
            </button>
            {offset / limit + 1} / {Math.ceil(page.total / limit)}
            <button
              disabled={offset + limit >= page.total}
              onClick={() => {
                select('')
                setOffset(offset + limit)
              }}
            >
              下一页
            </button>
          </div>
        )}
      </section>
      {selected ? (
        <Evidence key={selected} id={selected} contacts={contacts} change={change} jump={jump} />
      ) : (
        <div className="im-empty">
          <h3>选择一条重要消息</h3>
          <p>在这里查看原群对话、命中规则和处理状态</p>
        </div>
      )}
    </div>
  )
}

function Evidence({
  id,
  contacts,
  change,
  jump
}: {
  id: string
  contacts: Contact[]
  change: () => void
  jump: (id: string) => void
}) {
  const [detail, setDetail] = React.useState<Detail>()
  const [nearby, setNearby] = React.useState<Message[]>([])
  const [target, setTarget] = React.useState<Message>()
  const [error, setError] = React.useState('')
  const [statusError, setStatusError] = React.useState('')
  const [saving, setSaving] = React.useState(false)
  const [copyNote, setCopyNote] = React.useState('')
  async function copyRecord(r: Detail) {
    const text = [
      '群聊　' + group(r, contacts),
      '发送人　' + (r.senderName || '群成员'),
      '发送时间　' + time(r.timestamp, true),
      '消息类型　' + types[r.type],
      r.text && '监控记录原文　' + r.text,
      r.transcript && '语音转写　' + r.transcript,
      r.ocrText && '图片识别　' + r.ocrText,
      '命中规则　' + (r.hits?.map((h) => h.ruleName).join('、') || '未记录'),
      '处理状态　' + filters[r.status][0]
    ]
      .filter(Boolean)
      .join('\n')
    try {
      const result = await window.api.copyText(text)
      setCopyNote(result.success ? '已复制' : '复制失败')
    } catch {
      setCopyNote('复制失败')
    }
  }
  const [revision, retry] = React.useReducer((x: number) => x + 1, 0)
  const anchor = React.useRef<HTMLDivElement>(null)
  const contactRef = React.useRef(contacts)
  contactRef.current = contacts
  React.useEffect(() => {
    let live = true
    async function load() {
      try {
        setError('')
        const [r, self] = await Promise.all([inbox<Detail>('detail', { id }), window.api.getSelf()])
        if (!live) return
        if (!self.ready || !self.info || r.id !== id || r.accountId !== self.info.wxid)
          throw Error('请先连接收到这条消息的账号。')
        setDetail(r)
        if (!r.read)
          void inbox('markRead', { ids: [id] })
            .then(change)
            .catch(() => {
              if (live) setStatusError('未能标记为已读')
            })
        const data = await loadImportantContext(r, id, contactRef.current, self.info.wxid)
        if (!live) return
        const current = await window.api.getSelf()
        if (!live) return
        if (!current.ready || current.info?.wxid !== data.account) {
          setDetail(undefined)
          throw Error('账号已切换，请重新选择消息。')
        }
        const rows = [...data.messages].sort((a, b) => (a.createTime || 0) - (b.createTime || 0))
        const index = rows.findIndex(
          (m) =>
            m.createTime === data.seconds &&
            normalizeJumpMessageId(m.id) === normalizeJumpMessageId(data.target)
        )
        if (index < 0) throw Error('无法精确定位，以下为监控保存的内容。')
        setTarget(rows[index])
        setNearby(rows.slice(Math.max(0, index - 5), index + 6))
      } catch (e) {
        if (live) setError(errorText(e))
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [id, change, revision])
  React.useLayoutEffect(() => {
    anchor.current?.scrollIntoView?.({ block: 'center' })
  }, [target])
  async function update(status: Item['status']) {
    if (saving || !detail) return
    setSaving(true)
    setStatusError('')
    try {
      await inbox('setStatus', { id, status })
      setCopyNote('')
      setDetail({ ...detail, status })
      change()
    } catch (e) {
      setStatusError(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  return (
    <section className="im-evidence" aria-label="群聊上下文">
      {detail && (
        <header>
          <div className="im-line">
            <h3>{group(detail, contacts)}</h3>
            <button className="im-copy" onClick={() => void copyRecord(detail)}>
              {copyNote || '复制记录'}
            </button>
            <button className="im-primary" onClick={() => jump(id)}>
              查看原消息 ↗
            </button>
          </div>
          <small>
            {detail.senderName || '群成员'} · {time(detail.timestamp, true)} · {types[detail.type]}
          </small>
          <div className="im-tags">
            <b data-tone={detail.level}>{levels[detail.level]}</b>
            {detail.hits?.map((hit, i) => (
              <span key={i}>
                {hit.ruleName} {hit.matchedKeywords?.join('、')}
              </span>
            ))}
          </div>
        </header>
      )}
      <div className="im-scroll im-thread">
        {error ? (
          <>
            <p role="alert">
              {error} <button onClick={retry}>重试</button>
            </p>
            {detail && (
              <blockquote>
                {detail.text ||
                  (detail.transcript && '语音转写　' + detail.transcript) ||
                  (detail.ocrText && '图片识别　' + detail.ocrText) ||
                  (detail.summary && 'AI 摘要　' + detail.summary) ||
                  '没有文字记录'}
              </blockquote>
            )}
          </>
        ) : !target ? (
          <p>正在定位群聊原文…</p>
        ) : (
          nearby.map((m) => (
            <div
              className={'im-row ' + (m === target ? 'hit' : '')}
              key={m.id + ':' + m.createTime}
              ref={m === target ? anchor : undefined}
            >
              <small>
                {m.isSender ? '我' : m.name || m.from || '群成员'} ·{' '}
                {m.createTime ? time(m.createTime * 1000, true) : m.datetime}
                {m === target && <strong>命中消息</strong>}
              </small>
              <div>
                {m.type === '表情包' ? (
                  '[表情包]'
                ) : (
                  <ReviewMessage message={m} autoTranscribe={false} />
                )}
              </div>
            </div>
          ))
        )}
      </div>
      {detail && (
        <footer>
          {(detail.summary || detail.reason || detail.transcript || detail.ocrText) && (
            <details>
              <summary>查看识别内容与分析依据</summary>
              {[
                detail.transcript && '语音转写　' + detail.transcript,
                detail.ocrText && '图片识别　' + detail.ocrText,
                detail.summary && 'AI 摘要　' + detail.summary,
                detail.reason && 'AI 判断依据　' + detail.reason
              ]
                .filter(Boolean)
                .map((t, i) => (
                  <p key={i}>{t}</p>
                ))}
            </details>
          )}
          {statusError && <p role="alert">{statusError}</p>}
          <div className="im-actions">
            <span>处理状态</span>
            {(['new', 'done', 'ignored'] as const).map((k) => (
              <button
                key={k}
                disabled={saving}
                aria-pressed={detail.status === k}
                onClick={() => void update(k)}
              >
                {filters[k][0]}
              </button>
            ))}
          </div>
        </footer>
      )}
    </section>
  )
}
