import { Notification } from 'electron'
import type { Channel } from '../shared/push-center'
export type Payload = {
  id: string
  event: string
  title: string
  content: string
  level: number
  timestamp: string
}
export type Receipt = { ok: boolean; status: string; retry?: boolean }
export type Transport = (
  channel: Channel,
  payload: Payload,
  valid: () => boolean
) => Promise<Receipt>
const address = /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/
export function validateChannel(c: Channel) {
  if (!c.name?.trim() || c.name.length > 40 || /[\r\n]/.test(c.name))
    throw Error('请填写渠道名称，最多 40 字')
  if (c.kind === 'wecom') {
    if (
      !/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[\w-]{1,256}$/.test(
        c.url || ''
      )
    )
      throw Error('请填写有效的企业微信群机器人地址')
  } else if (c.kind === 'webhook') {
    let url: URL
    try {
      url = new URL(c.url || '')
    } catch {
      throw Error('请填写 Webhook 完整地址')
    }
    if (
      url.username ||
      url.password ||
      url.hash ||
      !(
        url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
      )
    )
      throw Error('Webhook 请使用 HTTPS，本机回环地址也可用 HTTP')
    if (
      (c.header || c.token) &&
      (!/^(Authorization|X-[\w-]+)$/i.test(c.header || '') || !c.token || /[\r\n]/.test(c.token))
    )
      throw Error('请填写 Authorization 或 X- 开头的请求头及对应值')
  } else if (c.kind === 'mail') {
    if (
      !/^[\w.-]+$/.test(c.host || '') ||
      !Number.isInteger(c.port) ||
      !c.port ||
      c.port < 1 ||
      c.port > 65535 ||
      !c.user?.trim() ||
      !c.password ||
      !address.test(c.from || '') ||
      !c.to ||
      !c.to.split(/[,，;]/).every((s) => address.test(s.trim()))
    )
      throw Error('请检查 SMTP 主机、端口、账号、授权码和收发邮箱')
  } else if (c.kind !== 'desktop') throw Error('未知渠道类型')
}
function chunks(text: string) {
  const parts: string[] = []
  let part = '',
    size = 0
  for (const ch of text) {
    const n = Buffer.byteLength(ch)
    if (size + n > 2048) {
      parts.push(part)
      part = ''
      size = 0
    }
    part += ch
    size += n
  }
  if (part) parts.push(part)
  return parts
}
async function mail(c: Channel, p: Payload): Promise<Receipt> {
  const smtp = require('nodemailer').createTransport({
    host: c.host,
    port: c.port,
    secure: !!c.secure,
    requireTLS: !c.secure,
    auth: { user: c.user, pass: c.password },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
    disableFileAccess: true,
    disableUrlAccess: true
  })
  try {
    const info = await smtp.sendMail({
      from: c.from,
      to: c.to!.split(/[,，;]/).map((s) => s.trim()),
      subject: p.title.replace(/[\r\n]+/g, ' '),
      text: p.content
    })
    return info.rejected?.length
      ? { ok: false, status: '部分收件人被拒收' }
      : { ok: true, status: '邮件服务器已接收' }
  } catch (e) {
    const err = e as { code?: string; responseCode?: number }
    return {
      ok: false,
      status:
        err.code === 'EAUTH'
          ? 'SMTP 认证失败'
          : err.responseCode
            ? 'SMTP ' + err.responseCode
            : '邮件连接或投递失败',
      retry: !!err.responseCode && err.responseCode >= 400 && err.responseCode < 500
    }
  } finally {
    smtp.close()
  }
}
export const deliver: Transport = async (c, p, valid) => {
  if (!valid()) return { ok: false, status: '账号或配置已变化' }
  if (c.kind === 'desktop') {
    if (!Notification.isSupported()) return { ok: false, status: '系统通知不可用' }
    new Notification({ title: p.title, body: p.content.slice(0, 300) }).show()
    return { ok: true, status: '已提交桌面通知' }
  }
  if (c.kind === 'mail') return mail(c, p)
  const wecom = c.kind === 'wecom'
  const parts = wecom ? chunks(p.content) : [p.content]
  for (const [i, content] of parts.entries()) {
    if (!valid()) return { ok: false, status: '发送中止，配置已变化' }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (!wecom && c.header && c.token) headers[c.header] = c.token
    if (!wecom) headers['Idempotency-Key'] = p.id
    try {
      const res = await fetch(c.url!, {
        method: 'POST',
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify(wecom ? { msgtype: 'text', text: { content } } : p)
      })
      if (!res.ok)
        return {
          ok: false,
          status: (i ? '已发送部分，' : '') + 'HTTP ' + res.status,
          retry: !i && [429, 502, 503, 504].includes(res.status)
        }
      if (wecom) {
        const data = (await res.json()) as { errcode?: number }
        if (data.errcode !== 0)
          return {
            ok: false,
            status:
              (i ? '已发送部分，' : '') + '企微拒绝 · ' + (Number(data.errcode) || '响应异常'),
            retry: !i && data.errcode === 45009
          }
      } else await res.body?.cancel()
    } catch {
      return { ok: false, status: (i ? '已发送部分，' : '') + '网络异常，请核对接收端' }
    }
  }
  return { ok: true, status: wecom ? '企微已接收' : 'Webhook 已接收' }
}
