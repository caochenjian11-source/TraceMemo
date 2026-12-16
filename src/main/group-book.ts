import { BookImages, type MediaReader } from './group-book-images'
import { Workbook, stream } from 'exceljs'
import { randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rename, rm } from 'node:fs/promises'
import { finished } from 'node:stream/promises'
import { DEFAULT_IMAGE_HEIGHT, validImageHeight } from '../shared/group-book'
import type { GroupBookRequest, GroupBookProgress } from '../shared/group-book'
import type * as chat from './services/chat-service'

type Source = Pick<
  typeof chat,
  | 'isReady'
  | 'getCurrentAccountRoot'
  | 'getSelfAccountInfoAsync'
  | 'listContactsAsync'
  | 'getGroupSnapshotAsync'
  | 'listMessagesForExport'
>
export function groupBookFilename(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0')
  const date = [now.getFullYear() % 100, now.getMonth() + 1, now.getDate()].map(two).join('')
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(two).join('')
  return `群聊_${date}_${time}.xlsx`
}

function midnight(value: string): Date {
  const d = new Date(value + 'T00:00:00')
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(d.getTime()) ||
    d.getFullYear() < 1900 ||
    d.getDate() !== Number(value.slice(-2))
  )
    throw new Error('日期无效')
  return d
}
export function bounds(req: GroupBookRequest): [number, number] {
  if (
    !Array.isArray(req.ids) ||
    !req.ids.length ||
    req.ids.some((id) => typeof id !== 'string' || !id) ||
    new Set(req.ids).size !== req.ids.length
  )
    throw new Error('请重新选择群聊')
  if (req.embedImages && req.maxImageHeight !== undefined && !validImageHeight(req.maxImageHeight))
    throw new Error('图片高度无效')
  const a = midnight(req.start),
    b = midnight(req.end)
  if (a > b) throw new Error('开始日期不能晚于结束日期')
  b.setDate(b.getDate() + 1)
  return [a.getTime() / 1000, b.getTime() / 1000 - 1]
}
function clip(s: string, n: number): string {
  const t = s.slice(0, n)
  return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t
}
export function sheetName(raw: string, used: Set<string>): string {
  const base =
    raw
      .replace(/[\\/:*?\[\]\p{Cc}]/gu, '_')
      .trim()
      .replace(/^'+|'+$/g, '') || '未命名群聊'
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : ' (' + i + ')'
    const name =
      clip(base, 31 - suffix.length)
        .trimEnd()
        .replace(/'+$/, '') + suffix
    const key = name.toLowerCase()
    if (name && key !== 'history' && !used.has(key)) {
      used.add(key)
      return name
    }
  }
}
function body(m: chat.FormattedMessage): string {
  if (m.recalled) return '[已撤回]'
  if (m.type === '图片' || m.type === '表情包' || m.type === '视频') return '[' + m.type + ']'
  if (m.type === '语音') return m.voiceTranscript ? '[语音] ' + m.voiceTranscript : '[语音]'
  const data = m.contentData
  const tag = '[' + (m.type || '未知消息') + ']'
  if (data?.type === 'quote') {
    const reply = data.content || data.title || m.content
    const quote =
      data.quotedContent || (data.quotedImageMd5 || data.quotedImageDatName ? '[图片]' : '')
    return (
      [reply, quote && '[引用] ' + (data.quotedSender ? data.quotedSender + '：' : '') + quote]
        .filter(Boolean)
        .join('\n') || tag
    )
  }
  if (data?.type === 'share')
    return [tag + data.title, data.des, data.url].filter(Boolean).join('\n')
  if (data?.type === 'location') return tag + (data.poiname || data.label || '')
  if (data?.type === 'card') return tag + data.nickname
  if (data?.type === 'forwardBundle' || data?.type === 'miniProgram' || data?.type === 'redPacket')
    return [tag + data.title, data.description].filter(Boolean).join('\n')
  return m.content || tag
}
export async function writeGroups(
  path: string,
  req: GroupBookRequest,
  db: Source,
  notify: (p: GroupBookProgress) => void,
  root = db.getCurrentAccountRoot(),
  readMedia: MediaReader = async () => undefined,
  cachedVoice: (message: chat.FormattedMessage) => string | undefined = () => undefined
) {
  const [start, end] = bounds(req)
  const check = () => {
    if (!root || !db.isReady() || root !== db.getCurrentAccountRoot())
      throw new Error('数据库已断开或账号已切换，请重新导出')
  }
  check()
  const allContacts = await db.listContactsAsync()
  const contacts = new Map(allContacts.filter((c) => c.type === 'group').map((c) => [c.md5, c]))
  const people = new Map<string, chat.FormattedContact>()
  for (const c of allContacts) {
    if (c.type !== 'user') continue
    for (const id of [c.m_nsUsrName, c.wxid]) if (id) people.set(id, c)
  }
  function senderLabel(
    m: chat.FormattedMessage,
    members: Map<string, chat.GroupSnapshot['members'][number]>
  ): string {
    if (m.type === '系统消息') return '系统'
    const sender = (m.isSender && self?.wxid) || m.senderId || m.from || ''
    const isSelf = m.isSender || sender === self?.wxid
    const person = people.get(sender)
    const member = members.get(sender)
    const names = [
      member?.groupNickname,
      person?.remark,
      member?.remark,
      member?.wechatNickname,
      person?.wechatNickname,
      isSelf ? self?.nickname : undefined,
      person?.m_nsNickName,
      member?.nickname,
      isSelf ? '我' : m.name
    ]
    return (
      names.map((n) => n?.trim()).find((n) => n && n !== sender && !n.endsWith('@chatroom')) ||
      '未知用户'
    )
  }
  const self = await db.getSelfAccountInfoAsync().catch(() => null)
  check()
  const temp = path + '.' + randomUUID() + '.tmp'
  const output = createWriteStream(temp, { flags: 'wx' })
  let failure: Error | undefined
  const done = finished(output).catch((err: Error) => {
    failure = err
  })
  const used = new Set<string>()
  let count = 0,
    empty = 0
  try {
    const writer = req.embedImages
      ? null
      : new stream.xlsx.WorkbookWriter({
          stream: output,
          useStyles: true,
          useSharedStrings: false
        })
    const book = writer ?? new Workbook()
    const images = req.embedImages
      ? new BookImages(book, readMedia, req.maxImageHeight ?? DEFAULT_IMAGE_HEIGHT)
      : null
    for (const [index, id] of req.ids.entries()) {
      check()
      const group = contacts.get(id)
      if (!group) throw new Error('所选群聊已变更，请刷新群列表')
      const name = group.m_nsNickName || group.remark || group.m_nsUsrName
      notify({ current: index + 1, total: req.ids.length, name })
      const snapshot = await db.getGroupSnapshotAsync(id).catch(() => null)
      const members = new Map((snapshot?.members || []).map((m) => [m.wxid, m] as const))
      check()
      const rows = (await db.listMessagesForExport(id, start, end))
        .filter((m) => m.createTime != null && m.createTime >= start && m.createTime <= end)
        .sort((a, b) => a.createTime! - b.createTime!)
      check()
      if (!rows.length) empty++
      const ws = book.addWorksheet(sheetName(name, used), {
        views: [{ state: 'frozen', ySplit: 1, showGridLines: false }],
        pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }
      })
      ws.columns = [{ width: 28 }, { width: 25 }, { width: 84 }]
      const header = ws.addRow(['昵称', '发送时间', '聊天信息'])
      header.height = 24
      header.eachCell((c) => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10, name: 'Microsoft YaHei' }
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF17695B' } }
        c.alignment = { vertical: 'middle', horizontal: 'center' }
      })
      if (writer) header.commit()
      let rowNo = 1
      for (const m of rows) {
        const nickname = senderLabel(m, members)
        const date = new Date(m.createTime! * 1000)
        const excelDate = (date.getTime() - date.getTimezoneOffset() * 60000) / 86400000 + 25569
        const transcript = m.type === '语音' && !m.recalled ? cachedVoice(m) : undefined
        let text = transcript ? '[语音]\n' + transcript : body(m)
        let first = true
        do {
          if (++rowNo > 1048576) throw new Error('群聊超过单表行数限制，请缩短日期范围')
          const part = clip(text, 32767)
          text = text.slice(part.length)
          const row = ws.addRow([nickname, excelDate, part])
          row.getCell(2).numFmt = 'yyyy-mm-dd hh:mm:ss'
          row.eachCell((c, i) => {
            c.font = { size: 10, name: 'Microsoft YaHei' }
            c.alignment = {
              vertical: 'middle',
              horizontal: i === 2 ? 'right' : 'left',
              wrapText: i !== 2
            }
          })
          if (images && first) {
            await images.attach(ws, row, m, part)
            check()
            first = false
          }
          if (writer) row.commit()
        } while (text)
        if (++count % 1000 === 0) {
          await new Promise<void>((r) => setImmediate(r))
          check()
          if (failure) throw failure
        }
      }
      ws.autoFilter = 'A1:C' + rowNo
      if (writer) ws.commit()
      if (failure) throw failure
    }
    if (failure) throw failure
    await Promise.race([
      writer ? writer.commit() : book.xlsx.write(output),
      done.then(() => {
        if (failure) throw failure
      })
    ])
    await done
    if (failure) throw failure
    check()
    await rename(temp, path)
    return { path, count, empty, embedded: images?.embedded ?? 0, missing: images?.missing ?? 0 }
  } finally {
    output.destroy()
    await done
    await rm(temp, { force: true }).catch(() => undefined)
  }
}
