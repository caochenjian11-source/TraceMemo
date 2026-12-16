import type { AppPage } from '../components/layout/navigation'

/** 一级导航显隐的本地偏好。存 localStorage（按设备生效），避免改动主进程设置结构。 */
const STORAGE_KEY = 'tm-hidden-nav-pages'
const CHANGE_EVENT = 'tm-nav-hidden-change'
/** 强制保留的入口：档案是主工作区，设置是唯一的恢复入口。 */
export const ALWAYS_VISIBLE_PAGES: AppPage[] = ['archive', 'settings']

function sanitize(list: unknown): AppPage[] {
  if (!Array.isArray(list)) return []
  return list.filter(
    (id): id is AppPage => typeof id === 'string' && !ALWAYS_VISIBLE_PAGES.includes(id as AppPage)
  )
}

export function getHiddenNavPages(): AppPage[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  try {
    return sanitize(JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]'))
  } catch {
    return []
  }
}

export function setHiddenNavPages(pages: AppPage[]): void {
  const filtered = pages.filter((id) => !ALWAYS_VISIBLE_PAGES.includes(id))
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(filtered))
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT))
}

/** 订阅隐藏列表变化（本窗口事件 + 多窗口 storage 同步），返回取消函数。 */
export function subscribeNavHiddenChange(callback: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, callback)
  window.addEventListener('storage', callback)
  return () => {
    window.removeEventListener(CHANGE_EVENT, callback)
    window.removeEventListener('storage', callback)
  }
}
