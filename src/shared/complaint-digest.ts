export const digestLabels = {
  complaint: '投诉总结',
  morning: '运营晨报',
  daily: '群聊日报'
} as const
export type DigestKind = keyof typeof digestLabels
export const digestKinds = Object.keys(digestLabels) as DigestKind[]
export type DigestConfig = {
  groups: string[]
  role: string
  period: 'today' | 'yesterday'
  time: string
  daily: boolean
  channel: 'local' | 'desktop' | 'wecom' | 'routes' | 'custom'
  targets?:string[]
}
export const emptyDigest: DigestConfig = {
  groups: [],
  role: '',
  period: 'today',
  time: '18:00',
  daily: false,
  channel: 'local'
}
export type DigestRun = { time: number; status: string; text: string; scheduled: boolean }
export type DigestState = {
  account: string
  config: DigestConfig
  roles: { id: string; name: string }[]
  groups: { id: string; name: string }[]
  history: DigestRun[]
  busy: boolean
  push?:import('./push-center').PushOptions
  wecom: boolean
}
export type DigestRequest = { kind?: DigestKind } & (
  | { action: 'load' }
  | { action: 'save' | 'preview' | 'send'; account: string; config: DigestConfig }
)
export type DigestApi = (request: DigestRequest) => Promise<DigestState>
