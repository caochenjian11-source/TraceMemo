export type AppPage =
  | 'team'
  | 'timeout'
  | 'service-stats'
  | 'important'
  | 'overview'
  | 'archive'
  | 'review'
  | 'ai-config'
  | 'push'
  | 'logs'
  | 'automation'
  | 'extensions'
  | 'complaint'
  | 'export'
  | 'api'
  | 'settings'

export interface NavigationItem {
  id: AppPage
  label: string
}

export const NAV_SECTIONS = [
  {
    label: '工作区',
    items: [
      { id: 'overview', label: '数据概览' },
      { id: 'archive', label: '聊天记录' },
      { id: 'important', label: '重要消息' },
      { id: 'timeout', label: '超时未回复' },
      { id: 'review', label: '服务质检' }
    ]
  },
  {
    label: '智能分析',
    items: [
      { id: 'complaint', label: 'AI 总结' },
      { id: 'extensions', label: '监控规则' },
      { id: 'ai-config', label: 'AI 配置' }
    ]
  },
  {
    label: '数据与自动化',
    items: [
      { id: 'team', label: '员工管理' },
      { id: 'service-stats', label: '服务数据' },
      { id: 'export', label: '数据导出' },
      { id: 'automation', label: '定时任务' },
      { id: 'push', label: '推送管理' }
    ]
  },
  {
    label: '系统管理',
    items: [
      { id: 'logs', label: '运行日志' },
      { id: 'settings', label: '系统设置' }
    ]
  }
] satisfies { label: string; items: NavigationItem[] }[]
export const PRIMARY_NAV_ITEMS: NavigationItem[] = NAV_SECTIONS.flatMap<NavigationItem>(
  (section) => section.items
)
