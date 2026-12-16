import {
  cleanText,
  localDay,
  type Policy,
  type Employee,
  type Report,
  type Round
} from '../shared/service-desk'
import type { FormattedMessage } from './services/chat-service'
type Entry = Pick<
  FormattedMessage,
  | 'id'
  | 'from'
  | 'type'
  | 'isSender'
  | 'senderId'
  | 'name'
  | 'content'
  | 'createTime'
  | 'recalled'
  | 'localId'
> & { recoveredFromRecallJournal?: boolean }
function windows(day: Date, p: Policy) {
  if (!p.weekdays.includes(day.getDay()) || p.holidays.includes(localDay(day))) return []
  const at = (s: string) => {
    const d = new Date(day)
    const [h, m] = s.split(':').map(Number)
    return d.setHours(h, m, 0, 0) / 1000
  }
  return p.pause
    ? [
        [at(p.start), at(p.pause)],
        [at(p.resume), at(p.end)]
      ]
    : [[at(p.start), at(p.end)]]
}
export function working(now: number, p: Policy) {
  return windows(new Date(now * 1000), p).some(([a, b]) => now >= a && now < b)
}
export function elapsed(start: number, end: number, p: Policy) {
  const d = new Date(start * 1000)
  d.setHours(0, 0, 0, 0)
  let total = 0
  while (+d / 1000 < end) {
    for (const [a, b] of windows(d, p)) total += Math.max(0, Math.min(b, end) - Math.max(a, start))
    d.setDate(d.getDate() + 1)
  }
  return total
}
export function measure(
  group: string,
  input: Entry[],
  start: number,
  asOf: number,
  p: Policy,
  team: Employee[],
  self: string,
  excluded?: Set<string>
): Report {
  const accounts = new Map(team.flatMap((e) => e.accounts.map((a) => [a, e.id] as const)))
  const skip = new Set(p.skip.map(cleanText).filter(Boolean))
  const result: Report = { rows: [], totals: [], unknown: 0, asOf }
  let open: Round | undefined
  const totals = new Map<string, number>()
  function close(end: number) {
    if (!open) return
    open.seconds = elapsed(open.time, end, p)
    open.level = p.levels.filter((n) => open!.seconds >= n * 60).length
    result.rows.push(open)
    open = undefined
  }
  const seen = new Set<string>()
  for (const m of [...input].sort(
    (a, b) => (a.createTime || 0) - (b.createTime || 0) || (a.localId || 0) - (b.localId || 0)
  )) {
    const t = m.createTime
    if (
      !t ||
      t < start ||
      t > asOf ||
      m.from === 'system' ||
      m.type === '系统消息' ||
      m.recalled ||
      m.recoveredFromRecallJournal ||
      seen.has(t + ':' + m.id)
    )
      continue
    seen.add(t + ':' + m.id)
    const sender = m.isSender ? self : m.senderId
    const employee = m.isSender ? accounts.get(self) || '@self' : sender && accounts.get(sender)
    const target = m.localId ? t + ':' + m.localId : m.id
    const text = (m.type === '普通文本' ? m.content : '[' + m.type + ']').slice(0, 150)
    if (employee) {
      totals.set(employee, (totals.get(employee) || 0) + 1)
      if (open) {
        open.answered = t
        open.staff = employee
        open.replyTarget = target
        open.replyText = text
        close(t)
      }
    } else if (!sender) {
      result.unknown++
    } else if (excluded?.has(target)) {
      result.filtered = (result.filtered || 0) + 1
    } else if (
      !open &&
      !(m.type === '普通文本' && (!m.content.trim() || skip.has(cleanText(m.content))))
    ) {
      open = { group, time: t, target, text, sender: m.name || sender, seconds: 0, level: 0 }
    }
  }
  close(asOf)
  result.totals = Array.from(totals, ([id, messages]) => ({ id, group, messages }))
  return result
}
