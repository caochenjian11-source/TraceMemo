import { test, expect, vi } from 'vitest'
import { Workbook } from 'exceljs'
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bounds, groupBookFilename, writeGroups, sheetName } from '../../src/main/group-book'
const req = { ids: ['a', 'b', 'c'], start: '2026-12-13', end: '2026-12-14' }
test('short filename uses local time down to seconds', () => {
  const date = new Date(2026, 0, 5, 9, 3, 7)
  expect(groupBookFilename(date)).toBe('群聊_260105_090307.xlsx')
  date.setSeconds(8)
  expect(groupBookFilename(date)).toBe('群聊_260105_090308.xlsx')
})
test('dates and names', () => {
  const used = new Set<string>()
  expect(sheetName('Sales/西区', used)).toBe('Sales_西区')
  expect(sheetName('sales:西区', used)).toBe('sales_西区 (2)')
  expect(sheetName('甲'.repeat(30) + '😀', used)).toHaveLength(30)
  expect(sheetName('History', used)).toBe('History (2)')
  expect(() => bounds({ ...req, start: '2026-02-30' })).toThrow()
  expect(() => bounds({ ...req, start: '2026-12-15' })).toThrow()
  expect(() => bounds({ ...req, ids: ['a', 'a'] })).toThrow()
})
test('writes Excel and preserves boundary seconds, contact remarks, plain strings and empty groups', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'review-book-'))
  const path = join(folder, 'sample.xlsx')
  try {
    const [a, b] = bounds(req)
    expect(a).toBe(+new Date(2026, 11, 13) / 1000)
    expect(b).toBe(+new Date(2026, 11, 14, 23, 59, 59) / 1000)
    const row = { name: '用户', senderId: 'sender', content: '=1+2\n文本😀', isSender: false }
    const db = {
      isReady: () => true,
      getCurrentAccountRoot: () => 'demo',
      listContactsAsync: async () => [
        ...req.ids.map((md5) => ({
          md5,
          type: 'group',
          m_nsNickName: md5 === 'c' ? '空群' : '售后/群'
        })),
        { type: 'user', m_nsUsrName: 'sender', remark: '通讯录备注' }
      ],
      getSelfAccountInfoAsync: async () => ({ wxid: 'self', nickname: '本人' }),
      getGroupSnapshotAsync: async (id: string) => ({
        members: [
          { wxid: 'sender', wechatNickname: '昵称', groupNickname: id === 'a' ? ' 群昵称 ' : '  ', remark: '旧备注' },
          { wxid: 'friend', remark: '成员备注' },
          { wxid: 'other', remark: '  ', wechatNickname: '微信昵称', groupNickname: '群名片' },
          { wxid: 'other2', groupNickname: '群昵称' },
          { wxid: 'other3', groupNickname: ' ', remark: ' ', wechatNickname: '微信昵称' }
        ]
      }),
      listMessagesForExport: async (id: string) =>
        id === 'a'
          ? [
              { ...row, createTime: b, type: '图片', isSender: true },
              { ...row, createTime: a - 1 },
              { ...row, createTime: a },
              { ...row, createTime: b + 1 }
            ]
          : id === 'b'
            ? [
                { ...row, createTime: b, recalled: true },
                { ...row, createTime: b, type: '语音', senderId: 'friend' },
                { ...row, createTime: b, senderId: 'other' },
                { ...row, createTime: b, senderId: 'other2' },
                { ...row, createTime: b, senderId: 'other3' }
              ]
            : []
    } as unknown as Parameters<typeof writeGroups>[2]
    const progress = vi.fn()
    expect(
      await writeGroups(path, req, db, progress, 'demo', undefined, () => '我的订单')
    ).toMatchObject({ count: 7, empty: 1 })
    expect(progress).toHaveBeenCalledTimes(3)
    const book = new Workbook()
    await book.xlsx.readFile(path)
    expect(book.worksheets.map((s) => s.name)).toEqual(['售后_群', '售后_群 (2)', '空群'])
    const [s, t, u] = book.worksheets
    expect(s.getCell('A1').value).toBe('昵称')
    expect(s.getCell('A2').value).toBe('群昵称')
    expect(t.getCell('A2').value).toBe('通讯录备注')
    expect(t.getCell('A3').value).toBe('成员备注')
    expect(t.getCell('A4').value).toBe('群名片')
    expect(t.getCell('A5').value).toBe('群昵称')
    expect(t.getCell('A6').value).toBe('微信昵称')
    expect(s.getCell('C2').value).toBe(row.content)
    expect(s.getCell('B2').value).toEqual(new Date('2026-12-13T00:00:00Z'))
    expect(s.getCell('B3').value).toEqual(new Date('2026-12-14T23:59:59Z'))
    expect(s.getCell('A3').value).toBe('本人')
    expect(s.getCell('C3').value).toBe('[图片]')
    expect(t.getCell('C2').value).toBe('[已撤回]')
    expect(t.getCell('C3').value).toBe('[语音]\n我的订单')
    expect(u.rowCount).toBe(1)
    expect(s.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 })
    expect(s.autoFilter).toBe('A1:C3')
    const original = await readFile(path)
    await expect(
      writeGroups(path, { ...req, ids: ['a', 'unknown'] }, db, progress)
    ).rejects.toThrow()
    expect(await readFile(path)).toEqual(original)
    expect(await readdir(folder)).toEqual(['sample.xlsx'])
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
test('embeds chat photos, sticker frames and inline faces, reuses assets and keeps missing placeholders', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'review-pictures-'))
  const path = join(folder, 'media.xlsx')
  try {
    const opts = { ...req, ids: ['a'], embedImages: true, maxImageHeight: 72 }
    const [createTime] = bounds(opts)
    const pic = { createTime, type: '图片', contentData: { type: 'image', md5: 'pic' } }
    const rows = [
      pic,
      pic,
      { createTime, type: '表情包', contentData: { type: 'sticker', md5: 'gif' } },
      { createTime, type: '普通文本', content: '好的[微笑]' },
      { ...pic, contentData: { type: 'image', md5: 'missing' } },
      { ...pic, recalled: true }
    ]
    const db = {
      isReady: () => true,
      getCurrentAccountRoot: () => 'demo',
      listContactsAsync: async () => [{ md5: 'a', type: 'group', m_nsNickName: '测试群' }],
      getSelfAccountInfoAsync: async () => null,
      getGroupSnapshotAsync: async () => null,
      listMessagesForExport: async () => rows
    } as unknown as Parameters<typeof writeGroups>[2]
    const sharp = (await import('sharp')).default
    const input = sharp({ create: { width: 320, height: 2560, channels: 3, background: 'red' } })
    const png = 'data:image/png;base64,' + (await input.png().toBuffer()).toString('base64')
    const gif = 'data:image/gif;base64,' + (await input.gif().toBuffer()).toString('base64')
    const read = vi.fn(async (m: typeof pic) =>
      m.contentData.md5 === 'missing' ? undefined : m.contentData.md5 === 'gif' ? gif : png
    )
    const result = await writeGroups(
      path,
      opts,
      db,
      () => {},
      'demo',
      read as unknown as Parameters<typeof writeGroups>[5]
    )
    expect(result).toMatchObject({ embedded: 4, missing: 1, count: 6 })
    expect(read).toHaveBeenCalledTimes(3)
    const wb = new Workbook()
    await wb.xlsx.readFile(path)
    const s = wb.worksheets[0]
    expect(s.getImages().map((im) => im.range.tl.nativeRow)).toEqual([1, 2, 3, 4])
    expect(s.getImages().every((im) => im.range.tl.nativeCol === 2)).toBe(true)
    expect(s.getImages()[0].imageId).toEqual(s.getImages()[1].imageId)
    expect(s.getCell('C5').value).toBe('好的[微笑]')
    expect(s.getCell('C6').value).toBe('[图片]')
    expect(s.getCell('C7').value).toBe('[已撤回]')
    expect(s.getRow(2).height).toBeLessThan(85)
    // ExcelJS exposes one-cell offsets at runtime but types all ranges as two-cell anchors.
    const sizes = s.getImages().map(({ range }) => {
      return (range as typeof range & { ext: { width: number; height: number } }).ext
    })
    expect(sizes[0]).toMatchObject({ width: 9, height: 72 })
    expect(sizes.every((size) => size.height <= 72)).toBe(true)
    expect(wb.getImage(Number(s.getImages()[0].imageId)).extension).toBe('png')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})
