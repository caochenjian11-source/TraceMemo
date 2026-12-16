import { vi, expect, test, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { ExportCenter } from '../../src/renderer/src/components/export/ExportCenter'
import type { ExportWorkspaceProps } from '../../src/renderer/src/components/export/exportTypes'
afterEach(() => {
  vi.unstubAllGlobals()
})
test('selects filtered groups across searches, accepts more than five and blocks reversed dates', async () => {
  const save = vi
    .fn()
    .mockResolvedValue({ count: 56, embedded: 0, missing: 0, path: 'test.xlsx', empty: 0 })
  vi.stubGlobal('api', { exportGroupBook: save, onGroupBookProgress: () => () => {} })
  const contacts = Array.from({ length: 8 }, (_, i) => ({
    md5: String(i),
    type: i === 7 ? 'user' : 'group',
    m_nsNickName: i < 6 ? '客服' + i : '其他' + i,
    m_nsUsrName: 'user' + i
  }))
  render(<ExportCenter {...({ contacts, dbReady: true } as unknown as ExportWorkspaceProps)} />)
  expect(screen.getAllByRole('checkbox')).toHaveLength(8)
  fireEvent.click(screen.getByText('其他6'))
  fireEvent.change(screen.getByLabelText('搜索群聊'), { target: { value: '客服' } })
  fireEvent.click(screen.getByText(/全选当前结果/))
  fireEvent.change(screen.getByLabelText('开始日期'), { target: { value: '2026-12-14' } })
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-13' } })
  const btn = screen.getByText(/导出 Excel/)
  expect(btn).toBeDisabled()
  fireEvent.change(screen.getByLabelText('结束日期'), { target: { value: '2026-12-15' } })
  expect(screen.getByText('昵称')).toBeTruthy()
  const height = screen.getByLabelText('图片最大高度（像素）')
  expect(height).toHaveValue(96)
  fireEvent.change(height, { target: { value: '321' } })
  expect(btn).toBeDisabled()
  fireEvent.change(height, { target: { value: '72' } })
  fireEvent.click(btn)
  expect(await screen.findByText(/共 56 条消息/)).toBeTruthy()
  expect(save).toHaveBeenCalledWith({
    embedImages: true,
    maxImageHeight: 72,
    ids: ['0', '1', '2', '3', '4', '5', '6'],
    start: '2026-12-14',
    end: '2026-12-15'
  })
})
