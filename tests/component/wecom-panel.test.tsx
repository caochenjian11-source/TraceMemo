import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { WecomPanel } from '../../src/renderer/src/features/automation/WecomPanel'
afterEach(() => {
  vi.unstubAllGlobals()
})
test('robot config is opt-in and clears address after saving', async () => {
  const state = { configured: false, enabled: false, monitor: false, digest: false }
  const wecomBot = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, state, message: '' })
    .mockResolvedValueOnce({
      ok: true,
      state: { ...state, configured: true, enabled: true, monitor: true },
      message: '已保存'
    })
  vi.stubGlobal('api', { wecomBot })
  render(<WecomPanel ready installed={[]} />)
  const input = screen.getByLabelText('Webhook 地址') as HTMLInputElement
  await waitFor(() => expect(input.disabled).toBe(false))
  expect(wecomBot).toHaveBeenCalledTimes(1)
  fireEvent.change(input, { target: { value: 'demo' } })
  fireEvent.click(screen.getByLabelText('重要消息监控'))
  fireEvent.click(screen.getByLabelText('启用自动推送'))
  fireEvent.click(screen.getByText('保存配置'))
  await screen.findByText('已保存')
  expect(wecomBot).toHaveBeenLastCalledWith('save', {
    url: 'demo',
    enabled: true,
    monitor: true,
    digest: false
  })
  expect(input.value).toBe('')
})
