export type BotOptions = { enabled: boolean; monitor: boolean; digest: boolean; complaint?: boolean; timeout?: boolean }
export type BotDraft = BotOptions & { url: string }
export type BotState = BotOptions & { configured: boolean; last?: string }
export type BotAction = 'load' | 'save' | 'test' | 'remove'
export type BotResult = { ok: boolean; message: string; state?: BotState }
export type BotApi = (action: BotAction, draft?: BotDraft) => Promise<BotResult>
