import { render, screen, fireEvent } from '@testing-library/react'
import { expect, test, vi, afterEach } from 'vitest'
import { Review } from '../../src/renderer/src/features/review/Review'
import { classify, dayRange } from '../../src/renderer/src/features/review/rules'
import { PrimaryNavigation } from '../../src/renderer/src/components/layout/PrimaryNavigation'
afterEach(() => {
  vi.unstubAllGlobals()
})
test('scope', () => {
  const m = { content: '退款一直没到账，我要投诉', isSender: false }
  expect(classify(m)).toEqual(['投诉意向', '退款争议'])
  expect(classify({ ...m, isSender: true })).toEqual([])
  expect(classify({ ...m, recalled: true })).toEqual([])
  expect(classify({ ...m, content: '谢谢' })).toEqual([])
})
test('navigation', () => {
  const change = vi.fn()
  render(
    <PrimaryNavigation
      activePage="archive"
      onPageChange={change}
      pinnedExtensions={[]}
      notificationSummary={{ totalUnread: 0, unpinnedUnread: 0, unreadByExtension: {} }}
    />
  )
  fireEvent.click(screen.getByText('AI 配置'))
  expect(change).toHaveBeenCalledWith('ai-config')
  expect(screen.getByText('服务质检')).toBeTruthy()
  expect(screen.getByText('定时任务')).toBeTruthy()
  expect(screen.getByText('监控规则')).toBeTruthy()
})
test('read selected local day, filter, review', async () => {
  const [a, b] = dayRange('2026-12-14')
  const row = { isSender: false, content: '我要投诉', createTime: a }
  const getMessages = vi
    .fn()
    .mockResolvedValue([row, { ...row, createTime: b + 1 }, { ...row, isSender: true }])
  vi.stubGlobal('api', { getMessages })
  render(
    <Review
      ready
      contact={{ md5: 'mock', m_nsUsrName: 'mock', m_nsNickName: '测试', type: 'user' }}
      onArchive={() => {}}
    />
  )
  fireEvent.change(screen.getByLabelText('查询日期'), { target: { value: '2026-12-14' } })
  fireEvent.click(screen.getByText('读取并筛选'))
  const button = await screen.findByText('排除')
  expect(getMessages).toHaveBeenCalledWith('mock', a, b)
  fireEvent.click(button)
  fireEvent.click(screen.getByLabelText('只看待复核'))
  expect(screen.queryByText('排除')).toBeNull()
})
