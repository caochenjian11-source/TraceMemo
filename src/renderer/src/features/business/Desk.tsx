import { Destinations, destinationName } from './PushPage'
import React, { useState } from 'react'
import { Button } from '../../components/ui'
import {
  checkTeam,
  checkPolicy,
  levelNames,
  localDay,
  splitIds,
  type DeskRequest,
  type DeskResult,
  type DeskState,
  type Employee,
  type Round,
  type Report,
  type Range
} from '../../../../shared/service-desk'
import './desk.scss'
type Page = 'team' | 'timeout' | 'service-stats'
const names = { team: '员工管理', timeout: '超时未回复', 'service-stats': '服务数据' }
const duration = (n: number) =>
  n < 60 ? n + ' 秒' : Math.floor(n / 60) + ' 分 ' + (n % 60) + ' 秒'
const time = (s: number) =>
  s ? new Date(s * 1000).toLocaleString('zh-CN', { hour12: false }) : '尚未检查'
type Send = (r: DeskRequest) => Promise<DeskResult>
type Jump = (group: string, time: number, target: string) => void
type Props = { st: DeskState; send: Send; note: (s: string) => void; jump: Jump }
const base = (s: DeskState) => ({ account: s.account, revision: s.revision })
const blank = (): Employee => ({
  id: crypto.randomUUID(),
  name: '',
  department: '',
  accounts: [],
  active: true
})
const staff = (st: DeskState, id?: string) =>
  id === '@self' ? '当前账号' : st.team.find((e) => e.id === id)?.name || '—'
const group = (st: DeskState, id: string) => st.groups.find((g) => g.id === id)?.name || id
function search(key: string, ...texts: string[]) {
  return texts.join(' ').toLowerCase().includes(key.trim().toLowerCase())
}
export function Desk({ page, jump }: { page: Page; jump: Jump }) {
  const [state, set] = useState<DeskState>(),
    [busy, wait] = useState(false),
    [text, note] = useState('')
  const send: Send = async (req) => {
    wait(true)
    note('')
    try {
      const res = await window.api.serviceDesk(req)
      if (res.state) set(res.state)
      note(res.error || res.message || '')
      return res
    } catch {
      note('操作失败，请检查连接后重试')
      return { error: '失败' }
    } finally {
      wait(false)
    }
  }
  React.useEffect(() => {
    void send({ action: 'load' })
  }, [])
  React.useEffect(() => {
    if (page !== 'timeout' || !state?.policy.enabled || busy) return
    const id = setInterval(() => {
      void window.api
        .serviceDesk({ action: 'load' })
        .then((r) => {
          const next = r.state
          if (next)
            set((old) =>
              old?.account === next.account &&
              old.revision === next.revision &&
              next.checked >= old.checked
                ? next
                : old
            )
        })
        .catch(() => note('请重新连接'))
    }, 30000)
    return () => clearInterval(id)
  }, [page, state?.revision, busy])
  const props = state ? { st: state, send, note, jump } : null
  return (
    <div className="biz-scroll desk">
      <section className="biz-content">
        <header className="biz-title">
          <div>
            <h2>{names[page]}</h2>
            <p>
              {page === 'team'
                ? '按微信账号识别员工，同一人可绑定多个账号。名单保存在本机 SQLite，员工资料加密保存。'
                : page === 'timeout'
                  ? '群内连续追问从第一条开始计时。任一员工发言即结束本轮，不代表问题已解决。'
                  : '按当前员工名单和工作时间回算。只统计所选区间内的消息，未回复记录归属群聊。'}
            </p>
          </div>
          {busy && <span>处理中…</span>}
          {!state && !busy && (
            <Button onClick={() => void send({ action: 'load' })}>重新连接</Button>
          )}
        </header>
        {text && (
          <div className="d-note" role="status">
            {text}
          </div>
        )}
        {props && (
          <fieldset disabled={busy}>
            {page === 'team' ? (
              <Team {...props} />
            ) : page === 'timeout' ? (
              <Timeout {...props} />
            ) : (
              <Stats {...props} />
            )}
          </fieldset>
        )}
      </section>
    </div>
  )
}
function Team({ st, send, note }: Props) {
  const [edit, setEdit] = useState<Employee>(),
    [ids, setIds] = useState(''),
    [filter, find] = useState(''),
    [dept, setDept] = useState('')
  const [room, setRoom] = useState(''),
    [members, list] = useState<{ id: string; name: string }[]>([]),
    [query, q] = useState('')
  React.useEffect(() => {
    let ok = true
    list([])
    if (room)
      void window.api
        .getGroupSnapshot(room)
        .then((r) => {
          if (!ok) return
          list(
            (r?.members || []).map((m) => ({
              id: m.wxid,
              name: m.groupNickname || m.remark || m.wechatNickname || m.nickname || m.wxid
            }))
          )
          if (!r?.members.length) note('未读取到群成员，请手动填写微信账号')
        })
        .catch(() => {
          if (ok) note('未读取到群成员')
        })
    return () => {
      ok = false
    }
  }, [room])
  function open(e: Employee) {
    setEdit(e)
    setIds(e.accounts.join(' '))
    q('')
    note('')
  }
  async function save(team: Employee[]) {
    try {
      checkTeam(team)
    } catch (e) {
      note((e as Error).message)
      return
    }
    const r = await send({ ...base(st), action: 'team', team })
    if (r.state) {
      setEdit(undefined)
      note('员工名单已保存')
    }
  }
  async function add() {
    if (!edit) return
    const e = {
      ...edit,
      name: edit.name.trim(),
      department: edit.department.trim(),
      accounts: splitIds(ids)
    }
    await save(
      st.team.some((x) => x.id === e.id)
        ? st.team.map((x) => (x.id === e.id ? e : x))
        : [...st.team, e]
    )
  }
  async function load() {
    const r = await send({ ...base(st), action: 'import' })
    if (
      r.employees &&
      confirm('将新增 ' + r.employees.length + ' 名员工，现有名单保留。确认导入？')
    )
      await save([...st.team, ...r.employees])
  }
  const rows = st.team.filter(
    (e) => (!dept || e.department === dept) && search(filter, e.name, e.department, ...e.accounts)
  )
  return (
    <>
      <div className="d-line">
        <Button onClick={() => open(blank())}>＋ 新增员工</Button>
        <Button variant="outline" onClick={() => void load()}>
          导入 Excel
        </Button>
        {(['template', 'exportTeam', 'folder'] as const).map((action, i) => (
          <Button
            key={action}
            variant="ghost"
            onClick={() => {
              if (
                action !== 'exportTeam' ||
                confirm('导出文件包含未加密的姓名和微信账号，请妥善保管。')
              )
                void send({ ...base(st), action })
            }}
          >
            {['下载模板', '导出名单', '打开数据目录'][i]}
          </Button>
        ))}
      </div>
      {edit && (
        <div className="d-box">
          <h3>{st.team.some((x) => x.id === edit.id) ? '编辑员工' : '新增员工'}</h3>
          <div className="d-line">
            <input
              aria-label="姓名"
              placeholder="员工姓名"
              value={edit.name}
              onChange={(e) => setEdit({ ...edit, name: e.target.value })}
            />
            <input
              aria-label="部门"
              placeholder="所属部门"
              value={edit.department}
              onChange={(e) => setEdit({ ...edit, department: e.target.value })}
            />
            <label>
              <input
                type="checkbox"
                checked={edit.active}
                onChange={(e) => setEdit({ ...edit, active: e.target.checked })}
              />{' '}
              在职
            </label>
          </div>
          <input
            aria-label="微信账号"
            placeholder="微信账号标识，多个用空格隔开。建议从群成员选择"
            value={ids}
            onChange={(e) => setIds(e.target.value)}
          />
          <div className="d-line">
            <select aria-label="从群聊选择" value={room} onChange={(e) => setRoom(e.target.value)}>
              <option value="">从群聊选择成员</option>
              {st.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
            {room && (
              <input placeholder="筛选成员" value={query} onChange={(e) => q(e.target.value)} />
            )}
            {st.self && (
              <Button
                variant="outline"
                onClick={() => setIds([...new Set([...splitIds(ids), st.self])].join(' '))}
              >
                绑定当前账号
              </Button>
            )}
          </div>
          {room && (
            <div className="d-list">
              {members
                .filter((m) => search(query, m.name, m.id))
                .map((m) => (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={splitIds(ids).includes(m.id)}
                      onChange={(e) => {
                        const a = splitIds(ids)
                        setIds(
                          (e.target.checked ? [...a, m.id] : a.filter((x) => x !== m.id)).join(' ')
                        )
                        if (!edit.name && e.target.checked) setEdit({ ...edit, name: m.name })
                      }}
                    />
                    {m.name} · {m.id}
                  </label>
                ))}
            </div>
          )}
          <div className="d-line">
            <Button onClick={() => void add()}>保存员工</Button>
            <Button variant="ghost" onClick={() => setEdit(undefined)}>
              取消
            </Button>
          </div>
        </div>
      )}
      <div className="d-line">
        <input
          placeholder="搜索姓名、部门或账号"
          value={filter}
          onChange={(e) => find(e.target.value)}
        />
        <select value={dept} onChange={(e) => setDept(e.target.value)}>
          <option value="">所有部门</option>
          {Array.from(new Set(st.team.map((e) => e.department).filter(Boolean))).map((d) => (
            <option key={d}>{d}</option>
          ))}
        </select>
        <small>
          {rows.length} 人 · 在职 {rows.filter((e) => e.active).length} 人
        </small>
      </div>
      <div className="d-table">
        <table>
          <thead>
            <tr>
              {['姓名', '部门', '微信账号', '状态', '操作'].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <td>{e.name}</td>
                <td>{e.department || '—'}</td>
                <td>{e.accounts.join('、')}</td>
                <td>{e.active ? '在职' : '离职'}</td>
                <td>
                  <button onClick={() => open(e)}>编辑</button>
                  <button
                    onClick={() => {
                      if (confirm('删除该绑定会改变历史统计，建议保留离职记录。仍要删除？'))
                        void save(st.team.filter((x) => x.id !== e.id))
                    }}
                  >
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>暂无匹配员工，可手动新增或下载模板批量导入。</p>}
      </div>
      <small>
        当前微信账号始终计为员工。离职账号保留内部身份，防止历史发言被算作客户消息。导入仅追加，重号会阻止整批保存。
      </small>
    </>
  )
}
function Rooms({
  st,
  ids,
  change
}: {
  st: DeskState
  ids: string[]
  change: (a: string[]) => void
}) {
  const [key, set] = useState('')
  const groups = st.groups.filter((g) => search(key, g.name))
  return (
    <div className="d-box">
      <div className="d-line">
        <b>群聊范围 · {ids.length}</b>
        <input placeholder="搜索群聊" value={key} onChange={(e) => set(e.target.value)} />
        <Button
          variant="ghost"
          onClick={() => change([...new Set([...ids, ...groups.map((g) => g.id)])])}
        >
          全选搜索结果
        </Button>
        <Button variant="ghost" onClick={() => change([])}>
          清空
        </Button>
      </div>
      <div className="d-list">
        {groups.map((g) => (
          <label key={g.id}>
            <input
              type="checkbox"
              checked={ids.includes(g.id)}
              onChange={(e) =>
                change(e.target.checked ? [...ids, g.id] : ids.filter((x) => x !== g.id))
              }
            />
            {g.name}
          </label>
        ))}
        {!groups.length && <small>未找到群聊</small>}
      </div>
    </div>
  )
}

function Timeout({ st, send, note, jump }: Props) {
  const [p, set] = useState(st.policy),
    [show, toggle] = useState(!p.enabled),
    [holidays, dates] = useState(p.holidays.join(' ')),
    [skip, words] = useState(p.skip.join('，'))
  async function save() {
    const policy = {
      ...p,
      holidays: splitIds(holidays),
      skip: skip
        .split(/[，,\n、]+/)
        .map((x) => x.trim())
        .filter(Boolean)
    }
    try {
      checkPolicy(policy)
    } catch (e) {
      note((e as Error).message)
      return
    }
    if (
      p.enabled &&
      !st.team.length &&
      !confirm('尚未录入员工，只有当前账号会被识别为员工。仍要开始？')
    )
      return
    if (p.enabled && p.ai) {
      if (!st.ai?.ready) {
        note('请先在「AI 配置」设置默认模型')
        return
      }
      if (
        !confirm(
          '允许在首次超时前，将所选群的候选消息正文交给 AI 配置中的默认模型判断？当前模型为 ' +
            st.ai.model +
            '。消息文字可能包含个人信息，使用外部模型时会发送给模型供应商。'
        )
      )
        return
    }
    if (
      p.pushMode &&
      p.pushMode !== 'local' &&
      p.enabled &&
      !confirm(
        '超时提醒将发送群名、发送人和消息摘要至' +
          destinationName(st.push, p.pushMode, p.targets) +
          '，确认保存？'
      )
    )
      return
    if (
      !p.pushMode &&
      p.wecom &&
      p.enabled &&
      !confirm('超时后将把群名、发送人和消息摘要发到已配置的企微群，确认开启？')
    )
      return
    const r = await send({ ...base(st), action: 'policy', policy })
    if (r.state) {
      note('监控设置已保存')
      toggle(false)
    }
  }
  return (
    <>
      <div className="biz-card">
        <div>
          <h3>
            {st.policy.enabled ? '监控运行中' : '监控未开启'} · {st.policy.groups.length} 个群
          </h3>
          <p>
            {st.policy.ai && (
              <span>AI 筛选 · {st.ai?.ready ? st.ai.model : '模型不可用，按规则保留'} · </span>
            )}
            {st.policy.enabled
              ? '上次完整检查 ' + time(st.checked)
              : '从启用后的新消息开始，需保持应用运行并连接账号。'}
          </p>
        </div>
        <div className="d-line">
          {st.policy.enabled && (
            <Button variant="outline" onClick={() => void send({ ...base(st), action: 'scan' })}>
              立即检查
            </Button>
          )}
          <Button onClick={() => toggle(!show)}>{show ? '收起设置' : '监控设置'}</Button>
        </div>
      </div>
      {st.notice && <small>{st.notice}</small>}
      {show && (
        <>
          <div className="d-box">
            <label>
              <input
                type="checkbox"
                checked={p.enabled}
                onChange={(e) => set({ ...p, enabled: e.target.checked })}
              />{' '}
              启用超时监控
            </label>
            <div className="d-line">
              {p.levels.map((v, i) => (
                <label key={i}>
                  {levelNames[i + 1]}{' '}
                  <input
                    type="number"
                    min="1"
                    max="10080"
                    value={v || ''}
                    onChange={(e) =>
                      set({ ...p, levels: p.levels.map((n, j) => (i === j ? +e.target.value : n)) })
                    }
                  />{' '}
                  分钟
                </label>
              ))}
            </div>
            <div className="d-line">
              {[1, 2, 3, 4, 5, 6, 0].map((i) => (
                <label key={i}>
                  <input
                    type="checkbox"
                    checked={p.weekdays.includes(i)}
                    onChange={(e) =>
                      set({
                        ...p,
                        weekdays: e.target.checked
                          ? [...p.weekdays, i]
                          : p.weekdays.filter((n) => n !== i)
                      })
                    }
                  />{' '}
                  周{'日一二三四五六'[i]}
                </label>
              ))}
            </div>
            <div className="d-line">
              工作时间{' '}
              {(['start', 'end'] as const).map((k) => (
                <input
                  aria-label={k === 'start' ? '上班' : '下班'}
                  type="time"
                  key={k}
                  value={p[k]}
                  onChange={(e) => set({ ...p, [k]: e.target.value })}
                />
              ))}
              <label>
                <input
                  type="checkbox"
                  checked={!!(p.pause || p.resume)}
                  onChange={(e) =>
                    set({
                      ...p,
                      pause: e.target.checked ? '12:00' : '',
                      resume: e.target.checked ? '13:00' : ''
                    })
                  }
                />{' '}
                午休
              </label>
              {(p.pause || p.resume) &&
                (['pause', 'resume'] as const).map((k) => (
                  <input
                    aria-label={k === 'pause' ? '午休开始' : '午休结束'}
                    type="time"
                    key={k}
                    value={p[k]}
                    onChange={(e) => set({ ...p, [k]: e.target.value })}
                  />
                ))}
            </div>
            <label>
              休假日期
              <input
                placeholder="YYYY-MM-DD，多个用空格隔开"
                value={holidays}
                onChange={(e) => dates(e.target.value)}
              />
            </label>
            <label>
              无需回复的短语
              <input
                value={skip}
                onChange={(e) => words(e.target.value)}
                placeholder="整条匹配，逗号分隔"
              />
            </label>
            <div className="d-box">
              <label>
                <input
                  type="checkbox"
                  checked={!!p.ai}
                  onChange={(e) => set({ ...p, ai: e.target.checked })}
                />{' '}
                AI 判断是否需要回复
              </label>
              <small>
                首次超时提醒前，排除明确无需回复的寒暄、致谢、确认、闲聊和已解决消息。疑问、催办、投诉、非文字消息和不确定的情况保留提醒。
              </small>
              {p.ai && (
                <>
                  <div className="d-line">
                    <label>
                      判断角色
                      <select
                        value={p.aiRole || ''}
                        onChange={(e) => set({ ...p, aiRole: e.target.value })}
                      >
                        <option value="">
                          跟随 AI 配置 · {st.ai?.defaultName || '内置判断规则'}
                        </option>
                        {p.aiRole && !st.ai?.roles.some((r) => r.id === p.aiRole) && (
                          <option value={p.aiRole}>原角色已删除，请重新选择</option>
                        )}
                        {st.ai?.roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <small>
                      {st.ai?.ready ? '默认模型 · ' + st.ai.model : '请先在「AI 配置」设置默认模型'}
                    </small>
                  </div>
                  <small>
                    仅提交候选消息文字，不附带群名、账号或其他聊天记录。文字本身可能含个人信息。模型超时或异常时照常提醒。
                  </small>
                </>
              )}
            </div>
            {st.push ? (
              <Destinations
                options={st.push}
                topic="timeout"
                mode={p.pushMode || (p.desktop || p.wecom ? 'custom' : 'local')}
                ids={
                  p.targets ?? [...(p.desktop ? ['desktop'] : []), ...(p.wecom ? ['legacy'] : [])]
                }
                change={(pushMode, targets) =>
                  set({ ...p, pushMode, targets, desktop: false, wecom: false })
                }
              />
            ) : (
              <div className="d-line">
                <label>
                  <input
                    type="checkbox"
                    checked={p.desktop}
                    onChange={(e) => set({ ...p, desktop: e.target.checked })}
                  />{' '}
                  桌面提醒
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={p.wecom}
                    disabled={!st.wecom && !p.wecom}
                    onChange={(e) => set({ ...p, wecom: e.target.checked })}
                  />{' '}
                  企业微信
                </label>
                <small>
                  {st.wecom ? '按等级推送消息摘要' : '请先在「推送管理」中开启超时通知'}
                </small>
              </div>
            )}
            <small>
              每 30
              秒检查一次，非工作时间暂停计时和推送。每轮每级最多提醒一次，错过多个等级仅提醒最高级。停用将清空当前队列。
            </small>
          </div>
          <Rooms st={st} ids={p.groups} change={(groups) => set({ ...p, groups })} />
          <div>
            <Button onClick={() => void save()}>保存监控设置</Button>
          </div>
        </>
      )}
      <h3>
        已超时 {st.pending.filter((r) => r.level).length} · 待回复 {st.pending.length}
      </h3>
      <Rounds rows={st.pending} st={st} jump={jump} />
      {!!st.excluded?.length && (
        <details className="d-box">
          <summary>AI 已过滤 · 最近 {st.excluded.length} 条</summary>
          <small>仅记录过滤原因和原文位置。后续追问独立计时，历史统计沿用已过滤结果。</small>
          <div className="d-table">
            <table>
              <tbody>
                {st.excluded.map((x) => (
                  <tr key={x.group + x.target}>
                    <td>{group(st, x.group)}</td>
                    <td>{time(x.time)}</td>
                    <td>{x.reason}</td>
                    <td>
                      <button onClick={() => jump(x.group, x.time, x.target)}>定位原文</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  )
}
function Rounds({ rows, st, jump }: { rows: Round[]; st: DeskState; jump: Jump }) {
  const [limit, more] = useState(50)
  return (
    <div className="d-table">
      <table>
        <thead>
          <tr>
            {['群聊 / 时间', '待回复消息', '工作时长', '首次响应', '原文'].map((t) => (
              <th key={t}>{t}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <tr key={r.group + r.target}>
              <td>
                {group(st, r.group)}
                <small>{time(r.time)}</small>
              </td>
              <td>
                <b>{r.sender}</b>
                <div className="d-excerpt">{r.text}</div>
              </td>
              <td>
                {duration(r.seconds)}
                <small data-level={r.level}>
                  {r.level ? levelNames[r.level] + '超时' : '未超时'}
                </small>
              </td>
              <td>
                {r.answered ? (
                  <>
                    <button onClick={() => jump(r.group, r.answered!, r.replyTarget!)}>
                      {staff(st, r.staff)}
                    </button>
                    <small>{time(r.answered)}</small>
                  </>
                ) : (
                  <>
                    待回复<small>{r.delivery}</small>
                  </>
                )}
              </td>
              <td>
                <button onClick={() => jump(r.group, r.time, r.target)}>定位</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>暂无符合条件的消息</p>}
      {rows.length > limit && (
        <Button variant="ghost" onClick={() => more(limit + 50)}>
          加载更多 · 共 {rows.length} 轮
        </Button>
      )}
    </div>
  )
}
function Stats({ st, send, jump }: Props) {
  const today = localDay(new Date())
  const [r, set] = useState<Range>({ start: today, end: today, groups: st.policy.groups }),
    [report, result] = useState<Report>(),
    [person, who] = useState(''),
    [status, filter] = useState('')
  function change(x: Range) {
    set(x)
    result(undefined)
    who('')
    filter('')
  }
  async function run() {
    const res = await send({ ...base(st), action: 'stats', range: r })
    result(res.report)
    who('')
    filter('')
  }
  const rows = report?.rows || []
  const answered = rows.filter((x) => x.answered)
  const avg = (a: Round[]) =>
    a.length ? duration(Math.round(a.reduce((t, x) => t + x.seconds, 0) / a.length)) : '—'
  const by = new Map<string, number>()
  for (const t of report?.totals || []) by.set(t.id, (by.get(t.id) || 0) + t.messages)
  const filtered = rows.filter(
    (x) =>
      (!person || person === x.staff) &&
      (!status ||
        (status === 'late' ? x.level > 0 : status === 'pending' ? !x.answered : !!x.answered))
  )
  return (
    <>
      <div className="d-line">
        <input
          type="date"
          aria-label="开始日期"
          max={today}
          value={r.start}
          onChange={(e) => change({ ...r, start: e.target.value })}
        />{' '}
        至
        <input
          type="date"
          aria-label="结束日期"
          max={today}
          value={r.end}
          onChange={(e) => change({ ...r, end: e.target.value })}
        />
        <Button onClick={() => void run()}>查询统计</Button>
        {report && (
          <Button
            variant="outline"
            onClick={() => {
              if (confirm('按上方日期和群聊重新统计并导出全部明细，含未加密的消息摘要。确认保存？'))
                void send({ ...base(st), action: 'exportStats', range: r })
            }}
          >
            导出全部 Excel
          </Button>
        )}
      </div>
      <Rooms st={st} ids={r.groups} change={(groups) => change({ ...r, groups })} />
      <small>
        一次最多 31
        天。连续外部消息合并为一轮，按群内首位发言员工计算响应。计时扣除非工作时间，超时阈值{' '}
        {st.policy.levels.join(' / ')} 分钟。统计截止后才收到的回复不计入本次结果。
      </small>
      {!report ? (
        <div className="d-box">选好日期和群聊后点击「查询统计」，无需先开启监控。</div>
      ) : (
        <>
          <small>
            截至 {time(report.asOf)} · 跳过身份不明消息 {report.unknown} 条 · 沿用监控 AI 过滤{' '}
            {report.filtered || 0} 条，查询不调用模型
          </small>
          <div className="d-metrics">
            {['全部轮次', '已响应', '超时轮次', '待回复', '平均首次响应'].map((title, i) => (
              <button
                key={title}
                onClick={() => {
                  who('')
                  filter(['', 'answered', 'late', 'pending', 'answered'][i])
                }}
              >
                {title}
                <strong>
                  {
                    [
                      rows.length,
                      answered.length,
                      rows.filter((x) => x.level).length,
                      rows.length - answered.length,
                      avg(answered)
                    ][i]
                  }
                </strong>
              </button>
            ))}
          </div>
          <h3>员工发言与首次响应</h3>
          <div className="d-table">
            <table>
              <thead>
                <tr>
                  {['员工', '部门', '发言条数', '首次响应', '平均工作时长', '超时后响应'].map(
                    (t) => (
                      <th key={t}>{t}</th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {Array.from(by, ([id, count]) => {
                  const own = answered.filter((x) => x.staff === id)
                  return (
                    <tr key={id}>
                      <td>
                        <button
                          onClick={() => {
                            who(id)
                            filter('')
                          }}
                        >
                          {staff(st, id)}
                        </button>
                      </td>
                      <td>{st.team.find((e) => e.id === id)?.department || '—'}</td>
                      <td>{count}</td>
                      <td>{own.length}</td>
                      <td>{avg(own)}</td>
                      <td>{own.filter((x) => x.level).length}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!by.size && <p>所选区间没有已识别的员工发言</p>}
          </div>
          <div className="d-line">
            <h3>响应明细 · {filtered.length}</h3>
            <select aria-label="员工" value={person} onChange={(e) => who(e.target.value)}>
              <option value="">全部员工及待回复</option>
              {Array.from(by.keys(), (id) => (
                <option key={id} value={id}>
                  {staff(st, id)}
                </option>
              ))}
            </select>
            <select aria-label="响应状态" value={status} onChange={(e) => filter(e.target.value)}>
              <option value="">全部状态</option>
              <option value="late">有超时</option>
              <option value="pending">待回复</option>
              <option value="answered">已响应</option>
            </select>
          </div>
          <Rounds st={st} rows={filtered} jump={jump} />
        </>
      )}
    </>
  )
}
