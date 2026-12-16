import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { test, vi, expect, afterEach } from 'vitest'
import { Review } from '../../src/renderer/src/features/review/Review'
import { TooltipProvider } from '../../src/renderer/src/components/ui'
import { dayRange } from '../../src/renderer/src/features/review/rules'

const request = vi.hoisted(() => vi.fn())
vi.mock('../../src/renderer/src/components/image-loader', () => ({
  getCachedLoadedImage: () => undefined,
  requestImage: request,
  setCachedLoadedImage: vi.fn(),
  subscribeOriginalImageDownloaded: () => () => {}
}))
afterEach(() => {
  vi.unstubAllGlobals()
  request.mockReset()
})
test('review shows quote and context images, preview, missing data and recalled placeholder', async () => {
  const url =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII='
  request.mockResolvedValue({ data: url, isThumbnail: false })
  const [createTime] = dayRange('2026-12-14')
  const row = { createTime, isSender: false, sessionId: 'test', type: '图片', content: '[图片]' }
  vi.stubGlobal('api', {
    getMessages: vi
      .fn()
      .mockResolvedValue([
        { ...row, contentData: { type: 'image', md5: 'before' } },
        {
          ...row,
          type: '引用',
          content: '我要投诉',
          contentData: { type: 'quote', quotedImageMd5: 'quoted' }
        },
        { ...row, recalled: true, contentData: { type: 'image', md5: 'hidden' } },
        row
      ])
  })
  render(
    <TooltipProvider>
      <Review
        ready
        contact={{ md5: 'mock', m_nsUsrName: 'mock', m_nsNickName: '测试', type: 'user' }}
        onArchive={() => {}}
      />
    </TooltipProvider>
  )
  fireEvent.change(screen.getByLabelText('查询日期'), { target: { value: '2026-12-14' } })
  fireEvent.click(screen.getByText('读取并筛选'))
  fireEvent.click(await screen.findByText('查看上下文'))
  expect(screen.getByText('[已撤回]')).toBeTruthy()
  expect(screen.getByText(/图片暂不可用/)).toBeTruthy()
  await waitFor(() => expect(screen.getAllByAltText('图片')).toHaveLength(3))
  const images = screen.getAllByAltText('图片')
  expect(request.mock.calls.some((c) => c[0] === 'hidden')).toBe(false)
  fireEvent.click(images[0])
  expect((await screen.findByAltText('图片预览')).getAttribute('src')).toBe(url)
})
