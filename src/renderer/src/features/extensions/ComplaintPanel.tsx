import { Destinations, destinationName } from '../business/PushPage'
import { digestLabels, type DigestKind } from '../../../../shared/complaint-digest'
import * as React from 'react'
import { Button } from '../../components/ui'
import {
  emptyDigest,
  type DigestConfig,
  type DigestRequest,
  type DigestState
} from '../../../../shared/complaint-digest'
import './complaint.scss'

export function ComplaintPanel({
  kind = 'complaint',
  initialGroup = '',
  schedule = false
}: { kind?: DigestKind; initialGroup?: string; schedule?: boolean } = {}) {
  const [state, setState] = React.useState<DigestState>()
  const [draft, setDraft] = React.useState<DigestConfig>(emptyDigest)
  const [search, setSearch] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [note, setNote] = React.useState('')
  const [index, setIndex] = React.useState(0)
  const seq = React.useRef(0)
  async function request(action: DigestRequest['action']) {
    if (
      action === 'send' &&
      !window.confirm(
        '将重新生成总结并立即推送到' +
          destinationName(state?.push, draft.channel, draft.targets) +
          '。确认接收人有权查看消息内容？'
      )
    )
      return
    if (
      action === 'save' &&
      draft.daily &&
      draft.channel !== 'local' &&
      draft.channel !== 'desktop' &&
      !window.confirm(
        '确认每天按本机时间 ' +
          draft.time +
          ' 自动将文字总结发送至' +
          destinationName(state?.push, draft.channel, draft.targets) +
          '？'
      )
    )
      return
    if (
      action === 'save' &&
      initialGroup &&
      !window.confirm(
        '保存将替换这一类总结的群聊范围和定时设置。仅查看当前群结果可直接生成预览。确认保存？'
      )
    )
      return
    const token = ++seq.current
    setBusy(true)
    setNote('')
    try {
      const data = await window.api.complaintDigest({
        ...(kind === 'complaint' ? {} : { kind }),
        ...(action === 'load' ? { action } : { action, account: state!.account, config: draft })
      })
      if (seq.current !== token) return
      setState(data)
      setIndex(0)
      if (action === 'load' || action === 'save') {
        const single =
          action === 'load' && initialGroup && data.groups.some((g) => g.id === initialGroup)
        setDraft(single ? { ...data.config, groups: [initialGroup] } : data.config)
      }
      setNote(
        action === 'save'
          ? '配置已保存'
          : action === 'load'
            ? data.busy
              ? '后台正在生成，请稍后刷新'
              : ''
            : data.history[0]?.status || ''
      )
    } catch (e) {
      if (token === seq.current) setNote(e instanceof Error ? e.message : '操作失败')
    } finally {
      if (token === seq.current) setBusy(false)
    }
  }
  React.useEffect(() => {
    void request('load')
    return () => {
      seq.current++
    }
  }, [])
  const update = (patch: Partial<DigestConfig>) => {
    setDraft({ ...draft, ...patch })
    setNote('')
  }
  const matches =
    state?.groups.filter((g) => g.name.toLowerCase().includes(search.trim().toLowerCase())) || []
  const run = state?.history[index]
  const scheduleLabel = state?.config.daily
    ? '每天 ' +
      state.config.time +
      ' · ' +
      {
        local: '本地保存',
        desktop: '桌面提醒',
        wecom: '原企微机器人',
        routes: '按分发规则',
        custom: '指定渠道'
      }[state.config.channel]
    : '定时关闭'
  const disabled = !draft.role || !draft.groups.length || !draft.time
  return (
    <section className="complaint-panel">
      <header>
        <div>
          <h2>
            {digestLabels[kind]}
            {schedule ? ' · 定时设置' : ''}
          </h2>
          <small>跨群汇总 · 纯文字报告 {state && ' / ' + scheduleLabel}</small>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void request('load')}>
          重新加载配置
        </Button>
      </header>
      <div role="status">{busy ? '处理中，请稍候…' : note}</div>
      {state && (
        <>
          <fieldset disabled={busy}>
            <div className="complaint-grid">
              <div>
                <header>
                  <b>群聊范围 · 已选 {draft.groups.length}</b>
                  <div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        update({
                          groups: Array.from(
                            new Set([...draft.groups, ...matches.map((g) => g.id)])
                          )
                        })
                      }
                    >
                      全选结果
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => update({ groups: [] })}>
                      清空
                    </Button>
                  </div>
                </header>
                <input
                  aria-label="搜索群聊"
                  type="search"
                  placeholder="搜索群聊"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="complaint-groups">
                  {matches.map((g) => (
                    <label key={g.id}>
                      <input
                        type="checkbox"
                        checked={draft.groups.includes(g.id)}
                        onChange={(e) =>
                          update({
                            groups: e.target.checked
                              ? [...draft.groups, g.id]
                              : draft.groups.filter((id) => id !== g.id)
                          })
                        }
                      />
                      {g.name}
                    </label>
                  ))}
                  {!matches.length && <small>未找到群聊</small>}
                </div>
              </div>
              <div className="complaint-fields">
                <label>
                  AI 角色
                  <select value={draft.role} onChange={(e) => update({ role: e.target.value })}>
                    <option value="">请选择 AI 配置中的角色</option>
                    {state.roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  统计范围
                  <select
                    value={draft.period}
                    onChange={(e) => update({ period: e.target.value as DigestConfig['period'] })}
                  >
                    <option value="today">今天零点至运行时</option>
                    <option value="yesterday">昨天全天</option>
                  </select>
                </label>
                {state.push ? (
                  <Destinations
                    options={state.push}
                    topic={kind}
                    mode={['desktop', 'wecom'].includes(draft.channel) ? 'custom' : draft.channel}
                    ids={
                      draft.channel === 'desktop'
                        ? ['desktop']
                        : draft.channel === 'wecom'
                          ? ['legacy']
                          : draft.targets || []
                    }
                    change={(channel, targets) => update({ channel, targets })}
                  />
                ) : (
                  <>
                    <label>
                      发送方式
                      <select
                        value={draft.channel}
                        onChange={(e) =>
                          update({ channel: e.target.value as DigestConfig['channel'] })
                        }
                      >
                        <option value="local">仅保存到本地</option>
                        <option value="desktop">桌面提醒</option>
                        <option value="wecom">企业微信群机器人</option>
                      </select>
                    </label>
                    {draft.channel === 'wecom' && (
                      <small>
                        {state.wecom
                          ? '将发送至推送管理中配置的企微群。'
                          : '请在「推送管理」开启企微机器人及对应的总结推送，保存后重新加载。'}
                      </small>
                    )}
                  </>
                )}
                <header>
                  <label>
                    <input
                      type="checkbox"
                      checked={draft.daily}
                      onChange={(e) => update({ daily: e.target.checked })}
                    />
                    每天定时生成
                  </label>
                  <input
                    aria-label="每天执行时间"
                    type="time"
                    value={draft.time}
                    onChange={(e) => update({ time: e.target.value })}
                  />
                </header>
              </div>
            </div>
            <p>
              使用本机时间，保存时已过设定时间则从次日开始。定时运行需保持软件开启并连接对应账号，当天错过可在恢复后补跑一次。选择今天时，运行后的消息不计入本次报告。
            </p>
            <p>
              生成时会把所选群的群名、发言人、文字和已有语音转写提交至当前 AI
              服务。请确认授权。预览只保存到本地，不推送，也不修改定时配置。
            </p>
            <div className="complaint-actions">
              <Button disabled={draft.daily && disabled} onClick={() => void request('save')}>
                保存配置
              </Button>
              <Button variant="outline" disabled={disabled} onClick={() => void request('preview')}>
                生成预览
              </Button>
              {draft.channel !== 'local' && (
                <Button
                  variant="outline"
                  disabled={disabled || (draft.channel === 'wecom' && !state.wecom)}
                  onClick={() => void request('send')}
                >
                  立即生成并发送
                </Button>
              )}
            </div>
          </fieldset>
          <header>
            <b>最近记录</b>
            <small>本机保留最近 14 次</small>
          </header>
          {run ? (
            <>
              <select
                aria-label="历史总结"
                value={index}
                onChange={(e) => setIndex(Number(e.target.value))}
              >
                {state.history.map((item, i) => (
                  <option key={i} value={i}>
                    {new Date(item.time).toLocaleString()} · {item.scheduled ? '定时' : '手动'} ·{' '}
                    {item.status}
                  </option>
                ))}
              </select>
              <pre>{run.text || run.status}</pre>
            </>
          ) : (
            <small>暂无记录，选择角色和群聊后可先生成预览。</small>
          )}
        </>
      )}
    </section>
  )
}
