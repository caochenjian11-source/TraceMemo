import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, afterEach, vi } from 'vitest'
import { RoleWorkspace } from '../../src/renderer/src/features/review/RoleWorkspace'
import { ComplaintAnalysis } from '../../src/renderer/src/features/review/ComplaintAnalysis'
import { initialRoles, type RoleConfig } from '../../src/shared/ai-roles'
afterEach(() => vi.unstubAllGlobals())
test('create, bind, persist, reload and remove a role', async () => {
  let data = initialRoles()
  const aiRoles = vi.fn(async (input?: RoleConfig) => {
    if (input) data = input
    return data
  })
  vi.stubGlobal('api', { aiRoles })
  vi.stubGlobal('confirm', () => true)
  const view = <RoleWorkspace model="demo" onModel={() => {}} />
  const ui = render(view)
  fireEvent.click(await screen.findByText(/新建角色/))
  fireEvent.change(screen.getByLabelText('角色名称'), { target: { value: '售后主管' } })
  fireEvent.change(screen.getByLabelText('角色提示词'), { target: { value: '重点关注退款。' } })
  fireEvent.click(screen.getByText('设为默认'))
  fireEvent.change(screen.getByRole('combobox', { name: '重要消息监控' }), {
    target: { value: 'risk' }
  })
  fireEvent.click(screen.getByText('保存配置'))
  await screen.findByText(/已保存/)
  expect(data.bindings.monitor).toBe('risk')
  expect(data.defaultId).toEqual(data.roles[3].id)
  ui.unmount()
  render(view)
  await screen.findByDisplayValue('重点关注退款。')
  fireEvent.click(screen.getByText('删除'))
  fireEvent.click(screen.getByText('保存配置'))
  await screen.findByText(/已保存/)
  expect(data.defaultId).toBe('')
  expect(data.roles.length).toBe(3)
})
test('manual review sends only selected text after confirmation', async () => {
  const analyzeComplaint = vi.fn(async () => ({ success: true, data: '待核实' }))
  vi.stubGlobal('api', { analyzeComplaint })
  vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true))
  render(<ComplaintAnalysis model="demo" text="申请退款" />)
  fireEvent.click(screen.getByText('AI 复核'))
  expect(analyzeComplaint).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('AI 复核'))
  await screen.findByText(/待核实/)
  expect(analyzeComplaint).toHaveBeenCalledWith('申请退款')
})
