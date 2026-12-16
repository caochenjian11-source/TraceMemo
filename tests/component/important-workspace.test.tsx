import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { encodeExtensionMessageRef } from '../../src/shared/extensions/media'
import {
  ImportantWorkspace,
  MessageOverview
} from '../../src/renderer/src/features/extensions/ImportantWorkspace'

const ref = {
  accountId: 'a',
  conversationId: 'g@chatroom',
  messageId: 'server',
  localId: '20',
  timestamp: 1700000000000
}
const item = {
  ...ref,
  id: 'message:one',
  type: 'text',
  groupName: '售后群',
  senderName: '李女士',
  text: '原始文字',
  summary: '需要核实',
  level: 'urgent',
  status: 'new',
  read: false,
  messageRef: encodeExtensionMessageRef(ref)
}
const props = {
  contacts: [
    { m_nsUsrName: 'g@chatroom', md5: 'hash', type: 'group' as const, m_nsNickName: '售后群' }
  ],
  configure: vi.fn(),
  manage: vi.fn(),
  jump: vi.fn()
}
function setup(found = true) {
  const calls = vi.fn(
    async ({
      params: { method, params }
    }: {
      params: { method: string; params: Record<string, unknown> }
    }) => {
      const total = params.status && params.status !== 'new' ? 0 : 1
      return {
        ok: true,
        result: method === 'inbox.list' ? { items: total ? [item] : [], total, unread: 1 } : item
      }
    }
  )
  const messages = Array.from({ length: 21 }, (_, i) => ({
    id: String(i + 10),
    content: '原消息编号' + (i + 10),
    name: '测试',
    type: '普通文本',
    createTime: 1700000000
  }))
  vi.stubGlobal('api', {
    getSelf: async () => ({ ready: true, info: { wxid: 'a' } }),
    extensionPageRequest: calls,
    copyText: vi.fn().mockResolvedValue({ success: true }),
    getMessagesAround: async () => ({ found, messages })
  })
  return calls
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
test('概览按状态统计，点击进入筛选，不自动标记已读', async () => {
  const calls = setup(),
    open = vi.fn()
  render(<MessageOverview {...props} open={open} />)
  fireEvent.click(await screen.findByRole('button', { name: '紧急 1 条' }))
  expect(open).toHaveBeenCalledWith({ filter: 'urgent' })
  expect(calls.mock.calls.every(([arg]) => arg.params.method === 'inbox.list')).toBe(true)
  fireEvent.click(screen.getByText('售后群'))
  expect(open).toHaveBeenLastCalledWith({ filter: 'all', id: item.id })
})
test('三栏收件箱准确选中同秒的原文，仅标记选中项且可切换状态', async () => {
  const calls = setup()
  render(<ImportantWorkspace {...props} start={{ filter: 'all' }} />)
  fireEvent.click(await screen.findByRole('button', { name: /售后群/ }))
  const panel = within(screen.getByLabelText('群聊上下文'))
  expect((await panel.findByText('原消息编号20')).closest('.hit')).toBeTruthy()
  expect(panel.queryByText('原消息编号14')).toBeNull()
  expect(panel.getByText('原消息编号25')).toBeTruthy()
  expect(
    calls.mock.calls.find(([a]) => a.params.method === 'inbox.markRead')?.[0].params.params
  ).toEqual({ ids: [item.id] })
  fireEvent.click(panel.getByText('复制记录'))
  await panel.findByText('已复制')
  expect(window.api.copyText).toHaveBeenCalledWith(
    expect.stringContaining('监控记录原文　原始文字')
  )
  expect(window.api.copyText).not.toHaveBeenCalledWith(expect.stringContaining('需要核实'))
  fireEvent.click(panel.getByText('已处理'))
  await waitFor(() => expect(panel.getByText('已处理')).toHaveAttribute('aria-pressed', 'true'))
  fireEvent.click(panel.getByText(/查看原消息/))
  expect(props.jump).toHaveBeenCalledWith(item.id)
  fireEvent.click(within(screen.getByLabelText('消息分类')).getByText('已忽略'))
  expect(await screen.findByText('暂无符合条件的消息')).toBeTruthy()
})
test('本机原文不存在时保留监控文本', async () => {
  setup(false)
  render(<ImportantWorkspace {...props} start={{ filter: 'all', id: item.id }} />)
  expect(await screen.findByText('原始文字')).toBeTruthy()
  expect(screen.queryByText('命中消息')).toBeNull()
})
