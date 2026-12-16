import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { PrimaryNavigation } from '../../src/renderer/src/components/layout/PrimaryNavigation'
import type {
  ExtensionNotificationSummary,
  PinnedExtensionNavItem
} from '../../src/shared/extensions/types'

describe('PrimaryNavigation 通知角标与发送异常提示区分', () => {
  it('只显示监控未读数，隐藏旧扩展及发送状态', async () => {
    const pinned: PinnedExtensionNavItem[] = [
      {
        extensionId: 'com.example.digest',
        extensionName: 'AI 晨报',
        label: '晨报',
        icon: 'digest',
        pageId: 'main',
        order: 0,
        enabled: true
      }
    ]
    const summary: ExtensionNotificationSummary = {
      totalUnread: 5,
      unpinnedUnread: 3,
      unreadByExtension: {
        'com.example.digest': 2,
        'com.example.smart-monitor': 3
      }
    }

    const { container } = render(
      <PrimaryNavigation
        activePage="archive"
        onPageChange={vi.fn()}
        pinnedExtensions={pinned}
        notificationSummary={summary}
      />
    )

    expect(container.querySelectorAll('[data-badge-kind]')).toHaveLength(1)
    expect(container.querySelector('[data-badge-kind="important-unread"]')?.textContent).toBe('3')
  })
})
