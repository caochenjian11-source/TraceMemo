export const DEFAULT_IMAGE_HEIGHT = 96
export const MIN_IMAGE_HEIGHT = 32
export const MAX_IMAGE_HEIGHT = 320
export function validImageHeight(value: number): boolean {
  return Number.isInteger(value) && value >= MIN_IMAGE_HEIGHT && value <= MAX_IMAGE_HEIGHT
}

export interface GroupBookRequest {
  maxImageHeight?: number
  embedImages?: boolean
  ids: string[]
  start: string
  end: string
}
export type GroupBookResult =
  | { path: string; count: number; empty: number; embedded: number; missing: number }
  | { error: string }
  | null
export type GroupBookProgress = { current: number; total: number; name: string }
