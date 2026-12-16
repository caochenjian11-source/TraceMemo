import * as React from 'react'
import { Button } from '../../components/ui'
import type { AppPage } from '../../components/layout/navigation'
import { ComplaintPanel } from '../extensions/ComplaintPanel'
import { ExtensionPageHost } from '../extensions/ExtensionPageHost'
import { monitorId } from '../extensions/importantJump'
import { AIModelPage } from '../settings/pages/AIModelPage'
import type { AIRuntimeModelConfig } from '../../../../shared/ai-provider'
import type {
  InstalledExtension,
  ExtensionPageDescriptor,
  ExtensionLogEntry
} from '../../../../shared/extensions/types'
import {
  digestKinds,
  digestLabels,
  type DigestKind,
  type DigestState
} from '../../../../shared/complaint-digest'
import './business.scss'

export function MonitorPage({ page, back }: { page: 'rules' | 'inbox'; back: () => void }) {
  const [info, setInfo] = React.useState<InstalledExtension>()
  const [descriptor, setPage] = React.useState<ExtensionPageDescriptor>()
  const [notice, setNotice] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const load = React.useCallback(async () => {
    const monitor = (await window.api.listExtensions()).find((e) => e.id === monitorId)
    setInfo(monitor)
    if (!monitor) {
      setNotice('本机尚未准备监控模块。')
      return
    }
    setPage(await window.api.getExtensionPageUrl(monitorId, page))
  }, [page])
  React.useEffect(() => {
    void load().catch(() => setNotice('监控模块暂不可用，请重新加载。'))
  }, [load])
  async function change() {
    setBusy(true)
    setNotice('')
    try {
      if (!info) {
        const result = await window.api.installExtensionTemplate('smart-monitor')
        if (!result.success) throw Error(result.error?.message || '初始化失败')
      } else {
        if (!info.enabled && info.pendingPermissions.length) {
          if (
            !window.confirm(
              '开启监控需允许以下能力，消息分析仅按已选规则执行。\n' +
                info.pendingPermissions.join('、') +
                '\n是否授权并开启？'
            )
          )
            return
          const grant = await window.api.grantExtensionPermissions(
            monitorId,
            info.pendingPermissions
          )
          if (!grant.success) throw Error(grant.error?.message || '授权未完成')
        }
        const result = await window.api.setExtensionEnabled(monitorId, !info.enabled)
        if (!result.success) throw Error(result.error?.message || '切换失败')
      }
      await load()
    } catch (e) {
      setNotice(e instanceof Error ? e.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="extension-page-wrapper biz-monitor">
      <div className="biz-bar">
        <b>监控规则</b>
        <span>{info?.enabled ? '已开启' : '未开启'}</span>
        <small>{notice}</small>
        <Button size="sm" variant="outline" onClick={back}>
          重要消息
        </Button>
        <Button size="sm" disabled={busy || (!info && !notice)} onClick={() => void change()}>
          {!info ? '准备监控' : info.enabled ? '暂停监控' : '开启监控'}
        </Button>
      </div>
      {descriptor && (
        <ExtensionPageHost
          key={String(info?.enabled) + page}
          descriptor={descriptor}
          onBack={back}
          embedded
        />
      )}
    </div>
  )
}
export function ModelPage({
  back,
  onNotice,
  onChange
}: {
  back: () => void
  onNotice: (message: string) => void
  onChange: (value: AIRuntimeModelConfig) => void
}) {
  return (
    <div className="biz-model">
      <div className="biz-bar">
        <Button size="sm" variant="outline" onClick={back}>
          ← AI 角色
        </Button>
        <b>模型与识别服务</b>
      </div>
      <div className="settings-page-panel active">
        <AIModelPage onRuntimeChange={onChange} onNotice={onNotice} />
      </div>
    </div>
  )
}
function useTasks() {
  const [items, setItems] = React.useState<{ kind: DigestKind; data: DigestState }[]>([])
  const [note, setNote] = React.useState('')
  const load = React.useCallback(async () => {
    try {
      const tasks = await Promise.all(
        digestKinds.map(async (kind) => ({
          kind,
          data: await window.api.complaintDigest({ action: 'load', kind })
        }))
      )
      if (new Set(tasks.map((t) => t.data.account)).size !== 1) throw Error('账号已变更，请刷新')
      setItems(tasks)
      setNote('')
    } catch {
      setItems([])
      setNote('暂时无法读取任务，请检查账号连接。')
    }
  }, [])
  React.useEffect(() => {
    void load()
  }, [load])
  return { items, note, load }
}
function TaskList({ edit }: { edit: (kind: DigestKind) => void }) {
  const { items, note, load } = useTasks()
  return (
    <>
      <header className="biz-title">
        <div>
          <h2>定时任务</h2>
          <p>按本机时间每日执行，需保持软件运行并连接相应账号。</p>
        </div>
        <Button variant="outline" onClick={() => void load()}>
          刷新
        </Button>
      </header>
      {note || (!items.length && '正在读取…')}
      {items.map(({ kind, data }) => (
        <div className="biz-card" key={kind}>
          <div>
            <h3>
              {digestLabels[kind]}{' '}
              <span data-live={data.config.daily}>
                {data.config.daily ? '每天 ' + data.config.time : '未开启'}
              </span>
            </h3>
            <p>
              {data.config.groups.length} 个群 ·{' '}
              {data.config.period === 'today' ? '今天至执行时' : '昨天全天'} ·{' '}
              {data.roles.find((r) => r.id === data.config.role)?.name || '未选择角色'} ·{' '}
              {
                {
                  local: '本地保存',
                  desktop: '桌面提醒',
                  wecom: '原企微机器人',
                  routes: '按分发规则',
                  custom: '指定渠道'
                }[data.config.channel]
              }
            </p>
            <small>
              {data.busy
                ? '正在生成'
                : data.history.find((r) => r.scheduled)?.status || '暂无定时执行记录'}
            </small>
          </div>
          <Button variant="outline" onClick={() => edit(kind)}>
            设置任务
          </Button>
        </div>
      ))}
    </>
  )
}
export function SummaryCenter({
  schedule,
  initialGroup,
  navigate
}: {
  schedule: boolean
  initialGroup: string
  navigate: (id: AppPage) => void
}) {
  const [kind, setKind] = React.useState<DigestKind | null>(schedule ? null : 'complaint')
  return (
    <div className="biz-scroll">
      <section className="biz-content">
        {!kind ? (
          <TaskList edit={setKind} />
        ) : (
          <>
            <div className="biz-bar">
              {schedule ? (
                <Button variant="outline" size="sm" onClick={() => setKind(null)}>
                  ← 全部任务
                </Button>
              ) : (
                digestKinds.map((k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={k === kind ? 'default' : 'ghost'}
                    onClick={() => setKind(k)}
                  >
                    {digestLabels[k]}
                  </Button>
                ))
              )}
              <small />
              <Button size="sm" variant="outline" onClick={() => navigate('push')}>
                推送管理
              </Button>
            </div>
            <ComplaintPanel
              key={kind}
              kind={kind}
              initialGroup={initialGroup}
              schedule={schedule}
            />
          </>
        )}
      </section>
    </div>
  )
}
export { PushPage } from './PushPage'
export function RunCenter() {
  const { items, note, load } = useTasks()
  const [logs, setLogs] = React.useState<ExtensionLogEntry[]>([])
  const [issue, setIssue] = React.useState('')
  const fetchLogs = React.useCallback(() => {
    void window.api
      .getExtensionLogs(monitorId, 60)
      .then((rows) => {
        setLogs(rows)
        setIssue('')
      })
      .catch(() => setIssue('监控日志暂不可用'))
  }, [])
  React.useEffect(fetchLogs, [fetchLogs])
  const list = [
    ...items.flatMap(({ kind, data }) =>
      data.history.map((r) => ({
        time: r.time,
        source: digestLabels[kind],
        text: (r.scheduled ? '定时 · ' : '手动 · ') + r.status
      }))
    ),
    ...logs.map((l) => ({ time: l.at, source: '重要消息监控', text: l.message }))
  ].sort((a, b) => b.time - a.time)
  return (
    <div className="biz-scroll">
      <section className="biz-content">
        <header className="biz-title">
          <div>
            <h2>运行日志</h2>
            <p>最近的监控事件与总结执行结果</p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              void load()
              fetchLogs()
            }}
          >
            刷新
          </Button>
          <Button
            onClick={() => void window.api.revealAppLog().catch(() => setIssue('无法打开日志目录'))}
          >
            打开日志目录
          </Button>
        </header>
        {note || issue || (!list.length && '暂无运行记录')}
        {list.map((row, i) => (
          <div className="biz-log" key={i}>
            <time>{new Date(row.time).toLocaleString()}</time>
            <b>{row.source}</b>
            <span>{row.text}</span>
          </div>
        ))}
      </section>
    </div>
  )
}
