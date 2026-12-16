import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { Desk } from '../../src/renderer/src/features/business/Desk'
import { defaultPolicy } from '../../src/shared/service-desk'
afterEach(() => {
  vi.unstubAllGlobals()
})
function setup(page: 'team' | 'timeout' | 'service-stats') {
  const state = {
    revision: 0,
    account: 'one',
    ai: {
      ready: true,
      model: '模拟模型',
      defaultName: '内置判断规则',
      roles: [{ id: 'risk', name: '客服筛选' }]
    },
    team: [],
    self: 'myid',
    policy: defaultPolicy,
    groups: [{ id: 'g1', name: '模拟群' }],
    pending: [],
    notice: '',
    checked: 0
  }
  const jump = vi.fn()
  const serviceDesk = vi.fn(async (req: { action: string }) =>
    req.action === 'stats'
      ? {
          report: {
            rows: [
              {
                group: 'g1',
                target: 't1',
                time: 1,
                sender: '客户',
                text: '请查看',
                level: 1,
                seconds: 301
              }
            ],
            totals: [],
            unknown: 0,
            asOf: 302
          }
        }
      : { state }
  )
  vi.stubGlobal('api', { serviceDesk })
  render(<Desk page={page} jump={jump} />)
  return { serviceDesk, jump }
}
test('手工绑定当前账号，按版本保存员工', async () => {
  const { serviceDesk } = setup('team')
  fireEvent.click(await screen.findByText(/新增员工$/))
  fireEvent.change(screen.getByPlaceholderText('员工姓名'), { target: { value: '小张' } })
  fireEvent.click(screen.getByText('绑定当前账号'))
  fireEvent.click(screen.getByText('保存员工'))
  await waitFor(() =>
    expect(serviceDesk).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'team',
        account: 'one',
        revision: 0,
        team: [expect.objectContaining({ name: '小张', accounts: ['myid'] })]
      })
    )
  )
  await screen.findByText('员工名单已保存')
})
test('监控默认关闭，未配置企微不可开启外发', async () => {
  const { serviceDesk } = setup('timeout')
  expect(await screen.findByLabelText('启用超时监控')).not.toBeChecked()
  expect(screen.getByLabelText('企业微信')).toBeDisabled()
  expect(serviceDesk).toHaveBeenCalledTimes(1)
})
test('选择群聊统计并定位原文，不开启监控', async () => {
  const { jump, serviceDesk } = setup('service-stats')
  fireEvent.click(await screen.findByLabelText('模拟群'))
  fireEvent.click(screen.getByText('查询统计'))
  fireEvent.click(await screen.findByText('定位'))
  expect(jump).toHaveBeenCalledWith('g1', 1, 't1')
  expect(serviceDesk).toHaveBeenCalledWith(
    expect.objectContaining({ action: 'stats', range: expect.objectContaining({ groups: ['g1'] }) })
  )
})
test('AI 默认关闭，选择角色后保存需要发送授权', async () => {
  const { serviceDesk } = setup('timeout')
  const toggle = await screen.findByLabelText('AI 判断是否需要回复')
  expect(toggle).not.toBeChecked()
  fireEvent.click(toggle)
  fireEvent.change(screen.getByLabelText('判断角色'), { target: { value: 'risk' } })
  fireEvent.click(screen.getByLabelText('模拟群'))
  fireEvent.click(screen.getByLabelText('启用超时监控'))
  const consent = vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false)
  vi.stubGlobal('confirm', consent)
  fireEvent.click(screen.getByText('保存监控设置'))
  expect(consent).toHaveBeenLastCalledWith(expect.stringContaining('模拟模型'))
  expect(serviceDesk).toHaveBeenCalledTimes(1)
  consent.mockReturnValue(true)
  fireEvent.click(screen.getByText('保存监控设置'))
  await screen.findByText('监控设置已保存')
  expect(serviceDesk).toHaveBeenLastCalledWith(
    expect.objectContaining({
      action: 'policy',
      policy: expect.objectContaining({ ai: true, aiRole: 'risk' })
    })
  )
})
