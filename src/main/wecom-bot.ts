import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { BotAction, BotDraft, BotResult } from '../shared/wecom-bot'
import type { ExtensionNotificationCreateRequest } from '../shared/extensions/rpc'

type Storage = Pick<
  typeof import('electron').safeStorage,
  'encryptString' | 'decryptString' | 'isEncryptionAvailable'
>
const empty: BotDraft = { url: '', enabled: false, monitor: false, digest: false }
function valid(url: string) {
  return /^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[a-zA-Z0-9_-]{1,256}$/.test(
    url
  )
}
function shorten(text: string) {
  if (Buffer.byteLength(text) <= 2048) return text
  let s = '',
    size = 0
  for (const char of text) {
    size += Buffer.byteLength(char)
    if (size > 2045) break
    s += char
  }
  return s + '…'
}

export class WecomBot {
  private last = new Map<string, string>()
  constructor(
    private dir: string,
    private storage: Storage,
    private account: () => string,
    private post: typeof fetch = fetch
  ) {}
  private file() {
    const account = this.account()
    return account
      ? join(this.dir, createHash('sha256').update(account).digest('hex') + '.bin')
      : ''
  }
  private read(file: string): BotDraft {
    if (!existsSync(file)) return empty
    const data = JSON.parse(this.storage.decryptString(readFileSync(file)))
    if (!valid(data.url)) throw Error()
    return data
  }
  private async send(url: string, content: string) {
    try {
      const response = await this.post(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ msgtype: 'text', text: { content: shorten(content) } })
      })
      return response.ok && ((await response.json()) as { errcode: number }).errcode === 0
    } catch {
      return false
    }
  }
  legacyConfig() {
    const path=this.file()
    return path?this.read(path):empty
  }
  async run(action: BotAction, draft?: BotDraft): Promise<BotResult> {
    try {
      const file = this.file()
      if (!file) return { ok: false, message: '请先连接微信账号' }
      if (action === 'remove') {
        rmSync(file, { force: true })
        this.last.delete(file)
      } else if (action === 'save' || action === 'test') {
        const url = draft?.url?.trim() || this.read(file).url
        if (!valid(url)) return { ok: false, message: '请填写完整的企业微信群机器人 Webhook 地址' }
        if (action === 'test') {
          const ok = await this.send(url, '质检系统 · 企业微信机器人连接测试')
          return {
            ok,
            message: ok ? '测试消息已发送' : '发送失败，请检查机器人地址、网络和发送频率'
          }
        }
        if (!this.storage.isEncryptionAvailable())
          return { ok: false, message: '本机加密服务不可用，未保存' }
        const data = {
          url,
          enabled: draft?.enabled === true,
          monitor: draft?.monitor === true,
          digest: draft?.digest === true,
          timeout:draft?.timeout===true,
          complaint: draft?.complaint === true
        }
        if (data.enabled && !data.monitor && !data.digest && !data.complaint && !data.timeout)
          return { ok: false, message: '请至少选择一种通知' }
        mkdirSync(this.dir, { recursive: true })
        writeFileSync(file + '.tmp', this.storage.encryptString(JSON.stringify(data)))
        renameSync(file + '.tmp', file)
        this.last.delete(file)
      } else if (action !== 'load') throw Error()
      const { url, enabled, monitor, digest, complaint, timeout } = this.read(file)
      return {
        ok: true,
        message: action === 'save' ? '已保存' : action === 'remove' ? '已移除机器人' : '',
        state: {
          configured: !!url,
          enabled,
          monitor,
          digest,
          complaint: !!complaint,
          timeout: !!timeout,
          last: this.last.get(file)
        }
      }
    } catch {
      return { ok: false, message: '无法读写本机机器人配置，请检查系统加密服务和文件权限' }
    }
  }
  async complaint(text: string, topic: 'complaint' | 'digest' | 'timeout' = 'complaint'): Promise<boolean> {
    const file = this.file()
    if (!file) return false
    const cfg = this.read(file)
    if (!cfg.enabled || !cfg[topic]) return false
    // Split at Unicode boundaries instead of silently truncating the report.
    let part = '',
      bytes = 0
    for (const ch of text) {
      const length = Buffer.byteLength(ch)
      if (bytes + length > 2048) {
        if (this.file() !== file || !(await this.send(cfg.url, part))) return false
        part = ''
        bytes = 0
      }
      part += ch
      bytes += length
    }
    return !!part && this.file() === file && this.send(cfg.url, part)
  }
  async notify(template: string, notice: ExtensionNotificationCreateRequest) {
    const file = this.file()
    if (!file) return
    try {
      const cfg = this.read(file)
      if (!cfg.enabled) return
      const monitor = template === 'smart-monitor' && cfg.monitor
      const digest =
        template === 'morning-digest' && cfg.digest && notice.dedupeKey?.endsWith(':generated')
      if (!monitor && !digest) return
      const ok = await this.send(
        cfg.url,
        [monitor ? '【重要消息】' : '【AI 晨报】', notice.title, notice.body]
          .filter(Boolean)
          .join('\n')
      )
      this.last.set(file, new Date().toLocaleString() + (ok ? ' 推送成功' : ' 推送失败'))
    } catch {
      this.last.set(file, '读取机器人配置失败')
    }
  }
}
