import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  topics,
  defaultTemplates,
  pickTargets,
  renderPush,
  maskText,
  type PushEvent,
  type PushState,
  type Channel,
  type PushOptions,
  type PushRequest,
  type PushLog,
  type Topic
} from '../shared/push-center'
import type { BotDraft } from '../shared/wecom-bot'
import { deliver, validateChannel, type Transport, type Payload } from './push-transport'
type Vault = Pick<
  typeof import('electron').safeStorage,
  'encryptString' | 'decryptString' | 'isEncryptionAvailable'
>
type History = PushLog & { hash: string }
type Saved = Omit<PushState, 'logs'> & { logs: History[]; legacy: Topic[] }
const hash = (s: string) => createHash('sha256').update(s).digest('hex')
const clock = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s)
export function quiet(
  s: Pick<Saved, 'quiet' | 'start' | 'end' | 'urgent'>,
  level: number,
  d: Date
) {
  const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
  return (
    s.quiet &&
    !(level === 3 && s.urgent) &&
    (s.start < s.end ? time >= s.start && time < s.end : time >= s.start || time < s.end)
  )
}
function view(s: Saved): PushState {
  const { legacy, logs, channels, ...rest } = s
  return {
    ...rest,
    channels: channels.map(({ password, url, token, ...c }) => ({
      ...c,
      endpoint: url ? new URL(url).origin : undefined,
      configured: true
    })),
    logs: logs.map(({ hash, ...l }) => l)
  }
}
function initial(account: string, old: BotDraft): Saved {
  const s: Saved = {
    account,
    revision: 0,
    channels: [{ id: 'desktop', kind: 'desktop', name: '本机桌面', enabled: true, mask: false }],
    rules: [],
    templates: { ...defaultTemplates },
    logs: [],
    legacy: [],
    quiet: false,
    start: '22:00',
    end: '08:00',
    urgent: true
  }
  if (old.url) {
    s.channels.push({
      id: 'legacy',
      name: '原企微机器人',
      kind: 'wecom',
      enabled: old.enabled,
      mask: false,
      url: old.url
    })
    for (const topic of Object.keys(topics) as Topic[]) {
      if (!old[topic === 'morning' || topic === 'daily' ? 'digest' : topic]) continue
      s.legacy.push(topic)
      if (topic === 'monitor')
        s.rules.push({ id: randomUUID(), enabled: true, topic, level: 0, targets: ['legacy'] })
    }
  }
  return s
}
export class PushCenter {
  private inflight = new Set<string>()
  private cache?: Saved
  constructor(
    private dir: string,
    private vault: Vault,
    private root: () => string,
    private legacy: () => BotDraft,
    private send: Transport = deliver
  ) {}
  private current() {
    const root = this.root()
    if (!root) throw Error('请先连接微信账号')
    return hash(root)
  }
  private persist(data: Saved) {
    if (!this.vault.isEncryptionAvailable()) throw Error('系统加密服务不可用，未保存')
    const value = this.vault.encryptString(JSON.stringify(data))
    mkdirSync(this.dir, { recursive: true })
    const db = new DatabaseSync(join(this.dir, data.account + '.sqlite'))
    try {
      db.exec(
        'CREATE TABLE IF NOT EXISTS push_settings(id INTEGER PRIMARY KEY CHECK(id=1),value BLOB NOT NULL)'
      )
      db.prepare('INSERT OR REPLACE INTO push_settings VALUES(1,?)').run(value)
      this.cache = data
    } finally {
      db.close()
    }
  }
  private read() {
    const id = this.current()
    if (this.cache?.account === id) return this.cache
    mkdirSync(this.dir, { recursive: true })
    const db = new DatabaseSync(join(this.dir, id + '.sqlite'))
    let data
    try {
      db.exec(
        'CREATE TABLE IF NOT EXISTS push_settings(id INTEGER PRIMARY KEY CHECK(id=1),value BLOB NOT NULL)'
      )
      data = db.prepare('SELECT value FROM push_settings WHERE id=1').get()
    } finally {
      db.close()
    }
    if (!data) {
      const s = initial(id, this.legacy())
      this.persist(s)
      return s
    }
    const state: Saved = JSON.parse(this.vault.decryptString(Buffer.from(data.value as Uint8Array)))
    if (state.account !== id) throw Error('账号数据不匹配')
    this.cache = state
    return state
  }
  options(): PushOptions {
    const { channels, rules } = this.read()
    return {
      channels: channels.map(({ name, id, kind, enabled }) => ({ name, id, kind, enabled })),
      rules
    }
  }
  legacyReady(topic: Topic) {
    const s = this.read()
    return s.legacy.includes(topic) && s.channels.some((c) => c.id === 'legacy' && c.enabled)
  }
  private valid(s: Saved) {
    try {
      return this.current() === s.account && this.read().revision === s.revision
    } catch {
      return false
    }
  }
  private record(s: Saved, log: History) {
    if (this.cache?.account !== s.account) return
    const latest = this.cache
    this.persist({ ...latest, logs: [log, ...latest.logs].slice(0, 250) })
  }
  private async submit(s: Saved, c: Channel, p: Payload, test = false) {
    const key = p.id
    if (
      !test &&
      (this.inflight.has(key) ||
        this.cache?.logs.some((l) => l.hash === key && l.ok && Date.now() - l.at < 86400000))
    )
      return '已去重'
    this.inflight.add(key)
    const log: History = {
      hash: key,
      at: Date.now(),
      event: test ? '连接测试' : topics[p.event as Topic],
      name: c.name,
      ok: false,
      status: '未发送',
      attempts: 0
    }
    try {
      if (!test && quiet(s, p.level, new Date())) log.status = '免打扰时段，已跳过'
      else
        for (let n = 0; n < (test ? 1 : 3); n++) {
          if (!this.valid(s)) {
            log.status = '账号或设置已变化'
            break
          }
          log.attempts++
          const r = await this.send(c, p, () => this.valid(s))
          log.ok = r.ok
          log.status = r.status
          if (r.ok || !r.retry || test || n === 2) break
          await sleep(1000 * (n + 1))
        }
    } catch {
      log.status = '发送异常，请核对接收端'
    } finally {
      this.inflight.delete(key)
      this.record(s, log)
    }
    return log.status
  }
  async dispatch(e: PushEvent, manual?: string[]) {
    const s = this.read()
    const targets = pickTargets(s, e, manual)
    if (!targets.length) return '没有匹配的启用渠道'
    const raw = renderPush(s.templates[e.topic], e)
    if (!raw) return '模板渲染为空，未发送'
    const results = await Promise.all(
      targets.map(async (target) => {
        const c = s.channels.find((c) => c.id === target.id)!
        const payload: Payload = {
          id: hash(JSON.stringify([s.account, c.id, e.topic, e.key])),
          event: e.topic,
          level: e.level,
          title: c.mask ? maskText(e.title) : e.title,
          content: c.mask ? maskText(raw) : raw,
          timestamp: new Date().toISOString()
        }
        return c.name + ' · ' + (await this.submit(s, c, payload))
      })
    )
    if (manual && new Set(manual).size > targets.length) results.push('部分渠道已停用或删除')
    return results.join(' / ')
  }
  async request(req: PushRequest) {
    const original = this.read()
    if (req.action === 'load') return { state: view(original) }
    if (req.account !== original.account || req.revision !== original.revision)
      throw Error('账号或配置已变化，请刷新')
    const s = structuredClone(original)
    if (req.action === 'test') {
      const c = s.channels.find((c) => c.id === req.id)
      if (!c) throw Error('渠道不存在')
      const message = await this.submit(
        s,
        c,
        {
          id: randomUUID(),
          event: 'test',
          level: 0,
          title: '工作台连接测试',
          content: '客户服务工作台 · 推送渠道连接测试',
          timestamp: new Date().toISOString()
        },
        true
      )
      if (!this.valid(s)) throw Error('账号或配置已变化，请刷新')
      return { state: view(this.read()), message }
    }
    if (req.action === 'channel') {
      const input = req.channel
      const old = s.channels.find((x) => x.id === input.id)
      if (input.id && (!old || old.kind !== input.kind)) throw Error('渠道已变化，请刷新')
      const c: Channel = {
        id: old?.id || randomUUID(),
        kind: input.kind,
        name: input.name.trim(),
        enabled: !!input.enabled,
        mask: !!input.mask
      }
      if (s.channels.some((x) => x.name === c.name && x.id !== c.id)) throw Error('渠道名称已存在')
      if (c.kind === 'desktop' && s.channels.some((x) => x.kind === 'desktop' && x.id !== c.id))
        throw Error('本机桌面渠道已存在')
      if (c.kind === 'wecom' || c.kind === 'webhook') {
        c.url = input.url?.trim() || old?.url
        if (c.kind === 'webhook' && input.header) {
          c.header = input.header.trim()
          if (!input.token && (input.url || c.header !== old?.header))
            throw Error('更改地址或请求头后请重新输入请求头值')
          c.token = input.token || old?.token
        }
      } else if (c.kind === 'mail') {
        c.host = input.host?.trim()
        c.port = input.port
        c.secure = !!input.secure
        c.user = input.user?.trim()
        c.from = input.from?.trim()
        c.to = input.to?.trim()
        if (
          !input.password &&
          (c.host !== old?.host ||
            c.user !== old?.user ||
            c.port !== old?.port ||
            c.secure !== old?.secure)
        )
          throw Error('请填写邮箱授权码，更改服务器或账号后需重新输入')
        c.password = input.password || old?.password
      }
      validateChannel(c)
      if (old) Object.assign(old, c)
      else s.channels.push(c)
      if (old && c.kind === 'webhook' && !c.header) {
        delete old.header
        delete old.token
      }
    } else if (req.action === 'toggle' || req.action === 'delete') {
      const c = s.channels.find((x) => x.id === req.id)
      if (!c) throw Error('渠道不存在')
      if (req.action === 'toggle') c.enabled = !c.enabled
      else {
        if (c.id === 'desktop') throw Error('内置桌面通知可停用')
        s.channels = s.channels.filter((x) => x.id !== req.id)
        s.rules = s.rules
          .map((r) => ({ ...r, targets: r.targets.filter((id) => id !== req.id) }))
          .filter((r) => r.targets.length)
      }
    } else if (req.action === 'rule') {
      const r = req.rule
      if (
        !Object.hasOwn(topics, r.topic) ||
        !Number.isInteger(r.level) ||
        r.level < 0 ||
        r.level > 3 ||
        !r.targets.length ||
        r.targets.some((id) => !s.channels.some((c) => c.id === id))
      )
        throw Error('请选择事件、级别和有效渠道')
      if (
        (r.topic === 'complaint' && ![0, 3].includes(r.level)) ||
        (['daily', 'morning'].includes(r.topic) && r.level)
      )
        throw Error('事件等级不支持')
      const item = {
        ...r,
        targets: [...new Set(r.targets)],
        group: r.topic === 'timeout' ? r.group?.trim() : '',
        id: r.id || randomUUID()
      }
      if (r.id && !s.rules.some((x) => x.id === r.id)) throw Error('规则不存在')
      s.rules = [...s.rules.filter((x) => x.id !== r.id), item]
    } else if (req.action === 'removeRule') s.rules = s.rules.filter((x) => x.id !== req.id)
    else if (req.action === 'quiet') {
      if (!clock(req.start) || !clock(req.end) || req.start === req.end)
        throw Error('请选择有效免打扰时段')
      s.quiet = req.quiet
      s.start = req.start
      s.end = req.end
      s.urgent = req.urgent
    } else if (req.action === 'templates') {
      for (const t of Object.keys(topics) as Topic[]) {
        const text = req.templates[t]?.trim()
        if (!text || text.length > 3000) throw Error('请检查模板内容，最多 3000 字')
        const fields = [
          '标题',
          '内容',
          '类型',
          ...(['monitor', 'timeout'].includes(t) ? ['等级'] : []),
          ...(t === 'timeout' ? ['群聊名称', '发送人', '等待分钟', '消息正文', '发送时间'] : [])
        ]
        if (
          /{{|}}/.test(
            text.replace(/{{([^{}]+)}}/g, (token, field) => (fields.includes(field) ? '' : token))
          )
        )
          throw Error(topics[t] + '模板存在不支持的变量，请使用页面提供的变量')
        s.templates[t] = text
      }
    } else throw Error('未知操作')
    s.revision++
    this.persist(s)
    return { state: view(s), message: '已保存' }
  }
}
