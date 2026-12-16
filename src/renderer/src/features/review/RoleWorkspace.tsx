import * as React from 'react'
import { Button } from '../../components/ui'
import {
  initialRoles,
  roleScenes,
  validateRoles,
  type RoleConfig,
  type Scene
} from '../../../../shared/ai-roles'
import './roles.css'

export function RoleWorkspace({ onModel, model }: { onModel: () => void; model: string }) {
  const [data, setData] = React.useState<RoleConfig>(initialRoles)
  const [current, select] = React.useState('')
  const [notice, setNotice] = React.useState('')
  const [dirty, setDirty] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [loaded, setLoaded] = React.useState(false)
  React.useEffect(() => {
    let live = true
    window.api
      .aiRoles()
      .then((config) => {
        if (!live) return
        setData(config)
        select(config.defaultId || config.roles[0]?.id || '')
        setLoaded(true)
      })
      .catch(() => {
        if (live) setNotice('角色配置读取失败，请检查本地 ai-roles.json 文件。')
      })
    return () => {
      live = false
    }
  }, [])
  const role = data.roles.find((r) => r.id === current)
  const defaultRole = data.roles.find((r) => r.id === data.defaultId)
  function update(changes: Partial<RoleConfig>) {
    setData({ ...data, ...changes })
    setDirty(true)
    setNotice('')
  }
  function add(copy = false) {
    const id = crypto.randomUUID()
    const name = copy && role ? role.name.slice(0, 36) + ' 副本' : ''
    update({ roles: [...data.roles, { id, name, prompt: copy && role ? role.prompt : '' }] })
    select(id)
  }
  function remove() {
    if (!role || !window.confirm('删除此角色？使用它的功能将改为不附加角色，保存后生效。')) return
    const roles = data.roles.filter((r) => r.id !== current)
    const bindings = { ...data.bindings }
    for (const scene of Object.keys(roleScenes) as Scene[])
      if (bindings[scene] === current) bindings[scene] = ''
    update({ roles, bindings, defaultId: current === data.defaultId ? '' : data.defaultId })
    select(roles[0]?.id || '')
  }
  async function save() {
    let config
    try {
      config = validateRoles(data)
    } catch (e) {
      setNotice((e as Error).message)
      return
    }
    setBusy(true)
    try {
      setData(await window.api.aiRoles(config))
      setDirty(false)
      setNotice('已保存，下次 AI 调用生效')
    } catch {
      setNotice('保存失败，请检查本地文件写入权限')
    } finally {
      setBusy(false)
    }
  }
  if (!loaded)
    return (
      <div className="roles-page" role="status">
        {notice || '正在读取角色…'}
      </div>
    )
  const options = data.roles.map((r) => (
    <option key={r.id} value={r.id}>
      {r.name || '未命名角色'}
    </option>
  ))
  return (
    <main className="roles-page">
      <div className="roles-wrap">
        <header className="roles-line">
          <div>
            <h1>AI 配置</h1>
            <p>创建角色提示词，为不同任务选择分析视角。</p>
          </div>
          <Button
            variant="outline"
            onClick={() => {
              if (!dirty || window.confirm('离开将放弃未保存的修改，继续吗？')) onModel()
            }}
          >
            模型设置 · {model}
          </Button>
        </header>
        <fieldset disabled={busy}>
          <div className="role-grid">
            <section className="role-card">
              <div className="roles-line">
                <h2>角色库</h2>
                <Button size="sm" variant="outline" onClick={() => add()}>
                  ＋ 新建角色
                </Button>
              </div>
              <div className="role-list">
                {data.roles.map((r) => (
                  <button key={r.id} aria-pressed={current === r.id} onClick={() => select(r.id)}>
                    <strong>{r.name || '未命名角色'}</strong>
                    {r.id === data.defaultId && <em>默认</em>}
                    <span>{r.prompt || '填写提示词'}</span>
                  </button>
                ))}
                {!data.roles.length && <p>新建角色后即可编辑提示词。</p>}
              </div>
            </section>
            <section className="role-card">
              {role ? (
                <>
                  <div className="roles-line">
                    <h2>编辑角色</h2>
                    <div className="roles-actions">
                      <Button variant="ghost" size="sm" onClick={() => add(true)}>
                        复制
                      </Button>
                      <Button variant="ghost" size="sm" onClick={remove}>
                        删除
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={data.defaultId === current}
                        onClick={() => update({ defaultId: current })}
                      >
                        {data.defaultId === current ? '当前默认' : '设为默认'}
                      </Button>
                    </div>
                  </div>
                  <label>
                    角色名称
                    <input
                      placeholder="例如 售后服务主管"
                      maxLength={40}
                      value={role.name}
                      onChange={(e) =>
                        update({
                          roles: data.roles.map((r) =>
                            r === role ? { ...r, name: e.target.value } : r
                          )
                        })
                      }
                    />
                  </label>
                  <label>
                    角色提示词
                    <textarea
                      maxLength={6000}
                      value={role.prompt}
                      placeholder="描述角色职责、判断标准、关注重点和表达方式。"
                      onChange={(e) =>
                        update({
                          roles: data.roles.map((r) =>
                            r === role ? { ...r, prompt: e.target.value } : r
                          )
                        })
                      }
                    />
                  </label>
                  <div className="roles-line">
                    <small>提示词会随任务发送给模型，请勿填写密钥。</small>
                    <small>{role.prompt.length} / 6000</small>
                  </div>
                </>
              ) : (
                <p>请选择或创建一个角色。</p>
              )}
            </section>
          </div>
          <section className="role-card">
            <div className="roles-line">
              <h2>功能分配</h2>
              <label className="roles-default">
                默认角色
                <select
                  value={data.defaultId}
                  onChange={(e) => update({ defaultId: e.target.value })}
                >
                  <option value="">不附加角色</option>
                  {options}
                </select>
              </label>
            </div>
            <p>仅在功能调用 AI 时附加角色，保留各功能原有的任务规则和输出格式。</p>
            <div className="roles-bind">
              {(Object.keys(roleScenes) as Scene[]).map((scene) => (
                <label key={scene}>
                  {roleScenes[scene]}
                  <select
                    value={data.bindings[scene]}
                    onChange={(e) =>
                      update({ bindings: { ...data.bindings, [scene]: e.target.value } })
                    }
                  >
                    <option value="inherit">跟随默认 · {defaultRole?.name || '无'}</option>
                    <option value="">不附加角色</option>
                    {options}
                  </select>
                </label>
              ))}
            </div>
          </section>
        </fieldset>
        <footer className="roles-line">
          <span role="status">
            {notice ||
              (dirty
                ? '修改尚未保存，离开页面前请保存。'
                : '角色配置保存在本机，当前应用内各账号共用。')}
          </span>
          <Button disabled={!dirty || busy} onClick={save}>
            {busy ? '保存中…' : '保存配置'}
          </Button>
        </footer>
      </div>
    </main>
  )
}
