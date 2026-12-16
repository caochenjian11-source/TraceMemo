import React, { useState, useMemo, useEffect } from 'react'
import { ExportWorkspace } from './ExportWorkspace'
import type { ExportWorkspaceProps } from './exportTypes'
import {
  DEFAULT_IMAGE_HEIGHT,
  MIN_IMAGE_HEIGHT,
  MAX_IMAGE_HEIGHT,
  validImageHeight
} from '../../../../shared/group-book'
import './group-book.css'

const heightKey = 'review.xlsx.imageHeight'
function savedHeight(): string {
  const value = Number(localStorage.getItem(heightKey))
  return String(validImageHeight(value) ? value : DEFAULT_IMAGE_HEIGHT)
}

function today(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export function ExportCenter(props: ExportWorkspaceProps): React.ReactElement {
  const [excel, setExcel] = useState(true)
  const [start, setStart] = useState(today)
  const [end, setEnd] = useState(today)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(
    () => new Set<string>(props.initialContact?.type === 'group' ? [props.initialContact.md5] : [])
  )
  const [embedImages, setEmbedImages] = useState(true)
  const [height, setHeight] = useState(savedHeight)
  const maxImageHeight = Number(height)
  const invalidHeight = embedImages && !validImageHeight(maxImageHeight)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [file, setFile] = useState('')
  const groups = useMemo(() => props.contacts.filter((c) => c.type === 'group'), [props.contacts])
  const shown = groups.filter((g) =>
    [g.m_nsNickName, g.remark, g.m_nsUsrName].some((v) =>
      v?.toLowerCase().includes(search.trim().toLowerCase())
    )
  )
  const ids = groups.filter((g) => selected.has(g.md5)).map((g) => g.md5)
  const invalid = !start || !end || start > end
  function change(choices: string[], on: boolean): void {
    setSelected((prev) => {
      const next = new Set(prev)
      for (const id of choices) {
        if (on) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }
  useEffect(() => {
    if (!busy) return
    return window.api.onGroupBookProgress((p) =>
      setStatus('正在导出 ' + p.current + ' / ' + p.total + '　' + p.name)
    )
  }, [busy])
  async function save(): Promise<void> {
    setBusy(true)
    setFile('')
    setStatus('请选择保存位置')
    try {
      const result = await window.api.exportGroupBook({
        ids,
        start,
        end,
        embedImages,
        maxImageHeight: embedImages ? maxImageHeight : undefined
      })
      if (!result) {
        setStatus('已取消保存')
        return
      }
      if ('error' in result) {
        setStatus(result.error)
        return
      }
      setFile(result.path)
      setStatus(
        '已导出 ' +
          ids.length +
          ' 个群，共 ' +
          result.count +
          ' 条消息' +
          (embedImages
            ? '，已嵌入 ' + result.embedded + ' 张，未嵌入 ' + result.missing + ' 张'
            : '') +
          (result.empty ? '，其中 ' + result.empty + ' 个群在所选日期内没有消息' : '')
      )
    } catch {
      setStatus('导出未完成，请检查连接并重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="book-center">
      <div className="book-tabs">
        <button aria-pressed={excel} onClick={() => setExcel(true)}>
          群聊 Excel
        </button>
        <button aria-pressed={!excel} disabled={busy} onClick={() => setExcel(false)}>
          常规导出
        </button>
      </div>
      {!excel ? (
        <ExportWorkspace {...props} />
      ) : (
        <div className="book-scroll">
          <div className="book-layout">
            <section className="book-list">
              <div className="book-heading">
                <h2>选择群聊</h2>
                <b>
                  已选 {ids.length} / {groups.length}
                </b>
              </div>
              <input
                aria-label="搜索群聊"
                placeholder="搜索群名或群备注"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="book-actions">
                <button
                  disabled={busy || !shown.length}
                  onClick={() =>
                    change(
                      shown.map((g) => g.md5),
                      true
                    )
                  }
                >
                  全选当前结果（{shown.length}）
                </button>
                <button disabled={busy || !ids.length} onClick={() => setSelected(new Set())}>
                  清空选择
                </button>
              </div>
              <div className="book-groups">
                {shown.map((g) => (
                  <label key={g.md5}>
                    <input
                      type="checkbox"
                      disabled={busy}
                      checked={selected.has(g.md5)}
                      onChange={(e) => change([g.md5], e.target.checked)}
                    />
                    <span>
                      {g.m_nsNickName || g.remark || g.m_nsUsrName}
                      {g.remark && g.remark !== g.m_nsNickName && <small>{g.remark}</small>}
                    </span>
                  </label>
                ))}
                {!shown.length && (
                  <p>
                    {!props.dbReady
                      ? '请先连接个人微信'
                      : search
                        ? '未找到匹配的群聊'
                        : '没有可选群聊'}
                  </p>
                )}
              </div>
            </section>
            <section className="book-config">
              <h2>批量导出聊天记录</h2>
              <p>所有选中群聊保存到一个 XLSX 文件，每个群一张工作表。</p>
              <div className="book-dates">
                <label>
                  开始日期
                  <input
                    type="date"
                    disabled={busy}
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                  />
                </label>
                <label>
                  结束日期
                  <input
                    type="date"
                    disabled={busy}
                    value={end}
                    onChange={(e) => setEnd(e.target.value)}
                  />
                </label>
              </div>
              <p>
                {invalid
                  ? '请选择有效日期，开始日期不能晚于结束日期。'
                  : '按电脑本地时间，包含开始和结束当天。'}
              </p>
              <div className="book-fields">
                <b>昵称</b>
                <b>发送时间</b>
                <b>聊天信息</b>
              </div>
              <p>优先显示群内昵称，没有群内昵称时用备注，再用微信昵称。</p>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 16 }}>
                <input
                  type="checkbox"
                  checked={embedImages}
                  disabled={busy}
                  onChange={(e) => setEmbedImages(e.target.checked)}
                />
                嵌入图片和表情
              </label>
              {embedImages && (
                <>
                  <div className="book-height">
                    <label htmlFor="export-max-height">图片最大高度（像素）</label>
                    <input
                      id="export-max-height"
                      type="number"
                      min={MIN_IMAGE_HEIGHT}
                      max={MAX_IMAGE_HEIGHT}
                      step={1}
                      value={height}
                      disabled={busy}
                      onChange={(e) => {
                        setHeight(e.target.value)
                        if (validImageHeight(e.target.valueAsNumber))
                          localStorage.setItem(heightKey, e.target.value)
                      }}
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setHeight(String(DEFAULT_IMAGE_HEIGHT))
                        localStorage.removeItem(heightKey)
                      }}
                    >
                      恢复默认
                    </button>
                  </div>
                  {invalidHeight && (
                    <p role="alert">
                      请输入 {MIN_IMAGE_HEIGHT} 到 {MAX_IMAGE_HEIGHT} 之间的整数。
                    </p>
                  )}
                </>
              )}
              <p>
                {embedImages
                  ? '图片和表情包等比缩小，动图取首帧。缺图时保留文字标记。'
                  : '仅导出文字，图片、表情包和视频保留类型标记。'}
              </p>
              <button
                className="book-save"
                disabled={busy || invalid || invalidHeight || !props.dbReady || !ids.length}
                onClick={() => void save()}
              >
                {busy ? '正在导出…' : '导出 Excel（' + ids.length + ' 个群）'}
              </button>
              {!props.dbReady && <button onClick={props.onOpenSettings}>连接数据库</button>}
              <p role="status">{status}</p>
              {file && (
                <button title={file} onClick={() => void window.api.revealExport(file)}>
                  打开所在文件夹
                </button>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  )
}
