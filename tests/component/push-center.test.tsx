import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { PushPage, Destinations } from '../../src/renderer/src/features/business/PushPage'
import { defaultTemplates, type PushRequest, type PushState } from '../../src/shared/push-center'
const state: PushState = {
  account: 'one',
  revision: 0,
  channels: [
    { name: '桌面', kind: 'desktop', id: 'desktop', mask: false, enabled: true },
    { id: 'c', name: '业务组', kind: 'wecom', enabled: true, mask: true }
  ],
  quiet: false,
  urgent: true,
  start: '22:00',
  end: '08:00',
  rules: [],
  logs: [],
  templates: defaultTemplates
}
afterEach(() => {
  vi.unstubAllGlobals()
})
function setup() {
  const pushCenter = vi.fn(async (_req: PushRequest) => ({ state }))
  vi.stubGlobal('api', { pushCenter })
  render(<PushPage ready={true} />)
  return pushCenter
}
test('可新增四种指定渠道中的外部渠道，保存不触发测试发送', async () => {
  const run = setup()
  fireEvent.click(await screen.findByText(/新增渠道/))
  expect(screen.queryByText('飞书')).toBeNull()
  fireEvent.click(screen.getByText('邮件 SMTP'))
  expect(screen.getByLabelText('端口')).toHaveValue(465)
  fireEvent.change(screen.getByLabelText('连接方式'), { target: { value: 'start' } })
  expect(screen.getByLabelText('端口')).toHaveValue(587)
  fireEvent.click(screen.getByText('自定义 Webhook'))
  fireEvent.change(screen.getByLabelText('渠道名称'), { target: { value: '新渠道' } })
  fireEvent.change(screen.getByLabelText('Webhook 地址'), {
    target: { value: 'https://example.invalid/notify' }
  })
  fireEvent.click(screen.getByText('保存渠道'))
  await screen.findByText(/新增渠道/)
  expect(run).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: 'channel',
      channel: expect.objectContaining({ name: '新渠道', kind: 'webhook' })
    })
  )
  expect(run).toHaveBeenCalledTimes(2)
})
test('测试前确认，取消不触发发送；规则可为超时绑定多渠道', async () => {
  const run = setup(),
    confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  fireEvent.click((await screen.findAllByText('测试'))[0])
  expect(run).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText('分发规则'))
  fireEvent.click(screen.getByText(/新增规则/))
  fireEvent.change(screen.getByLabelText('业务事件'), { target: { value: 'timeout' } })
  fireEvent.change(screen.getByLabelText('触发条件'), { target: { value: '3' } })
  fireEvent.click(screen.getByLabelText('桌面'))
  fireEvent.click(screen.getByLabelText('业务组'))
  confirm.mockReturnValue(true)
  fireEvent.click(screen.getByText('保存规则'))
  await waitFor(() =>
    expect(run).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'rule',
        rule: expect.objectContaining({ topic: 'timeout', level: 3, targets: ['desktop', 'c'] })
      })
    )
  )
})
test('业务页可指定多个渠道且切换为按分发规则', () => {
  const change = vi.fn()
  render(
    <Destinations options={state} topic="daily" mode="custom" ids={['desktop']} change={change} />
  )
  fireEvent.click(screen.getByLabelText('业务组'))
  expect(change).toHaveBeenCalledWith('custom', ['desktop', 'c'])
  fireEvent.change(screen.getByLabelText('发送方式'), { target: { value: 'routes' } })
  expect(change).toHaveBeenLastCalledWith('routes', ['desktop'])
})
