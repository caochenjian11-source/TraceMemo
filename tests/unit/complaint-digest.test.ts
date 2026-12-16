import { test, expect, vi, afterEach } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ComplaintDigest } from '../../src/main/complaint-digest'
import { analyze, period } from '../../src/main/complaint-analysis'
import { initialRoles } from '../../src/shared/ai-roles'
import { emptyDigest } from '../../src/shared/complaint-digest'
const dirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const answer = (level = '严重') => ({
  success: true,
  data: JSON.stringify({ level, text: '售后群 · 退款升级，请核实' })
})
async function setup() {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 15, 17, 30))
  const dir = mkdtempSync(join(tmpdir(), 'complaint-test-'))
  dirs.push(dir)
  let root = 'first'
  const complaint = vi.fn(async () => true)
  const ask = vi.fn(async (_messages: unknown) => answer())
  const deps = {
    chat: {
      isReady: () => true,
      getCurrentAccountRoot: () => root,
      listContactsAsync: async () =>
        ['甲', '乙'].map((md5) => ({ md5, type: 'group', m_nsNickName: md5 + '群' })),
      listMessagesForExport: async (_id: string, start: number) => {
        const m = { type: '普通文本', content: '投诉', createTime: start }
        return [
          m,
          { ...m, content: '撤回文本', recalled: true },
          { ...m, content: '昨天内容', createTime: start - 1 },
          { ...m, type: '语音' }
        ]
      }
    } as unknown as ConstructorParameters<typeof ComplaintDigest>[1]['chat'],
    ask,
    roles: initialRoles,
    voice: () => '已有转写',
    desktop: vi.fn(),
    bot: {
      complaint,
      run: async () => ({
        ok: true,
        message: '',
        state: { configured: true, enabled: true, complaint: true, digest: false, monitor: false }
      })
    }
  }
  const service = new ComplaintDigest(dir, deps)
  const { account } = await service.request({ action: 'load' })
  const config = {
    ...emptyDigest,
    role: 'quality',
    groups: ['甲', '乙'],
    daily: true,
    channel: 'wecom' as const
  }
  return {
    service,
    config,
    account,
    complaint,
    ask,
    switchAccount: () => {
      root = 'second'
    },
    summary: (kind: 'morning' | 'daily') => new ComplaintDigest(join(dir, kind), deps, kind),
    withPush: (pushes: import('../../src/main/push-center').PushCenter) =>
      new ComplaintDigest(dir, { ...deps, pushes }),
    reload: () => new ComplaintDigest(dir, deps)
  }
}
test('预览合并多群，使用选择的角色及已有转写，过滤撤回和越界消息，不发送', async () => {
  const { service, config, account, complaint, ask } = await setup()
  const data = await service.request({ action: 'preview', account, config })
  const input = JSON.stringify(ask.mock.calls[0])
  for (const word of ['甲群', '乙群', '投诉质检员', '已有转写']) expect(input).toContain(word)
  expect(input).not.toMatch(/昨天内容|撤回文本/)
  expect(data.history[0].text).toContain('4 条文字')
  expect(data.config.daily).toBe(false)
  expect(complaint).not.toHaveBeenCalled()
})
test('同日延迟执行、并发及重启只推送一次，按账号隔离', async () => {
  const { service, config, account, complaint, reload, switchAccount } = await setup()
  await service.request({ action: 'save', account, config })
  await service.tick()
  expect(complaint).not.toHaveBeenCalled()
  vi.setSystemTime(new Date(2026, 11, 15, 18, 5))
  await Promise.all([service.tick(), service.tick()])
  await reload().tick()
  expect(complaint).toHaveBeenCalledTimes(1)
  expect(complaint.mock.calls[0]?.join('')).toContain('有严重线索')
  switchAccount()
  expect((await service.request({ action: 'load' })).history).toHaveLength(0)
  await expect(service.request({ action: 'send', account, config })).rejects.toThrow('账号')
})
test('账号切换和 AI 格式错误都不推送', async () => {
  const { service, config, account, complaint, ask, switchAccount } = await setup()
  ask.mockResolvedValueOnce({ success: true, data: '???' })
  const state = await service.request({ action: 'send', account, config })
  expect(state.history[0].status).toContain('失败')
  ask.mockImplementationOnce(async () => {
    switchAccount()
    return answer()
  })
  await expect(service.request({ action: 'send', account, config })).rejects.toThrow()
  expect(complaint).not.toHaveBeenCalled()
})
test('昨日范围和分段汇总保留严重线索，空记录不判安全', async () => {
  const range = period(new Date(2026, 0, 1, 8), true)
  expect(range.label).toContain('2025-12-31 00:00 至 23:59:59')
  const ask = vi.fn(async () => answer('未发现')).mockResolvedValueOnce(answer())
  const role = initialRoles().roles[0]
  expect(await analyze([], role, ask)).toContain('无法判断')
  expect(await analyze(['甲'.repeat(8000), '乙'.repeat(8000)], role, ask)).toContain('有严重线索')
  expect(ask).toHaveBeenCalledTimes(3)
})

test('晨报、日报及投诉总结独立保存且默认不发送', async () => {
  const { service, summary, config, account, ask, complaint } = await setup()
  for (const kind of ['morning', 'daily'] as const) {
    const task = summary(kind)
    const state = await task.request({ action: 'load' })
    const morning = kind === 'morning'
    expect(state.config).toMatchObject({
      daily: false,
      time: morning ? '08:30' : '21:00',
      period: morning ? 'yesterday' : 'today'
    })
    const custom = {
      ...config,
      channel: 'local' as const,
      period: state.config.period,
      time: morning ? '07:10' : '22:10'
    }
    await task.request({ action: 'save', account, config: custom })
    ask.mockResolvedValueOnce({ success: true, data: '甲群 · 待跟进' })
    const preview = await task.request({ action: 'preview', account, config: custom })
    expect(preview.history[0].text).toContain('甲群 · 待跟进')
    expect(JSON.stringify(ask.mock.calls.at(-1))).toContain(morning ? '运营晨报' : '群聊日报')
  }
  expect((await summary('morning').request({ action: 'load' })).config.time).toBe('07:10')
  expect((await summary('daily').request({ action: 'load' })).config.time).toBe('22:10')
  expect((await service.request({ action: 'load' })).config.daily).toBe(false)
  expect(complaint).not.toHaveBeenCalled()
})

test('严重投诉按等级分发，预览不推送，多选可直接覆盖规则', async () => {
  const { withPush, config, account, complaint } = await setup()
  const dispatch = vi.fn(async () => '已模拟发送')
  const service = withPush({
    dispatch,
    legacyReady: () => false,
    options: () => ({
      channels: [
        { id: 'one', enabled: true },
        { id: 'two', enabled: true }
      ],
      rules: [{ enabled: true, topic: 'complaint', level: 3, targets: ['one'] }]
    })
  } as unknown as import('../../src/main/push-center').PushCenter)
  const ruleConfig = { ...config, channel: 'routes' as const }
  await service.request({ action: 'preview', account, config: ruleConfig })
  expect(dispatch).not.toHaveBeenCalled()
  await service.request({ action: 'send', account, config: ruleConfig })
  expect(dispatch).toHaveBeenLastCalledWith(
    expect.objectContaining({ topic: 'complaint', level: 3 }),
    undefined
  )
  await service.request({
    action: 'send',
    account,
    config: { ...config, channel: 'custom', targets: ['one', 'two'] }
  })
  expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ topic: 'complaint' }), [
    'one',
    'two'
  ])
  expect(complaint).not.toHaveBeenCalled()
})
