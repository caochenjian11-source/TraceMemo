export type Employee = {
  id: string
  name: string
  department: string
  accounts: string[]
  active: boolean
}
export type Exclusion = { group: string; time: number; target: string; reason: string }
export type Policy = {
  pushMode?:'local'|'routes'|'custom'
  targets?:string[]
  ai?: boolean
  aiRole?: string
  enabled: boolean
  groups: string[]
  levels: number[]
  start: string
  end: string
  pause: string
  resume: string
  weekdays: number[]
  holidays: string[]
  skip: string[]
  desktop: boolean
  wecom: boolean
}
export const defaultPolicy: Policy = {
  enabled: false,
  groups: [],
  levels: [5, 15, 30],
  start: '09:00',
  end: '18:00',
  pause: '12:00',
  resume: '13:00',
  weekdays: [1, 2, 3, 4, 5],
  holidays: [],
  skip: ['好', '好的', '谢谢', '收到', '明白', 'OK'],
  desktop: true,
  wecom: false
}
export const levelNames = ['等待中', '普通', '重要', '紧急']
export type Round = {
  group: string
  target: string
  time: number
  sender: string
  text: string
  seconds: number
  level: number
  answered?: number
  staff?: string
  replyTarget?: string
  replyText?: string
  delivery?: string
  aiNote?: string
}
export type Totals = { id: string; group: string; messages: number }
export type Report = {
  filtered?: number
  rows: Round[]
  totals: Totals[]
  unknown: number
  asOf: number
}
export type Range = { start: string; end: string; groups: string[] }
export type DeskState = {
  push?:import('./push-center').PushOptions
  ai?: { model: string; ready: boolean; roles: { id: string; name: string }[]; defaultName: string }
  excluded?: Exclusion[]
  account: string
  revision: number
  self: string
  team: Employee[]
  policy: Policy
  groups: { id: string; name: string }[]
  wecom: boolean
  pending: Round[]
  checked: number
  notice: string
}
export type DeskRequest =
  | { action: 'load' }
  | ({ account: string; revision: number } & (
      | { action: 'team'; team: Employee[] }
      | { action: 'policy'; policy: Policy }
      | { action: 'scan' | 'folder' | 'import' | 'template' | 'exportTeam' }
      | { action: 'stats' | 'exportStats'; range: Range }
    ))
export type DeskResult = {
  state?: DeskState
  report?: Report
  employees?: Employee[]
  message?: string
  error?: string
}
export type DeskApi = (req: DeskRequest) => Promise<DeskResult>
export function localDay(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0')
  ].join('-')
}
export const splitIds = (s: string) => s.split(/[\s,，;；、]+/).filter(Boolean)
export const cleanText = (s: string) =>
  s
    .trim()
    .replace(/[。！!.，,~～\s]+$/g, '')
    .toLowerCase()
export function checkTeam(team: Employee[]) {
  const used = new Set<string>(),
    ids = new Set<string>()
  for (const e of team) {
    if (
      !e.id ||
      ids.has(e.id) ||
      !e.name.trim() ||
      e.name.length > 64 ||
      e.department.length > 64 ||
      typeof e.active !== 'boolean' ||
      !e.accounts.length
    )
      throw Error('请填写员工姓名、微信账号，并检查重复员工和字段长度')
    ids.add(e.id)
    for (const a of e.accounts) {
      if (!a || a.length > 180 || splitIds(a)[0] !== a || a.endsWith('@chatroom'))
        throw Error('微信账号格式有误')
      if (used.has(a)) throw Error('微信账号重复绑定，涉及员工 ' + e.name)
      used.add(a)
    }
  }
}
export function checkPolicy(p: Policy) {
  const clock = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
  if (!clock(p.start) || !clock(p.end) || p.end <= p.start)
    throw Error('请选择同一天内的有效工作时间')
  if (
    (p.pause || p.resume) &&
    (!clock(p.pause) ||
      !clock(p.resume) ||
      p.resume <= p.pause ||
      p.pause <= p.start ||
      p.resume >= p.end)
  )
    throw Error('请将午休设在工作时间内，或关闭午休')
  if (!p.weekdays.length || p.weekdays.some((n) => !Number.isInteger(n) || n < 0 || n > 6))
    throw Error('请至少选择一个工作日')
  if (p.holidays.some((d) => localDay(new Date(d + 'T00:00:00')) !== d))
    throw Error('休假日请使用 YYYY-MM-DD 格式')
  if (
    p.levels.length !== 3 ||
    p.levels.some(
      (n, i) => !Number.isInteger(n) || n < 1 || n > 10080 || (i > 0 && n <= p.levels[i - 1])
    )
  )
    throw Error('三级超时分钟须为递增的正整数，最高 10080 分钟')
  if (p.enabled && !p.groups.length) throw Error('请先选择监控群聊')
  if (new Set(p.groups).size !== p.groups.length) throw Error('群聊重复')
}
