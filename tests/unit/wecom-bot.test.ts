import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { WecomBot } from '../../src/main/wecom-bot'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const draft = {
  url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=demo-key',
  enabled: true,
  monitor: true,
  digest: false
}
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'bot-'))
  dirs.push(dir)
  let account = 'first'
  const post = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) => new Response('{"errcode":0}')
  )
  const storage = {
    encryptString: (s: string) => Buffer.from(s),
    decryptString: (b: Buffer) => b.toString(),
    isEncryptionAvailable: () => true
  }
  return {
    bot: new WecomBot(dir, storage, () => account, post),
    post,
    storage,
    switchTo: (s: string) => {
      account = s
    }
  }
}
test('sends only enabled notices for the saved account, without exposing the address', async () => {
  const { bot, post, switchTo } = setup()
  const note = { title: '提醒', body: '内容😀'.repeat(500) }
  await bot.notify('smart-monitor', note)
  await bot.run('save', { ...draft, enabled: false })
  await bot.notify('smart-monitor', note)
  expect((await bot.run('save', draft)).ok).toBe(true)
  expect(JSON.stringify(await bot.run('load'))).not.toContain('demo-key')
  await bot.notify('morning-digest', { ...note, dedupeKey: 'digest:1:generated' })
  await bot.notify('other', note)
  switchTo('second')
  await bot.notify('smart-monitor', note)
  expect((await bot.run('load')).state?.configured).toBe(false)
  switchTo('first')
  await bot.notify('smart-monitor', note)
  expect(post).toHaveBeenCalledTimes(1)
  const [url, init] = post.mock.calls[0]
  expect(url).toBe(draft.url)
  expect(init?.redirect).toBe('error')
  const msg = JSON.parse(String(init?.body))
  expect(msg.msgtype).toBe('text')
  expect(msg.text.content).toContain('提醒')
  expect(Buffer.byteLength(msg.text.content)).toBeLessThanOrEqual(2048)
  await bot.run('save', { ...draft, url: '', monitor: false, digest: true })
  await bot.notify('smart-monitor', note)
  await bot.notify('morning-digest', { title: 'error' })
  await bot.notify('morning-digest', { title: 'ok', dedupeKey: 'digest:1:generated' })
  await bot.run('remove')
  await bot.notify('morning-digest', { title: 'ok', dedupeKey: 'digest:1:generated' })
  expect(post).toHaveBeenCalledTimes(2)
})
test('rejects invalid destinations, encryption failure and robot errors', async () => {
  const { bot, post, storage } = setup()
  for (const url of [
    draft.url + '&other=1',
    draft.url.replace('https', 'http'),
    draft.url.replace('.com/', '.com.invalid/'),
    ''
  ]) {
    expect((await bot.run('test', { ...draft, url })).ok).toBe(false)
  }
  storage.isEncryptionAvailable = () => false
  expect((await bot.run('save', draft)).ok).toBe(false)
  expect(post).not.toHaveBeenCalled()
  post.mockResolvedValueOnce(new Response('{"errcode":400}'))
  expect((await bot.run('test', draft)).ok).toBe(false)
  expect((await bot.run('load')).state?.configured).toBe(false)
  expect(String(post.mock.calls[0][1]?.body)).toContain('连接测试')
})

test('投诉推送独立授权，长文本分段发送不截断', async () => {
  const { bot, post } = setup()
  await bot.run('save', draft)
  expect(await bot.complaint('不发送')).toBe(false)
  expect(post).not.toHaveBeenCalled()
  await bot.run('save', { ...draft, monitor: false, complaint: true })
  const report = '投诉😀'.repeat(400)
  expect(await bot.complaint(report)).toBe(true)
  const pieces = post.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).text.content)
  expect(pieces.length).toBeGreaterThan(1)
  expect(pieces.join('')).toBe(report)
  for (const text of pieces) expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2048)
})
