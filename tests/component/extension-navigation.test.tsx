import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { PrimaryNavigation } from '../../src/renderer/src/components/layout/PrimaryNavigation'
import type { PinnedExtensionNavItem } from '../../src/shared/extensions/types'

describe('PrimaryNavigation 工作台入口', () => {
  it('历史固定扩展不会挤占导航，统一进入 AI 总结', () => {
    const onPageChange = vi.fn()
    const onOpenPinnedExtension = vi.fn()
    const pinned: PinnedExtensionNavItem[] = [
      {
        extensionId: 'com.example.digest',
        extensionName: 'AI 晨报',
        label: '晨报',
        icon: 'digest',
        pageId: 'main',
        order: 0,
        enabled: true
      },
      {
        extensionId: 'com.example.group-chat-bot',
        extensionName: '群聊机器人',
        label: '机器人',
        icon: 'bot',
        pageId: 'main',
        order: 1,
        enabled: true
      }
    ]

    const { container } = render(
      <PrimaryNavigation
        activePage="archive"
        onPageChange={onPageChange}
        pinnedExtensions={pinned}
        activePinnedExtensionId="com.example.digest"
        onOpenPinnedExtension={onOpenPinnedExtension}
      />
    )

    const buttons = Array.from(container.querySelectorAll('button.primary-nav-item'))
    const labels = buttons.map((btn) => btn.textContent?.trim())
    expect(labels).not.toContain('晨报')
    expect(labels).not.toContain('机器人')
    expect(labels).toEqual([
      '数据概览',
      '聊天记录',
      '重要消息',
      '超时未回复',
      '服务质检',
      'AI 总结',
      '监控规则',
      'AI 配置',
      '员工管理',
      '服务数据',
      '数据导出',
      '定时任务',
      '推送管理',
      '运行日志',
      '系统设置'
    ])
    expect(screen.getByRole('button', { name: '聊天记录' })).toHaveAttribute('aria-current', 'page')
    fireEvent.click(screen.getByText('AI 总结'))
    expect(onOpenPinnedExtension).not.toHaveBeenCalled()
    expect(onPageChange).toHaveBeenCalledWith('complaint')
  })
})
