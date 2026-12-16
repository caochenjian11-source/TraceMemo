import { decodeExtensionMessageRef } from '../../../../shared/extensions/media'
import type { Contact } from '../../../../shared/types'

export const monitorId = 'com.example.smart-monitor'

export function importantAnchor(value: unknown, id: string, account: string) {
  const record = value as Record<string, unknown> | null
  if (!record || record.id !== id) throw Error('找不到这条重要消息，可能已被删除或过期。')
  if (!account || record.accountId !== account)
    throw Error('请切换到收到这条消息的微信账号后再查看。')
  // Only use the stored anchor for UI navigation. No media or database capability is granted.
  const ref = decodeExtensionMessageRef(record.messageRef)
  const seconds = Math.floor(Number(record.timestamp) / 1000)
  if (
    !ref ||
    ref.accountId !== account ||
    ref.conversationId !== record.conversationId ||
    ref.messageId !== record.messageId ||
    !ref.localId ||
    !Number.isSafeInteger(seconds) ||
    seconds <= 0 ||
    (ref.timestamp && Math.floor(ref.timestamp / 1000) !== seconds)
  ) {
    throw Error('这条记录缺少有效的原消息定位信息，请在收件箱查看已保存内容。')
  }
  return { conversation: ref.conversationId, seconds, target: seconds + ':' + ref.localId }
}

export async function locateImportant(id: string, contacts: Contact[]) {
  const [response, self] = await Promise.all([
    window.api.extensionPageRequest({
      extensionId: monitorId,
      method: 'extension.request',
      params: { method: 'inbox.detail', params: { id } }
    }),
    window.api.getSelf()
  ])
  if (!response.ok) throw Error('无法读取重要消息，请检查扩展是否已启用，或记录是否已过期。')
  if (!self.ready || !self.info) throw Error('请先连接微信账号。')
  return loadImportantContext(response.result, id, contacts, self.info.wxid)
}

export async function loadImportantContext(
  record: unknown,
  id: string,
  contacts: Contact[],
  account: string
) {
  const { conversation, seconds, target } = importantAnchor(record, id, account)
  const matches = (c: Contact) => c.m_nsUsrName === conversation
  const contact = contacts.find(matches) || (await window.api.getContacts()).find(matches)
  if (!contact) throw Error('当前账号的档案中找不到对应群聊。')
  const around = await window.api.getMessagesAround(contact.md5, target, seconds)
  if (!around.found)
    throw Error('本地群聊记录中未找到这条消息，可能已被清理。收件箱中的内容仍可查看。')
  return { account, contact, seconds, target, messages: around.messages }
}
