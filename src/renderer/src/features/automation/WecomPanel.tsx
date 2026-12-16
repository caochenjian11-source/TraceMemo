import * as React from 'react'
import { Button } from '../../components/ui'
import type { BotAction, BotDraft, BotState } from '../../../../shared/wecom-bot'
import type { InstalledExtension, ExtensionDeepLink } from '../../../../shared/extensions/types'
import './wecom.css'

const options = [
  [
    'monitor',
    'smart-monitor',
    '重要消息监控',
    '发送匹配规则时生成的通知，可能包含群名、发送人及原文。'
  ],
  [
    'complaint',
    'complaint-digest',
    '投诉总结',
    '允许「AI 总结 → 投诉总结」按所选时间推送文字报告，可能包含群名和原话。'
  ],
  ['timeout','timeout','超时未回复','允许按超时等级发送群名、发送人、等待时长及消息摘要。'],
  ['digest', 'morning-digest', '运营晨报与群聊日报', '按定时任务设置发送完整文字报告。']
] as const
export function WecomPanel({
  ready,
  installed,
  onOpen
}: {
  ready: boolean
  installed: InstalledExtension[]
  onOpen?: (target: ExtensionDeepLink) => void
}) {
  const [state, setState] = React.useState<BotState>()
  const [draft, setDraft] = React.useState<BotDraft>({
    url: '',
    enabled: false,
    monitor: false,
    digest: false
  })
  const [busy, setBusy] = React.useState(false)
  const [message, setMessage] = React.useState('')
  const request = React.useRef(0)
  const run = React.useCallback(async (action: BotAction, input?: BotDraft) => {
    const id = ++request.current
    setBusy(true)
    setMessage('')
    try {
      const result = await window.api.wecomBot(action, input)
      if (id !== request.current) return
      setMessage(result.message)
      if (result.state) {
        const { monitor, digest, enabled, timeout, complaint } = result.state
        setState(result.state)
        setDraft({ monitor, digest, enabled, timeout, complaint, url: '' })
      }
    } catch {
      if (id === request.current) setMessage('机器人配置不可用，请重启应用后重试')
    } finally {
      if (id === request.current) setBusy(false)
    }
  }, [])
  React.useEffect(() => {
    setState(undefined)
    if (ready) void run('load')
    return () => {
      request.current++
    }
  }, [ready, run])
  if (!ready) return <p className="automation-notice">请先连接微信，机器人设置按账号分别保存。</p>
  return (
    <section className="wecom-panel" aria-label="企业微信群机器人">
      <div>
        <h2>企业微信群机器人</h2>
        <small>
          {state?.configured
            ? state.enabled
              ? '自动推送已开启'
              : '已配置 · 自动推送已关闭'
            : '尚未配置'}{' '}
          {state?.last}
        </small>
      </div>
      <label>
        Webhook 地址
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          value={draft.url}
          placeholder={
            state?.configured ? '已加密保存，留空沿用原地址' : '粘贴企业微信群机器人的 Webhook 地址'
          }
          onChange={(e) => {
            setDraft({ ...draft, url: e.target.value })
            setMessage('')
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          disabled={busy}
          checked={draft.enabled}
          onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })}
        />{' '}
        启用自动推送
      </label>
      {options.map(([key, id, name, detail]) => {
        const ext = installed.find((item) => item.id === 'com.example.' + id)
        return (
          <div className="wecom-option" key={key}>
            <div>
              <label>
                <input
                  disabled={busy}
                  type="checkbox"
                  checked={!!draft[key]}
                  onChange={(e) => setDraft({ ...draft, [key]: e.target.checked })}
                />{' '}
                {name}
              </label>
              <small>{detail}</small>
            </div>
            {onOpen && key !== 'complaint' && key !== 'timeout' && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onOpen(ext ? { extensionId: ext.id } : { templateId: id })}
              >
                {ext?.enabled ? '管理扩展' : ext ? '去启用' : '去安装'}
              </Button>
            )}
          </div>
        )
      })}
      <small>
        请在监控规则或 AI 总结中选择群聊。保存后仅转发新通知，请确认目标群成员有权查看。测试会向当前地址发送一条固定文字。
      </small>
      <div className="wecom-actions">
        <Button disabled={busy} onClick={() => run('save', draft)}>
          保存配置
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => run('test', draft)}>
          发送测试消息
        </Button>
        {(state?.configured || !state) && (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm('移除当前账号的机器人并停止推送？')) void run('remove')
            }}
          >
            移除机器人
          </Button>
        )}
      </div>
      <div role="status">{busy ? '处理中…' : message}</div>
    </section>
  )
}
