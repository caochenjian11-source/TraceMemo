import { contextBridge,ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'
import type {
  GroupReportExportRequest,
  GroupReportRenderSnapshotExportRequest
} from '../shared/group-report'
import type { ReportTemplateOperationResult } from '../shared/report-template-package'
import type { MessagesAroundResult } from '../shared/types'
import type {
  ReportTemplateCatalogInstallResult,
  ReportTemplateCatalogResult
} from '../shared/report-template-market'
import type {
  SaveGeneratedReportRequest,
  UpdateGeneratedReportTemplateRequest
} from '../shared/report-history'
import type {
  AIChatRequestOptions,AIProviderConfig,
  AIVisionTestRequest,
  LegacyAIConfig
} from '../shared/ai-provider'
import type {
  ImageAnalysisRequest,
  ImageAnalysisResponse,
  ImageCandidate,
  ImageCandidateQuery,
  ImageInsight
} from '../shared/image-insight'
import type { SystemOcrCapability,SystemOcrRequest,SystemOcrResult } from '../shared/system-ocr'
import type {
  ImageTextIndexCountResult,
  ImageTextIndexRepairResult,
  ImageTextIndexStartOptions,
  ImageTextIndexStatus
} from '../shared/image-text-index'
import type { PersonalWechatSendCapability } from '../shared/personal-wechat'
import type { AppLogEntry } from '../shared/app-log'
import type { GroupMemberStatsQuery,GroupMemberStatsResult } from '../shared/group-stats'
import type { ActionLogEntry } from '../shared/action-log'
import type { CacheClearScope,CacheSummary } from '../shared/cache'
import type {
  IndexStorageActionResult,
  IndexStoragePrepareOutcome,
  IndexStorageSelectDirectoryResult,
  IndexStorageSummary
} from '../shared/index-storage'
import type { ExportRequest,ExportJobProgress } from '../shared/export'
import type { ImageDecoderSelectionResult,ImageDecoderStatus } from '../shared/image-decryption'
import type { ImageDebugInfoRequest,ImageDebugInfoResult } from '../shared/image-debug-info'
import type {
  AutoDownloadOriginalImageScope,
  AutoDownloadOriginalImageStatus,
  DownloadOriginalImageRequest,
  DownloadOriginalImageResult,
  DownloadVideoRequest,
  DownloadVideoResult,
  ImageMessageXmlRequest,
  ImageMessageXmlResult,
  OriginalImageDownloadedEvent,
  SetAutoDownloadOriginalImageResult,
  VideoDownloadedEvent
} from '../shared/image-message-xml'
import type { AccountDiscoveryResult } from '../shared/database-key'
import type {
  VoiceBatchConversationSummary,
  VoiceBatchPreflight,
  VoiceBatchProgress,
  VoiceBatchRequest,
  VoiceMessageReference,
  VoiceModelDownloadResult,
  VoiceModelProgressEvent,
  VoiceModelStatus,
  VoiceRecognitionResult,
  VoiceTranscriptSnapshot
} from '../shared/voice-recognition'
import type {
  KnowledgeIndexScope,
  KnowledgeRuntimeStatus,
  KnowledgeSearchIpcRequest,
  KnowledgeSearchIpcResult
} from '../shared/knowledge'
import type {
  ConversationMessageCountEntry,
  ConversationMessageCountSnapshot
} from '../shared/conversation-message-count'
import type {
  PublishWechatShareCardRequest,
  WechatShareServiceConfig
} from '../shared/wechat-share-card'
import type { ExtensionChangedEvent } from '../shared/extensions/ipc'
import type {
  ExtensionInstallResult,
  ExtensionLogEntry,
  ExtensionNotificationItem,
  ExtensionNotificationSummary,
  ExtensionOperationResult,
  ExtensionPageDescriptor,
  ExtensionPageRequest,
  ExtensionPageResponse,
  ExtensionActionInfo,ExtensionSystemHealth,
  InstalledExtension,
  PinnedExtensionNavItem
} from '../shared/extensions/types'
import type { ExtensionTemplateStatus } from '../shared/extensions/templates'
import type {
  ExtensionRouteRecord,
  ExtensionRoutingEntry,
  ExtensionRoutingMode,
  ExtensionRoutingSnapshot
} from '../shared/extensions/routing'

// 渲染器的自定义 API
const api = {
  writeAppLog: (entry: AppLogEntry) => ipcRenderer.invoke('app-log:write', entry),
  getAppLogPath: () => ipcRenderer.invoke('app-log:getPath'),
  revealAppLog: () => ipcRenderer.invoke('app-log:reveal'),
  getCacheSummary: (): Promise<CacheSummary> => ipcRenderer.invoke('cache:getSummary'),
  clearCache: (scope: CacheClearScope): Promise<CacheSummary> =>
    ipcRenderer.invoke('cache:clear', scope),
  openKnowledgeDirectory: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('cache:openKnowledgeDirectory'),
  // ---- 本地索引存储位置（Issue #86）----
  getIndexStorageSummary: (): Promise<IndexStorageSummary> =>
    ipcRenderer.invoke('index-storage:getSummary'),
  chooseIndexStorageDirectory: (): Promise<IndexStorageSelectDirectoryResult> =>
    ipcRenderer.invoke('index-storage:chooseDirectory'),
  prepareIndexStorageMigration: (parentDirectory: string): Promise<IndexStoragePrepareOutcome> =>
    ipcRenderer.invoke('index-storage:prepare', parentDirectory),
  prepareIndexStorageRestoreDefault: (): Promise<IndexStoragePrepareOutcome> =>
    ipcRenderer.invoke('index-storage:prepareRestoreDefault'),
  discardIndexStoragePlan: (): Promise<IndexStorageActionResult> =>
    ipcRenderer.invoke('index-storage:discard'),
  restartForIndexStorageMigration: (): Promise<IndexStorageActionResult> =>
    ipcRenderer.invoke('index-storage:restart'),
  cleanupIndexStorageSource: (): Promise<IndexStorageActionResult> =>
    ipcRenderer.invoke('index-storage:cleanupSource'),
  rebindIndexStorage: (): Promise<IndexStorageActionResult> =>
    ipcRenderer.invoke('index-storage:rebind'),
  openIndexStorageDirectory: (): Promise<IndexStorageActionResult> =>
    ipcRenderer.invoke('index-storage:openDirectory'),
  initDb: (key: string, accountRoot: string) => ipcRenderer.invoke('db:init', key, accountRoot),
  discoverAccounts: (inputPath: string): Promise<AccountDiscoveryResult> =>
    ipcRenderer.invoke('accounts:discover', inputPath),
  getBootstrapCache: () => ipcRenderer.invoke('db:getBootstrapCache'),
  getStartupCache: () => ipcRenderer.invoke('db:getStartupCache'),
  getContacts: (filter?: string) => ipcRenderer.invoke('db:getContacts', filter),
  getConversationActivity: (): Promise<Record<string, number>> =>
    ipcRenderer.invoke('db:conversationActivity'),
  getContactAvatars: (usernames: string[], options?: { refresh?: boolean }) =>
    ipcRenderer.invoke('db:getContactAvatars', usernames, options),
  getCachedMessages: (userMd5: string, startTime?: number, endTime?: number) =>
    ipcRenderer.invoke('db:getCachedMessages', userMd5, startTime, endTime),
  getCachedMessagePage: (userMd5: string, startTime?: number, endTime?: number) =>
    ipcRenderer.invoke('db:getCachedMessagePage', userMd5, startTime, endTime),
  getMessages: (
    userMd5: string,
    startTime?: number,
    endTime?: number,
    options?: { limit?: number }
  ) => ipcRenderer.invoke('db:getMessages', userMd5, startTime, endTime, options),
  /**
   * 跳转到证据的锚点读取：按稳定消息 id 在有界时间窗口内精确定位，
   * 返回 `found` 让 UI 能诚实降级（而不是假装跳成功）。
   */
  getMessagesAround: (
    userMd5: string,
    messageId: string,
    anchorSeconds?: number,
    radiusSeconds?: number
  ): Promise<MessagesAroundResult> =>
    ipcRenderer.invoke('db:getMessagesAround', userMd5, messageId, anchorSeconds, radiusSeconds),
  getGroupSnapshot: (userMd5: string) => ipcRenderer.invoke('db:getGroupSnapshot', userMd5),
  getGroupMemberStats: (request: GroupMemberStatsQuery): Promise<GroupMemberStatsResult> =>
    ipcRenderer.invoke('group-stats:getMemberStats', request),
  listWechatActionLogs: (): Promise<ActionLogEntry[]> =>
    ipcRenderer.invoke('wechat-action-log:list'),
  listExtensions: (): Promise<InstalledExtension[]> => ipcRenderer.invoke('extension:list'),
  getExtension: (extensionId: string): Promise<InstalledExtension | null> =>
    ipcRenderer.invoke('extension:get', extensionId),
  setExtensionEnabled: (extensionId: string, enabled: boolean): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:setEnabled', { id: extensionId, enabled }),
  getExtensionHealth: (): Promise<ExtensionSystemHealth> => ipcRenderer.invoke('extension:health'),
  grantExtensionPermissions: (
    extensionId: string,
    permissions: string[]
  ): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:grantPermissions', { id: extensionId, permissions }),
  revokeExtensionPermission: (
    extensionId: string,
    permission: string
  ): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:revokePermission', { id: extensionId, permission }),
  resetExtensionStorage: (extensionId: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:resetStorage', extensionId),
  listExtensionTemplates: (): Promise<ExtensionTemplateStatus[]> =>
    ipcRenderer.invoke('extension:templates'),
  installExtensionTemplate: (templateId: string): Promise<ExtensionInstallResult> =>
    ipcRenderer.invoke('extension:installTemplate', templateId),
  acknowledgeExtensionRecovery: (): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:acknowledgeRecovery'),
  acknowledgeExtensionStorage: (extensionId: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:acknowledgeStorage', extensionId),
  adoptExtensionCode: (extensionId: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:adoptInstalledCode', extensionId),
  rollbackExtensionUpgrade: (extensionId: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:rollbackUpgrade', extensionId),
  listExtensionActions: (): Promise<ExtensionActionInfo[]> =>
    ipcRenderer.invoke('extension:actions'),
  uninstallExtension: (extensionId: string, keepData = true): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:uninstall', { id: extensionId, keepData }),
  getExtensionLogs: (extensionId: string, limit?: number): Promise<ExtensionLogEntry[]> =>
    ipcRenderer.invoke('extension:getLogs', { id: extensionId, limit }),
  clearExtensionLogs: (extensionId: string): Promise<{ success: true }> =>
    ipcRenderer.invoke('extension:clearLogs', extensionId),
  getExtensionPageUrl: (extensionId: string, pageId?: string): Promise<ExtensionPageDescriptor> =>
    ipcRenderer.invoke('extension:getPageUrl', { id: extensionId, pageId }),
  extensionPageRequest: (request: ExtensionPageRequest): Promise<ExtensionPageResponse> =>
    ipcRenderer.invoke('extension:pageRequest', request),
  openExtensionDataDir: (extensionId: string): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('extension:openDataDir', extensionId),
  listPinnedExtensionNav: (): Promise<PinnedExtensionNavItem[]> =>
    ipcRenderer.invoke('extension:pinnedNavigation'),
  pinExtensionNav: (extensionId: string, pageId?: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:pinNavigation', { id: extensionId, pageId }),
  unpinExtensionNav: (extensionId: string): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:unpinNavigation', extensionId),
  reorderPinnedExtensionNav: (extensionIds: string[]): Promise<ExtensionOperationResult> =>
    ipcRenderer.invoke('extension:reorderNavigation', extensionIds),
  listExtensionNotifications: (extensionId?: string): Promise<ExtensionNotificationItem[]> =>
    ipcRenderer.invoke('extension:notificationsList', extensionId),
  getExtensionNotificationSummary: (): Promise<ExtensionNotificationSummary> =>
    ipcRenderer.invoke('extension:notificationsSummary'),
  markExtensionNotificationsRead: (payload: {
    id?: string
    extensionId?: string
    all?: boolean
  }): Promise<{ changed: number }> =>
    ipcRenderer.invoke('extension:notificationsMarkRead', payload),
  clearExtensionNotifications: (extensionId?: string): Promise<{ removed: number }> =>
    ipcRenderer.invoke('extension:notificationsClear', extensionId),
  getExtensionRoutingSnapshot: (): Promise<ExtensionRoutingSnapshot> =>
    ipcRenderer.invoke('extension:routingSnapshot'),
  setExtensionRoutingEnabled: (enabled: boolean): Promise<ExtensionRoutingSnapshot> =>
    ipcRenderer.invoke('extension:routingSetEnabled', { enabled }),
  updateExtensionRoutingEntry: (payload: {
    extensionId: string
    mode?: ExtensionRoutingMode
    priority?: number
  }): Promise<ExtensionRoutingSnapshot> =>
    ipcRenderer.invoke('extension:routingUpdateEntry', payload),
  reorderExtensionRouting: (
    entries: Array<Pick<ExtensionRoutingEntry, 'extensionId' | 'mode' | 'priority'>>
  ): Promise<ExtensionRoutingSnapshot> =>
    ipcRenderer.invoke('extension:routingReorder', { entries }),
  resetExtensionRouting: (): Promise<ExtensionRoutingSnapshot> =>
    ipcRenderer.invoke('extension:routingReset'),
  listExtensionRoutingRecords: (limit?: number): Promise<ExtensionRouteRecord[]> =>
    ipcRenderer.invoke('extension:routingRecords', { limit }),
  clearExtensionRoutingRecords: (): Promise<{ cleared: true }> =>
    ipcRenderer.invoke('extension:routingClearRecords'),
  simulateExtensionRouting: (payload: {
    conversationId: string
    text: string
    mentionsMe: boolean
    type?: string
    ignoreScope?: boolean
  }): Promise<ExtensionRouteRecord> => ipcRenderer.invoke('extension:routingSimulate', payload),
  onExtensionChanged: (callback: (event: ExtensionChangedEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ExtensionChangedEvent): void =>
      callback(payload)
    ipcRenderer.on('extension:changed', listener)
    return () => ipcRenderer.removeListener('extension:changed', listener)
  },
  search: (keyword: string) => ipcRenderer.invoke('db:search', keyword),
  searchKnowledge: (request: KnowledgeSearchIpcRequest): Promise<KnowledgeSearchIpcResult> =>
    ipcRenderer.invoke('knowledge:search', request),
  getKnowledgeStatus: (): Promise<KnowledgeRuntimeStatus> =>
    ipcRenderer.invoke('knowledge:getStatus'),
  startKnowledgeIndex: (): Promise<KnowledgeRuntimeStatus> =>
    ipcRenderer.invoke('knowledge:startIndex'),
  /**
   * 取消正在跑的索引 pass。返回 `cancelled: false` 表示请求时已经没有可取消的任务
   * （例如刚好自己跑完了）——UI 必须如实反映，而不是无条件显示"已取消"。
   */
  cancelKnowledgeIndex: (): Promise<{ cancellable: boolean; cancelled: boolean }> =>
    ipcRenderer.invoke('knowledge:cancelIndex'),
  onKnowledgeStatus: (callback: (status: KnowledgeRuntimeStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: KnowledgeRuntimeStatus): void =>
      callback(status)
    ipcRenderer.on('knowledge:status', listener)
    return () => ipcRenderer.removeListener('knowledge:status', listener)
  },
  /** 立即返回已知快照，未知项由 `onConversationMessageCounts` 补齐；null 是未知不是 0。 */
  getConversationMessageCounts: (
    conversationIds: string[]
  ): Promise<ConversationMessageCountSnapshot> =>
    ipcRenderer.invoke('knowledge:getConversationCounts', conversationIds),
  cancelConversationMessageCounts: (): Promise<void> =>
    ipcRenderer.invoke('knowledge:cancelConversationCounts'),
  getKnowledgeIndexScope: (): Promise<KnowledgeIndexScope> =>
    ipcRenderer.invoke('knowledge:getIndexScope'),
  setKnowledgeIndexScope: (scope: KnowledgeIndexScope): Promise<KnowledgeIndexScope> =>
    ipcRenderer.invoke('knowledge:setIndexScope', scope),
  onConversationMessageCounts: (callback: (entries: ConversationMessageCountEntry[]) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      entries: ConversationMessageCountEntry[]
    ): void => callback(entries)
    ipcRenderer.on('knowledge:conversationCounts', listener)
    return () => ipcRenderer.removeListener('knowledge:conversationCounts', listener)
  },
  aiRoles: (input?: import('../shared/ai-roles').RoleConfig) => ipcRenderer.invoke('review:roles', input),
  analyzeComplaint: (text: string) => ipcRenderer.invoke('review:analyze', text),
  aiChat: (messages: { role: string; content: string }[], options?: AIChatRequestOptions) =>
    ipcRenderer.invoke('ai:chat', messages, options),
  listAIProviders: () => ipcRenderer.invoke('ai:listProviders'),
  getAIRuntimeConfig: () => ipcRenderer.invoke('ai:getRuntimeConfig'),
  getAIVisionRuntimeConfig: () => ipcRenderer.invoke('ai:getVisionRuntimeConfig'),
  saveAIProvider: (provider: AIProviderConfig) => ipcRenderer.invoke('ai:saveProvider', provider),
  deleteAIProvider: (providerId: string) => ipcRenderer.invoke('ai:deleteProvider', providerId),
  setDefaultAIProvider: (providerId: string) =>
    ipcRenderer.invoke('ai:setDefaultProvider', providerId),
  testAIProvider: (providerId: string) => ipcRenderer.invoke('ai:testProvider', providerId),
  testAIVision: (request: AIVisionTestRequest) => ipcRenderer.invoke('ai:testVision', request),
  migrateLegacyAIConfig: (config: LegacyAIConfig) => ipcRenderer.invoke('ai:migrateLegacy', config),
  copyImage: (base64String) => ipcRenderer.invoke('copy-image', base64String),
  getVoiceData: (sessionId: string, localId: number, createTime: number, svrId?: string | number) =>
    ipcRenderer.invoke('db:getVoiceData', sessionId, localId, createTime, svrId),
  showVoiceSourceContextMenu: (reference: VoiceMessageReference) =>
    ipcRenderer.invoke('voice:showSourceContextMenu', reference),
  getVoiceModelStatus: (): Promise<VoiceModelStatus> => ipcRenderer.invoke('voice:getModelStatus'),
  downloadVoiceModel: (): Promise<VoiceModelDownloadResult> =>
    ipcRenderer.invoke('voice:downloadModel'),
  cancelVoiceModelDownload: (): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('voice:cancelModelDownload'),
  removeVoiceModel: (): Promise<VoiceModelStatus> => ipcRenderer.invoke('voice:removeModel'),
  openVoiceModelDirectory: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('voice:openModelDirectory'),
  recognizeVoice: (
    reference: VoiceMessageReference,
    options?: { force?: boolean; priority?: 'interactive' | 'background' }
  ): Promise<VoiceRecognitionResult> => ipcRenderer.invoke('voice:recognize', reference, options),
  getVoiceTranscriptSnapshot: (
    reference: VoiceMessageReference
  ): Promise<VoiceTranscriptSnapshot> =>
    ipcRenderer.invoke('voice:getTranscriptSnapshot', reference),
  cancelVoiceRecognition: (reference: VoiceMessageReference): Promise<{ success: boolean }> =>
    ipcRenderer.invoke('voice:cancelRecognition', reference),
  getVoiceBatchPreflight: (request: VoiceBatchRequest): Promise<VoiceBatchPreflight> =>
    ipcRenderer.invoke('voice:getBatchPreflight', request),
  getVoiceBatchConversationSummaries: (
    request: VoiceBatchRequest
  ): Promise<VoiceBatchConversationSummary[]> =>
    ipcRenderer.invoke('voice:getBatchConversationSummaries', request),
  getVoiceBatchProgress: (): Promise<VoiceBatchProgress | undefined> =>
    ipcRenderer.invoke('voice:getBatchProgress'),
  startVoiceBatch: (request: VoiceBatchRequest): Promise<VoiceBatchProgress> =>
    ipcRenderer.invoke('voice:startBatch', request),
  cancelVoiceBatch: (): Promise<{ success: boolean }> => ipcRenderer.invoke('voice:cancelBatch'),
  retryFailedVoiceBatch: (): Promise<VoiceBatchProgress> =>
    ipcRenderer.invoke('voice:retryFailedBatch'),
  onVoiceBatchProgress: (callback: (progress: VoiceBatchProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: VoiceBatchProgress): void =>
      callback(progress)
    ipcRenderer.on('voice:batchProgress', listener)
    return () => ipcRenderer.removeListener('voice:batchProgress', listener)
  },
  onVoiceModelProgress: (callback: (status: VoiceModelProgressEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: VoiceModelProgressEvent): void =>
      callback(status)
    ipcRenderer.on('voice:modelProgress', listener)
    return () => ipcRenderer.removeListener('voice:modelProgress', listener)
  },
  parseMessage: (content: string, messageType: number) =>
    ipcRenderer.invoke('db:parseMessage', content, messageType),
  getImage: (
    imageMd5?: string,
    imageDatNameOrThumb?: string | boolean,
    sessionId?: string,
    options?: {
      force?: boolean
      preferThumbnail?: boolean
      priority?: number
      includeData?: boolean
    }
  ) => ipcRenderer.invoke('db:getImage', imageMd5, imageDatNameOrThumb, sessionId, options),
  getImageDebugInfo: (request: ImageDebugInfoRequest): Promise<ImageDebugInfoResult> =>
    ipcRenderer.invoke('image:getDebugInfo', request),
  /** 图片消息原始 XML。 */
  getImageMessageXml: (request: ImageMessageXmlRequest): Promise<ImageMessageXmlResult> =>
    ipcRenderer.invoke('image:getMessageXml', request),
  /** 触发微信进程下载图片原图并刷新缓存。 */
  downloadOriginalImage: (
    request: DownloadOriginalImageRequest
  ): Promise<DownloadOriginalImageResult> => ipcRenderer.invoke('image:downloadOriginal', request),
  /** 查询自动下载原图开关状态与发送能力门禁。 */
  getAutoDownloadOriginalImageStatus: (): Promise<AutoDownloadOriginalImageStatus> =>
    ipcRenderer.invoke('image:getAutoDownloadOriginalStatus'),
  /** 切换自动下载原图开关（开启时主进程强校验发送能力）。 */
  setAutoDownloadOriginalImage: (enabled: boolean): Promise<SetAutoDownloadOriginalImageResult> =>
    ipcRenderer.invoke('image:setAutoDownloadOriginal', enabled),
  /** 切换自动下载视频开关（开启时主进程强校验发送能力）。 */
  setAutoDownloadVideo: (enabled: boolean): Promise<SetAutoDownloadOriginalImageResult> =>
    ipcRenderer.invoke('image:setAutoDownloadVideo', enabled),
  /** 保存自动下载原图的群聊/联系人过滤范围。 */
  setAutoDownloadOriginalImageScope: (
    scope: AutoDownloadOriginalImageScope
  ): Promise<SetAutoDownloadOriginalImageResult> =>
    ipcRenderer.invoke('image:setAutoDownloadOriginalScope', scope),
  /** 订阅后台自动下载原图完成事件，实时升级已渲染的图片气泡。 */
  onOriginalImageDownloaded: (
    callback: (event: OriginalImageDownloadedEvent) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: OriginalImageDownloadedEvent) =>
      callback(payload)
    ipcRenderer.on('image:originalDownloaded', listener)
    return () => ipcRenderer.removeListener('image:originalDownloaded', listener)
  },
  /** 订阅后台自动下载视频完成事件，实时更新已渲染的视频气泡。 */
  onVideoDownloaded: (callback: (event: VideoDownloadedEvent) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: VideoDownloadedEvent) =>
      callback(payload)
    ipcRenderer.on('video:downloaded', listener)
    return () => ipcRenderer.removeListener('video:downloaded', listener)
  },
  /** 触发微信进程下载聊天视频并刷新本地视频索引。 */
  downloadVideo: (request: DownloadVideoRequest): Promise<DownloadVideoResult> =>
    ipcRenderer.invoke('video:download', request),
  getVideo: (
    hashes: string[],
    options?: {
      createTime?: number
      byteLength?: number
      duration?: number
      width?: number
      height?: number
    }
  ) => ipcRenderer.invoke('db:getVideo', hashes, options),
  getSticker: (cdnUrl?: string, md5?: string) => ipcRenderer.invoke('db:getSticker', cdnUrl, md5),
  startExport: (request: ExportRequest) => ipcRenderer.invoke('export:start', request),
  cancelExport: (jobId: string) => ipcRenderer.invoke('export:cancel', jobId),
  revealExport: (path: string) => ipcRenderer.invoke('export:reveal', path),
  selectExportDirectory: () => ipcRenderer.invoke('export:selectDirectory'),
  serviceDesk: ((req)=>ipcRenderer.invoke('review:desk',req)) satisfies import('../shared/service-desk').DeskApi,
  complaintDigest: ((req) => ipcRenderer.invoke('review:complaints', req)) satisfies import('../shared/complaint-digest').DigestApi,
  pushCenter: ((req)=>ipcRenderer.invoke('review:push',req)) satisfies import('../shared/push-center').PushApi,
  exportGroupBook: (req: import('../shared/group-book').GroupBookRequest) =>
    ipcRenderer.invoke('export:group-book', req),
  onGroupBookProgress: (cb: (p: import('../shared/group-book').GroupBookProgress) => void) => {
    const listener = (
      _: Electron.IpcRendererEvent,
      p: import('../shared/group-book').GroupBookProgress
    ): void => cb(p)
    ipcRenderer.on('export:group-book-progress', listener)
    return () => ipcRenderer.removeListener('export:group-book-progress', listener)
  },
  onExportProgress: (callback: (progress: ExportJobProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: ExportJobProgress): void =>
      callback(progress)
    ipcRenderer.on('export:progress', listener)
    return () => ipcRenderer.removeListener('export:progress', listener)
  },
  exportGroupReport: (request: GroupReportExportRequest) =>
    ipcRenderer.invoke('report:export', request),
  exportGroupReportSnapshot: (request: GroupReportRenderSnapshotExportRequest) =>
    ipcRenderer.invoke('report:exportSnapshot', request),
  listReportTemplates: () => ipcRenderer.invoke('report-template:list'),
  installReportTemplate: (packagePath: string): Promise<ReportTemplateOperationResult> =>
    ipcRenderer.invoke('report-template:install', packagePath),
  uninstallReportTemplate: (id: string, version: string): Promise<ReportTemplateOperationResult> =>
    ipcRenderer.invoke('report-template:uninstall', id, version),
  listReportTemplateCatalog: (): Promise<ReportTemplateCatalogResult> =>
    ipcRenderer.invoke('report-template-market:list'),
  installReportTemplateFromCatalog: (
    id: string,
    version: string
  ): Promise<ReportTemplateCatalogInstallResult> =>
    ipcRenderer.invoke('report-template-market:install', id, version),
  prepareGeneratedReportTemplateSwitch: (reportId: string) =>
    ipcRenderer.invoke('report:prepareTemplateSwitch', { reportId }),
  listGeneratedReports: () => ipcRenderer.invoke('report:listGenerated'),
  saveGeneratedReport: (request: SaveGeneratedReportRequest) =>
    ipcRenderer.invoke('report:saveGenerated', request),
  updateGeneratedReportTemplate: (request: UpdateGeneratedReportTemplateRequest) =>
    ipcRenderer.invoke('report:updateGeneratedTemplate', request),
  deleteGeneratedReport: (reportId: string) =>
    ipcRenderer.invoke('report:deleteGenerated', reportId),
  revealGroupReport: (filePath: string) => ipcRenderer.invoke('report:reveal', filePath),
  getWechatShareConfig: () => ipcRenderer.invoke('wechat-share:getConfig'),
  saveWechatShareConfig: (config: WechatShareServiceConfig) =>
    ipcRenderer.invoke('wechat-share:saveConfig', config),
  publishWechatShareCard: (request: PublishWechatShareCardRequest) =>
    ipcRenderer.invoke('wechat-share:publish', request),
  getSavedDbKey: (accountRoot: string) => ipcRenderer.invoke('key:getSavedDbKey', accountRoot),
  getDatabaseKeyEnvironment: () => ipcRenderer.invoke('key:getEnvironment'),
  readDatabaseKeyClipboard: () => ipcRenderer.invoke('key:readClipboardDbKey'),
  installIntelMacKeyRuntime: () => ipcRenderer.invoke('key:installIntelMacRuntime'),
  autoGetDbKey: (accountRoot: string, options?: { save?: boolean }) =>
    ipcRenderer.invoke('key:autoGetDbKey', accountRoot, options),
  autoGetImageKey: (options?: { save?: boolean }) =>
    ipcRenderer.invoke('key:autoGetImageKey', options),
  getImageKeyConfig: () => ipcRenderer.invoke('image:getConfig'),
  getImageDecryptionStatus: () => ipcRenderer.invoke('image:getStatus'),
  selectImageDecoder: (): Promise<ImageDecoderSelectionResult> =>
    ipcRenderer.invoke('image:selectDecoder'),
  getImageDecoderStatus: (): Promise<ImageDecoderStatus> =>
    ipcRenderer.invoke('image:getDecoderStatus'),
  openImageDecoderDownload: (): Promise<{ success: boolean; error?: string }> =>
    ipcRenderer.invoke('image:openDecoderDownload'),
  saveImageKeyConfig: (request) => ipcRenderer.invoke('image:saveConfig', request),
  testImageDecryption: (request) => ipcRenderer.invoke('image:testConfig', request),
  clearImageKeyConfig: () => ipcRenderer.invoke('image:clearConfig'),
  pasteAndSaveDbKey: (accountRoot: string) =>
    ipcRenderer.invoke('key:pasteAndSaveDbKey', accountRoot),
  saveDbKey: (accountRoot: string, key: string) =>
    ipcRenderer.invoke('key:saveDbKey', accountRoot, key),
  clearSavedDbKey: (accountRoot: string) => ipcRenderer.invoke('key:clearSavedDbKey', accountRoot),
  onWcdbChange: (callback: (payload: { type: string; json: string }) => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { type: string; json: string }
    ): void => callback(payload)
    ipcRenderer.on('wcdb-change', listener)
    return () => ipcRenderer.removeListener('wcdb-change', listener)
  },
  onDbKeyStatus: (callback: (payload: { message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { message: string }): void =>
      callback(payload)
    ipcRenderer.on('key:dbKeyStatus', listener)
    return () => ipcRenderer.removeListener('key:dbKeyStatus', listener)
  },
  onImageKeyStatus: (callback: (payload: { message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: { message: string }): void =>
      callback(payload)
    ipcRenderer.on('key:imageKeyStatus', listener)
    return () => ipcRenderer.removeListener('key:imageKeyStatus', listener)
  },
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  getSelf: () => ipcRenderer.invoke('settings:getSelf'),
  testConnection: (key: string, accountRoot?: string) =>
    ipcRenderer.invoke('db:testConnection', key, accountRoot),
  reopenWithRoot: (accountRoot: string) => ipcRenderer.invoke('db:reopenWithRoot', accountRoot),
  selectDbRoot: () => ipcRenderer.invoke('settings:selectDbRoot'),
  openAccountRoot: () => ipcRenderer.invoke('settings:openAccountRoot'),
  disconnectDb: (options?: { closeNative?: boolean }) =>
    ipcRenderer.invoke('db:disconnect', options),
  apiStatus: () => ipcRenderer.invoke('api:getStatus'),
  apiTokenStatus: () => ipcRenderer.invoke('api:tokenStatus'),
  revealApiToken: () => ipcRenderer.invoke('api:revealToken'),
  copyApiToken: () => ipcRenderer.invoke('api:copyToken'),
  rotateApiToken: () => ipcRenderer.invoke('api:rotateToken'),
  apiStart: (host?: string, port?: number) => ipcRenderer.invoke('api:start', host, port),
  apiStop: () => ipcRenderer.invoke('api:stop'),
  apiToggle: (enabled: boolean) => ipcRenderer.invoke('api:toggle', enabled),
  getReaderSkillStatus: () => ipcRenderer.invoke('api:skillStatus'),
  readReaderSkill: () => ipcRenderer.invoke('api:readSkill'),
  revealReaderSkill: () => ipcRenderer.invoke('api:revealSkill'),
  openReaderSkillGithub: () => ipcRenderer.invoke('api:openSkillGithub'),
  testLocalApiRequest: (request) => ipcRenderer.invoke('api:testLocalRequest', request),
  copyLocalApiCurl: (request) => ipcRenderer.invoke('api:copyCurl', request),
  copyText: (text: string) => ipcRenderer.invoke('api:copyText', text),
  // ============================================================
  // AI 图片理解基础设施(ImageInsightService)
  // ============================================================
  imageListCandidates: (
    query: ImageCandidateQuery
  ): Promise<{
    success: boolean
    candidates: ImageCandidate[]
    error?: string
  }> => ipcRenderer.invoke('image:listCandidates', query),
  imageAnalyze: (request: ImageAnalysisRequest): Promise<ImageAnalysisResponse> =>
    ipcRenderer.invoke('image:analyze', request),
  getImageInsight: (imageHash: string): Promise<{ success: boolean; insight?: ImageInsight }> =>
    ipcRenderer.invoke('image:getInsight', imageHash),
  listImageInsights: (
    sessionId: string,
    limit?: number
  ): Promise<{ success: boolean; insights: ImageInsight[] }> =>
    ipcRenderer.invoke('image:listInsights', sessionId, limit),
  // 本地图片文字识别（System OCR，本地 Runtime，非 AI Provider）
  getSystemOcrCapability: (): Promise<SystemOcrCapability> =>
    ipcRenderer.invoke('system-ocr:getCapability'),
  recognizeLocalImageText: (request: SystemOcrRequest): Promise<SystemOcrResult> =>
    ipcRenderer.invoke('system-ocr:recognize', request),

  // 图片文字索引（微信图片 → 本地解密 → System OCR → 派生文本 → Knowledge）
  getImageTextIndexStatus: (): Promise<ImageTextIndexStatus> =>
    ipcRenderer.invoke('image-text-index:getStatus'),
  /** 点击索引前的快速统计（SQL COUNT，不解密图片）。 */
  countImageMessages: (sinceMs?: number): Promise<ImageTextIndexCountResult> =>
    ipcRenderer.invoke('image-text-index:count', sinceMs),
  startImageTextIndex: (
    options?: ImageTextIndexStartOptions
  ): Promise<{ started: boolean; state: string }> =>
    ipcRenderer.invoke('image-text-index:start', options),
  pauseImageTextIndex: (): Promise<{ paused: boolean; state: string }> =>
    ipcRenderer.invoke('image-text-index:pause'),
  resumeImageTextIndex: (
    options?: ImageTextIndexStartOptions
  ): Promise<{ started: boolean; state: string }> =>
    ipcRenderer.invoke('image-text-index:resume', options),
  cancelImageTextIndex: (): Promise<{ cancellable: boolean; cancelled: boolean }> =>
    ipcRenderer.invoke('image-text-index:cancel'),
  clearImageTextIndex: (): Promise<{ removed: boolean; removedBytes: number }> =>
    ipcRenderer.invoke('image-text-index:clear'),
  /** 只重置失败记录（成功记录与其它数据不动），供"修好代码后重跑"。 */
  resetImageTextIndexFailures: (): Promise<{ reset: number }> =>
    ipcRenderer.invoke('image-text-index:resetFailures'),
  /**
   * 派生索引修复：只重建 Knowledge 里的图片派生条目与 FTS。
   *
   * 已有的 OCR 结果（L1）一条都不动 —— 修复索引问题永远不该让几万张图片重算。
   */
  repairImageTextIndex: (): Promise<ImageTextIndexRepairResult> =>
    ipcRenderer.invoke('image-text-index:repair'),
  onImageTextIndexStatus: (callback: (status: ImageTextIndexStatus) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, status: ImageTextIndexStatus): void =>
      callback(status)
    ipcRenderer.on('image-text-index:status', listener)
    return () => ipcRenderer.removeListener('image-text-index:status', listener)
  },
  getPersonalWechatSendCapability: (): Promise<PersonalWechatSendCapability> =>
    ipcRenderer.invoke('wechat-personal:getSendCapability'),
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
