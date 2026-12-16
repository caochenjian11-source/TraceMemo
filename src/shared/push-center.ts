export const channelTypes = {
  wecom: '企微机器人',
  webhook: '自定义 Webhook',
  desktop: '桌面通知',
  mail: '邮件 SMTP'
}
export const topics = {
  monitor: '重要消息',
  timeout: '超时未回复',
  complaint: '投诉总结',
  morning: '运营晨报',
  daily: '群聊日报'
}
export type Topic = keyof typeof topics
export type Channel = {
  id: string
  name: string
  kind: keyof typeof channelTypes
  enabled: boolean
  mask: boolean
  url?: string
  host?: string
  port?: number
  user?: string
  password?: string
  from?: string
  to?: string
  secure?: boolean
  header?: string
  token?: string
  configured?: boolean
  endpoint?: string
}
export type Target = Pick<Channel, 'id' | 'name' | 'kind' | 'enabled'>
export type Route = {
  id: string
  topic: Topic
  level: number
  targets: string[]
  enabled: boolean
  group?: string
}
export type PushEvent = {
  topic: Topic
  level: number
  title: string
  body: string
  key: string
  group?: string
  sender?: string
  minutes?: number
  time?: string
  message?: string
}
export type PushLog = {
  at: number
  name: string
  event: string
  status: string
  attempts: number
  ok: boolean
}
export type PushOptions = { channels: Target[]; rules: Route[] }
export type PushState = {
  account: string
  revision: number
  channels: Channel[]
  rules: Route[]
  templates: Record<Topic, string>
  logs: PushLog[]
  quiet: boolean
  start: string
  end: string
  urgent: boolean
}
export type PushRequest =
  | { action: 'load' }
  | ({ account: string; revision: number } & (
      | { action: 'channel'; channel: Channel }
      | { action: 'delete' | 'toggle' | 'test' | 'removeRule'; id: string }
      | { action: 'rule'; rule: Route }
      | { action: 'templates'; templates: Record<Topic, string> }
      | { action: 'quiet'; quiet: boolean; start: string; end: string; urgent: boolean }
    ))
export type PushApi = (
  req: PushRequest
) => Promise<{ state?: PushState; message?: string; error?: string }>
export const levels = ['全部等级', '普通', '重要', '紧急']
export function levelLabel(t: Topic, l: number) {
  if (t === 'complaint') return l === 3 ? '仅严重投诉' : '全部结果'
  return t === 'timeout' || t === 'monitor' ? levels[l] : '全部结果'
}
export const defaultTemplates: Record<Topic, string> = {
  monitor: '【重要消息】{{标题}}\n{{内容}}',
  timeout: '{{标题}}\n{{内容}}',
  complaint: '{{内容}}',
  daily: '{{内容}}',
  morning: '{{内容}}'
}
export function renderPush(format: string, e: PushEvent) {
  const data: Record<string, string> = {
    标题: e.title,
    内容: e.body,
    类型: topics[e.topic],
    等级: e.level ? levelLabel(e.topic, e.level) : '',
    群聊名称: e.group || '',
    发送人: e.sender || '',
    等待分钟: String(e.minutes ?? ''),
    消息正文: e.message || '',
    发送时间: e.time || ''
  }
  return format.replace(/{{([^{}]+)}}/g, (_, name) => data[name] ?? '').trim()
}
export function pickTargets(
  opts: PushOptions,
  event: Pick<PushEvent, 'topic' | 'level' | 'group'>,
  manual?: string[]
) {
  const ids = new Set(
    manual ??
      opts.rules
        .filter(
          (r) =>
            r.enabled &&
            r.topic === event.topic &&
            (!r.level || r.level === event.level) &&
            (!r.group || r.group === event.group)
        )
        .flatMap((r) => r.targets)
  )
  return opts.channels.filter((c) => c.enabled && ids.has(c.id))
}
export function hasRoute(opts: PushOptions | undefined, topic: Topic) {
  return !!opts?.rules.some(
    (r) =>
      r.enabled &&
      r.topic === topic &&
      opts.channels.some((c) => c.enabled && r.targets.includes(c.id))
  )
}
export function maskText(text: string) {
  return text
    .replace(/(?<!\d)\d{17}[\dXx](?!\d)/g, '[身份证已隐藏]')
    .replace(/(?<!\d)(1[3-9]\d)\d{4}(\d{4})(?!\d)/g, '$1****$2')
}
