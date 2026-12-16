import { Workbook } from 'exceljs'
import { statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { dialog } from 'electron'
import {
  checkTeam,
  splitIds,
  type Employee,
  type Report,
  type DeskState,
  levelNames
} from '../shared/service-desk'
const header = ['员工姓名', '部门', '微信账号', '状态']
export function parseTeam(wb: Workbook, team: Employee[]) {
  const sheet = wb.worksheets[0]
  if (
    !sheet ||
    sheet.rowCount > 5001 ||
    !header.every((h, i) => sheet.getCell(1, i + 1).text.trim() === h)
  )
    throw Error('请使用员工模板，首行保留员工姓名、部门、微信账号、状态，最多 5000 行')
  const added: Employee[] = []
  sheet.eachRow((row, i) => {
    if (i === 1) return
    const [name, department, accounts, status] = header.map((_, j) =>
      row.getCell(j + 1).text.trim()
    )
    if (!name && !department && !accounts && !status) return
    if (!name || !accounts || (status && !['在职', '离职'].includes(status)))
      throw Error('第 ' + i + ' 行缺少姓名、微信账号或状态有误')
    added.push({
      id: randomUUID(),
      name,
      department,
      accounts: splitIds(accounts),
      active: status !== '离职'
    })
  })
  if (!added.length) throw Error('没有可导入的员工')
  checkTeam([...team, ...added])
  return added
}
export async function importTeam(team: Employee[]) {
  const { filePaths } = await dialog.showOpenDialog({
    title: '导入员工名单',
    properties: ['openFile'],
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  })
  if (!filePaths.length) return
  if (statSync(filePaths[0]).size > 5 * 1024 * 1024) throw Error('员工表请控制在 5 MB 内')
  const wb = new Workbook()
  try {
    await wb.xlsx.readFile(filePaths[0])
  } catch {
    throw Error('无法读取 Excel 文件，请检查格式')
  }
  return parseTeam(wb, team)
}
export async function exportDesk(
  state: DeskState,
  check: () => void,
  kind: string,
  report?: Report
) {
  const wb = new Workbook()
  function sheet(name: string, labels: string[]) {
    const tab = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
    tab.columns = labels.map((header) => ({
      header,
      width: header.includes('消息') || header === '微信账号' ? 40 : 23
    }))
    const row = tab.getRow(1)
    row.height = 24
    row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF15785E' } }
    tab.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: labels.length } }
    return tab
  }
  if (report) {
    const person = (id?: string) =>
      id === '@self' ? '当前账号' : state.team.find((e) => e.id === id)?.name || ''
    const group = (id: string) => state.groups.find((g) => g.id === id)?.name || id
    const time = (s?: number) =>
      s ? new Date(s * 1000).toLocaleString('zh-CN', { hour12: false }) : ''
    const rounds = sheet('响应明细', [
      '群聊',
      '发起时间',
      '发送人',
      '首条消息摘要',
      '首次回复人',
      '回复时间',
      '回复消息摘要',
      '工作时间秒数',
      '超时等级',
      '状态'
    ])
    for (const r of report.rows)
      rounds.addRow([
        group(r.group),
        time(r.time),
        r.sender,
        r.text,
        person(r.staff),
        time(r.answered),
        r.replyText || '',
        r.seconds,
        r.level ? levelNames[r.level] : '未超时',
        r.answered ? '已响应' : '待回复'
      ])
    const totals = sheet('员工数据', [
      '群聊',
      '员工姓名',
      '部门',
      '发言条数',
      '首次响应次数',
      '平均响应秒数',
      '超时后响应次数'
    ])
    for (const t of report.totals) {
      const rows = report.rows.filter((r) => r.group === t.group && r.staff === t.id)
      totals.addRow([
        group(t.group),
        person(t.id),
        state.team.find((e) => e.id === t.id)?.department || '',
        t.messages,
        rows.length,
        rows.length ? Math.round(rows.reduce((sum, r) => sum + r.seconds, 0) / rows.length) : '',
        rows.filter((r) => r.level).length
      ])
    }
  } else {
    const tab = sheet('员工名单', header)
    tab.getColumn(3).numFmt = '@'
    if (kind === 'exportTeam')
      for (const e of state.team)
        tab.addRow([e.name, e.department, e.accounts.join(' '), e.active ? '在职' : '离职'])
  }
  const now = new Date()
  const stamp = now.toISOString().slice(2, 19).replace(/[-:]/g, '').replace('T', '_')
  const { filePath } = await dialog.showSaveDialog({
    defaultPath:
      (report ? '服务数据' : kind === 'template' ? '员工模板' : '员工名单') + '_' + stamp + '.xlsx',
    filters: [{ name: 'Excel', extensions: ['xlsx'] }]
  })
  if (!filePath) return '已取消'
  check()
  await wb.xlsx.writeFile(filePath)
  return '已导出 Excel'
}
