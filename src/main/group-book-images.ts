import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import type { Workbook, Worksheet, Row } from 'exceljs'
import type { FormattedMessage } from './services/chat-service'
import sharp from 'sharp'

export type MediaReader = (m: FormattedMessage) => Promise<string | undefined>
type Asset = { id: number; width: number; height: number }
const localRequire = createRequire(__filename)
const emoji = localRequire('wechat-emojis') as { getEmojiPath: (name: string) => string | null }
const emojiRoot = dirname(localRequire.resolve('wechat-emojis'))

export class BookImages {
  private cache = new Map<string, Asset>()
  embedded = 0
  missing = 0
  constructor(
    private book: Workbook,
    private read: MediaReader,
    private maxHeight: number
  ) {}
  private async asset(
    key: string,
    input: () => Promise<Buffer | string | undefined>,
    small: boolean
  ): Promise<Asset | null> {
    const cached = this.cache.get(key)
    if (cached) return cached
    try {
      const data = await input()
      if (!data) return null
      const { data: buffer, info } = await sharp(data, {
        page: 0,
        pages: 1,
        limitInputPixels: 60000000
      })
        .rotate()
        .resize({
          width: small ? 48 : 560,
          height: small ? 48 : this.maxHeight * 2,
          fit: 'inside',
          withoutEnlargement: true
        })
        .png({ palette: true, quality: 90 })
        .toBuffer({ resolveWithObject: true })
      const id = this.book.addImage({ extension: 'png', base64: buffer.toString('base64') })
      const scale = Math.min(
        1,
        (small ? 23 : 280) / info.width,
        (small ? 23 : this.maxHeight) / info.height
      )
      const asset = {
        id,
        width: Math.max(1, Math.round(info.width * scale)),
        height: Math.max(1, Math.round(info.height * scale))
      }
      this.cache.set(key, asset)
      return asset
    } catch {
      return null
    }
  }
  async attach(ws: Worksheet, row: Row, m: FormattedMessage, text: string): Promise<void> {
    if (m.recalled) return
    const d = m.contentData
    const quote = d?.type === 'quote' && (d.quotedImageMd5 || d.quotedImageDatName)
    const media =
      quote ||
      d?.type === 'image' ||
      d?.type === 'sticker' ||
      m.type === '图片' ||
      m.type === '表情包'
    const items: (Asset | null)[] = []
    if (media) {
      const hash = d?.type === 'image' || d?.type === 'sticker' ? d.md5 : quote
      const key = hash
        ? d?.type + ':' + hash
        : createHash('sha256')
            .update(JSON.stringify([ws.name, row.number]))
            .digest('hex')
      items.push(
        await this.asset(
          key,
          async () => {
            const data = await this.read(m)
            if (!data?.startsWith('data:image/') || !data.includes(';base64,')) return undefined
            return Buffer.from(data.slice(data.indexOf(',') + 1), 'base64')
          },
          false
        )
      )
    }
    if (!media || quote) {
      for (const match of text.matchAll(/\[([^\[\]\r\n]{1,24})\]/gu)) {
        const path = emoji.getEmojiPath(match[1])
        if (typeof path !== 'string' || !/^assets\/[\w-]+\/[^/\\]+\.png$/u.test(path)) continue
        if (items.length >= 16) {
          this.missing++
          continue
        }
        items.push(await this.asset('emoji:' + path, async () => join(emojiRoot, path), true))
      }
    }
    const valid = items.filter((v): v is Asset => v !== null)
    this.missing += items.length - valid.length
    if (!valid.length) return
    let x = 6,
      y = 4,
      line = 0
    const positions = valid.map((asset) => {
      if (x + asset.width > 490) {
        y += line + 5
        x = 6
        line = 0
      }
      const pos = { asset, x, y }
      x += asset.width + 5
      line = Math.max(line, asset.height)
      return pos
    })
    const lines = text
      .split('\n')
      .reduce(
        (sum, s) => sum + Math.max(1, Math.ceil(s.replace(/[^\x00-\x7f]/g, 'aa').length / 70)),
        0
      )
    row.height = Math.min(409, Math.ceil((y + line + 8) * 0.75) + lines * 16)
    const cell = row.getCell(3)
    cell.alignment = { ...cell.alignment, vertical: 'bottom' }
    for (const pos of positions) {
      const { id, width, height } = pos.asset
      const tl = {
        nativeCol: 2,
        nativeRow: row.number - 1,
        nativeColOff: pos.x * 9525,
        nativeRowOff: pos.y * 9525,
        col: 2,
        row: row.number - 1
      }
      ws.addImage(id, { tl, ext: { width, height }, editAs: 'oneCell' })
      this.embedded++
    }
  }
}
