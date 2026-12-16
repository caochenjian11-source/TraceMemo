import { render, screen, fireEvent } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { ComplaintPanel } from '../../src/renderer/src/features/extensions/ComplaintPanel'
import { emptyDigest } from '../../src/shared/complaint-digest'
afterEach(() => {
  vi.unstubAllGlobals()
})
test('选择多个群和 AI 角色生成纯文字，不默认推送', async () => {
  const state = {
    account: 'demo',
    config: emptyDigest,
    roles: [{ id: 'quality', name: '投诉质检员' }],
    groups: [
      { id: 'a', name: '甲群' },
      { id: 'b', name: '乙群' }
    ],
    history: [],
    busy: false,
    wecom: false
  }
  const complaintDigest = vi
    .fn()
    .mockResolvedValueOnce(state)
    .mockResolvedValueOnce({
      ...state,
      history: [{ time: 1, text: '投诉测试报告', status: '预览', scheduled: false }]
    })
  vi.stubGlobal('api', { complaintDigest })
  render(<ComplaintPanel />)
  fireEvent.click(await screen.findByText('全选结果'))
  fireEvent.change(screen.getByLabelText('AI 角色'), { target: { value: 'quality' } })
  expect(screen.getByLabelText('每天定时生成')).not.toBeChecked()
  fireEvent.click(screen.getByText('生成预览'))
  await screen.findByText('投诉测试报告')
  expect(complaintDigest).toHaveBeenLastCalledWith({
    action: 'preview',
    account: 'demo',
    config: { ...emptyDigest, groups: ['a', 'b'], role: 'quality' }
  })
})
