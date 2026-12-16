import { act, render, screen, fireEvent } from '@testing-library/react'
import { test, vi, afterEach, expect } from 'vitest'
import { MessageBubble } from '../../src/renderer/src/components/chat/MessageBubble'
import type { Message } from '../../src/shared/types'
afterEach(() => vi.unstubAllGlobals())
function fixture(cached?: string) {
  const recognizeVoice = vi.fn().mockResolvedValue({ success: true, transcript: '请帮我查询订单' })
  const getVoiceTranscriptSnapshot = vi
    .fn()
    .mockResolvedValue({ transcript: cached, state: cached ? 'transcribed' : 'pending' })
  vi.stubGlobal('api', {
    getVoiceTranscriptSnapshot,
    getVoiceModelStatus: vi.fn().mockResolvedValue({ state: 'ready' }),
    recognizeVoice
  })
  const message: Message = {
    type: '语音',
    id: 'demo',
    from: 'a',
    datetime: '',
    sessionId: 'group',
    localId: 1,
    createTime: 123,
    content: '[语音消息]',
    isSender: false,
    voiceDuration: 8
  }
  const { container } = render(
    <MessageBubble
      message={message}
      contact={{ type: 'group', md5: 'mock', m_nsUsrName: 'mock', m_nsNickName: '群聊' }}
      isGroupChat
      isMine={false}
      showAvatarSpace
      onImageClick={vi.fn()}
    />
  )
  return { recognizeVoice, getVoiceTranscriptSnapshot, container }
}
test('shows cached text beneath the player without running recognition', async () => {
  const { recognizeVoice, container } = fixture('已有文字')
  const text = await screen.findByText('已有文字')
  expect(container.querySelector('.voice-message')?.nextElementSibling).toBe(text)
  expect(recognizeVoice).not.toHaveBeenCalled()
  expect(screen.getByText('0:08')).toBeTruthy()
})
test('recognizes visible messages automatically, supports retry', async () => {
  let visible = () => {}
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        visible = () => cb([{ isIntersecting: true }])
      }
      observe() {}
      disconnect() {}
    }
  )
  const { recognizeVoice, getVoiceTranscriptSnapshot } = fixture()
  expect(getVoiceTranscriptSnapshot).not.toHaveBeenCalled()
  await act(async () => {
    visible()
    visible()
  })
  expect(await screen.findByText('请帮我查询订单')).toBeTruthy()
  expect(recognizeVoice).toHaveBeenCalledTimes(1)
  expect(recognizeVoice).toHaveBeenCalledWith(expect.objectContaining({ localId: 1 }), {
    priority: 'background'
  })
  await act(async () => {
    fireEvent.click(screen.getByText('重新识别'))
  })
  expect(recognizeVoice).toHaveBeenLastCalledWith(expect.objectContaining({ localId: 1 }), {
    force: true
  })
})
