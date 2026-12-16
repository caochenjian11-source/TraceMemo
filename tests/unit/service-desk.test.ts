import { afterEach, expect, test, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workbook } from 'exceljs'
import { checkPolicy, checkTeam, defaultPolicy as p } from '../../src/shared/service-desk'
import { elapsed, measure } from '../../src/main/service-response'
import { ServiceDesk } from '../../src/main/service-desk'
import { parseTeam } from '../../src/main/desk-book'
vi.mock('electron', () => ({
  dialog: {},
  shell: {},
  Notification: {},
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (s: string) => Buffer.from(s).reverse(),
    decryptString: (b: Buffer) => Buffer.from(b).reverse().toString()
  }
}))
const temp: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const dir of temp.splice(0)) rmSync(dir, { force: true, recursive: true })
})
const staff = { name: '甲员工', id: '1', accounts: ['e1', 'e2'], department: '客服', active: true }
const at = (s: string) => +new Date('2026-12-' + s) / 1000
const first = at('15T10:00:00')
const message = (id: number, sec: number, senderId = 'c', content = '请处理') => ({
  id: String(id),
  localId: id,
  from: 'user',
  senderId,
  content,
  createTime: first + sec,
  type: '普通文本',
  isSender: false
})
test('跨午休、周末、指定休假日只算工作时间', () => {
  expect(elapsed(at('15T11:58:00'), at('15T13:03:00'), p)).toBe(300)
  expect(elapsed(at('18T17:59:00'), at('22T09:01:00'), { ...p, holidays: ['2026-12-21'] })).toBe(
    120
  )
  expect(() => checkPolicy({ ...p, levels: [3, 2, 4] })).toThrow()
})
test('同群追问不重置，员工多账号合并，撤回和短语排除', () => {
  const r = measure(
    'g',
    [
      message(1, 0, 'c', '好的！'),
      { ...message(2, 5), recalled: true },
      message(4, 61),
      message(3, 60),
      message(5, 360, 'e2'),
      message(6, 380, 'e1'),
      message(7, 400, ''),
      message(8, 405)
    ],
    first,
    first + 1305,
    p,
    [staff],
    'self'
  )
  expect(r.rows).toHaveLength(2)
  expect(r.rows[0]).toMatchObject({ staff: '1', seconds: 300, level: 1, target: first + 60 + ':3' })
  expect(r.rows[1]).toMatchObject({ seconds: 900, level: 2 })
  expect(r.totals[0].messages).toBe(2)
  expect(r.unknown).toBe(1)
})
test('未绑定本人也可结束一轮，系统消息不结束', () => {
  const r = measure(
    'g',
    [message(1, 1), { ...message(2, 2), from: 'system' }, { ...message(3, 3), isSender: true }],
    first,
    first + 9,
    p,
    [],
    'self'
  )
  expect(r.rows[0]).toMatchObject({ staff: '@self', seconds: 2 })
})
test('Excel 多账号导入、重号拒绝整批', () => {
  const wb = new Workbook(),
    s = wb.addWorksheet('员工')
  s.addRow(['员工姓名', '部门', '微信账号', '状态'])
  s.addRow(['测试', '财务', 'e1，e2', '离职'])
  expect(parseTeam(wb, [])[0]).toMatchObject({ active: false, accounts: ['e1', 'e2'] })
  expect(() => parseTeam(wb, [staff])).toThrow('重复')
  expect(() => checkTeam([staff, { ...staff, id: '2' }])).toThrow('重复')
})
test('SQLite 分账号、启用前排除、跨重启同级去重、回复后关闭、历史统计不推送', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(first * 1000)
  const path = mkdtempSync(join(tmpdir(), 'desk-'))
  temp.push(path)
  let user = 'one'
  const rows = [message(1, -70), message(2, 5)]
  const post = vi.fn(async () => true)
  const create = () =>
    new ServiceDesk(
      path,
      {
        isReady: () => true,
        getCurrentAccountRoot: () => user,
        getSelfAccountInfo: () => ({ wxid: 'self' }),
        listContactsAsync: async () => [{ type: 'group', md5: 'g', m_nsNickName: '群' }],
        listMessagesForExport: async () => rows
      } as unknown as ConstructorParameters<typeof ServiceDesk>[1],
      {
        run: async () => ({ state: { enabled: true, timeout: true } }),
        complaint: post
      } as unknown as ConstructorParameters<typeof ServiceDesk>[2]
    )
  const app = create()
  const account = (await app.request({ action: 'load' })).state!.account
  await app.request({ account, revision: 0, action: 'team', team: [staff] })
  await app.request({
    account,
    revision: 1,
    action: 'policy',
    policy: { ...p, groups: ['g'], enabled: true, wecom: true, desktop: false }
  })
  vi.setSystemTime((first + 305) * 1000)
  await app.tick()
  expect(post).toHaveBeenCalledTimes(1)
  expect(readFileSync(join(path, account + '.sqlite')).includes(Buffer.from('甲员工'))).toBe(false)
  const other = create()
  await other.tick()
  expect(post).toHaveBeenCalledTimes(1)
  vi.setSystemTime((first + 1805) * 1000)
  await other.tick()
  expect(post).toHaveBeenCalledTimes(2)
  rows.push(message(3, 1806, 'e2'))
  vi.setSystemTime((first + 1807) * 1000)
  await other.tick()
  expect((await other.request({ action: 'load' })).state?.pending).toEqual([])
  const report = await other.request({
    account,
    revision: 2,
    action: 'stats',
    range: { start: '2026-12-15', end: '2026-12-15', groups: ['g'] }
  })
  expect(report.report?.rows[0].staff).toBe('1')
  expect(post).toHaveBeenCalledTimes(2)
  user = 'two'
  expect((await other.request({ action: 'load' })).state?.team).toEqual([])
  await expect(other.request({ account, revision: 2, action: 'scan' })).rejects.toThrow('切换')
})
import { initialRoles } from '../../src/shared/ai-roles'
import { classifyTimeout, type TimeoutAI } from '../../src/main/timeout-ai'
async function aiFixture() {
  vi.useFakeTimers()
  vi.setSystemTime(first * 1000)
  const path = mkdtempSync(join(tmpdir(), 'ai-desk-'))
  temp.push(path)
  const rows = [message(1, 2, 'customer-99', '各位辛苦啦')]
  const post = vi.fn(async () => true)
  const ask = vi.fn<TimeoutAI['ask']>(async () => ({
    success: true,
    data: JSON.stringify({ decision: 'skip', reason: '致谢' })
  }))
  const ai: TimeoutAI = {
    ask,
    roles: initialRoles,
    runtime: () => ({
      configured: true,
      model: 'mock',
      modelName: 'mock',
      providerName: 'fake',
      status: 'untested'
    })
  }
  const create = () =>
    new ServiceDesk(
      path,
      {
        isReady: () => true,
        getCurrentAccountRoot: () => 'one',
        getSelfAccountInfo: () => ({ wxid: 'myid' }),
        listContactsAsync: async () => [{ type: 'group', md5: 'g', m_nsNickName: '模拟群' }],
        listMessagesForExport: async () => rows
      } as unknown as ConstructorParameters<typeof ServiceDesk>[1],
      {
        run: async () => ({ state: { enabled: true, timeout: true } }),
        complaint: post
      } as unknown as ConstructorParameters<typeof ServiceDesk>[2],
      ai
    )
  const app = create()
  const account = (await app.request({ action: 'load' })).state!.account
  await app.request({ account, revision: 0, action: 'team', team: [staff] })
  await app.request({
    account,
    revision: 1,
    action: 'policy',
    policy: {
      ...p,
      groups: ['g'],
      enabled: true,
      wecom: true,
      desktop: false,
      ai: true,
      aiRole: 'risk'
    }
  })
  vi.setSystemTime((first + 301) * 1000)
  await app.tick()
  expect(ask).not.toHaveBeenCalled()
  vi.setSystemTime((first + 302) * 1000)
  return { app, create, account, rows, post, ask, ai }
}
test('仅在超时时发送单条正文并复用角色，排除结果跨重启和统计保留，追问重新计时', async () => {
  const { app, rows, post, ask, create, account } = await aiFixture()
  rows.push(message(2, 240, 'customer-99', '请问怎么退款？'))
  await app.tick()
  expect(post).not.toHaveBeenCalled()
  const prompt = ask.mock.calls[0][0]
  expect(prompt[0].content).toContain('重要消息分析员')
  expect(JSON.parse(prompt[1].content)).toEqual({ text: '各位辛苦啦' })
  const state = (await app.request({ action: 'load' })).state!
  expect(state.excluded?.[0].reason).toBe('致谢')
  expect(state.pending[0]).toMatchObject({ time: first + 240, seconds: 62 })
  const restarted = create()
  vi.setSystemTime((first + 540) * 1000)
  await restarted.tick()
  expect(post).toHaveBeenCalledTimes(1)
  const r = await restarted.request({
    account,
    revision: 2,
    action: 'stats',
    range: { start: '2026-12-15', end: '2026-12-15', groups: ['g'] }
  })
  expect(r.report?.filtered).toBe(1)
  expect(r.report?.rows[0].time).toBe(first + 240)
  expect(ask).toHaveBeenCalledTimes(1)
})
test('模型返回非法或不确定格式，保留提醒且升级不重复调用', async () => {
  const { app, post, ask } = await aiFixture()
  ask.mockResolvedValueOnce({ success: true, data: '{"decision":"skip","reason":"不重要"}' })
  await app.tick()
  await app.tick()
  vi.setSystemTime((first + 910) * 1000)
  await app.tick()
  expect(ask).toHaveBeenCalledTimes(1)
  expect(post).toHaveBeenCalledTimes(2)
})
test('判断期间员工已回复则不催办', async () => {
  const { app, post, ask, rows } = await aiFixture()
  ask.mockImplementationOnce(async () => {
    rows.push(message(2, 302, 'e2'))
    return { success: true, data: '{"decision":"keep"}' }
  })
  await app.tick()
  expect(post).not.toHaveBeenCalled()
  expect((await app.request({ action: 'load' })).state?.pending).toEqual([])
})
test('请求超时回退，重要文字不向模型发送', async () => {
  const { ai, ask } = await aiFixture()
  await expect(classifyTimeout(ai, undefined, '我要投诉')).resolves.toEqual({ keep: true })
  expect(ask).not.toHaveBeenCalled()
  ask.mockImplementationOnce(() => new Promise(() => {}))
  const request = classifyTimeout(ai, undefined, '早上好')
  await vi.advanceTimersByTimeAsync(8100)
  expect(await request).toEqual({ fallback: true })
})

test('超时多渠道携带群名、等级和实际工作分钟，无旧版重复提醒', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(first * 1000)
  const dir = mkdtempSync(join(tmpdir(), 'desk-push-'))
  temp.push(dir)
  const dispatch = vi.fn(async () => '已模拟')
  const legacy = vi.fn()
  const hub = {
    dispatch,
    legacyReady: () => false,
    options: () => ({
      channels: [
        { id: 'a', enabled: true },
        { id: 'b', enabled: true }
      ],
      rules: []
    })
  }
  const d = new ServiceDesk(
    dir,
    {
      isReady: () => true,
      getCurrentAccountRoot: () => 'one',
      getSelfAccountInfo: () => ({ wxid: 'self' }),
      listContactsAsync: async () => [{ type: 'group', md5: 'g', m_nsNickName: '服务群' }],
      listMessagesForExport: async () => [message(1, 1)]
    } as unknown as ConstructorParameters<typeof ServiceDesk>[1],
    { complaint: legacy } as unknown as ConstructorParameters<typeof ServiceDesk>[2],
    undefined,
    hub as unknown as ConstructorParameters<typeof ServiceDesk>[4]
  )
  const account = (await d.request({ action: 'load' })).state!.account
  await d.request({
    account,
    revision: 0,
    action: 'policy',
    policy: { ...p, enabled: true, groups: ['g'], pushMode: 'custom', targets: ['a', 'b'] }
  })
  vi.setSystemTime((first + 905) * 1000)
  await d.tick()
  await d.tick()
  expect(dispatch).toHaveBeenCalledOnce()
  expect(dispatch).toHaveBeenCalledWith(
    expect.objectContaining({ group: '服务群', minutes: 15, topic: 'timeout', level: 2 }),
    ['a', 'b']
  )
  expect(legacy).not.toHaveBeenCalled()
})
