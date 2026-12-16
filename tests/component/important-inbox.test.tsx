import { readFileSync } from 'node:fs'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { expect, test, vi, afterEach } from 'vitest'
import { PrimaryNavigation } from '../../src/renderer/src/components/layout/PrimaryNavigation'
import {
  locateImportant,
  monitorId
} from '../../src/renderer/src/features/extensions/importantJump'
import { encodeExtensionMessageRef } from '../../src/shared/extensions/media'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

test('重要消息单独计数并打开收件箱', () => {
  const open = vi.fn()
  render(
    <PrimaryNavigation
      activePage="archive"
      onPageChange={open}
      pinnedExtensions={[]}
      notificationSummary={{
        totalUnread: 108,
        unpinnedUnread: 108,
        unreadByExtension: { [monitorId]: 105 }
      }}
    />
  )
  const group = screen.getByRole('group', { name: '工作区' })
  for (const label of ['重要消息', '聊天记录', '服务质检']) {
    expect(group).toContainElement(screen.getByText(label))
  }
  expect(group).not.toContainElement(screen.getByText('监控规则'))
  fireEvent.click(screen.getByText('重要消息'))
  expect(open).toHaveBeenCalledWith('important')
  expect(document.querySelector('[data-badge-kind="important-unread"]')?.textContent).toBe('99+')
  expect(document.querySelector('[data-badge-kind="extension-unread"]')).toBeNull()
})

test('按本地编号定位，拒绝错误账号或缺失记录', async () => {
  const ref = {
    accountId: 'test',
    conversationId: 'group@chatroom',
    messageId: 'server',
    timestamp: 1700000000000,
    localId: '42'
  }
  const id = 'message:demo'
  const getSelf = vi.fn().mockResolvedValue({ ready: true, info: { wxid: 'test' } })
  const getMessagesAround = vi.fn().mockResolvedValue({ found: true, messages: [] })
  vi.stubGlobal('api', {
    getSelf,
    getMessagesAround,
    extensionPageRequest: vi
      .fn()
      .mockResolvedValue({
        ok: true,
        result: { ...ref, id, messageRef: encodeExtensionMessageRef(ref) }
      })
  })
  const contacts = [
    { m_nsUsrName: ref.conversationId, m_nsNickName: 'demo', md5: 'hash', type: 'group' as const }
  ]
  await locateImportant(id, contacts)
  expect(getMessagesAround).toHaveBeenCalledWith('hash', '1700000000:42', 1700000000)
  getSelf.mockResolvedValueOnce({ ready: true, info: { wxid: 'other' } })
  await expect(locateImportant(id, contacts)).rejects.toThrow('账号')
  expect(getMessagesAround).toHaveBeenCalledTimes(1)
  getMessagesAround.mockResolvedValueOnce({ found: false })
  await expect(locateImportant(id, contacts)).rejects.toThrow('未找到')
})

test('普通文字详情隐藏空区块并支持跳转', async () => {
  const read = (file: string) =>
    readFileSync('examples/extensions/smart-monitor/ui/' + file, 'utf8')
  document.body.innerHTML = read('inbox.html')
    .split('<body data-page="inbox">')[1]
    .split('<script')[0]
  const record = {
    id: 'message:demo',
    type: 'text',
    timestamp: 1700000000000,
    level: 'urgent',
    text: '紧急',
    summary: '',
    read: true,
    status: 'new',
    ruleNames: ['故障'],
    hits: []
  }
  const host = Object.create(window)
  Object.assign(host, { createSmartMonitorBridge: () => ({}) })
  const run = (file: string) =>
    new Function('window', 'document', 'setInterval', read(file))(host, document, () => 0)
  run('common.js')
  Object.assign(host.SmartMonitorCommon, {
    renderTopbar: () => {},
    loadContext: async () => ({ backgroundAvailable: true, config: { groupNames: {} } }),
    syncGroupNames: async () => {},
    groupName: () => '测试群',
    bridge: {
      listGroups: async () => [],
      callBackground: async (method: string) =>
        method === 'inbox.list' ? { items: [record], unread: 0, total: 1 } : record
    }
  })
  const send = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
  run('inbox.js')
  await waitFor(() => expect(document.querySelector('.item')).toBeTruthy())
  fireEvent.click(document.querySelector('.item')!)
  await screen.findByText('原始文字')
  expect(document.querySelector('.drawer')?.textContent).not.toMatch(/null|无标题/)
  fireEvent.click(screen.getAllByText('查看原消息').at(-1)!)
  expect(send).toHaveBeenCalledWith({ type: 'review:open-important-message', id: record.id }, '*')
})
