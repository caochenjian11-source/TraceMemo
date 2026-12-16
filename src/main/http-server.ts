import crypto from 'crypto'
import http,{ IncomingMessage,ServerResponse,Server } from 'http'
import { app } from 'electron'
import {
  isReady,listContactsAsync,
  listMessagesAsync,
  getGroupSnapshot,
  listRecentChat,
  resolveMd5,
  type FormattedMessage
} from './services/chat-service'
import { exportGroupReport } from './group-report-service'
import { GroupReportExportRequest } from '../shared/group-report'
import {
  type ScheduledReportApiDependencies
} from './services/scheduled-report-api-service'
import { safeError,safeLog,safeWarn } from './safe-log'
import { apiTokenStore } from './api-token-store'
import { READER_SKILL_NAME,skillResourceService } from './services/skill-resource-service'
import { HttpMediaError,readImageMedia,type HttpImageResult } from './http-media-service'
import { LocalQueryApiService } from './services/local-query-api-service'
import { automationRuleStore,AutomationRulePersistenceError } from './services/automation-rule-store'
import { automationExecutionLogService } from './services/automation-execution-log-service'
import { LocalAgentApiError,LocalAgentApiService } from './services/local-agent-api-service'
import type { WechatActionRequest,WechatActionResult } from '../shared/wechat-action'
import type { PersonalWechatSendCapability } from '../shared/personal-wechat'
import type { GroupStatsService } from './services/group-stats-service'
import { encodeMessageRef } from '../shared/local-query-api'
import type {
  VoiceMessageReference,
  VoiceTranscriptSnapshot,
  VoiceTranscriptState
} from '../shared/voice-recognition'
import { voiceMessageReferenceOf } from './voice-pipeline/voice-message-identity'
import type {
  MessageBackfillReport,
  MessageBrokerStatus,
  MessageEventBroker,
  MessageEventRecord,
  MessageGap,
  MessageSubscription
} from './services/message-event-broker'
import type { AgentTaskRecord } from '../shared/agent-task'

export const DEFAULT_HTTP_HOST = '127.0.0.1'
export const DEFAULT_HTTP_PORT = 6131

export interface HttpServerHandle {
  host: string
  port: number
  close(): Promise<void>
}

interface RouteContext {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  body?: unknown
}

type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PATCH' | 'DELETE'
type RouteHandler = ((ctx: RouteContext) => void | Promise<void>) & {
  allowedMethods: readonly HttpMethod[]
}

export interface HttpServerOptions {
  tokenProvider?: () => string | null
  mediaProvider?: (messageId: string) => Promise<HttpImageResult>
  scheduledReportService?: ScheduledReportApiDependencies['service']
  scheduledReportCapabilityProvider?: ScheduledReportApiDependencies['getCapability']
  scheduledReportContactsProvider?: ScheduledReportApiDependencies['listContacts']
  scheduledReportDatabaseReadyProvider?: ScheduledReportApiDependencies['isDatabaseReady']
  scheduledReportPlatform?: NodeJS.Platform
  queryApiService?: LocalQueryApiService
  agentApiService?: LocalAgentApiService
  groupStatsService?: Pick<GroupStatsService, 'getMemberStats'>
  appVersionProvider?: () => string
  wechatSendCapabilityProvider?: () => Promise<PersonalWechatSendCapability>
  wechatSendExecutor?: (request: WechatActionRequest) => Promise<WechatActionResult>
  /** 实时消息事件代理。未注入时 `/api/v1/events/messages` 返回 503。 */
  messageEventBroker?: MessageEventBroker
  /** SSE 心跳间隔（毫秒）。测试用；生产默认 15s。 */
  messageEventsHeartbeatMs?: number
}

let configuredQueryApiService: LocalQueryApiService | undefined
let configuredGroupStatsService: Pick<GroupStatsService, 'getMemberStats'> | undefined
let configuredMessageEventBroker: MessageEventBroker | undefined
export function setLocalQueryApiService(service: LocalQueryApiService | undefined): void {
  configuredQueryApiService = service
}

/**
 * 注入实时消息事件代理。
 *
 * 刻意用模块级注入而不是每次 `startHttpServer` 传参：API server 可能在数据库
 * 初始化之前启动，事件代理必须在数据库就绪前就存在，才能在 SSE 里如实报告
 * `database: unavailable` 而不是把连接直接打回 503。
 */
export function setMessageEventBroker(broker: MessageEventBroker | undefined): void {
  configuredMessageEventBroker = broker
}

export interface AgentTaskInspector {
  list(limit: number): AgentTaskRecord[]
  get(id: string): AgentTaskRecord | undefined
}

export function setLocalGroupStatsService(
  service: Pick<GroupStatsService, 'getMemberStats'> | undefined
): void {
  configuredGroupStatsService = service
}

let configuredVoiceTranscriptSnapshot:
  | ((reference: VoiceMessageReference) => VoiceTranscriptSnapshot)
  | undefined
export function setLocalVoiceTranscriptSnapshotProvider(
  provider: ((reference: VoiceMessageReference) => VoiceTranscriptSnapshot) | undefined
): void {
  configuredVoiceTranscriptSnapshot = provider
}

/**
 * chatlog 的语音消息补上本地已有的转写（只读缓存，不触发识别）与 messageRef，
 * 调用方据 `voiceTranscriptState` 决定是否调用 query/voice-transcribe。
 */
function withChatlogVoiceTranscript(
  conversationId: string,
  message: FormattedMessage
): FormattedMessage & { messageRef?: string; voiceTranscriptState?: VoiceTranscriptState } {
  const reference = voiceMessageReferenceOf(message)
  if (!reference || !configuredVoiceTranscriptSnapshot) return message
  const snapshot = configuredVoiceTranscriptSnapshot(reference)
  const transcript = snapshot.state === 'transcribed' ? snapshot.transcript?.trim() : undefined
  return {
    ...message,
    messageRef: encodeMessageRef(conversationId, message.id),
    voiceTranscriptState: snapshot.state,
    ...(transcript ? { voiceTranscript: transcript } : {})
  }
}

const MAX_JSON_BODY_BYTES = 1024 * 1024

class RequestBodyTooLargeError extends Error {
  constructor() {
    super('Request body exceeds the maximum size')
    this.name = 'RequestBodyTooLargeError'
  }
}

function withMethods(
  methods: readonly HttpMethod[],
  handler: (ctx: RouteContext) => void | Promise<void>
): RouteHandler {
  return Object.assign(handler, { allowedMethods: methods })
}

function sendMethodNotAllowed(res: ServerResponse, methods: readonly HttpMethod[]): void {
  res.setHeader('Allow', methods.join(', '))
  sendError(res, 405, `请求方法不受支持；允许的方法：${methods.join(', ')}`)
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const requestId = String(res.getHeader('X-Request-Id') || '')
  let responsePayload = payload
  if (status >= 400 && payload && typeof payload === 'object' && !('requestId' in payload)) {
    responsePayload = { ...(payload as Record<string, unknown>), requestId }
  }
  const body = JSON.stringify(responsePayload, null, 2)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(requestId ? { 'X-Request-Id': requestId } : {})
  })
  res.end(body)
}

function isAllowedCorsOrigin(origin: string): boolean {
  if (!/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin)) return false
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:') return false
    if (parsed.username || parsed.password) return false
    return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

function applyCorsHeaders(req: IncomingMessage, res: ServerResponse): boolean {
  const origin = req.headers.origin
  if (!origin) return true
  if (!isAllowedCorsOrigin(origin)) return false
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Vary', 'Origin')
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PATCH, DELETE, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Request-Id')
  return true
}

function isAuthorized(req: IncomingMessage, expectedToken: string | null): boolean {
  const header = req.headers.authorization
  const match = typeof header === 'string' ? /^Bearer ([A-Za-z0-9_-]+)$/.exec(header) : null
  if (!match || !expectedToken) return false
  const actualDigest = crypto.createHash('sha256').update(match[1], 'utf8').digest()
  const expectedDigest = crypto.createHash('sha256').update(expectedToken, 'utf8').digest()
  return crypto.timingSafeEqual(actualDigest, expectedDigest)
}

function sendUnauthorized(res: ServerResponse): void {
  sendJson(res, 401, {
    error: 'unauthorized',
    message: 'Valid API token required'
  })
}

function sendAgentHttpError(
  res: ServerResponse,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  const requestId = String(res.getHeader('X-Request-Id') || '')
  sendJson(res, status, {
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    requestId
  })
}

function sendError(res: ServerResponse, status: number, message: string, extra?: unknown): void {
  sendJson(res, status, { error: message, status, ...(extra ? { details: extra } : {}) })
}

function sendBinary(res: ServerResponse, status: number, result: HttpImageResult): void {
  res.writeHead(status, {
    'Content-Type': result.mimeType,
    'Content-Length': result.buffer.length,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Request-Id': String(res.getHeader('X-Request-Id') || '')
  })
  res.end(result.buffer)
}

function sanitizeChatlogMessage(message: Record<string, unknown>): Record<string, unknown> {
  const contentData = message.contentData
  if (!contentData || typeof contentData !== 'object' || !('aeskey' in contentData)) {
    return message
  }
  const safeContentData = { ...(contentData as Record<string, unknown>) }
  delete safeContentData.aeskey
  return { ...message, contentData: safeContentData }
}

function readBody(req: IncomingMessage, maxBytes = MAX_JSON_BODY_BYTES): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length'])
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      /*
       * 拒收，但**要先把请求体排空**。
       *
       * 直接 `pause()` 会让剩余数据留在 socket 缓冲里，而我们紧接着就会
       * 发 413 + `Connection: close` —— 客户端此时仍在写，收到连接关闭后会以
       * 传输层错误收场（undici 报 `ECONNRESET`；Windows 的 TCP 栈比 macOS
       * 更倾向回 RST，所以先在那里暴露）。改成 `resume()`：不再收集数据，
       * 只是把客户端已经/正在发的字节丢掉，让它正常写完并读到这个 413。
       * 上限仍是 maxBytes，所以不会有人靠超大 body 拖住我们。
       */
      req.resume()
      reject(new RequestBodyTooLargeError())
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > maxBytes) {
        chunks.length = 0
        // 同上：排空而不是暂停，否则客户端拿不到这个 413。
        req.resume()
        reject(new RequestBodyTooLargeError())
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })
}

function rangeToSec(input: string, endOfUnit = false): number | null {
  const m = input.match(/^(\d{4})-(\d{2})-(\d{2})(?:\/(\d{2}):(\d{2}))?$/)
  if (!m) return null
  const [, y, mo, d, hStr, miStr] = m
  const hasTime = hStr !== undefined

  let hh: number, mi: number, ss: number, ms: number
  if (hasTime) {
    hh = Number(hStr)
    mi = Number(miStr)
    ss = endOfUnit ? 59 : 0
    ms = endOfUnit ? 999 : 0
  } else if (endOfUnit) {
    hh = 23
    mi = 59
    ss = 59
    ms = 999
  } else {
    hh = 0
    mi = 0
    ss = 0
    ms = 0
  }

  const date = new Date(Number(y), Number(mo) - 1, Number(d), hh, mi, ss, ms)
  return Math.floor(date.getTime() / 1000)
}

function parseTimeRange(value: string | null): { startTime?: number; endTime?: number } {
  if (!value) return {}
  const trimmed = value.trim()
  if (!trimmed) return {}

  if (/^\d{10,13}$/.test(trimmed)) {
    const n = Number(trimmed)
    if (!Number.isFinite(n)) return {}
    return { startTime: n > 1e12 ? Math.floor(n / 1000) : Math.floor(n) }
  }

  if (trimmed.includes('~')) {
    const [a, b] = trimmed.split('~').map((s) => s.trim())
    const start = rangeToSec(a, false)
    const end = rangeToSec(b, true)
    return {
      startTime: start ?? undefined,
      endTime: end ?? undefined
    }
  }

  const start = rangeToSec(trimmed, false)
  const end = rangeToSec(trimmed, true)
  return {
    startTime: start ?? undefined,
    endTime: end ?? undefined
  }
}

function parseNumeric(value: string | null, fallback: number): number {
  if (!value) return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function getApplicationVersion(): string {
  try {
    return typeof app.getVersion === 'function' ? app.getVersion() : 'unknown'
  } catch {
    return 'unknown'
  }
}

const routes: Record<string, RouteHandler> = {
  '/api/v1/health': withMethods(['GET'], ({ res }) => {
    const skill = skillResourceService.getStatus()
    sendJson(res, 200, {
      ok: true,
      ready: isReady(),
      service: 'TraceMemo Reader',
      version: getApplicationVersion(),
      skill: {
        name: skill.name || READER_SKILL_NAME,
        version: skill.version || null,
        available: skill.available
      },
      timestamp: new Date().toISOString()
    })
  }),

  // 外部 Agent 的版本自检与自助更新入口：返回当前 SKILL.md 全文，不返回本地路径。
  '/api/v1/skill/tracememo-reader': withMethods(['GET'], ({ res }) => {
    const document = skillResourceService.getDocument()
    if (!document) {
      return sendJson(res, 503, {
        error: 'skill_unavailable',
        message: '未找到本机 TraceMemo Reader Skill 文件，请确认应用安装是否完整。'
      })
    }
    sendJson(res, 200, {
      name: document.name,
      version: document.version || null,
      contentHash: document.contentHash,
      modifiedAt: document.modifiedAt,
      markdown: document.markdown
    })
  }),

  // 返回找歌 Skill 与配套脚本全文（不暴露本机绝对路径），供 Agent 按需拉取使用。
  '/api/v1/skill/wechat-music-finder': withMethods(['GET'], ({ res }) => {
    const bundle = skillResourceService.getMusicFinderBundle()
    if (!bundle) {
      return sendJson(res, 503, {
        error: 'skill_unavailable',
        message: '未找到本机 WeChat Music Finder Skill 文件，请确认应用安装是否完整。'
      })
    }
    sendJson(res, 200, {
      name: bundle.name,
      version: bundle.version || null,
      contentHash: bundle.contentHash,
      modifiedAt: bundle.modifiedAt,
      markdown: bundle.markdown,
      files: bundle.files
    })
  }),

  '/api/v1/current_time': withMethods(['GET'], ({ res }) => {
    const now = new Date()
    sendJson(res, 200, {
      time: now.toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      timestamp: Math.floor(now.getTime() / 1000),
      localDate: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')}`
    })
  }),

  '/api/v1/contact': withMethods(['GET'], async ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const filter = url.searchParams.get('filter') || undefined
    const type = url.searchParams.get('type') || undefined
    // Use the hydrated data source: on macOS the session cache only carries raw
    // ids until display names / contact identities are hydrated, so the sync
    // `listContacts` would miss nickname and remark matches (Issue #51).
    let contacts = await listContactsAsync(filter)
    if (type === 'user' || type === 'group') {
      contacts = contacts.filter((c) => c.type === type)
    }
    sendJson(res, 200, { count: contacts.length, contacts })
  }),

  '/api/v1/chatroom': withMethods(['GET'], async ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const keyword = url.searchParams.get('keyword') || ''
    // Same hydration requirement as /api/v1/contact: group display names are
    // exactly the fields that stay un-hydrated on macOS.
    let groups = (await listContactsAsync()).filter((c) => c.type === 'group')
    if (keyword) {
      const lower = keyword.toLowerCase()
      groups = groups.filter(
        (c) =>
          c.m_nsNickName.toLowerCase().includes(lower) ||
          c.m_nsUsrName.toLowerCase().includes(lower)
      )
    }
    sendJson(res, 200, { count: groups.length, chatrooms: groups })
  }),

  '/api/v1/recent_chat': withMethods(['GET'], ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const limit = parseNumeric(url.searchParams.get('limit'), 50)
    const items = listRecentChat(limit)
    sendJson(res, 200, { count: items.length, items })
  }),

  '/api/v1/chatlog': withMethods(['GET'], async ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const talker = url.searchParams.get('talker')
    if (!talker) return sendError(res, 400, '缺少必要参数 talker')

    const resolved = resolveMd5(talker)
    if (!resolved) return sendError(res, 404, `未找到会话: ${talker}`)

    const timeParam = url.searchParams.get('time')
    const startParam = url.searchParams.get('startTime')
    const endParam = url.searchParams.get('endTime')

    let startTime: number | undefined
    let endTime: number | undefined
    if (timeParam) {
      const range = parseTimeRange(timeParam)
      startTime = range.startTime
      endTime = range.endTime
    } else {
      if (startParam) {
        const r = parseTimeRange(startParam)
        startTime = r.startTime
      }
      if (endParam) {
        const r = parseTimeRange(endParam)
        endTime = r.endTime
      }
    }

    // A quiet time window can fall back to a long native history scan. Use the
    // asynchronous, time-filtered shard reader so it cannot block /health or the UI.
    const messages = await listMessagesAsync(
      resolved.md5,
      startTime,
      endTime,
      undefined,
      String(res.getHeader('X-Request-Id') || '')
    )
    sendJson(res, 200, {
      contact: resolved,
      query: { talker, time: timeParam, startTime, endTime },
      count: messages.length,
      messages: messages.map((message) =>
        sanitizeChatlogMessage(
          withChatlogVoiceTranscript(resolved.md5, message) as unknown as Record<string, unknown>
        )
      )
    })
  }),

  '/api/v1/group_snapshot': withMethods(['GET'], ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const md5 = url.searchParams.get('md5')
    if (!md5) return sendError(res, 400, '缺少必要参数 md5')
    const snapshot = getGroupSnapshot(md5)
    if (!snapshot) return sendError(res, 404, `未找到群聊: ${md5}`)
    sendJson(res, 200, snapshot)
  }),

  '/api/v1/resolve': withMethods(['GET'], ({ res, url }) => {
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    const q = url.searchParams.get('q')
    if (!q) return sendError(res, 400, '缺少必要参数 q')
    const contact = resolveMd5(q)
    if (!contact) return sendError(res, 404, `未匹配到联系人: ${q}`)
    sendJson(res, 200, contact)
  }),

  '/api/v1/report': withMethods(['POST'], async ({ req, res, body }) => {
    if (req.method !== 'POST') return sendError(res, 405, '需要 POST 请求')
    if (!isReady()) return sendError(res, 503, 'TraceMemo 数据库未初始化')
    if (typeof body !== 'string' || !body.trim()) {
      return sendError(res, 400, '请求体为空,需 POST GroupReportExportRequest JSON')
    }
    let request: GroupReportExportRequest
    try {
      request = JSON.parse(body) as GroupReportExportRequest
    } catch (error) {
      return sendError(
        res,
        400,
        '请求体 JSON 解析失败',
        error instanceof Error ? error.message : String(error)
      )
    }
    if (!request?.report || !request?.metadata) {
      return sendError(res, 400, '请求体需包含 report 和 metadata 字段')
    }
    if (request.templateRef !== undefined) {
      return sendError(res, 400, 'HTTP API 暂不支持外部日报模板，请使用内置 templateId', {
        code: 'external_template_unsupported'
      })
    }
    const result = await exportGroupReport(request)
    sendJson(res, result.success ? 200 : 500, result)
  }),

}

const MEDIA_ROUTE_PREFIX = '/api/v1/media/'
const QUERY_ROUTE_PREFIX = '/api/v1/query/'

function queryStatusCode(status: string): number {
  if (status === 'completed') return 200
  if (status === 'contact_not_found') return 404
  if (status === 'ambiguous_contact') return 409
  if (status === 'knowledge_unavailable') return 503
  if (status === 'voice_model_not_ready' || status === 'voice_transcription_unavailable') return 503
  if (status === 'busy') return 429
  if (status === 'retrieval_incomplete') return 206
  return 400
}

function createQueryRoute(pathname: string, api: LocalQueryApiService): RouteHandler | undefined {
  if (pathname === '/api/v1/query/capabilities') {
    return withMethods(['GET'], ({ res }) => {
      return sendJson(res, 200, api.capabilities())
    })
  }
  type QueryOperationResult =
    | Awaited<ReturnType<LocalQueryApiService['messages']>>
    | Awaited<ReturnType<LocalQueryApiService['search']>>
    | Awaited<ReturnType<LocalQueryApiService['context']>>
    | Awaited<ReturnType<LocalQueryApiService['overview']>>
    | Awaited<ReturnType<LocalQueryApiService['transcribeVoice']>>
  const operations: Record<string, (payload: unknown) => Promise<QueryOperationResult>> = {
    '/api/v1/query/messages': (payload) =>
      api.messages(payload as Parameters<LocalQueryApiService['messages']>[0]),
    '/api/v1/query/search': (payload) =>
      api.search(payload as Parameters<LocalQueryApiService['search']>[0]),
    '/api/v1/query/message-context': (payload) =>
      api.context(payload as Parameters<LocalQueryApiService['context']>[0]),
    '/api/v1/query/conversation-overview': (payload) =>
      api.overview(payload as Parameters<LocalQueryApiService['overview']>[0]),
    '/api/v1/query/voice-transcribe': (payload) =>
      api.transcribeVoice(payload as Parameters<LocalQueryApiService['transcribeVoice']>[0])
  }
  const operation = operations[pathname]
  if (!operation) return undefined
  return withMethods(['POST'], async ({ res, body }) => {
    let payload: unknown
    try { payload = JSON.parse(typeof body === 'string' ? body : '') } catch { return sendError(res, 400, 'invalid_request') }
    if (!payload || typeof payload !== 'object') return sendError(res, 400, 'invalid_request')
    try {
      const result = await operation(payload)
      if ('retryAfterSeconds' in result && typeof result.retryAfterSeconds === 'number') {
        res.setHeader('Retry-After', String(result.retryAfterSeconds))
      }
      return sendJson(res, queryStatusCode(result.status), result)
    } catch (error) {
      return sendError(res, 400, error instanceof Error ? error.message : 'invalid_request')
    }
  })
}

function createMediaRoute(
  mediaProvider: (messageId: string) => Promise<HttpImageResult>
): RouteHandler {
  return withMethods(['GET', 'HEAD'], async ({ req, res, url }) => {
    const encodedMessageId = url.pathname.slice(MEDIA_ROUTE_PREFIX.length)
    let messageId: string
    try {
      messageId = decodeURIComponent(encodedMessageId)
    } catch {
      return sendError(res, 422, 'messageId 格式无效')
    }
    if (!messageId || messageId.includes('/') || messageId.includes('\\')) {
      return sendError(res, 422, 'messageId 格式无效')
    }
    try {
      const result = await mediaProvider(messageId)
      if (req.method === 'HEAD') {
        res.writeHead(200, {
          'Content-Type': result.mimeType,
          'Content-Length': result.buffer.length,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff'
        })
        res.end()
        return
      }
      sendBinary(res, 200, result)
    } catch (error) {
      if (error instanceof HttpMediaError) {
        const status =
          error.code === 'NOT_READY'
            ? 503
            : error.code === 'NOT_IMAGE'
              ? 422
              : error.code === 'NOT_FOUND'
                ? 404
                : 500
        return sendError(res, status, error.message)
      }
      safeError('[HttpServer] media request failed:', error)
      return sendError(res, 500, '图片读取失败')
    }
  })
}

function createAgentApiService(options: HttpServerOptions): LocalAgentApiService {
  const groupStats = options.groupStatsService || configuredGroupStatsService
  return options.agentApiService || new LocalAgentApiService({
    automationRuleStore,
    automationExecutionLogService,
    listContacts: listContactsAsync,
    isDatabaseReady: isReady,
    getAgentHubStatus: () => ({ connector: 'disabled' }),
    getVersion: options.appVersionProvider || getApplicationVersion,
    getPersonalWechatCapability: async () => ({
      supported:false, ready:false, status:'error' as const,
      capabilities:{text:false,image:false,voice:false}
    }),
    ...(groupStats ? { getGroupMemberStats: (query) => groupStats.getMemberStats(query) } : {})
  })
}

function sendAgentApiError(res: ServerResponse, error: unknown): void {
  const requestId = String(res.getHeader('X-Request-Id') || '')
  if (error instanceof LocalAgentApiError) {
    sendAgentHttpError(res, error.status, error.code, error.message, error.details)
    return
  }
  if (error instanceof AutomationRulePersistenceError) {
    sendAgentHttpError(res, 500, 'PERSISTENCE_FAILED', '自动化规则未能保存到本地')
    return
  }
  safeError(`[HttpServer requestId=${requestId}] Agent API request failed:`, error)
  sendAgentHttpError(res, 500, 'INTERNAL_ERROR', 'Agent API 请求失败')
}

async function handleAgentApi<T>(
  res: ServerResponse,
  operation: () => Promise<T> | T,
  respond: (value: T) => void
): Promise<void> {
  try {
    respond(await operation())
  } catch (error) {
    sendAgentApiError(res, error)
  }
}

function createAgentApiRoute(
  pathname: string,
  api: LocalAgentApiService
): RouteHandler | undefined {
  if (pathname === '/api/v1/capabilities') {
    return withMethods(['GET'], ({ res }) =>
      void handleAgentApi(res, () => api.getCapabilities(), (capabilities) =>
        sendJson(res, 200, {
          ...capabilities,
          automations: { supported: false, available: false, ruleTypes: [], operations: [] },
          wechat: { personal: { supported:false, available:false }, ilink: { supported:false, available:false } }
        })
      )
    )
  }


  const groupStatsPrefix = '/api/v1/groups/'
  if (pathname.startsWith(groupStatsPrefix)) {
    const segments = pathname.slice(groupStatsPrefix.length).split('/')
    if (segments.length === 2 && segments[1] === 'member-stats' && segments[0]) {
      let conversationId: string
      try {
        conversationId = decodeURIComponent(segments[0])
      } catch {
        return undefined
      }
      return withMethods(['GET'], ({ res, url }) =>
        void handleAgentApi(
          res,
          () => api.getGroupMemberStats(conversationId, url.searchParams),
          (result) => sendJson(res, 200, result)
        )
      )
    }
  }

  return undefined
}

const MESSAGE_EVENTS_ROUTE = '/api/v1/events/messages'
const DEFAULT_MESSAGE_EVENTS_HEARTBEAT_MS = 15_000
const MESSAGE_EVENTS_MAX_FILTERS = 20

/** SSE 连接句柄：`close` 优雅结束，`destroy` 用于服务停止时强制释放。 */
interface MessageEventStreamHandle {
  close(): void
  destroy(): void
}

function writeSseFrame(
  res: ServerResponse,
  frame: { id?: string; event?: string; data?: unknown }
): boolean {
  try {
    let text = ''
    if (frame.id) text += `id: ${frame.id}\n`
    if (frame.event) text += `event: ${frame.event}\n`
    if (frame.data !== undefined) text += `data: ${JSON.stringify(frame.data)}\n`
    res.write(`${text}\n`)
    return true
  } catch {
    return false
  }
}

/**
 * 解析会话过滤参数。
 *
 * 只接受 `conversation_id` / `conversation_ids`（可重复、可逗号分隔），
 * 值必须是会话 md5 —— 与 `messageRef.c` 同口径。username 不接受：
 * 事件层无法把 username 当作稳定会话标识交给下游。
 */
function parseConversationFilter(url: URL): string[] {
  const raw = [
    ...url.searchParams.getAll('conversation_id'),
    ...url.searchParams.getAll('conversation_ids')
  ]
  const ids: string[] = []
  for (const value of raw) {
    for (const part of value.split(',')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(trimmed)) {
        throw new Error('会话标识格式无效：需要 conversation md5')
      }
      if (!ids.includes(trimmed)) ids.push(trimmed)
    }
  }
  if (ids.length > MESSAGE_EVENTS_MAX_FILTERS) {
    throw new Error(`conversation_id 最多 ${MESSAGE_EVENTS_MAX_FILTERS} 个`)
  }
  return ids
}

function createMessageEventsRoute(
  pathname: string,
  brokerProvider: () => MessageEventBroker | undefined,
  trackStream: (handle: MessageEventStreamHandle) => () => void,
  heartbeatMs: number
): RouteHandler | undefined {
  if (pathname !== MESSAGE_EVENTS_ROUTE) return undefined

  return withMethods(['GET'], async ({ req, res, url }) => {
    const broker = brokerProvider()
    if (!broker) {
      return sendJson(res, 503, {
        error: 'events_unavailable',
        message: '实时消息事件服务尚未就绪'
      })
    }

    let conversationIds: string[]
    try {
      conversationIds = parseConversationFilter(url)
    } catch (error) {
      return sendError(res, 400, error instanceof Error ? error.message : String(error))
    }

    const headerLastEventId = req.headers['last-event-id']
    const lastEventId =
      (typeof headerLastEventId === 'string' ? headerLastEventId : undefined) ||
      url.searchParams.get('last_event_id') ||
      undefined
    const backfillEnabled = url.searchParams.get('backfill') !== '0'
    const filterMode = conversationIds.length > 0 ? 'conversation' : 'all'

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Request-Id': String(res.getHeader('X-Request-Id') || '')
    })
    res.flushHeaders?.()
    req.socket?.setNoDelay(true)
    // 重连间隔由服务端给出，客户端不必自己猜。
    res.write('retry: 3000\n\n')

    let closed = false
    let subscription: MessageSubscription | null = null
    let heartbeat: ReturnType<typeof setInterval> | null = null
    let untrack: (() => void) | null = null

    const cleanup = (): void => {
      if (closed) return
      closed = true
      if (heartbeat) {
        clearInterval(heartbeat)
        heartbeat = null
      }
      subscription?.close()
      untrack?.()
      try {
        res.end()
      } catch {
        // 连接可能已经被对端关掉，这里只是幂等收尾。
      }
    }

    const destroy = (): void => {
      cleanup()
      try {
        res.destroy()
      } catch {
        // 同上。
      }
    }

    untrack = trackStream({ close: cleanup, destroy })
    req.on('close', cleanup)
    res.on('close', cleanup)
    res.on('error', cleanup)

    try {
      subscription = broker.subscribe(
        { conversationIds, lastEventId, backfill: backfillEnabled },
        {
          onStatus(status: MessageBrokerStatus & { subscriptionId: string }) {
            writeSseFrame(res, {
              event: 'status',
              data: {
                ...status,
                filter: filterMode,
                conversationCount: conversationIds.length,
                heartbeatMs,
                backfill: backfillEnabled ? 'enabled' : 'disabled'
              }
            })
          },
          onEvent(event: MessageEventRecord, origin: 'live' | 'replay' | 'db_backfill') {
            if (closed) return
            if (
              !writeSseFrame(res, {
                id: String(event.seq),
                event: 'message',
                data: { ...event, origin }
              })
            ) {
              cleanup()
            }
          },
          onGap(gap: MessageGap) {
            writeSseFrame(res, { event: 'gap', data: gap })
          },
          onBackfill(report: MessageBackfillReport) {
            // 明确告知客户端这次回补是否被上限截断，不能把部分回补当成全部。
            writeSseFrame(res, { event: 'backfill', data: report })
          }
        }
      )
    } catch (error) {
      writeSseFrame(res, {
        event: 'error',
        data: {
          error: 'too_many_subscribers',
          message: error instanceof Error ? error.message : String(error)
        }
      })
      cleanup()
      return
    }

    let lastDatabase = broker.status().database
    heartbeat = setInterval(() => {
      if (closed) return
      res.write(`: heartbeat ${Date.now()}\n\n`)
      /*
       * 数据库断开/重连不是错误，是订阅状态的一部分：
       * 只在这个状态真的变化时补发一条 status，避免每 15s 刷一次无信息事件。
       */
      const nextDatabase = broker.status().database
      if (nextDatabase !== lastDatabase) {
        lastDatabase = nextDatabase
        writeSseFrame(res, {
          event: 'status',
          data: { ...broker.status(), subscriptionId: subscription?.id ?? '', filter: filterMode }
        })
      }
    }, heartbeatMs)
    heartbeat.unref?.()
  })
}

/** 记录 → 对外视图。`triggerKey` 属于内部幂等键，不对外暴露。 */
function requestIdFor(req: IncomingMessage): string {
  const incoming = req.headers['x-request-id']
  return typeof incoming === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(incoming)
    ? incoming
    : crypto.randomUUID()
}

function isAgentApiPath(pathname: string): boolean {
  return pathname === '/api/v1/capabilities' ||
    pathname.startsWith('/api/v1/groups/') ||
    pathname === '/api/v1/automations' ||
    pathname.startsWith('/api/v1/automations/')
}

export function startHttpServer(
  host: string = DEFAULT_HTTP_HOST,
  port: number = DEFAULT_HTTP_PORT,
  options: HttpServerOptions = {}
): Promise<HttpServerHandle> {
  const tokenProvider = options.tokenProvider || (() => apiTokenStore.getTokenForAuthentication())
  const mediaProvider = options.mediaProvider || readImageMedia
  const queryApi = options.queryApiService || configuredQueryApiService || new LocalQueryApiService()
  const agentApi = createAgentApiService(options)
  const messageEventBroker = options.messageEventBroker
    ? () => options.messageEventBroker
    : () => configuredMessageEventBroker
  const messageEventsHeartbeatMs =
    options.messageEventsHeartbeatMs ?? DEFAULT_MESSAGE_EVENTS_HEARTBEAT_MS
  /** 活着的 SSE 连接。`server.close()` 会等长连接自然结束，必须先主动释放。 */
  const eventStreams = new Set<MessageEventStreamHandle>()
  return new Promise((resolve, reject) => {
    const server: Server = http.createServer(async (req, res) => {
      const requestId = requestIdFor(req)
      res.setHeader('X-Request-Id', requestId)
      let agentApiRequest = false
      try {
        const url = new URL(req.url || '/', `http://${host}:${port}`)
        agentApiRequest = isAgentApiPath(url.pathname)
        if (!applyCorsHeaders(req, res)) {
          if (agentApiRequest) {
            return sendAgentHttpError(res, 403, 'FORBIDDEN', 'Origin 不允许访问本地 API')
          }
          return sendError(res, 403, 'Origin 不允许访问本地 API')
        }
        if (req.method === 'OPTIONS') {
          res.writeHead(204)
          return res.end()
        }
        const handler =
          routes[url.pathname] ||
          createAgentApiRoute(url.pathname, agentApi) ||
          createMessageEventsRoute(
            url.pathname,
            messageEventBroker,
            (handle) => {
              eventStreams.add(handle)
              return () => eventStreams.delete(handle)
            },
            messageEventsHeartbeatMs
          ) ||
          (url.pathname.startsWith(QUERY_ROUTE_PREFIX)
            ? createQueryRoute(url.pathname, queryApi)
            : undefined) ||
          (url.pathname.startsWith(MEDIA_ROUTE_PREFIX)
            ? createMediaRoute(mediaProvider)
            : undefined)
        if (!handler) {
          if (agentApiRequest) {
            return sendAgentHttpError(res, 404, 'NOT_FOUND', `端点不存在: ${url.pathname}`)
          }
          return sendError(res, 404, `端点不存在: ${url.pathname}`)
        }
        if (!handler.allowedMethods.includes(req.method as HttpMethod)) {
          if (agentApiRequest) {
            res.setHeader('Allow', handler.allowedMethods.join(', '))
            return sendAgentHttpError(
              res,
              405,
              'METHOD_NOT_ALLOWED',
              `请求方法不受支持；允许的方法：${handler.allowedMethods.join(', ')}`,
              { allowedMethods: handler.allowedMethods }
            )
          }
          return sendMethodNotAllowed(res, handler.allowedMethods)
        }
        if (url.pathname !== '/api/v1/health' && !isAuthorized(req, tokenProvider())) {
          if (agentApiRequest) {
            return sendAgentHttpError(res, 401, 'UNAUTHORIZED', 'Valid API token required')
          }
          return sendUnauthorized(res)
        }
        let body: string | undefined
        if (req.method && req.method !== 'GET' && req.method !== 'HEAD') {
          body = await readBody(req)
        }
        const ctx: RouteContext = { req, res, url, body }
        await handler(ctx)
      } catch (error) {
        if (error instanceof RequestBodyTooLargeError) {
          res.setHeader('Connection', 'close')
          res.shouldKeepAlive = false
          if (agentApiRequest) {
            sendAgentHttpError(res, 413, 'PAYLOAD_TOO_LARGE', '请求体不能超过 1 MiB')
            return
          }
          sendError(res, 413, '请求体不能超过 1 MiB')
          return
        }
        safeError(`[HttpServer requestId=${requestId}] 请求处理失败:`, error)
        if (!res.headersSent) {
          if (agentApiRequest) {
            sendAgentHttpError(res, 500, 'INTERNAL_ERROR', 'Agent API 请求失败')
            return
          }
          sendError(res, 500, error instanceof Error ? error.message : String(error))
        }
      }
    })

    server.once('error', (error: NodeJS.ErrnoException) => {
      const message =
        error.code === 'EADDRINUSE'
          ? `端口 ${port} 已被占用,请关闭占用进程或在设置中更换端口`
          : error.message
      reject(Object.assign(error, { friendlyMessage: message }))
    })
    server.listen(port, host, () => {
      server.off('error', () => undefined)
      const actualPort = (server.address() as { port: number } | null)?.port ?? port
      safeLog(`[HttpServer] Listening on http://${host}:${actualPort}`)
      resolve({
        host,
        port: actualPort,
        close: () =>
          new Promise<void>((res) => {
            let settled = false
            const finish = (): void => {
              if (settled) return
              settled = true
              clearTimeout(timer)
              res()
            }
            // HTTP keep-alive 或长连接会阻塞 server.close()，退出时主动断开全部连接。
            const timer = setTimeout(finish, 1_500)
            // SSE 是长连接：先按订阅句柄释放，再交给 server.close 收尾。
            for (const stream of eventStreams) stream.destroy()
            eventStreams.clear()
            server.close(() => finish())
            server.closeIdleConnections?.()
            server.closeAllConnections?.()
          })
      })
    })
  })
}

export interface ApiServerState {
  running: boolean
  host: string
  port: number
  error?: string
}

let singleton: HttpServerHandle | null = null
let singletonState: ApiServerState = {
  running: false,
  host: DEFAULT_HTTP_HOST,
  port: DEFAULT_HTTP_PORT
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export const apiServer = {
  isRunning(): boolean {
    return singleton !== null
  },

  getState(): ApiServerState {
    return { ...singletonState }
  },

  async start(
    host: string = DEFAULT_HTTP_HOST,
    port: number = DEFAULT_HTTP_PORT
  ): Promise<ApiServerState> {
    if (singleton) {
      return this.getState()
    }

    const token = apiTokenStore.ensureToken()
    if (!token.success) {
      singletonState = {
        running: false,
        host,
        port,
        error: token.error || 'API Token 安全存储不可用'
      }
      return { ...singletonState }
    }

    const maxAttempts = 4
    let lastError: (NodeJS.ErrnoException & { friendlyMessage?: string }) | null = null
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        singleton = await startHttpServer(host, port, {
          tokenProvider: () => apiTokenStore.getTokenForAuthentication()
        })
        singletonState = {
          running: true,
          host: singleton.host,
          port: singleton.port
        }
        safeLog(`[ApiServer] started on http://${singleton.host}:${singleton.port}`)
        return { ...singletonState }
      } catch (error) {
        lastError = error as NodeJS.ErrnoException & { friendlyMessage?: string }
        if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || attempt === maxAttempts) break
        // Brief wait to let the OS release the port (TIME_WAIT / concurrent dev session).
        await sleep(400 * attempt)
      }
    }

    const message =
      lastError?.friendlyMessage ||
      (lastError instanceof Error ? lastError.message : String(lastError)) ||
      'API 启动失败'
    singletonState = {
      running: false,
      host,
      port,
      error: message
    }
    safeError('[ApiServer] start failed:', message)
    return { ...singletonState }
  },

  async stop(): Promise<ApiServerState> {
    if (!singleton) {
      return this.getState()
    }
    try {
      await singleton.close()
    } catch (error) {
      safeWarn('[ApiServer] close failed:', error)
    }
    singleton = null
    singletonState = { ...singletonState, running: false }
    safeLog('[ApiServer] stopped')
    return { ...singletonState }
  }
}
