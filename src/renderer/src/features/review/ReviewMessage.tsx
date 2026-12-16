import React, { useState } from 'react'
import type { Message } from '../../../../shared/types'
import { VoicePlayer } from '../../components/VoicePlayer'
import { ImageBubble, type ImagePreviewOptions } from '../../components/ImageBubble'
import { ChatImageViewer } from '../../components/chat/ChatImageViewer'

export function ReviewMessage({
  message,
  autoTranscribe = true
}: {
  message: Message
  autoTranscribe?: boolean
}): React.ReactElement {
  const [preview, setPreview] = useState<({ url: string } & ImagePreviewOptions) | null>(null)
  if (message.recalled) return <>[已撤回]</>
  if (
    message.type === '语音' &&
    message.sessionId &&
    message.localId !== undefined &&
    message.createTime
  ) {
    return (
      <VoicePlayer
        key={JSON.stringify([
          message.sessionId,
          message.localId,
          message.createTime,
          message.serverId
        ])}
        autoTranscribe={autoTranscribe && !message.recalled && message.localId !== undefined}
        initialTranscript={message.recalled ? undefined : message.voiceTranscript}
        sessionId={message.sessionId}
        localId={message.localId}
        createTime={message.createTime}
        svrId={message.serverId}
        duration={message.voiceDuration}
      />
    )
  }
  const data = message.contentData
  const quoted = data?.type === 'quote' && Boolean(data.quotedImageMd5 || data.quotedImageDatName)
  const image = data?.type === 'image'
  if (!image && !quoted && message.type !== '图片') return <>{message.content}</>
  const md5 = image ? data.md5 : quoted ? data.quotedImageMd5 : undefined
  const datName = image ? data.datName : quoted ? data.quotedImageDatName : undefined
  return (
    <>
      {quoted && <div className="qc-quote">引用图片</div>}
      {md5 || datName ? (
        <ImageBubble
          imageMd5={md5}
          imageDatName={datName}
          sessionId={message.sessionId}
          localId={message.localId}
          serverId={message.serverId}
          createTime={message.createTime}
          isThumb={quoted}
          onImageClick={(url, options) => setPreview({ url, ...options })}
        />
      ) : (
        <span>图片暂不可用，缺少图片标识</span>
      )}
      {quoted && <div>{message.content || data.content || data.title}</div>}
      {preview && (
        <ChatImageViewer
          imageUrl={preview.url}
          isOriginal={preview.isOriginal}
          onDownloadOriginal={preview.onDownloadOriginal}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  )
}
