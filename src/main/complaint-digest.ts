import type { PushCenter } from './push-center'
import { hasRoute } from '../shared/push-center'
import { digestLabels, type DigestKind } from '../shared/complaint-digest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  emptyDigest,
  type DigestConfig,
  type DigestRequest,
  type DigestRun,
  type DigestState
} from '../shared/complaint-digest'
import type { RoleConfig } from '../shared/ai-roles'
import type { WecomBot } from './wecom-bot'
import { analyze, lines, day, period, type Ask } from './complaint-analysis'

type Saved = { config: DigestConfig; since: number; slot: string; history: DigestRun[] }
type Dependencies = {
  chat: Pick<
    typeof import('./services/chat-service'),
    'getCurrentAccountRoot' | 'isReady' | 'listContactsAsync' | 'listMessagesForExport'
  >
  roles: () => RoleConfig
  voice?: (row: import('./services/chat-service').FormattedMessage) => string | undefined
  ask: Ask
  pushes?: PushCenter
  bot: Pick<WecomBot, 'run' | 'complaint'>
  desktop: (text: string) => void
}
export class ComplaintDigest {
  private running = new Set<string>()
  constructor(
    private dir: string,
    private deps: Dependencies,
    private kind: DigestKind = 'complaint'
  ) {}
  private current() {
    const root = this.deps.chat.isReady() && this.deps.chat.getCurrentAccountRoot()
    return root ? createHash('sha256').update(root).digest('hex') : ''
  }
  private check(account: string) {
    if (!account || this.current() !== account) throw Error('请连接原微信账号或重新打开 AI 总结')
  }
  private file(account: string) {
    return join(this.dir, account + '.json')
  }
  private read(account: string): Saved {
    const path = this.file(account)
    if (!existsSync(path)) {
      const config = { ...emptyDigest }
      if (this.kind === 'morning') {
        config.period = 'yesterday'
        config.time = '08:30'
      }
      if (this.kind === 'daily') config.time = '21:00'
      if (this.kind !== 'complaint') {
        const roles = this.deps.roles()
        const selected = roles.bindings[this.kind === 'morning' ? 'digest' : 'report']
        config.role = selected === 'inherit' ? roles.defaultId : selected
      }
      return { config, since: 0, slot: '', history: [] }
    }
    return JSON.parse(readFileSync(path, 'utf8'))
  }
  private write(account: string, data: Saved) {
    mkdirSync(this.dir, { recursive: true })
    const path = this.file(account)
    writeFileSync(path + '.tmp', JSON.stringify(data), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }
  private async options(account: string) {
    const groups = (await this.deps.chat.listContactsAsync())
      .filter((c) => c.type === 'group' && c.md5)
      .map((c) => ({ id: c.md5, name: c.m_nsNickName || c.remark || c.m_nsUsrName }))
    this.check(account)
    const bot = this.deps.pushes ? undefined : (await this.deps.bot.run('load')).state
    return {
      groups,
      roles: this.deps.roles().roles,
      push: this.deps.pushes?.options(),
      wecom: this.deps.pushes
        ? this.deps.pushes.legacyReady(this.kind)
        : !!(
            bot?.configured &&
            bot.enabled &&
            (this.kind === 'complaint' ? bot.complaint : bot.digest)
          )
    }
  }
  private validate(
    c: DigestConfig,
    opts: Awaited<ReturnType<ComplaintDigest['options']>>,
    delivery: boolean
  ) {
    if (
      !c ||
      !Array.isArray(c.groups) ||
      !c.groups.length ||
      new Set(c.groups).size !== c.groups.length
    )
      throw Error('请选择群聊')
    if (
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(c.time) ||
      typeof c.daily !== 'boolean' ||
      !['today', 'yesterday'].includes(c.period) ||
      !['local', 'desktop', 'wecom', 'routes', 'custom'].includes(c.channel)
    )
      throw Error('请检查时间和发送方式')
    const role = opts.roles.find((r) => r.id === c.role)
    if (!role) throw Error('请在 AI 配置中保存角色后重新选择')
    const groups = opts.groups.filter((g) => c.groups.includes(g.id))
    if (groups.length !== c.groups.length) throw Error('部分群聊已不可用，请重新选择')
    if (delivery && c.channel === 'routes' && !hasRoute(opts.push, this.kind))
      throw Error('请先在推送管理设置对应的分发规则')
    if (
      delivery &&
      c.channel === 'custom' &&
      (!c.targets?.length ||
        !c.targets.some((id) => opts.push?.channels.some((x) => x.id === id && x.enabled)))
    )
      throw Error('请重新选择启用的推送渠道')
    if (delivery && c.channel === 'wecom' && !opts.wecom)
      throw Error('请重新选择已启用的渠道并保存任务')
    return { groups, role }
  }
  async request(req: DigestRequest): Promise<DigestState> {
    const account = this.current()
    this.check(account)
    if (req.action !== 'load' && req.account !== account) throw Error('账号已切换，请重新打开')
    const opts = await this.options(account)
    this.check(account)
    if (req.action !== 'load') {
      if (this.running.has(account)) throw Error('正在生成，请稍后操作')
      const c = req.config
      if (req.action === 'save') {
        if (c.daily !== false) this.validate(c, opts, true)
        else if (
          !Array.isArray(c.groups) ||
          typeof c.role !== 'string' ||
          typeof c.time !== 'string' ||
          !['today', 'yesterday'].includes(c.period) ||
          !['local', 'desktop', 'wecom', 'routes', 'custom'].includes(c.channel)
        )
          throw Error('无效配置')
        this.write(account, { ...this.read(account), config: c, since: Date.now() })
      } else if (req.action === 'preview' || req.action === 'send') {
        this.validate(c, opts, req.action === 'send')
        await this.run(account, c, new Date(), req.action, opts)
      } else throw Error('未知操作')
    }
    this.check(account)
    const { config, history } = this.read(account)
    return {
      config,
      history,
      account,
      groups: opts.groups,
      roles: opts.roles.map(({ id, name }) => ({ id, name })),
      push: opts.push,
      wecom: opts.wecom,
      busy: this.running.has(account)
    }
  }
  async tick(now = new Date()) {
    const account = this.current()
    if (!account || this.running.has(account) || !existsSync(this.file(account))) return
    const state = this.read(account)
    const c = state.config
    if (!c.daily || state.slot === day(now)) return
    const due = new Date(day(now) + 'T' + c.time + ':00')
    if (!Number.isFinite(+due) || +now < +due || state.since > +due) return
    // Reserve before generating. A restart must never resend a partially delivered report.
    state.slot = day(now)
    this.write(account, state)
    await this.run(account, c, now, 'scheduled')
  }
  private async run(
    account: string,
    c: DigestConfig,
    now: Date,
    mode: 'scheduled' | 'preview' | 'send',
    options?: Awaited<ReturnType<ComplaintDigest['options']>>
  ) {
    this.running.add(account)
    const run: DigestRun = { time: +now, status: '', text: '', scheduled: mode === 'scheduled' }
    try {
      const { role, groups } = this.validate(
        c,
        options || (await this.options(account)),
        mode !== 'preview'
      )
      const range = period(now, c.period === 'yesterday')
      const records: string[] = []
      for (const group of groups) {
        this.check(account)
        const rows = await this.deps.chat.listMessagesForExport(group.id, range.start, range.end)
        this.check(account)
        for (const row of rows) {
          if (row.type === '语音' && !row.recalled && !row.voiceTranscript)
            row.voiceTranscript = this.deps.voice?.(row)
        }
        for (const line of lines(group.name, rows, range)) records.push(line)
      }
      const answer = await analyze(
        records,
        role,
        async (messages) => {
          this.check(account)
          return this.deps.ask(messages)
        },
        this.kind
      )
      this.check(account)
      run.text = [
        '【' + digestLabels[this.kind] + '】' + range.label,
        groups.length + ' 个群 · ' + records.length + ' 条文字 · ' + role.name,
        answer,
        'AI 初判，仅供人工复核'
      ].join('\n')
      run.status = mode === 'preview' ? '预览 · 未推送' : '已保存到本地'
      if (mode !== 'preview' && c.channel !== 'local' && this.deps.pushes) {
        const ids =
          c.channel === 'routes'
            ? undefined
            : c.channel === 'desktop'
              ? ['desktop']
              : c.channel === 'wecom'
                ? ['legacy']
                : c.targets || []
        run.status = await this.deps.pushes.dispatch(
          {
            topic: this.kind,
            title: digestLabels[this.kind],
            body: c.channel === 'desktop' ? answer.split('\n')[0] : run.text,
            level:
              this.kind === 'complaint' && answer.startsWith('严重投诉判断：有严重线索') ? 3 : 0,
            key: mode === 'scheduled' ? day(now) : String(+now)
          },
          ids
        )
      } else if (mode !== 'preview' && c.channel === 'wecom') {
        run.status = (await this.deps.bot.complaint(
          run.text,
          this.kind === 'complaint' ? 'complaint' : 'digest'
        ))
          ? '已发送至企业微信'
          : '企微发送未完成，请核实后再重试'
      } else if (mode !== 'preview' && c.channel === 'desktop') {
        this.deps.desktop(
          this.kind === 'complaint' ? answer.split('\n')[0] : '报告已生成，请在 AI 总结中查看'
        )
        run.status = '已提交桌面提醒'
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : ''
      run.status =
        '失败 · ' +
        (/^(AI |部分群聊|请|单条消息|内容过多|桌面)/.test(message)
          ? message
          : '请检查群聊、模型和发送配置')
    } finally {
      this.running.delete(account)
      const state = this.read(account)
      state.history = [run, ...state.history].slice(0, 14)
      this.write(account, state)
    }
  }
}
