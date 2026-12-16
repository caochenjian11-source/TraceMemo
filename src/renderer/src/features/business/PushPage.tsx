import { useState, useEffect } from 'react'
import { Button } from '../../components/ui'
import {
  channelTypes,
  defaultTemplates,
  topics,
  renderPush,
  levelLabel,
  hasRoute,
  type Target,
  type PushOptions,
  type PushState,
  type PushRequest,
  type Channel,
  type Topic,
  type Route
} from '../../../../shared/push-center'
import './push.scss'
const events = Object.keys(topics) as Topic[]
const kinds = Object.keys(channelTypes) as Channel['kind'][]
const blank = (kind: Channel['kind']): Channel => ({
  id: '',
  kind,
  name: '',
  enabled: true,
  mask: true,
  secure: true,
  port: 465
})
type Run = (r: PushRequest) => Promise<boolean>
type Action = PushRequest extends infer R
  ? R extends { account: string }
    ? Omit<R, 'account' | 'revision'>
    : never
  : never
type Execute = (req: Action) => Promise<boolean>
export function Choices({
  channels,
  ids,
  change
}: {
  channels: Target[]
  ids: string[]
  change: (ids: string[]) => void
}) {
  return (
    <div className="push-choices">
      {channels.map((c) => (
        <label key={c.id}>
          <input
            type="checkbox"
            disabled={!c.enabled && !ids.includes(c.id)}
            checked={ids.includes(c.id)}
            onChange={(e) =>
              change(e.target.checked ? [...ids, c.id] : ids.filter((x) => x !== c.id))
            }
          />
          {c.name}
          {!c.enabled ? '（停用）' : ''}
        </label>
      ))}
      {ids.some((id) => !channels.some((c) => c.id === id)) && (
        <button
          type="button"
          onClick={() => change(ids.filter((id) => channels.some((c) => c.id === id)))}
        >
          移除已删除的渠道
        </button>
      )}
    </div>
  )
}
export function Destinations({
  options,
  topic,
  mode,
  ids,
  change
}: {
  options: PushOptions
  topic: Topic
  mode: string
  ids: string[]
  change: (mode: 'local' | 'routes' | 'custom', ids: string[]) => void
}) {
  return (
    <div className="push-dest">
      <label>
        发送方式
        <select
          value={mode}
          onChange={(e) => change(e.target.value as 'local' | 'routes' | 'custom', ids)}
        >
          <option value="local">{topic === 'timeout' ? '仅应用内' : '仅保存到本地'}</option>
          <option value="routes">按分发规则</option>
          <option value="custom">指定渠道（可多选）</option>
        </select>
      </label>
      {mode === 'custom' && (
        <Choices channels={options.channels} ids={ids} change={(a) => change('custom', a)} />
      )}
      {mode === 'routes' && (
        <small>
          {hasRoute(options, topic)
            ? '可能发送至 ' +
              options.channels
                .filter(
                  (c) =>
                    c.enabled &&
                    options.rules.some(
                      (r) => r.enabled && r.topic === topic && r.targets.includes(c.id)
                    )
                )
                .map((c) => c.name)
                .join('、') +
              '。未命中时仅保存在本机。'
            : '请先在推送管理中添加并启用对应分发规则。'}
        </small>
      )}
    </div>
  )
}
export function destinationName(options: PushOptions | undefined, mode: string, ids?: string[]) {
  if (mode === 'routes') return '分发规则匹配的渠道'
  if (mode === 'custom')
    return (
      options?.channels
        .filter((c) => ids?.includes(c.id))
        .map((c) => c.name)
        .join('、') || '指定渠道'
    )
  return mode === 'desktop' ? '本机桌面' : '原企微机器人'
}
function ChannelEditor({ value, run, close }: { value: Channel; run: Execute; close: () => void }) {
  const [c, set] = useState(value)
  function field(
    label: string,
    key: 'name' | 'url' | 'token' | 'header' | 'host' | 'user' | 'password' | 'from' | 'to',
    ph = '',
    secret = false
  ) {
    return (
      <label>
        {label}
        <input
          autoComplete="off"
          type={secret ? 'password' : 'text'}
          value={c[key] || ''}
          placeholder={secret && c.id ? '留空保留原值' : ph}
          onChange={(e) => set({ ...c, [key]: e.target.value })}
        />
      </label>
    )
  }
  return (
    <div className="d-box pc-edit">
      <h3>{c.id ? '编辑渠道' : '新增渠道'}</h3>
      <div className="d-line">
        {kinds.map((k) => (
          <Button
            variant={c.kind === k ? 'default' : 'outline'}
            key={k}
            disabled={!!c.id || k === 'desktop'}
            onClick={() => set(blank(k))}
          >
            {channelTypes[k]}
          </Button>
        ))}
      </div>
      {field('渠道名称', 'name', '例如 售后主管群')}
      {(c.kind === 'wecom' || c.kind === 'webhook') &&
        field('Webhook 地址', 'url', 'https://', true)}
      {c.kind === 'webhook' && (
        <>
          <div className="pc-fields">
            {field('请求头（选填）', 'header', 'Authorization 或 X-Token')}
            {field('请求头值', 'token', '例如 Bearer …', true)}
          </div>
          <small>
            POST JSON · HTTPS 或本机回环 HTTP。清空请求头名称即移除该请求头。请求体包含
            id、event、title、content、level、timestamp，content 使用消息模板。
          </small>
        </>
      )}
      {c.kind === 'mail' && (
        <>
          <div className="pc-fields">
            {field('SMTP 服务器', 'host', 'smtp.example.com')}
            <label>
              端口
              <input
                type="number"
                value={c.port || ''}
                onChange={(e) => set({ ...c, port: +e.target.value })}
              />
            </label>
            <label>
              连接方式
              <select
                value={c.secure ? 'tls' : 'start'}
                onChange={(e) =>
                  set({
                    ...c,
                    secure: e.target.value === 'tls',
                    port: e.target.value === 'tls' ? 465 : 587
                  })
                }
              >
                <option value="tls">TLS</option>
                <option value="start">STARTTLS</option>
              </select>
            </label>
            {field('登录账号', 'user', '邮箱账号')}
            {field('邮箱授权码', 'password', 'SMTP 授权码', true)}
            {field('发件邮箱', 'from', 'sender@example.com')}
          </div>
          {field('收件邮箱', 'to', '多个地址用逗号分隔，同一邮件中收件人互相可见')}
        </>
      )}
      {c.kind === 'desktop' && (
        <small>使用本机系统通知。桌面仅显示前 300 字，实际显示长度由操作系统决定。</small>
      )}
      <div className="d-line">
        <label>
          <input
            type="checkbox"
            checked={c.enabled}
            onChange={(e) => set({ ...c, enabled: e.target.checked })}
          />
          启用渠道
        </label>
        <label>
          <input
            type="checkbox"
            checked={c.mask}
            onChange={(e) => set({ ...c, mask: e.target.checked })}
          />
          遮盖常见手机号和身份证号
        </label>
      </div>
      <div className="d-line">
        <Button
          onClick={async () => {
            if (
              c.id &&
              c.enabled &&
              !confirm('保存后，已关联任务将使用修改后的渠道。确认接收范围正确？')
            )
              return
            if (await run({ action: 'channel', channel: c })) close()
          }}
        >
          保存渠道
        </Button>
        <Button variant="ghost" onClick={close}>
          取消
        </Button>
      </div>
    </div>
  )
}
function Channels({ s, run }: { s: PushState; run: Execute }) {
  const [edit, set] = useState<Channel>()
  if (edit) return <ChannelEditor value={edit} run={run} close={() => set(undefined)} />
  return (
    <>
      <div className="d-line">
        <Button onClick={() => set(blank('wecom'))}>＋ 新增渠道</Button>
        <small>可添加多个企微机器人、Webhook 和邮箱。桌面通知已内置。</small>
      </div>
      {s.channels.map((c) => {
        const last = s.logs.find((l) => l.name === c.name)
        return (
          <div className="biz-card" key={c.id}>
            <div>
              <h3>
                {c.name} <span data-live={c.enabled}>{c.enabled ? '已启用' : '已停用'}</span>
              </h3>
              <p>
                {channelTypes[c.kind]} · {s.rules.filter((r) => r.targets.includes(c.id)).length}{' '}
                条规则 {c.mask ? ' · 已开脱敏' : ''}
              </p>
              <small>
                {c.endpoint || c.to || '当前设备'}
                {last ? ' · ' + last.status + ' ' + new Date(last.at).toLocaleString() : ''}
              </small>
            </div>
            <div className="d-line">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (
                    confirm(
                      '现在向「' + c.name + '」发送固定测试消息？测试会绕过免打扰和停用开关。'
                    )
                  )
                    void run({ action: 'test', id: c.id })
                }}
              >
                测试
              </Button>
              <Button variant="ghost" size="sm" onClick={() => set(c)}>
                编辑
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (c.enabled || confirm('启用后，已关联的任务可以向此渠道推送。确认启用？'))
                    void run({ action: 'toggle', id: c.id })
                }}
              >
                {c.enabled ? '停用' : '启用'}
              </Button>
              {c.id !== 'desktop' && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (
                      confirm(
                        '删除「' + c.name + '」并取消相关规则绑定？直接指定该渠道的任务需重新选择。'
                      )
                    )
                      void run({ action: 'delete', id: c.id })
                  }}
                >
                  删除
                </Button>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
}
function Rules({ s, run }: { s: PushState; run: Execute }) {
  const [r, set] = useState<Route>(),
    [q, quiet] = useState({ quiet: s.quiet, start: s.start, end: s.end, urgent: s.urgent })
  if (r)
    return (
      <div className="d-box">
        <h3>分发条件</h3>
        <div className="d-line">
          <label>
            业务事件
            <select
              value={r.topic}
              onChange={(e) => set({ ...r, topic: e.target.value as Topic, level: 0, group: '' })}
            >
              {events.map((t) => (
                <option key={t} value={t}>
                  {topics[t]}
                </option>
              ))}
            </select>
          </label>
          {!['daily', 'morning'].includes(r.topic) && (
            <label>
              触发条件
              <select value={r.level} onChange={(e) => set({ ...r, level: +e.target.value })}>
                {(r.topic === 'complaint' ? [0, 3] : [0, 1, 2, 3]).map((l) => (
                  <option key={l} value={l}>
                    {levelLabel(r.topic, l)}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {r.topic === 'timeout' && (
          <label>
            来源群名
            <input
              placeholder="留空匹配所有群聊，填写时按完整群名匹配"
              value={r.group || ''}
              onChange={(e) => set({ ...r, group: e.target.value })}
            />
          </label>
        )}
        <h3>推送到</h3>
        <Choices
          channels={s.channels}
          ids={r.targets}
          change={(targets) => set({ ...r, targets })}
        />
        <label>
          <input
            type="checkbox"
            checked={r.enabled}
            onChange={(e) => set({ ...r, enabled: e.target.checked })}
          />
          启用此规则
        </label>
        <div className="d-line">
          <Button
            onClick={async () => {
              if (
                r.enabled &&
                !confirm('确认允许将匹配的业务消息推送到所选渠道？内容可能包含聊天摘要。')
              )
                return
              if (await run({ action: 'rule', rule: r })) set(undefined)
            }}
          >
            保存规则
          </Button>
          <Button variant="ghost" onClick={() => set(undefined)}>
            取消
          </Button>
        </div>
      </div>
    )
  return (
    <>
      <div className="d-line">
        <Button
          onClick={() => set({ id: '', topic: 'monitor', level: 0, enabled: true, targets: [] })}
        >
          ＋ 新增规则
        </Button>
      </div>
      <small>
        重要消息按规则分发。超时监控和 AI
        总结需在各自设置中选择「按分发规则」。同一事件命中多个规则时，同一渠道只推送一次。
      </small>
      {s.rules.map((rule) => (
        <div key={rule.id} className="biz-card">
          <div>
            <h3>
              {topics[rule.topic]} · {levelLabel(rule.topic, rule.level)}
              {rule.group ? ' · ' + rule.group : ''}{' '}
              <span data-live={rule.enabled}>{rule.enabled ? '已启用' : '已停用'}</span>
            </h3>
            <p>
              {s.channels
                .filter((c) => rule.targets.includes(c.id))
                .map((c) => c.name + (c.enabled ? '' : '（停用）'))
                .join('、')}
            </p>
          </div>
          <div className="d-line">
            <Button variant="outline" onClick={() => set(rule)}>
              编辑
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                if (confirm('确认删除分发规则？')) void run({ action: 'removeRule', id: rule.id })
              }}
            >
              删除
            </Button>
          </div>
        </div>
      ))}
      {!s.rules.length && <p>暂无分发规则。可以先添加一条重要消息通知规则。</p>}
      <div className="d-box">
        <h3>免打扰</h3>
        <div className="d-line">
          <label>
            <input
              type="checkbox"
              checked={q.quiet}
              onChange={(e) => quiet({ ...q, quiet: e.target.checked })}
            />
            启用
          </label>
          <input
            aria-label="免打扰开始"
            type="time"
            value={q.start}
            onChange={(e) => quiet({ ...q, start: e.target.value })}
          />{' '}
          至{' '}
          <input
            aria-label="免打扰结束"
            type="time"
            value={q.end}
            onChange={(e) => quiet({ ...q, end: e.target.value })}
          />
          <label>
            <input
              type="checkbox"
              checked={q.urgent}
              onChange={(e) => quiet({ ...q, urgent: e.target.checked })}
            />
            紧急及严重投诉仍推送
          </label>
        </div>
        <small>应用于所有业务渠道，按本机时间跳过发送，不在时段结束后补发。</small>
        <div>
          <Button variant="outline" onClick={() => void run({ action: 'quiet', ...q })}>
            保存免打扰
          </Button>
        </div>
      </div>
    </>
  )
}
function Templates({ s, run }: { s: PushState; run: Execute }) {
  const [t, topic] = useState<Topic>('timeout'),
    [values, update] = useState(s.templates)
  const set = (text: string) => update({ ...values, [t]: text })
  const example = {
    topic: t,
    title: topics[t],
    body:
      t === 'timeout'
        ? '示例服务群 · 已等待 16 分钟\n请问进度如何？'
        : '这是一条用于预览的示例内容。',
    level: t === 'complaint' ? 3 : t === 'timeout' || t === 'monitor' ? 2 : 0,
    key: '',
    group: '示例服务群',
    sender: '李女士',
    minutes: 16,
    message: '请问进度如何？',
    time: '09:10'
  }
  return (
    <div className="d-box">
      <div className="d-line">
        {events.map((x) => (
          <Button key={x} variant={x === t ? 'default' : 'ghost'} onClick={() => topic(x)}>
            {topics[x]}
          </Button>
        ))}
      </div>
      <small>点击变量追加到模板末尾。模板会应用于该业务的全部渠道。</small>
      <div className="d-line">
        {[
          '标题',
          '内容',
          '类型',
          ...(['monitor', 'timeout'].includes(t) ? ['等级'] : []),
          ...(t === 'timeout' ? ['群聊名称', '发送人', '等待分钟', '消息正文', '发送时间'] : [])
        ].map((v) => (
          <Button
            variant="outline"
            size="sm"
            key={v}
            onClick={() => set(values[t] + '{{' + v + '}}')}
          >
            {v}
          </Button>
        ))}
      </div>
      <textarea
        rows={6}
        aria-label="推送模板"
        value={values[t]}
        maxLength={3000}
        onChange={(e) => set(e.target.value)}
      />
      <small>示例预览</small>
      <pre>{renderPush(values[t], example)}</pre>
      <div className="d-line">
        <Button onClick={() => void run({ action: 'templates', templates: values })}>
          保存全部模板
        </Button>
        <Button variant="ghost" onClick={() => set(defaultTemplates[t])}>
          恢复当前默认模板
        </Button>
      </div>
    </div>
  )
}
export function PushPage({ ready }: { ready: boolean }) {
  const [s, set] = useState<PushState>(),
    [tab, go] = useState(0),
    [busy, wait] = useState(false),
    [msg, note] = useState(''),
    [failed, filter] = useState(false)
  const load: Run = async (req) => {
    wait(true)
    note('')
    try {
      const reply = await window.api.pushCenter(req)
      if (reply.state) set(reply.state)
      note(reply.error || reply.message || '')
      return !!reply.state && !reply.error
    } catch {
      note('暂时无法读取推送管理，请重新连接账号')
      return false
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    set(undefined)
    if (ready) void load({ action: 'load' })
  }, [ready])
  const run: Execute = async (req) =>
    s ? load({ ...req, revision: s.revision, account: s.account }) : false
  return (
    <div className="biz-scroll desk pc">
      <section className="biz-content">
        <header className="biz-title">
          <div>
            <h2>推送管理</h2>
            <p>渠道按当前账号加密保存。推送记录不保存业务正文。</p>
          </div>
          {ready && (
            <Button variant="outline" disabled={busy} onClick={() => void load({ action: 'load' })}>
              刷新
            </Button>
          )}
        </header>
        <div className="biz-bar">
          {['推送渠道', '分发规则', '消息模板', '推送记录'].map((label, i) => (
            <Button
              key={i}
              disabled={busy}
              variant={i === tab ? 'default' : 'ghost'}
              onClick={() => {
                go(i)
                note('')
                if (i === 3 && ready) void load({ action: 'load' })
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        {(!ready || busy || msg) && (
          <div className="d-note" role="status">
            {!ready ? '请先连接微信账号' : busy ? '处理中…' : msg}
          </div>
        )}
        {s && ready && (
          <fieldset disabled={busy}>
            {tab === 0 ? (
              <Channels s={s} run={run} />
            ) : tab === 1 ? (
              <Rules s={s} run={run} />
            ) : tab === 2 ? (
              <Templates s={s} run={run} />
            ) : (
              <>
                <div className="d-line">
                  <label>
                    <input
                      type="checkbox"
                      checked={failed}
                      onChange={(e) => filter(e.target.checked)}
                    />
                    只看未发送或失败
                  </label>
                  <small>最近 250 条 · 对部分临时失败最多重试两次</small>
                </div>
                <div className="d-table">
                  <table>
                    <thead>
                      <tr>
                        {['时间', '事件', '渠道', '结果', '尝试次数'].map((h) => (
                          <th key={h}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.logs
                        .filter((l) => !failed || !l.ok)
                        .map((l, i) => (
                          <tr key={i}>
                            <td>{new Date(l.at).toLocaleString()}</td>
                            <td>{l.event}</td>
                            <td>{l.name}</td>
                            <td data-ok={l.ok}>{l.status}</td>
                            <td>{l.attempts}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                  {!s.logs.some((l) => !failed || !l.ok) && <p>暂无匹配的推送记录</p>}
                </div>
              </>
            )}
          </fieldset>
        )}
      </section>
    </div>
  )
}
