import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { afterEach, test, expect, vi } from 'vitest'
import { PushCenter, quiet } from '../../src/main/push-center'
import { deliver, validateChannel, type Transport } from '../../src/main/push-transport'
import {
  defaultTemplates,
  maskText,
  renderPush,
  type Channel,
  type PushEvent
} from '../../src/shared/push-center'
const show = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({
  Notification: class {
    static isSupported() {
      return true
    }
    show = show
  }
}))
const dirs: string[] = []
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const vault = {
  isEncryptionAvailable: () => true,
  encryptString: (s: string) => Buffer.from(s).reverse(),
  decryptString: (b: Buffer) => Buffer.from(b).reverse().toString()
}
const old = {
  url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=mock-value',
  enabled: true,
  monitor: true,
  digest: false
}
const hook: Channel = {
  id: '',
  kind: 'webhook',
  enabled: true,
  name: '服务组',
  url: 'https://example.invalid/incoming/mock-url',
  header: 'Authorization',
  token: 'sample-token',
  mask: true
}
const mail: Channel = {
  id: '',
  kind: 'mail',
  enabled: true,
  name: '邮箱',
  from: 'from@example.invalid',
  to: 'to@example.invalid',
  host: 'smtp.example.invalid',
  user: 'test',
  password: 'mock-password',
  secure: false,
  port: 587,
  mask: true
}
const event: PushEvent = {
  topic: 'timeout',
  title: '客户超时',
  body: '联系 13812345678',
  key: 'one',
  level: 2,
  group: '服务群',
  minutes: 15
}
const payload = {
  title: 'title',
  content: 'sample',
  level: 1,
  event: 'monitor',
  id: 'msg',
  timestamp: 'time'
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pc-test-'))
  dirs.push(dir)
  let account = 'first'
  const send = vi.fn<Transport>(async () => ({ ok: true, status: '模拟发送' }))
  const legacy = vi.fn(() => old)
  const create = () => new PushCenter(dir, vault, () => account, legacy, send)
  const hub = create()
  const load = async () => (await hub.request({ action: 'load' })).state
  const base = async () => {
    const { account, revision } = await load()
    return { account, revision }
  }
  return {
    dir,
    send,
    hub,
    base,
    load,
    create,
    legacy,
    switchAccount: () => {
      account = 'second'
    }
  }
}
test('原企微配置仅迁移一次，视图不返回地址和密钥，每账号独立', async () => {
  const { hub, base, load, legacy, dir, create, switchAccount, send } = setup()
  const args = await base()
  await hub.request({ ...args, action: 'channel', channel: hook })
  await hub.request({ ...(await base()), action: 'channel', channel: mail })
  const state = await load()
  expect(state.channels.map((c) => c.kind)).toEqual(['desktop', 'wecom', 'webhook', 'mail'])
  expect(JSON.stringify(state)).not.toMatch(/sample-token|mock-url|mock-value|mock-password/)
  expect(
    readFileSync(join(dir, args.account + '.sqlite')).includes(Buffer.from('mock-password'))
  ).toBe(false)
  const app = create()
  await app.dispatch({ ...event, topic: 'monitor' })
  expect(send.mock.calls[0][0].url).toEqual(old.url)
  expect(legacy).toHaveBeenCalledTimes(1)
  switchAccount()
  expect((await load()).channels).toHaveLength(2)
  await expect(hub.request({ ...args, action: 'delete', id: 'legacy' })).rejects.toThrow('账号')
})
test('匹配分组与等级，合并重复规则，直接指定独立，跨重启去重，记录无正文', async () => {
  const { hub, base, load, create, send } = setup()
  const s = (await hub.request({ ...(await base()), action: 'channel', channel: hook })).state
  const target = s.channels.find((c) => c.kind === 'webhook')!.id
  for (const ids of [[target], ['desktop', target]])
    await hub.request({
      ...(await base()),
      action: 'rule',
      rule: { id: '', targets: ids, enabled: true, topic: 'timeout', level: 2, group: '服务群' }
    })
  await hub.dispatch({ ...event, group: '其他群' })
  await hub.dispatch({ ...event, level: 1 })
  expect(send).not.toHaveBeenCalled()
  await hub.dispatch(event)
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls.find(([c]) => c.id === target)?.[1].content).toContain('138****5678')
  await create().dispatch(event)
  expect(send).toHaveBeenCalledTimes(2)
  expect(JSON.stringify((await load()).logs)).not.toContain('13812345678')
  await hub.dispatch({ ...event, key: 'two' }, ['desktop'])
  expect(send).toHaveBeenCalledTimes(3)
  await hub.request({ ...(await base()), action: 'toggle', id: target })
  await hub.dispatch({ ...event, key: 'three' }, [target])
  expect(send).toHaveBeenCalledTimes(3)
  await hub.request({ ...(await base()), action: 'delete', id: target })
  expect((await load()).rules.every((r) => !r.targets.includes(target))).toBe(true)
})
test('测试固定文案，不携带原文，未修改地址时保留配置', async () => {
  const { hub, base, send } = setup()
  const s = (await hub.request({ ...(await base()), action: 'channel', channel: hook })).state
  const c = s.channels.at(-1)!
  await hub.request({ ...(await base()), action: 'channel', channel: { ...c, name: '更名' } })
  await hub.request({ ...(await base()), action: 'test', id: c.id })
  expect(send.mock.calls[0][0]).toMatchObject({ token: hook.token, url: hook.url })
  expect(send.mock.calls[0][1].content).toContain('连接测试')
  await expect(
    hub.request({
      ...(await base()),
      action: 'channel',
      channel: { ...c, url: 'https://example.invalid/new' }
    })
  ).rejects.toThrow('重新输入')
})
test('临时失败会重试且记录次数', async () => {
  const { hub, send, load } = setup()
  send.mockResolvedValueOnce({ ok: false, status: 'HTTP 503', retry: true })
  await hub.dispatch(event, ['desktop'])
  expect((await load()).logs[0]).toMatchObject({ ok: true, attempts: 2 })
})
test('跨午夜静默、紧急放行、模板替换和脱敏', () => {
  const q = { quiet: true, urgent: true, start: '22:00', end: '08:00' }
  expect(quiet(q, 2, new Date(2026, 1, 1, 23, 59))).toBe(true)
  expect(quiet(q, 2, new Date(2026, 1, 1, 8, 0))).toBe(false)
  expect(quiet(q, 3, new Date(2026, 1, 1, 1, 2))).toBe(false)
  expect(renderPush('{{群聊名称}} {{等级}} {{等待分钟}}', event)).toBe('服务群 重要 15')
  expect(maskText(renderPush(defaultTemplates.timeout, event))).toContain('138****5678')
})
test('Webhook 与企微协议、长文字分段、系统通知均使用模拟收件端', async () => {
  const post = vi.fn(
    async (_url: string, _init: RequestInit) => new Response('{"errcode":0}', { status: 200 })
  )
  vi.stubGlobal('fetch', post)
  await deliver(hook, payload, () => true)
  expect(JSON.parse(post.mock.calls[0][1].body as string)).toEqual(payload)
  expect(post.mock.calls[0][1].headers).toMatchObject({
    'Idempotency-Key': 'msg',
    Authorization: 'sample-token'
  })
  await deliver(
    { ...hook, kind: 'wecom', url: old.url },
    { ...payload, content: '汉'.repeat(1000) },
    () => true
  )
  expect(post).toHaveBeenCalledTimes(3)
  expect(JSON.parse(post.mock.calls[1][1].body as string).msgtype).toBe('text')
  await deliver({ ...hook, kind: 'desktop' }, payload, () => true)
  expect(show).toHaveBeenCalledTimes(1)
  expect(() => validateChannel({ ...hook, url: 'http://example.invalid/' })).toThrow('HTTPS')
})
test('邮件使用 STARTTLS 且禁用文件和远程资源', async () => {
  const module = createRequire(import.meta.url)('nodemailer')
  const sendMail = vi.fn(async () => ({ rejected: [] }))
  const smtp = vi.spyOn(module, 'createTransport').mockReturnValue({ sendMail, close: vi.fn() })
  validateChannel(mail)
  expect((await deliver(mail, payload, () => true)).ok).toBe(true)
  expect(smtp).toHaveBeenCalledWith(
    expect.objectContaining({ requireTLS: true, disableFileAccess: true, disableUrlAccess: true })
  )
  expect(sendMail).toHaveBeenCalledWith(
    expect.objectContaining({ subject: 'title', text: 'sample', to: [mail.to] })
  )
})
