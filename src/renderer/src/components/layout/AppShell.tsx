import React from 'react'
import { AccountSummary } from '../account/AccountSummary'
import { PrimaryNavigation } from './PrimaryNavigation'
import { AppPage, PRIMARY_NAV_ITEMS } from './navigation'
import type { PinnedExtensionNavItem } from '../../../../shared/extensions/types'
import brandIcon from '../../assets/brand-icon.svg'

interface SelfInfo {
  wxid: string
  nickname: string
  avatar?: string
  accountRoot: string
}

interface AppShellProps {
  activePage: AppPage
  selfInfo: SelfInfo | null
  dbReady: boolean
  dbConnecting?: boolean
  onPageChange: (page: AppPage) => void
  activePinnedExtensionId?: string | null
  onOpenPinnedExtension?: (item: PinnedExtensionNavItem) => void
  onOpenSettings: () => void
  onOpenGuide?: () => void
  appearanceTheme?: 'system' | 'light' | 'dark'
  compactMode?: boolean
  children: React.ReactNode
}

function BrandLogo(): React.ReactElement {
  return (
    <div className="app-brand" title="TraceMemo（迹忆）" aria-label="TraceMemo（迹忆）">
      <img src={brandIcon} alt="" aria-hidden="true" />
    </div>
  )
}

export function AppShell({
  activePage,
  selfInfo,
  dbReady,
  dbConnecting = false,
  onPageChange,
  onOpenSettings,
  appearanceTheme = 'system',
  compactMode = false,
  children
}: AppShellProps): React.ReactElement {
  const [navigationCompact, setNavigationCompact] = React.useState(compactMode)

  React.useEffect(() => {
    document.documentElement.dataset.theme = appearanceTheme
    return () => {
      delete document.documentElement.dataset.theme
    }
  }, [appearanceTheme])

  React.useEffect(() => {
    setNavigationCompact(compactMode)
  }, [compactMode])

  const activeItem = PRIMARY_NAV_ITEMS.find((item) => item.id === activePage)

  return (
    <div
      className={`app-shell theme-${appearanceTheme} ${navigationCompact ? 'is-navigation-compact' : ''}`}
    >
      <aside className="app-primary-rail">
        <div className="app-brand-row">
          <BrandLogo />
          <span className="app-brand-copy">
            <strong>TraceMemo</strong>
            <span>客户服务工作台</span>
          </span>
          <button
            type="button"
            className="app-sidebar-toggle"
            onClick={() => setNavigationCompact((value) => !value)}
            aria-label={navigationCompact ? '展开一级导航' : '收起一级导航'}
            title={navigationCompact ? '展开侧栏' : '收起侧栏'}
          >
            <span aria-hidden>{navigationCompact ? '›' : '‹'}</span>
          </button>
        </div>
        <PrimaryNavigation
          activePage={activePage}
          onPageChange={onPageChange}
        />
        <div className="app-rail-account">
          <AccountSummary
            selfInfo={selfInfo}
            dbReady={dbReady}
            dbConnecting={dbConnecting}
            compact={navigationCompact}
            onClick={onOpenSettings}
          />
        </div>
      </aside>
      <main className="app-shell-main" aria-label={activePage === 'important' ? '重要消息' : activeItem?.label || '工作区'}>
        <header className="app-shell-toolbar">
          <div className="app-shell-toolbar-status">
            <span className={`app-shell-connection ${dbReady ? 'is-ready' : ''}`} aria-hidden />
            <span>
              {dbReady ? '本地数据已连接' : dbConnecting ? '正在连接本地数据' : '本地数据未连接'}
            </span>
          </div>
        </header>
        <div className="app-shell-content">{children}</div>
      </main>
    </div>
  )
}
