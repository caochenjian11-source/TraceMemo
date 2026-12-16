import type { PushCenter } from './push-center'
import { hasRoute } from '../shared/push-center'
import { safeStorage, shell, Notification } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  checkTeam,
  checkPolicy,
  levelNames,
  localDay,
  type DeskRequest,
  type DeskResult,
  type DeskState,
  type Range,
  type Report,
  type Round
} from '../shared/service-desk'
import { classifyTimeout, eligible, timeoutRole, type TimeoutAI } from './timeout-ai'
import { measure, working } from './service-response'
import type { WecomBot } from './wecom-bot'
import { exportDesk, importTeam } from './desk-book'
import { DeskStore, type Saved } from './desk-store'
const now = () => Math.floor(Date.now() / 1000)
export class ServiceDesk {
  private busy = false
  private last = { account: '', revision: -1, pending: [] as Round[], notice: '' }
  constructor(
    private dir: string,
    private chat: typeof import('./services/chat-service'),
    private bot: WecomBot,
    private ai?: TimeoutAI,
    private pushes?: PushCenter
  ) {}
  private account() {
    const root = this.chat.isReady() && this.chat.getCurrentAccountRoot()
    if (!root) return ''
    return createHash('sha256').update(root).digest('hex')
  }
  private check(id: string) {
    if (!id || this.account() !== id) throw Error('微信账号已切换或未连接，请重新打开页面')
  }
  private file(id: string) {
    return join(this.dir, id + '.sqlite')
  }
  private store(id: string) {
    this.check(id)
    return new DeskStore(this.file(id), safeStorage)
  }
  private read(id: string): Saved {
    this.check(id)
    try {
      return this.store(id).read()
    } catch {
      throw Error('无法读取员工数据库，请检查本机加密服务。原数据已保留。')
    }
  }
  private aiInfo() {
    if (!this.ai) return undefined
    try {
      const cfg = this.ai.runtime(),
        r = this.ai.roles()
      return {
        model: cfg.modelName,
        ready: cfg.configured,
        roles: r.roles.map(({ id, name }) => ({ id, name })),
        defaultName: r.roles.find((x) => x.id === r.defaultId)?.name || '内置判断规则'
      }
    } catch {
      return undefined
    }
  }
  private async state(account: string): Promise<DeskState> {
    const groups = (await this.chat.listContactsAsync())
      .filter((c) => c.type === 'group' && c.md5)
      .map((c) => ({ id: c.md5, name: c.m_nsNickName || c.remark || c.m_nsUsrName }))
    const bot = this.pushes ? undefined : (await this.bot.run('load')).state
    const s = this.read(account)
    const valid = this.last.account === account && this.last.revision === s.revision
    return {
      account,
      groups,
      ai: this.aiInfo(),
      excluded: this.store(account).exclusions(),
      self: this.chat.getSelfAccountInfo()?.wxid || '',
      team: s.team,
      policy: s.policy,
      revision: s.revision,
      push: this.pushes?.options(),
      wecom: this.pushes ? this.pushes.legacyReady('timeout') : !!(bot?.enabled && bot.timeout),
      checked: s.checked,
      pending: valid ? this.last.pending : [],
      notice: valid ? this.last.notice : ''
    }
  }
  async request(req: DeskRequest): Promise<DeskResult> {
    const id = this.account()
    this.check(id)
    if (req.action === 'load') return { state: await this.state(id) }
    this.check(req.account)
    const verify = () => {
      const s = this.read(id)
      if (s.revision !== req.revision) throw Error('设置已变化，请刷新后重试')
      return s
    }
    const s = verify()
    if (req.action === 'folder') {
      mkdirSync(this.dir, { recursive: true })
      if (await shell.openPath(this.dir)) throw Error('无法打开数据目录')
      return {}
    }
    if (req.action === 'import') {
      const employees = await importTeam(s.team)
      verify()
      return { employees }
    }
    if (req.action === 'template' || req.action === 'exportTeam')
      return { message: await exportDesk(await this.state(id), verify, req.action) }
    if (req.action === 'stats' || req.action === 'exportStats') {
      const state = await this.state(id)
      const report = await this.stats(state, req.range)
      verify()
      if (req.action === 'exportStats')
        return { message: await exportDesk(state, verify, req.action, report) }
      return { report }
    }
    if (req.action === 'team' || req.action === 'policy') {
      if (req.action === 'team') {
        checkTeam(req.team)
        s.team = req.team
      } else {
        checkPolicy(req.policy)
        if (req.policy.enabled && req.policy.ai) {
          if (!this.ai?.runtime().configured) throw Error('请先在 AI 配置中设置默认模型')
          timeoutRole(req.policy, this.ai.roles())
        }
        const st = await this.state(id)
        if (req.policy.enabled && req.policy.groups.some((g) => !st.groups.some((x) => x.id === g)))
          throw Error('请移除已经不可用的群聊')
        if (req.policy.enabled && req.policy.pushMode === 'routes' && !hasRoute(st.push, 'timeout'))
          throw Error('请先设置超时分发规则')
        if (
          req.policy.enabled &&
          req.policy.pushMode === 'custom' &&
          (!req.policy.targets?.length ||
            !req.policy.targets.every((id) =>
              st.push?.channels.some((c) => c.id === id && c.enabled)
            ))
        )
          throw Error('请选择启用的推送渠道')
        if (!req.policy.pushMode && req.policy.enabled && req.policy.wecom && !st.wecom)
          throw Error('请在推送管理开启超时未回复')
        if (req.policy.enabled && !s.policy.enabled) {
          s.since = now() + 1
          s.checked = 0
          s.alerts = {}
        }
        if (!req.policy.enabled) {
          s.checked = 0
          s.alerts = {}
        }
        s.policy = req.policy
      }
      const current = verify()
      if (s.policy.enabled && current.policy.enabled) {
        s.checked = current.checked
        s.alerts = Object.fromEntries(
          Object.entries(current.alerts).filter(([g]) => s.policy.groups.includes(g))
        )
      }
      s.revision++
      this.store(id).write(s, true)
    }
    if (req.action === 'scan' || s.policy.enabled) await this.tick()
    return { state: await this.state(id) }
  }
  private async stats(st: DeskState, r: Range) {
    const a = new Date(r.start + 'T00:00:00'),
      b = new Date(r.end + 'T00:00:00')
    if (
      !r.start ||
      !r.end ||
      localDay(a) !== r.start ||
      localDay(b) !== r.end ||
      +a > +b ||
      +a > Date.now() ||
      +b - +a > 30.1 * 86400000
    )
      throw Error('请选择有效日期，一次最多查询 31 天')
    if (!r.groups.length || r.groups.some((g) => !st.groups.some((x) => x.id === g)))
      throw Error('请选择有效群聊')
    b.setDate(b.getDate() + 1)
    const start = +a / 1000,
      asOf = Math.min(now(), +b / 1000 - 1)
    const out: Report = { rows: [], totals: [], unknown: 0, asOf }
    const ignored = this.store(st.account).exclusions(start, asOf)
    for (const group of new Set(r.groups)) {
      this.check(st.account)
      const data = await this.chat.listMessagesForExport(group, start, asOf)
      const result = measure(
        group,
        data,
        start,
        asOf,
        st.policy,
        st.team,
        st.self,
        new Set(ignored.filter((x) => x.group === group).map((x) => x.target))
      )
      out.filtered = (out.filtered || 0) + (result.filtered || 0)
      out.rows.push(...result.rows)
      out.totals.push(...result.totals)
      out.unknown += result.unknown
    }
    out.rows.sort((a, b) => b.time - a.time)
    return out
  }
  async tick() {
    if (this.busy) return
    const id = this.account()
    if (!id || !existsSync(this.file(id))) return
    this.busy = true
    try {
      const s = this.read(id),
        p = s.policy
      if (!p.enabled) return
      const end = now()
      const self = this.chat.getSelfAccountInfo()?.wxid || ''
      const pending: Round[] = [],
        issues: string[] = []
      const names = new Map(
        (await this.chat.listContactsAsync())
          .filter((c) => c.type === 'group')
          .map((c) => [c.md5, c.m_nsNickName || c.remark || c.m_nsUsrName])
      )
      const verify = () => this.store(id).revision() === s.revision
      const alerts: Saved['alerts'] = {}
      let failed = false
      const ignored = this.store(id).exclusions(
        Math.max(
          s.since,
          Math.min((s.checked || s.since) - 120, ...Object.values(s.alerts).map((x) => x.time))
        ),
        end
      )
      const scan = async (group: string) => {
        if (!verify()) return
        this.check(id)
        const prior = s.alerts[group]
        const start = Math.max(s.since, Math.min((s.checked || s.since) - 120, prior?.time ?? end))
        if (start > end) return
        if (!names.has(group)) {
          issues.push('部分群聊已不可用，请调整范围')
          failed = true
          if (prior) alerts[group] = prior
          return
        }
        let data
        try {
          data = await this.chat.listMessagesForExport(group, start, end)
        } catch {
          failed = true
          issues.push('部分群聊读取失败，将重试')
          if (prior) alerts[group] = prior
          return
        }
        if (!verify()) return
        const excluded = new Set(ignored.filter((x) => x.group === group).map((x) => x.target))
        const result = measure(group, data, start, end, p, s.team, self, excluded)
        if (result.unknown) issues.push('已跳过无法识别发送人的消息')
        let row = result.rows.find((r) => !r.answered)
        if (!row) return
        let hold = false
        if (
          p.ai &&
          row.level > 0 &&
          working(end, p) &&
          !(prior?.target === row.target && prior.level)
        ) {
          const candidate = data.find(
            (m) =>
              m.createTime === row!.time &&
              (m.localId ? m.createTime + ':' + m.localId : m.id) === row!.target
          )
          if (candidate?.type === '普通文本' && eligible(candidate.content)) {
            let reason: string | undefined
            let status = 'AI 未能判断，按规则保留'
            try {
              if (this.ai?.runtime().configured) {
                const decision = await classifyTimeout(
                  this.ai,
                  timeoutRole(p, this.ai.roles()),
                  candidate.content
                )
                if (decision.reason) reason = decision.reason
                if (decision.keep) status = 'AI 建议保留'
              }
            } catch {
              /* 缺少角色或模型时保留 */
            }
            if (!verify()) return
            // 模型等待期间可能已回复或撤回，重新读取后才决定是否提醒。
            const current = now()
            let latest
            try {
              latest = await this.chat.listMessagesForExport(group, start, current)
            } catch {
              failed = true
              issues.push('判断后复查失败，将重试')
              if (prior) alerts[group] = prior
              return
            }
            if (!verify()) return
            const revisit = () =>
              measure(group, latest, start, current, p, s.team, self, excluded).rows.find(
                (r) => !r.answered
              )
            const original = row
            row = revisit()
            if (!row) return
            if (row.target !== original.target || row.text !== original.text) {
              hold = true
            } else if (reason) {
              this.store(id).exclude({ time: row.time, target: row.target, group, reason })
              excluded.add(row.target)
              row = revisit()
              if (!row) return
              const followup = latest.find(
                (m) =>
                  m.createTime === row!.time &&
                  (m.localId ? m.createTime + ':' + m.localId : m.id) === row!.target
              )
              hold = !!row.level && followup?.type === '普通文本' && eligible(followup.content)
            } else row.aiNote = status
          } else row.aiNote = '按规则保留'
        }
        const prev =
          prior?.target === row.target
            ? prior
            : { target: row.target, level: 0, time: row.time, delivery: '' }
        alerts[group] = prev
        if (!hold && row.level > prev.level && working(now(), p)) {
          const title = '【' + levelNames[row.level] + '】群聊超时未回复'
          const body = [
            names.get(group),
            row.sender + ' · 已等待 ' + Math.floor(row.seconds / 60) + ' 工作分钟',
            row.text
          ].join('\n')
          const sent: string[] = []
          if (this.pushes) {
            const ids =
              p.pushMode === 'routes'
                ? undefined
                : p.pushMode === 'custom'
                  ? p.targets || []
                  : p.pushMode === 'local'
                    ? []
                    : [
                        ...(p.desktop ? ['desktop'] : []),
                        ...(p.wecom && this.pushes.legacyReady('timeout') ? ['legacy'] : [])
                      ]
            if (!ids || ids.length) {
              sent.push(
                await this.pushes.dispatch(
                  {
                    topic: 'timeout',
                    level: row.level,
                    title,
                    body,
                    key: JSON.stringify([group, row.target, row.level]),
                    group: names.get(group),
                    sender: row.sender,
                    minutes: Math.floor(row.seconds / 60),
                    message: row.text,
                    time: new Date(row.time * 1000).toLocaleString('zh-CN')
                  },
                  ids
                )
              )
              if (!verify()) return
            }
          } else if (p.desktop) {
            try {
              if (!Notification.isSupported()) throw Error()
              new Notification({ title, body }).show()
              sent.push('已请求桌面提醒')
            } catch {
              sent.push('桌面不可用')
            }
          }
          if (!this.pushes && p.wecom) {
            try {
              sent.push(
                (await this.bot.complaint(title + '\n' + body, 'timeout'))
                  ? '企微已发送'
                  : '企微未发送'
              )
            } catch {
              sent.push('企微失败')
            }
            if (!verify()) return
          }
          prev.delivery = [row.aiNote, sent.join(' · ') || '仅应用内'].filter(Boolean).join(' · ')
          prev.level = row.level
        }
        row.delivery = hold ? '下一轮复查' : prev.delivery
        pending.push(row)
      }
      let index = 0
      const worker = async () => {
        while (index < p.groups.length) await scan(p.groups[index++])
      }
      const work = await Promise.allSettled(
        Array.from({ length: Math.min(p.ai ? 3 : 1, p.groups.length) }, worker)
      )
      if (work.some((w) => w.status === 'rejected')) throw Error('群聊检查未完成')
      if (!verify()) return
      s.alerts = alerts
      if (!failed) s.checked = end
      this.store(id).write(s, false)
      this.last = {
        account: id,
        revision: s.revision,
        pending: pending.sort((a, b) => a.time - b.time),
        notice: [...new Set(issues)].join('。')
      }
    } finally {
      this.busy = false
    }
  }
}
