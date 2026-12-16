import React from 'react'
import { AppPage, NAV_SECTIONS } from './navigation'
import { getHiddenNavPages, subscribeNavHiddenChange } from '../../utils/navPreferences'
import type { ExtensionNavigationIcon } from '../../../../shared/extensions/manifest'
import type {
  ExtensionNotificationSummary,
  PinnedExtensionNavItem
} from '../../../../shared/extensions/types'

interface NavIconProps {
  page: AppPage
}

interface PrimaryNavigationProps {
  activePage: AppPage
  onPageChange: (page: AppPage) => void
  /** 可选外部注入（便于测试）；省略时自动从宿主加载并订阅变更。 */
  pinnedExtensions?: PinnedExtensionNavItem[]
  /** 可选外部注入（便于测试）；省略时自动从宿主加载扩展通知汇总。 */
  notificationSummary?: ExtensionNotificationSummary
  activePinnedExtensionId?: string | null
  onOpenPinnedExtension?: (item: PinnedExtensionNavItem) => void
}

function ExtensionNavIcon({ icon }: { icon: ExtensionNavigationIcon }): React.ReactElement {
  switch (icon) {
    case 'spark':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 3.5 14.3 9.7 20.5 12l-6.2 2.3L12 20.5l-2.3-6.2L3.5 12l6.2-2.3L12 3.5Z" />
        </svg>
      )
    case 'bot':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <rect x="5" y="7.5" width="14" height="10.5" rx="3" />
          <path d="M12 4.5v3" />
          <circle cx="9.5" cy="12.5" r="1" />
          <circle cx="14.5" cy="12.5" r="1" />
        </svg>
      )
    case 'digest':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M6 4.5h9l3 3v12H6z" />
          <path d="M9 10h6" />
          <path d="M9 13.5h6" />
          <path d="M9 17h4" />
        </svg>
      )
    case 'bell':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M7 16.5h10l-1.2-2.2V10a3.8 3.8 0 0 0-7.6 0v4.3L7 16.5Z" />
          <path d="M10.5 19a1.5 1.5 0 0 0 3 0" />
        </svg>
      )
    case 'media':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <rect x="4.5" y="6" width="15" height="12" rx="2" />
          <circle cx="9.5" cy="10.5" r="1.4" />
          <path d="m6.5 16 4-3.5 2.8 2.2 2.2-1.8 2 3.1" />
        </svg>
      )
    case 'compass':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="7.5" />
          <path d="m14.8 9.2-1.8 4.6-4.6 1.8 1.8-4.6 4.6-1.8Z" />
        </svg>
      )
    case 'message':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M5 6.5h14v9H9.5L6 18.5v-3H5v-9Z" />
        </svg>
      )
    case 'puzzle':
    default:
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9.5 4.5h5v2a1.5 1.5 0 1 0 3 0v-2h1.5v15h-15v-15H5.5v2a1.5 1.5 0 1 1-3 0v-2H5" />
        </svg>
      )
  }
}

function NavIcon({ page }: NavIconProps): React.ReactElement {
  switch (page) {
    case 'important':
      return <ExtensionNavIcon icon="bell" />
    case 'service-stats':
    case 'overview':
      return (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M3 3h7v10H3zM14 3h7v6h-7zM3 17h7v4H3zM14 13h7v8h-7z" />
        </svg>
      )
    case 'ai-config':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <rect x="5" y="5" width="14" height="14" rx="3" />
          <path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3M9 15l2-6 2 6m-3.5-2h3M15 9v6" />
        </svg>
      )
    case 'team':
      return (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          width="18"
          height="18"
        >
          <circle cx="9" cy="7" r="3.5" />
          <path d="M2 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7M18 14q4 1 4 7" />
        </svg>
      )
    case 'review':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M5 4h14v12l-7 5-7-5zM8 11l3 3 5-6" />
        </svg>
      )
    case 'archive':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M5 5.5h14v14H5z" />
          <path d="M8 8.5h8" />
          <path d="M8 12h8" />
          <path d="M8 15.5h5" />
        </svg>
      )
    case 'complaint':
    case 'logs':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M7 4.5h7l3 3v12H7z" />
          <path d="M14 4.5v3h3" />
          <path d="M9.5 13.5h5" />
          <path d="M9.5 16.5h4" />
        </svg>
      )
    case 'extensions':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M9.5 4.5h5v2a1.5 1.5 0 1 0 3 0v-2h1.5v15h-15v-15H5.5v2a1.5 1.5 0 1 1-3 0v-2H5" />
          <path d="M8.5 12h7" />
          <path d="M8.5 16h4.5" />
        </svg>
      )
    case 'export':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M12 4.5v9" />
          <path d="m8.5 10 3.5 3.5 3.5-3.5" />
          <path d="M5.5 15.5v3h13v-3" />
        </svg>
      )
    case 'timeout':
    case 'automation':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M13 4.5 7.5 13h4l-.5 6.5L16.5 11h-4z" />
        </svg>
      )
    case 'push':
      return <ExtensionNavIcon icon="message" />
    case 'api':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d="M8 8.5 4.5 12 8 15.5" />
          <path d="m16 8.5 3.5 3.5-3.5 3.5" />
          <path d="m13.5 6.5-3 11" />
        </svg>
      )
    case 'settings':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="3" />
          <path d="M12 4.5v2" />
          <path d="M12 17.5v2" />
          <path d="M4.5 12h2" />
          <path d="M17.5 12h2" />
          <path d="m6.8 6.8 1.4 1.4" />
          <path d="m15.8 15.8 1.4 1.4" />
          <path d="m17.2 6.8-1.4 1.4" />
          <path d="m8.2 15.8-1.4 1.4" />
        </svg>
      )
  }
}

export function PrimaryNavigation({
  activePage,
  onPageChange,
  notificationSummary
}: PrimaryNavigationProps) {
  const [unread, setUnread] = React.useState(0)
  const [hidden, setHidden] = React.useState<AppPage[]>(getHiddenNavPages)
  React.useEffect(() => subscribeNavHiddenChange(() => setHidden(getHiddenNavPages())), [])
  React.useEffect(() => {
    if (notificationSummary) return
    let alive = true
    const refresh = () => {
      void window.api
        ?.getExtensionNotificationSummary?.()
        .then((summary) => {
          if (alive) setUnread(summary.unreadByExtension['com.example.smart-monitor'] || 0)
        })
        .catch(() => undefined)
    }
    refresh()
    const unsubscribe = window.api?.onExtensionChanged?.(refresh)
    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [notificationSummary])
  const count = notificationSummary?.unreadByExtension['com.example.smart-monitor'] ?? unread
  return (
    <nav className="primary-navigation business-nav" aria-label="一级导航">
      {NAV_SECTIONS.map((section) => {
        const items = section.items.filter((item) => !hidden.includes(item.id))
        if (!items.length) return null
        return (
          <div
            key={section.label}
            className="primary-nav-group"
            role="group"
            aria-label={section.label}
          >
            <span className="primary-nav-group-label">{section.label}</span>
            {items.map((item) => (
              <button
                type="button"
                key={item.id}
                title={item.label}
                aria-label={item.label}
                aria-current={activePage === item.id ? 'page' : undefined}
                className={'primary-nav-item' + (activePage === item.id ? ' active' : '')}
                onClick={() => onPageChange(item.id)}
              >
                <span className="primary-nav-mark" aria-hidden>
                  <NavIcon page={item.id} />
                </span>
                <span className="primary-nav-label">{item.label}</span>
                {item.id === 'important' && count > 0 && (
                  <span className="primary-nav-item-badges">
                    <span
                      className="primary-nav-badge primary-nav-badge-notification"
                      data-badge-kind="important-unread"
                      title={count + ' 条未读通知'}
                    >
                      {count > 99 ? '99+' : count}
                    </span>
                  </span>
                )}
              </button>
            ))}
          </div>
        )
      })}
    </nav>
  )
}
