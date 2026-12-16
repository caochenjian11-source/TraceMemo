import React, { useState } from 'react'
import { Desk } from './features/business/Desk'
import { RoleWorkspace } from './features/review/RoleWorkspace'
import { Review } from './features/review/Review'
import { Sidebar } from './components/Sidebar'
import ChatWindow from './components/ChatWindow'
import { AppShell } from './components/layout/AppShell'
import { ApiWorkspace } from './features/api-center/ApiWorkspace'
import { SettingsWorkspace } from './features/settings/SettingsWorkspace'
import type { SettingsCategoryId } from './features/settings/model/types'
import { AppPage } from './components/layout/navigation'
import type { AiModelConfig } from './hooks/useGroupReportGeneration'
import { MonitorPage, SummaryCenter, RunCenter, PushPage, ModelPage } from './features/business/BusinessPages'
import { Contact, Message } from '../../shared/types'
import { DatabaseConnectionMode, DatabaseConnectionPage } from './components/DatabaseConnectionPage'
import { FirstUseWelcome } from './components/FirstUseWelcome'
import { ExportCenter } from './components/export/ExportCenter'
import type { ExportJobProgress, ExportRequest, ExportTaskRecord } from '../../shared/export'
import type { DatabaseKeyEnvironment, WechatAccountCandidate } from '../../shared/database-key'
import {
  getMessageIdentity,
  mergeMessagePages,
  sortMessagesChronologically
} from './utils/message-pages'
import { isRelevantMessageMonitorEvent, parseWcdbMonitorEvent } from './utils/message-monitor'
import { enrichQuotedMessages } from './utils/quoted-messages'
import { runtimePlatform } from './utils/runtime-environment'
import { useToast } from './components/ui'
import { ImportantWorkspace, MessageOverview, type InboxStart } from './features/extensions/ImportantWorkspace'
import { locateImportant, monitorId } from './features/extensions/importantJump'
import { ImportantJumpContext } from './features/extensions/ExtensionPageHost'
import { selectContactAvatarRefreshUsernames } from './utils/contact-avatar'
import {
  buildContactSearchIndex,
  filterContactSearchIndex,
  type ContactSearchIndex
} from '../../shared/contact-search'

const SIDEBAR_MIN_WIDTH = 260
const SIDEBAR_MAX_WIDTH = 380
const DATABASE_CONNECT_TIMEOUT_MS = 30_000

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        window.clearTimeout(timer)
        reject(error)
      }
    )
  })
}

function getDevelopmentDatabaseKey(): string {
  if (!import.meta.env.DEV) return ''
  return String(import.meta.env.VITE_DB_KEY || '').trim()
}

interface SelfInfo {
  wxid: string
  nickname: string
  avatar?: string
  accountRoot: string
}

interface ContactLoadOptions {
  waitForAvatars?: boolean
  onProgress?: (message: string, percent?: number) => void
  filterKeyword?: string
  skipAvatarHydration?: boolean
}

const MAC_KEY_FAQ_URL = 'https://github.com/Wxw-Gu/TraceMemo/blob/main/docs/mac-disable-sip.md'
const FIRST_USE_WELCOME_SEEN_KEY = 'wxe_first_use_welcome_seen'
const MESSAGE_MONITOR_DEBOUNCE_MS = 350
const INITIAL_MESSAGE_COUNT = 20
const MESSAGE_PAGE_SIZE = 100
const MESSAGE_PREFETCH_COUNT = INITIAL_MESSAGE_COUNT + MESSAGE_PAGE_SIZE
const EXPORT_PREVIEW_LIMIT = 20
const areMessagesEquivalent = (left: Message[], right: Message[]): boolean => {
  if (left === right) return true
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    if (getMessageIdentity(left[index]) !== getMessageIdentity(right[index])) return false
  }
  return true
}

const filterContactList = (index: ContactSearchIndex, keyword: string): Contact[] =>
  filterContactSearchIndex(index, keyword)

type GroupSnapshot = {
  roomId: string
  memberCount: number
  members: {
    wxid: string
    nickname: string
    groupNickname: string
    wechatNickname: string
    remark: string
    avatar: string
  }[]
}

type GroupMemberMeta = { nickname: string; avatar: string }
type StartupProgress = {
  title: string
  subtitle: string
  detail?: string
  percent?: number
}

const formatGroupMemberName = (member: GroupSnapshot['members'][number]): string =>
  member.groupNickname || member.nickname || member.remark || member.wechatNickname || member.wxid

const buildSyntheticGroupMessages = (
  previous: GroupSnapshot | null,
  next: GroupSnapshot | null,
  referenceMessages: Message[]
): Message[] => {
  if (!previous || !next || previous.roomId !== next.roomId) return []

  const previousMap = new Map(previous.members.map((member) => [member.wxid, member]))
  const nextMap = new Map(next.members.map((member) => [member.wxid, member]))
  const latestMessageTime = referenceMessages.reduce(
    (max, message) => Math.max(max, message.createTime || 0),
    0
  )
  const fallbackNow = Math.floor(Date.now() / 1000)
  const events: Message[] = []

  let offset = 1
  for (const [wxid, member] of previousMap.entries()) {
    if (nextMap.has(wxid)) continue
    const name = formatGroupMemberName(member)
    const eventTime = Math.max(latestMessageTime + offset, fallbackNow)
    const eventDate = new Date(eventTime * 1000)
    offset += 1
    events.push({
      id: `synthetic-leave:${next.roomId}:${wxid}:${eventTime}`,
      from: 'system',
      type: '系统消息',
      datetime: eventDate.toLocaleString('zh-CN', { hour12: false }),
      content: `${name} 退出了群聊`,
      isSender: false,
      createTime: eventTime
    })
  }

  if (events.length) {
    console.log(
      `[GroupMonitor] synthetic leave detected roomId=${next.roomId} events=${events
        .map((event) => event.content)
        .join(' | ')}`
    )
  }

  return events
}

void buildSyntheticGroupMessages

function App(): React.ReactElement {
  const { toast } = useToast()
  const [isAuthenticated, setIsAuthenticated] = useState(false)
  const [isDatabaseConnected, setIsDatabaseConnected] = useState(false)
  const [isDatabaseConnecting, setIsDatabaseConnecting] = useState(false)
  const [dbKey, setDbKey] = useState(getDevelopmentDatabaseKey)
  const [contacts, setContacts] = useState<Contact[]>([])
  const contactSearchIndex = React.useMemo(() => buildContactSearchIndex(contacts), [contacts])
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [isMessagesLoading, setIsMessagesLoading] = useState(false)
  const [messageHistoryStatus, setMessageHistoryStatus] = useState<'idle' | 'end' | 'error'>('idle')
  const [filteredContacts, setFilteredContacts] = useState<Contact[]>([])
  const [contentFilter, setContentFilter] = useState('')
  const [isFetchingDbKey, setIsFetchingDbKey] = useState(false)
  const [dbKeyStatus, setDbKeyStatus] = useState('')
  const [dbKeyStatusKind, setDbKeyStatusKind] = useState<'normal' | 'success' | 'error'>('normal')
  const [showDbKey, setShowDbKey] = useState(false)
  const [dbRootInput, setDbRootInput] = useState('')
  const [discoveredAccounts, setDiscoveredAccounts] = useState<WechatAccountCandidate[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState('')
  const selectedAccount = discoveredAccounts.find((account) => account.id === selectedAccountId)
  const [showMacKeyFaq, setShowMacKeyFaq] = useState(false)
  const [databaseConnectionMode, setDatabaseConnectionMode] = useState<DatabaseConnectionMode>(
    getDevelopmentDatabaseKey() ? 'manual' : 'automatic'
  )
  const [connectionGuideStep, setConnectionGuideStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1)
  const [databaseEnvironment, setDatabaseEnvironment] = useState<DatabaseKeyEnvironment>()
  const connectionOperationRef = React.useRef(0)
  const [inboxStart,setInboxStart] = useState<InboxStart>({filter:'all'})
  const [activePage, setActivePage] = useState<AppPage>('overview')
  const [monitorPage,setMonitorPage]=useState<'rules'|'inbox'>('rules')
  const [modelPage,setModelPage]=useState(false)
  const [summaryGroup,setSummaryGroup]=useState('')
  const [archiveJumpTime, setArchiveJumpTime] = useState<number | null>(null)
  /** 精确跳转目标（规范化后的消息 id）；与 `archiveJumpTime` 并存而不是替代：时间只能定位到"附近"，秒级时间戳在群聊里 经常对应多条消息。 */
  const [archiveJumpMessageId, setArchiveJumpMessageId] = useState<string | null>(null)
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategoryId>('account-database')
  const [reportNotice, setReportNotice] = useState('')
  const [aiModelConfig, setAiModelConfig] = useState<AiModelConfig>({
    providerName: '尚未配置',
    model: '',
    modelName: '尚未选择模型',
    configured: false,
    status: 'untested'
  })
  const [selfInfo, setSelfInfo] = useState<SelfInfo | null>(null)
  const [isNativeMonitorActive, setIsNativeMonitorActive] = useState(false)
  const [exportTasks, setExportTasks] = useState<ExportTaskRecord[]>(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('wxe_export_tasks') || '[]')
      if (!Array.isArray(stored)) return []
      return stored.slice(0, 20).map(
        (
          value: Partial<ExportTaskRecord> & {
            contactId?: string
            contactName?: string
          }
        ) => {
          const targetIds = Array.isArray(value.targetIds)
            ? value.targetIds
            : value.contactId
              ? [value.contactId]
              : []
          const targetNames = Array.isArray(value.targetNames)
            ? value.targetNames
            : value.contactName
              ? [value.contactName]
              : []
          return {
            ...value,
            targetIds,
            targetNames,
            targetLabel: value.targetLabel || targetNames.join('、') || '聊天导出'
          } as ExportTaskRecord
        }
      )
    } catch {
      return []
    }
  })
  const [bootState, setBootState] = useState<'loading' | 'connecting' | 'login'>('loading')
  const [autoConnectSource, setAutoConnectSource] = useState<'env' | 'saved' | null>(null)
  const [startupProgress, setStartupProgress] = useState<StartupProgress | null>(null)
  const [showFirstUseWelcome, setShowFirstUseWelcome] = useState(false)
  const [appearanceSettings, setAppearanceSettings] = React.useState<{
    theme: 'system' | 'light' | 'dark'
    compactMode: boolean
    showStartupProgress: boolean
  }>({ theme: 'system', compactMode: false, showStartupProgress: true })
  const handleAppearanceChange = React.useCallback(
    (settings: { theme: 'system' | 'light' | 'dark'; compactMode: boolean }) => {
      setAppearanceSettings((current) => ({ ...current, ...settings }))
    },
    []
  )
  const currentGroupSnapshotRef = React.useRef<GroupSnapshot | null>(null)
  const syntheticGroupMessagesRef = React.useRef<Record<string, Message[]>>({})
  const groupMemberMetaRef = React.useRef<Record<string, Map<string, GroupMemberMeta>>>({})
  const messageHistoryRef = React.useRef<Message[]>([])
  const messagesRef = React.useRef<Message[]>([])
  const messagePrefetchRef = React.useRef<Promise<void> | null>(null)
  messagesRef.current = messages
  React.useEffect(() => {
    if (!reportNotice) return
    toast({ description: reportNotice, duration: 3200 })
    setReportNotice('')
  }, [reportNotice, toast])
  React.useEffect(() => {
    const openVoiceRecognitionSettings = (): void => {
      setSettingsCategory('voice-recognition')
      setActivePage('settings')
    }
    window.addEventListener('wxe:open-voice-recognition-settings', openVoiceRecognitionSettings)
    return () =>
      window.removeEventListener(
        'wxe:open-voice-recognition-settings',
        openVoiceRecognitionSettings
      )
  }, [])
  React.useEffect(() => {
    void window.api.getSettings().then((result) => {
      setAppearanceSettings({
        theme: result.settings.appearanceTheme,
        compactMode: result.settings.compactMode,
        showStartupProgress: result.settings.showStartupProgress
      })
    })
  }, [])

  const refreshConnectionEnvironment = React.useCallback(async (): Promise<void> => {
    const root = dbRootInput.trim()
    try {
      if (root) {
        const discovery = await window.api.discoverAccounts(root)
        if (!discovery.success) throw new Error(discovery.error || '账号目录识别失败')
        setDiscoveredAccounts(discovery.accounts)
        setSelectedAccountId(discovery.preselectedAccountId || '')
      }
      const environment = await window.api.getDatabaseKeyEnvironment()
      setDatabaseEnvironment(environment)
      setDbKeyStatus('环境检查已更新')
      setDbKeyStatusKind('normal')
    } catch (error) {
      setDbKeyStatus(
        error instanceof Error ? `环境检查失败：${error.message}` : '环境检查失败，请重试'
      )
      setDbKeyStatusKind('error')
    }
  }, [dbRootInput])

  React.useEffect(() => {
    void window.api
      .getDatabaseKeyEnvironment()
      .then(setDatabaseEnvironment)
      .catch(() => undefined)
  }, [])
  React.useEffect(() => {
    const loadAIConfig = async (): Promise<void> => {
      try {
        const legacy = {
          apiKey: localStorage.getItem('ai_api_key') || undefined,
          baseUrl: localStorage.getItem('ai_base_url') || undefined,
          model: localStorage.getItem('ai_model') || undefined
        }
        if (legacy.apiKey || legacy.baseUrl || legacy.model) {
          const migrated = await window.api.migrateLegacyAIConfig(legacy)
          if (migrated.success) {
            localStorage.removeItem('ai_api_key')
            localStorage.removeItem('ai_base_url')
            localStorage.removeItem('ai_model')
          }
        }
        setAiModelConfig(await window.api.getAIRuntimeConfig())
      } catch (error) {
        console.warn('[AI Provider] 配置加载失败:', error)
      }
    }
    void loadAIConfig()
  }, [])
  const selectedContactMd5Ref = React.useRef<string>('')
  const contactAvatarHydrationRunRef = React.useRef(0)
  const contactLoadRequestRef = React.useRef(0)
  const contactSearchTermRef = React.useRef('')
  const loadContactsRef = React.useRef<((options?: ContactLoadOptions) => Promise<void>) | null>(
    null
  )
  React.useEffect(() => {
    const unsubscribe = window.api.onExportProgress((progress: ExportJobProgress) => {
      setExportTasks((current) =>
        current.map((task) => {
          if (task.jobId !== progress.jobId) return task
          const status =
            progress.phase === 'completed'
              ? 'completed'
              : progress.phase === 'cancelled'
                ? 'cancelled'
                : progress.phase === 'failed'
                  ? 'failed'
                  : 'running'
          return { ...task, status, progress }
        })
      )
    })
    return unsubscribe
  }, [])

  React.useEffect(() => {
    localStorage.setItem('wxe_export_tasks', JSON.stringify(exportTasks.slice(0, 20)))
  }, [exportTasks])

  const handleStartExport = async (
    request: ExportRequest
  ): Promise<import('../../shared/export').ExportResult> => {
    const exportAll = request.scope === 'all'
    const targetCount = request.targets.length
    const targetNames = exportAll ? [] : request.targets.map((target) => target.name)
    const targetLabel = exportAll
      ? `全部 ${targetCount} 个聊天`
      : targetNames.length > 1
        ? `${targetNames[0]} 等 ${targetNames.length} 个聊天`
        : targetNames[0]
    const task: ExportTaskRecord = {
      jobId: request.jobId,
      scope: request.scope,
      allContactTypes: request.allContactTypes,
      targetIds: exportAll ? [] : request.targets.map((target) => target.userMd5),
      targetNames,
      targetLabel,
      format: request.format,
      includeVoiceTranscripts: request.includeVoiceTranscripts,
      zip: request.zip,
      status: 'running',
      progress: { jobId: request.jobId, phase: 'reading', processed: 0, percent: 0 },
      createdAt: Date.now()
    }
    setExportTasks((current) =>
      [task, ...current.filter((item) => item.jobId !== task.jobId)].slice(0, 20)
    )
    const result = await window.api.startExport(request)
    setExportTasks((current) =>
      current.map((item) =>
        item.jobId === request.jobId
          ? result.success
            ? {
                ...item,
                status: 'completed',
                progress: {
                  ...item.progress,
                  phase: 'completed',
                  processed: result.messageCount ?? item.progress.processed,
                  total: result.messageCount ?? item.progress.total,
                  percent: 100,
                  outputPath: result.outputPath
                }
              }
            : {
                ...item,
                status: 'failed',
                progress: { ...item.progress, phase: 'failed', error: result.error }
              }
          : item
      )
    )
    return result
  }

  const handleCancelExport = async (jobId: string): Promise<void> => {
    await window.api.cancelExport(jobId)
    setExportTasks((current) =>
      current.map((task) =>
        task.jobId === jobId
          ? { ...task, status: 'cancelled', progress: { ...task.progress, phase: 'cancelled' } }
          : task
      )
    )
  }

  const waitForPaint = (): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, 80))

  const refreshSelfInfo = async (attempts = 1): Promise<SelfInfo | null> => {
    let lastError: unknown
    for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
      try {
        const result = await window.api.getSelf()
        if (result.ready && result.info) {
          setSelfInfo(result.info)
          return result.info
        }
      } catch (error) {
        lastError = error
      }
      if (attempt + 1 < attempts) {
        await new Promise((resolve) => window.setTimeout(resolve, 180))
      }
    }
    if (lastError) console.warn('[SelfInfo] 加载失败:', lastError)
    setSelfInfo(null)
    return null
  }

  const loadBootstrapCache = async (): Promise<boolean> => {
    try {
      const cache = await window.api.getBootstrapCache()
      if (!cache) return false
      if (cache.contacts.length) {
        setContacts(cache.contacts)
        setFilteredContacts(cache.contacts)
      }
      if (cache.self) setSelfInfo(cache.self)
      return Boolean(cache.contacts.length || cache.self)
    } catch (error) {
      console.warn('[BootstrapCache] 加载失败:', error)
      return false
    }
  }

  const loadContacts = async (options?: ContactLoadOptions): Promise<void> => {
    const requestId = ++contactLoadRequestRef.current
    options?.onProgress?.('正在加载联系人...', 35)
    const list = await window.api.getContacts()
    if (requestId !== contactLoadRequestRef.current) return
    setContacts(list)
    setFilteredContacts(
      filterContactSearchIndex(buildContactSearchIndex(list), options?.filterKeyword || '')
    )
    setSelectedContact((current) => {
      if (!current) return current
      return list.find((contact) => contact.md5 === current.md5) || current
    })
    const runId = ++contactAvatarHydrationRunRef.current
    if (options?.skipAvatarHydration) return
    const hydrate = (): Promise<void> => hydrateContactAvatars(list, runId, options?.onProgress)
    if (options?.waitForAvatars) {
      await hydrate()
    } else {
      window.setTimeout(() => {
        void hydrate()
      }, 1500)
    }
  }

  loadContactsRef.current = loadContacts

  const hydrateContactAvatars = async (
    list: Contact[],
    runId: number,
    onProgress?: (message: string, percent?: number) => void
  ): Promise<void> => {
    const usernames = selectContactAvatarRefreshUsernames(list)
    onProgress?.(
      usernames.length ? `正在加载头像 0/${usernames.length}...` : '头像缓存已就绪',
      usernames.length ? 55 : 90
    )
    let loadedCount = 0
    const chunkSize = 128
    for (let index = 0; index < usernames.length; index += chunkSize) {
      if (runId !== contactAvatarHydrationRunRef.current) return
      const chunk = usernames.slice(index, index + chunkSize)
      if (chunk.length === 0) continue
      try {
        const avatars = await window.api.getContactAvatars(chunk, { refresh: true })
        if (runId !== contactAvatarHydrationRunRef.current) return
        loadedCount += chunk.length
        onProgress?.(
          `正在加载头像 ${Math.min(loadedCount, usernames.length)}/${usernames.length}...`,
          55 + Math.round((Math.min(loadedCount, usernames.length) / usernames.length) * 35)
        )
        if (Object.keys(avatars).length === 0) continue
        setContacts((current) =>
          current.map((contact) =>
            avatars[contact.m_nsUsrName]
              ? { ...contact, avatar: avatars[contact.m_nsUsrName] }
              : contact
          )
        )
        setFilteredContacts((current) =>
          current.map((contact) =>
            avatars[contact.m_nsUsrName]
              ? { ...contact, avatar: avatars[contact.m_nsUsrName] }
              : contact
          )
        )
      } catch (error) {
        console.warn('[Contacts] avatar hydrate failed:', error)
      }
      await new Promise((resolve) => window.setTimeout(resolve, 20))
    }
    if (usernames.length) onProgress?.('头像加载完成', 90)
  }

  React.useEffect(() => {
    let active = true
    const attemptAutoConnect = async (): Promise<void> => {
      const settingsResult = await window.api.getSettings()
      // 预填已保存的微信聊天文件路径
      if (active && settingsResult.settings.dbRoot) {
        setDbRootInput(settingsResult.settings.dbRoot)
      }
      const discovery = settingsResult.settings.dbRoot
        ? await window.api.discoverAccounts(settingsResult.settings.dbRoot)
        : { success: false, accounts: [] }
      if (active && discovery.success) {
        setDiscoveredAccounts(discovery.accounts)
        setSelectedAccountId(discovery.preselectedAccountId || '')
      }
      const startupAccountRoot = discovery.success
        ? discovery.accounts.find((account) => account.id === discovery.preselectedAccountId)
            ?.accountRoot
        : undefined
      const autoLoginEnabled = settingsResult.settings.autoLogin
      // 开发环境允许使用 VITE_DB_KEY；生产安装包只能读取目标电脑自己的 safeStorage。
      const envKey = getDevelopmentDatabaseKey()
      // 生产环境以及未配置开发密钥时，读取上一次保存到 safeStorage 的密钥。
      let savedKey = ''
      if (!envKey) {
        const result = startupAccountRoot
          ? await window.api.getSavedDbKey(startupAccountRoot)
          : { success: true, saved: false, encryptionAvailable: true }
        if (result.success && result.key) savedKey = result.key
      }
      const key = envKey || savedKey
      if (!key) {
        if (active) {
          setDatabaseConnectionMode('automatic')
          setBootState('login')
        }
        return
      }
      if (active) {
        setDbKey(key)
        setDatabaseConnectionMode('manual')
        setAutoConnectSource(envKey ? 'env' : 'saved')
        setDbKeyStatus(
          autoLoginEnabled
            ? envKey
              ? '检测到环境变量中的密钥，正在自动连接...'
              : '已加载安全保存的密钥，正在自动连接...'
            : envKey
              ? '已加载环境变量中的密钥，请手动点击 Connect'
              : '已加载安全保存的密钥，请手动点击 Connect'
        )
        setDbKeyStatusKind('normal')
        setBootState(autoLoginEnabled ? 'connecting' : 'login')
      }
      if (!autoLoginEnabled) return
      try {
        const startupCacheReady = await loadStartupCache()
        setIsDatabaseConnecting(true)
        if (!startupAccountRoot) {
          setBootState('login')
          return
        }
        const initPromise = window.api.initDb(key, startupAccountRoot)
        if (startupCacheReady) {
          setIsAuthenticated(true)
          setIsDatabaseConnected(false)
          setBootState('login')
          void initPromise
            .then(async (result) => {
              const success = typeof result === 'boolean' ? result : result.success
              if (!success) {
                const error = typeof result === 'boolean' ? '' : result.error
                setDbKeyStatus(`后台连接失败${error ? `: ${error}` : ''}`)
                setDbKeyStatusKind('error')
                return
              }
              setIsNativeMonitorActive(typeof result !== 'boolean' && result.monitoring === true)
              setIsDatabaseConnected(true)
              setDbKeyStatus('已连接数据库')
              // The cached list paints first. Refresh lightweight session flags and
              // missing avatars after the database is connected.
              void loadContacts({ waitForAvatars: false })
                .then(() => refreshSelfInfo(3))
                .catch((error) => {
                  console.warn('[Startup] background contact refresh failed:', error)
                })
            })
            .catch((error) => {
              console.warn('[Startup] background database init failed:', error)
              setDbKeyStatusKind('error')
            })
            .finally(() => {
              if (active) setIsDatabaseConnecting(false)
            })
          return
        }
        const result = await initPromise
        if (!active) return
        const success = typeof result === 'boolean' ? result : result.success
        if (success) {
          if (!settingsResult.settings.autoLoginPreferenceSet) {
            void window.api.setSettings({ autoLogin: true })
          }
          setIsNativeMonitorActive(typeof result !== 'boolean' && result.monitoring === true)
          setIsDatabaseConnected(true)
          setDbKeyStatus('已自动连接')
          setDbKeyStatusKind('success')
          const hasBootstrap = await loadBootstrapCache()
          if (hasBootstrap) {
            setIsAuthenticated(true)
          } else {
            await loadContacts()
            await refreshSelfInfo(3)
            setIsAuthenticated(true)
          }
        } else {
          const error = typeof result === 'boolean' ? '' : result.error
          setDbKeyStatus(`自动连接失败，请重新输入${error ? `: ${error}` : ''}`)
          setDbKeyStatusKind('error')
          setBootState('login')
        }
      } catch (error: unknown) {
        if (!active) return
        const message = error instanceof Error ? error.message : String(error)
        setDbKeyStatus(`自动连接失败: ${message}`)
        setDbKeyStatusKind('error')
        setBootState('login')
      } finally {
        if (active) setIsDatabaseConnecting(false)
      }
    }
    void attemptAutoConnect()
    const unsubscribe = window.api.onDbKeyStatus(({ message }) => {
      if (!active) return
      setDbKeyStatus(message)
      setDbKeyStatusKind('normal')
    })
    return () => {
      active = false
      unsubscribe()
    }
    // 自动连接只在应用启动时执行一次，避免联系人加载刷新触发重复连接。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleLogin = async (keyInput?: string, accountRootInput?: string): Promise<void> => {
    const keyToUse = keyInput || dbKey
    let accountRoot = accountRootInput || selectedAccount?.accountRoot
    if (!keyToUse || isDatabaseConnecting) return
    if (!accountRoot) {
      const discovery = await window.api.discoverAccounts(dbRootInput.trim())
      if (!discovery.success) {
        setDbKeyStatus(discovery.error || '微信数据目录不可用')
        setDbKeyStatusKind('error')
        return
      }
      if (!discovery.preselectedAccountId) {
        setDiscoveredAccounts(discovery.accounts)
        setDbKeyStatus('请选择要连接的微信账号')
        setDbKeyStatusKind('error')
        return
      }
      const account = discovery.accounts.find(
        (candidate) => candidate.id === discovery.preselectedAccountId
      )
      if (!account) return
      setDiscoveredAccounts(discovery.accounts)
      setSelectedAccountId(account.id)
      accountRoot = account.accountRoot
    }
    const operationId = ++connectionOperationRef.current
    if (databaseConnectionMode === 'automatic') setConnectionGuideStep(6)
    setIsDatabaseConnecting(true)
    // 持久化用户手动指定的微信聊天文件路径，供 db:init 读取 settings.dbRoot
    const trimmedRoot = accountRoot
    if (trimmedRoot) {
      try {
        await window.api.setSettings({ dbRoot: trimmedRoot })
      } catch {
        // 忽略保存失败，仍尝试用默认路径连接
      }
    }
    setStartupProgress({
      title: '正在连接数据库...',
      subtitle: '正在初始化微信数据',
      detail: '请稍候',
      percent: 8
    })
    try {
      setStartupProgress({
        title: '正在连接数据库...',
        subtitle: '正在初始化微信数据',
        detail: '正在打开 WCDB 数据库',
        percent: 15
      })
      const result = await withTimeout(
        window.api.initDb(keyToUse, trimmedRoot),
        DATABASE_CONNECT_TIMEOUT_MS,
        '数据库连接超时，请检查数据目录后重试'
      )
      if (operationId !== connectionOperationRef.current) return
      const success = typeof result === 'boolean' ? result : result.success
      if (success) {
        setIsNativeMonitorActive(typeof result !== 'boolean' && result.monitoring === true)
        setStartupProgress({
          title: '正在读取缓存...',
          subtitle: '正在恢复上次联系人和头像',
          detail: '正在读取本地缓存',
          percent: 25
        })
        const hasBootstrap = await loadBootstrapCache()
        if (operationId !== connectionOperationRef.current) return
        // 持久化手动输入的密钥，供下次启动继续使用
        void window.api.saveDbKey(trimmedRoot, keyToUse).catch(() => undefined)
        void window.api.getSettings().then((current) => {
          if (!current.settings.autoLoginPreferenceSet) {
            void window.api.setSettings({ autoLogin: true })
          }
        })
        setStartupProgress({
          title: '正在加载账号信息...',
          subtitle: '即将进入 TraceMemo',
          detail: '正在读取联系人和当前账号',
          percent: 70
        })
        // 账号识别依赖联系人数据就绪。返回登录后数据已被清空，如果先查账号，
        // 会出现“数据库已连接，但账号未连接”的分离状态。手动连接与启动自动连接保持同一顺序。
        if (hasBootstrap) {
          // Cached contacts are sufficient for the first paint. Refresh native data in the background.
          setIsAuthenticated(true)
          void loadContacts({ waitForAvatars: false })
            .then(() => refreshSelfInfo(3))
            .catch((error) => {
              console.warn('[Startup] background refresh failed:', error)
            })
        } else {
          await loadContacts({ waitForAvatars: false })
          await refreshSelfInfo(3)
          setIsAuthenticated(true)
        }
        setStartupProgress({
          title: '加载完成',
          subtitle: '正在进入主页面',
          detail: '联系人和头像已准备好',
          percent: 100
        })
        setIsDatabaseConnected(true)
        setBootState('login')
        maybeShowFirstUseWelcome()
        window.setTimeout(() => {
          setStartupProgress(null)
        }, 500)
      } else {
        const error = typeof result === 'boolean' ? '' : result.error
        setDbKeyStatus(error || '数据库连接失败，请检查密钥和数据目录后重试')
        setDbKeyStatusKind('error')
        if (databaseConnectionMode === 'automatic') setConnectionGuideStep(5)
        setBootState('login')
        setStartupProgress(null)
      }
    } catch (error) {
      console.error(error)
      setDbKeyStatus(
        error instanceof Error ? `数据库连接失败：${error.message}` : '数据库连接失败，请重试'
      )
      setDbKeyStatusKind('error')
      if (databaseConnectionMode === 'automatic') setConnectionGuideStep(5)
      setBootState('login')
      setStartupProgress(null)
    } finally {
      if (operationId === connectionOperationRef.current) setIsDatabaseConnecting(false)
    }
  }

  const logGroupSnapshot = React.useCallback(
    async (contact: Contact | null, reason: string): Promise<GroupSnapshot | null> => {
      if (!contact || contact.type !== 'group') return null
      try {
        const snapshot = (await window.api.getGroupSnapshot(contact.md5)) as GroupSnapshot | null
        if (!snapshot) {
          return null
        }
        return snapshot
      } catch (error) {
        console.warn(`[GroupSnapshot] reason=${reason} name=${contact.m_nsNickName} failed:`, error)
        return null
      }
    },
    []
  )

  const mergeSyntheticMessages = React.useCallback(
    (contact: Contact | null, baseMessages: Message[], roomId?: string): Message[] => {
      if (!contact || contact.type !== 'group') return baseMessages
      const resolvedRoomId = roomId || currentGroupSnapshotRef.current?.roomId
      if (!resolvedRoomId) return baseMessages
      const synthetic = syntheticGroupMessagesRef.current[resolvedRoomId] || []
      return synthetic.length
        ? sortMessagesChronologically([...baseMessages, ...synthetic])
        : baseMessages
    },
    []
  )

  const applyGroupMemberMeta = React.useCallback(
    (contact: Contact | null, baseMessages: Message[]): Message[] => {
      if (!contact || contact.type !== 'group') return baseMessages
      const memberMap = groupMemberMetaRef.current[contact.md5]
      const enrichedMessages = enrichQuotedMessages(
        baseMessages,
        [...messageHistoryRef.current, ...baseMessages],
        (senderId) => memberMap?.get(senderId)?.nickname
      )
      if (!memberMap || memberMap.size === 0) return enrichedMessages

      return enrichedMessages.map((message) => {
        const senderId = String(message.senderId || message.name || '').trim()
        if (!senderId) return message
        const member = memberMap.get(senderId)
        if (!member) return message
        const rawNickname = String(member.nickname || '').trim()
        const nickname =
          rawNickname &&
          rawNickname !== senderId &&
          !rawNickname.startsWith('wxid_') &&
          !/^[a-z]{2,}\d{4,}$/i.test(rawNickname)
            ? rawNickname
            : senderId
        return {
          ...message,
          name: nickname,
          img: message.img || member.avatar
        }
      })
    },
    []
  )

  const storeGroupMemberMeta = React.useCallback(
    (contact: Contact, snapshot: GroupSnapshot): void => {
      currentGroupSnapshotRef.current = snapshot
      groupMemberMetaRef.current[contact.md5] = new Map(
        snapshot.members.map((member) => [
          member.wxid,
          { nickname: formatGroupMemberName(member), avatar: member.avatar || '' }
        ])
      )
    },
    []
  )

  const loadGroupMemberMeta = React.useCallback(
    async (contact: Contact | null): Promise<GroupSnapshot | null> => {
      if (!contact || contact.type !== 'group') return null
      const snapshot = await logGroupSnapshot(contact, 'load-member-meta')
      if (!snapshot) return null
      storeGroupMemberMeta(contact, snapshot)
      return snapshot
    },
    [logGroupSnapshot, storeGroupMemberMeta]
  )

  const handleReloadCurrentAvatars = React.useCallback(async (): Promise<void> => {
    const contact = selectedContact
    if (!contact) return

    try {
      const avatars = await window.api.getContactAvatars([contact.m_nsUsrName], { refresh: true })
      const avatar = avatars[contact.m_nsUsrName]
      if (avatar) {
        const updateContact = (item: Contact): Contact =>
          item.md5 === contact.md5 ? { ...item, avatar } : item
        setContacts((current) => current.map(updateContact))
        setFilteredContacts((current) => current.map(updateContact))
        setSelectedContact((current) =>
          current?.md5 === contact.md5 ? updateContact(current) : current
        )
      }
    } catch (error) {
      console.warn('[Contacts] current avatar reload failed:', error)
    }

    const snapshot = await loadGroupMemberMeta(contact)
    if (!snapshot || selectedContactMd5Ref.current !== contact.md5) return
    setMessages((current) =>
      applyGroupMemberMeta(contact, mergeSyntheticMessages(contact, current, snapshot.roomId))
    )
  }, [applyGroupMemberMeta, loadGroupMemberMeta, mergeSyntheticMessages, selectedContact])

  const handleAutoGetDbKey = async (): Promise<void> => {
    if (isFetchingDbKey) return
    const operationId = ++connectionOperationRef.current
    setConnectionGuideStep(4)
    setIsFetchingDbKey(true)
    setDbKeyStatus('正在准备获取密钥...')
    setDbKeyStatusKind('normal')
    setShowMacKeyFaq(false)
    try {
      if (!selectedAccount) throw new Error('请先选择微信账号')
      const result = await window.api.autoGetDbKey(selectedAccount.accountRoot)
      if (operationId !== connectionOperationRef.current) return
      if (!result.success || !result.key) {
        setShowMacKeyFaq(result.code === 'SCAN_FAILED')
        throw new Error(result.error || '获取密钥失败')
      }
      setDbKey(result.key)
      setConnectionGuideStep(5)
      setDbKeyStatus(result.saved ? '密钥已获取并安全保存' : result.warning || '密钥已获取')
      setDbKeyStatusKind(result.saved ? 'success' : 'normal')
    } catch (error) {
      if (operationId !== connectionOperationRef.current) return
      setDbKeyStatus(error instanceof Error ? error.message : String(error))
      setDbKeyStatusKind('error')
      setConnectionGuideStep(3)
    } finally {
      if (operationId === connectionOperationRef.current) setIsFetchingDbKey(false)
    }
  }

  const handleInstallIntelKeyRuntime = async (): Promise<void> => {
    if (isFetchingDbKey) return
    setIsFetchingDbKey(true)
    setDbKeyStatus('正在准备连接环境，请保持网络连接…')
    setDbKeyStatusKind('normal')
    try {
      const result = await window.api.installIntelMacKeyRuntime()
      if (!result.success) throw new Error(result.error || '连接环境准备失败')
      await refreshConnectionEnvironment()
      setDbKeyStatus('连接环境已准备，请继续按页面步骤获取密钥')
      setDbKeyStatusKind('success')
    } catch (error) {
      setDbKeyStatus(error instanceof Error ? error.message : String(error))
      setDbKeyStatusKind('error')
    } finally {
      setIsFetchingDbKey(false)
    }
  }

  const handlePasteAndSaveDbKey = async (): Promise<void> => {
    setShowMacKeyFaq(false)
    if (!selectedAccount) {
      setDbKeyStatus('请先选择微信账号')
      setDbKeyStatusKind('error')
      return
    }
    const result = await window.api.pasteAndSaveDbKey(selectedAccount.accountRoot)
    if (result.success && result.key) {
      setDbKey(result.key)
      setDatabaseConnectionMode('manual')
      setDbKeyStatus('已从剪贴板粘贴并安全保存')
      setDbKeyStatusKind('success')
    } else {
      setDbKeyStatus(result.error || '粘贴并保存失败')
      setDbKeyStatusKind('error')
    }
  }

  const handleClearSavedDbKey = async (): Promise<void> => {
    setShowMacKeyFaq(false)
    if (!selectedAccount) return
    const result = await window.api.clearSavedDbKey(selectedAccount.accountRoot)
    if (!result.success) {
      setDbKeyStatus(result.error || '清除密钥失败')
      setDbKeyStatusKind('error')
      return
    }
    setDbKey('')
    setDatabaseConnectionMode('automatic')
    setDbKeyStatus('已清除保存的密钥')
    setDbKeyStatusKind('normal')
  }

  const handleReturnToLogin = (): void => {
    contactLoadRequestRef.current += 1
    contactAvatarHydrationRunRef.current += 1
    contactSearchTermRef.current = ''
    setIsAuthenticated(false)
    setIsDatabaseConnected(false)
    setIsDatabaseConnecting(false)
    setBootState('login')
    setDatabaseConnectionMode(dbKey ? 'manual' : 'automatic')
    setActivePage('archive')
    setSettingsCategory('database-key')
    setSelectedContact(null)
    setMessages([])
    setContacts([])
    setFilteredContacts([])
    setSelfInfo(null)
    setIsMessagesLoading(false)
    setIsNativeMonitorActive(false)
    setReportNotice('')
    setDbKeyStatus('已断开当前连接，可重新输入或获取数据库密钥')
    setDbKeyStatusKind('normal')
    setStartupProgress(null)
  }

  const handleSwitchAccount = async (account: WechatAccountCandidate): Promise<void> => {
    connectionOperationRef.current += 1
    contactLoadRequestRef.current += 1
    contactAvatarHydrationRunRef.current += 1
    contactSearchTermRef.current = ''
    await window.api.disconnectDb({ closeNative: true })
    setIsAuthenticated(false)
    setIsDatabaseConnected(false)
    setSelectedContact(null)
    setMessages([])
    setContacts([])
    setFilteredContacts([])
    setContentFilter('')
    setSelfInfo(null)
    setExportTasks([])
    messageHistoryRef.current = []
    messagesRef.current = []
    selectedContactMd5Ref.current = ''
    currentGroupSnapshotRef.current = null
    groupMemberMetaRef.current = {}
    syntheticGroupMessagesRef.current = {}
    setDiscoveredAccounts((current) =>
      current.some((item) => item.id === account.id) ? current : [account]
    )
    setSelectedAccountId(account.id)
    setDbRootInput(account.accountRoot)
    await window.api.setSettings({ dbRoot: account.accountRoot, imageKeyRoot: account.accountRoot })
    const saved = await window.api.getSavedDbKey(account.accountRoot)
    if (!saved.success || !saved.key) {
      setDbKey('')
      setDatabaseConnectionMode('automatic')
      setBootState('login')
      setConnectionGuideStep(3)
      setDbKeyStatus('该账号尚无可用密钥，请为所选账号获取密钥')
      setDbKeyStatusKind('normal')
      return
    }
    setDbKey(saved.key)
    setDatabaseConnectionMode('manual')
    setBootState('login')
    await handleLogin(saved.key, account.accountRoot)
  }

  const handleSelectContact = async (contact: Contact, forceLive = false): Promise<void> => {
    setArchiveJumpTime(null)
    setArchiveJumpMessageId(null)
    setSelectedContact(contact)
    selectedContactMd5Ref.current = contact.md5
    currentGroupSnapshotRef.current = null
    setIsMessagesLoading(true)
    setMessageHistoryStatus('idle')
    const cachedPage = await window.api.getCachedMessagePage(contact.md5)
    const cachedMsgs = cachedPage.messages
    if (selectedContactMd5Ref.current !== contact.md5) return
    if (cachedPage.groupSnapshot) {
      storeGroupMemberMeta(contact, cachedPage.groupSnapshot)
    }
    messageHistoryRef.current = cachedMsgs
    setMessages(
      applyGroupMemberMeta(
        contact,
        mergeSyntheticMessages(contact, cachedMsgs.slice(-INITIAL_MESSAGE_COUNT))
      )
    )
    const needsLivePage = forceLive || isDatabaseConnected
    if (!needsLivePage) {
      setIsMessagesLoading(false)
      if (contact.type === 'group' && cachedMsgs.length > 0 && !cachedPage.groupSnapshot) {
        window.setTimeout(() => {
          void loadGroupMemberMeta(contact).then((snapshot) => {
            if (!snapshot || selectedContactMd5Ref.current !== contact.md5) return
            setMessages((current) =>
              applyGroupMemberMeta(
                contact,
                mergeSyntheticMessages(contact, current, snapshot.roomId)
              )
            )
          })
        }, 0)
      }
      return
    }
    if (cachedMsgs.length >= INITIAL_MESSAGE_COUNT) setIsMessagesLoading(false)
    await waitForPaint()
    const loadLivePage = async (): Promise<void> => {
      const msgs = await window.api.getMessages(contact.md5, undefined, undefined, {
        limit: MESSAGE_PREFETCH_COUNT
      })
      if (selectedContactMd5Ref.current !== contact.md5) return
      messageHistoryRef.current = msgs
      const visibleMessages = applyGroupMemberMeta(
        contact,
        mergeSyntheticMessages(contact, msgs.slice(-INITIAL_MESSAGE_COUNT))
      )
      setMessages(visibleMessages)
      if (contact.type === 'group' && visibleMessages.length > 0) {
        window.setTimeout(() => {
          void loadGroupMemberMeta(contact).then((snapshot) => {
            if (selectedContactMd5Ref.current !== contact.md5) return
            if (!snapshot) return
            setMessages((current) =>
              applyGroupMemberMeta(
                contact,
                mergeSyntheticMessages(contact, current, snapshot.roomId)
              )
            )
          })
        }, 120)
      }
    }
    const prefetchPromise = loadLivePage()
    messagePrefetchRef.current = prefetchPromise
    try {
      await prefetchPromise
    } finally {
      if (messagePrefetchRef.current === prefetchPromise) messagePrefetchRef.current = null
      if (selectedContactMd5Ref.current === contact.md5) setIsMessagesLoading(false)
    }
  }

  /** 跳转到证据的原聊天。 */
  React.useEffect(() => {
    if (!isDatabaseConnected || !selectedContact) return
    void handleSelectContact(selectedContact)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDatabaseConnected])

  const loadStartupCache = async (): Promise<boolean> => {
    try {
      const cache = await window.api.getStartupCache()
      if (!cache?.contacts.length) return false
      setContacts(cache.contacts)
      setFilteredContacts(cache.contacts)
      if (cache.self) setSelfInfo(cache.self)
      return true
    } catch (error) {
      console.warn('[StartupCache] load failed:', error)
      return false
    }
  }

  const handleLoadOlderMessages = async (): Promise<void> => {
    const contact = selectedContact
    if (!contact || messagesRef.current.length === 0 || messageHistoryStatus === 'end') return
    if (messagePrefetchRef.current) await messagePrefetchRef.current
    if (selectedContactMd5Ref.current !== contact.md5) return
    const currentMessages = messagesRef.current
    const historyMessages = messageHistoryRef.current
    const firstVisibleIndex = historyMessages.findIndex(
      (message) => getMessageIdentity(message) === getMessageIdentity(currentMessages[0])
    )
    if (firstVisibleIndex > 0) {
      const inMemoryOlder = historyMessages.slice(
        Math.max(0, firstVisibleIndex - MESSAGE_PAGE_SIZE),
        firstVisibleIndex
      )
      setMessages((current) =>
        applyGroupMemberMeta(
          contact,
          mergeSyntheticMessages(contact, mergeMessagePages(inMemoryOlder, current))
        )
      )
      return
    }
    const oldestTime = currentMessages[0]?.createTime
    if (!oldestTime) return

    setIsMessagesLoading(true)
    try {
      const cachedPage = await window.api.getCachedMessagePage(
        contact.md5,
        undefined,
        oldestTime - 1
      )
      const olderMessages = cachedPage.hit
        ? cachedPage.messages
        : await window.api.getMessages(contact.md5, undefined, oldestTime - 1, {
            limit: MESSAGE_PAGE_SIZE
          })
      if (selectedContactMd5Ref.current !== contact.md5) return
      setMessageHistoryStatus(olderMessages.length === 0 ? 'end' : 'idle')
      messageHistoryRef.current = mergeMessagePages(olderMessages, historyMessages)
      setMessages((current) =>
        applyGroupMemberMeta(
          contact,
          mergeSyntheticMessages(contact, mergeMessagePages(olderMessages, current))
        )
      )
    } catch (error) {
      console.warn('[Messages] older page load failed:', error)
      if (selectedContactMd5Ref.current === contact.md5) setMessageHistoryStatus('error')
    } finally {
      if (selectedContactMd5Ref.current === contact.md5) setIsMessagesLoading(false)
    }
  }

  const loadExportPreviewMessages = async (contact: Contact): Promise<Message[]> => {
    try {
      return await window.api.getMessages(contact.md5, undefined, undefined, {
        limit: EXPORT_PREVIEW_LIMIT
      })
    } catch (error) {
      console.warn('[Export] preview load failed:', error)
      return []
    }
  }

  React.useEffect(() => {
    if (!isAuthenticated || !selectedContact || !isNativeMonitorActive) return

    let disposed = false
    let refreshTimer: number | null = null
    let refreshInFlight = false
    let refreshQueued = false
    const contactMd5 = selectedContact.md5

    const refreshCurrentConversation = async (): Promise<void> => {
      if (refreshInFlight) {
        refreshQueued = true
        return
      }
      refreshInFlight = true
      try {
        const latestMessages = await window.api.getMessages(contactMd5, undefined, undefined, {
          limit: INITIAL_MESSAGE_COUNT
        })
        if (disposed || selectedContactMd5Ref.current !== contactMd5) return
        const nextHistory = mergeMessagePages(messageHistoryRef.current, latestMessages)
        messageHistoryRef.current = nextHistory
        // 监控刷新仅获取最新页面。保留用户已加载的历史记录数量，而不是将视图回滚到20条
        const visibleMessageCount = Math.max(INITIAL_MESSAGE_COUNT, messagesRef.current.length)
        const nextMessages = applyGroupMemberMeta(
          selectedContact,
          mergeSyntheticMessages(selectedContact, nextHistory.slice(-visibleMessageCount))
        )
        if (!disposed && selectedContactMd5Ref.current === contactMd5) {
          setMessages((current) =>
            areMessagesEquivalent(current, nextMessages) ? current : nextMessages
          )
        }
      } catch (error) {
        console.warn('[MessageMonitor] 刷新当前会话失败:', error)
      }
      refreshInFlight = false
      if (refreshQueued && !disposed) {
        refreshQueued = false
        if (refreshTimer) window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => {
          refreshTimer = null
          void refreshCurrentConversation()
        }, MESSAGE_MONITOR_DEBOUNCE_MS)
      }
    }

    const unsubscribe = window.api.onWcdbChange(({ json }) => {
      const payload = String(json || '')
      const targetIds = [contactMd5, selectedContact.m_nsUsrName].filter(Boolean)
      if (!isRelevantMessageMonitorEvent(payload, targetIds)) return
      const event = parseWcdbMonitorEvent(payload)
      if (event?.table || event?.db) {
        console.debug(`event queued table=${event.table || 'unknown'} db=${event.db || 'unknown'}`)
      }
      if (refreshTimer) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null
        void refreshCurrentConversation()
      }, MESSAGE_MONITOR_DEBOUNCE_MS)
    })

    return () => {
      disposed = true
      if (refreshTimer) window.clearTimeout(refreshTimer)
      unsubscribe()
    }
  }, [
    isAuthenticated,
    isNativeMonitorActive,
    selectedContact,
    logGroupSnapshot,
    applyGroupMemberMeta,
    mergeSyntheticMessages
  ])

  React.useEffect(() => {
    if (!isAuthenticated || !isNativeMonitorActive) return

    let disposed = false
    let refreshTimer: number | null = null
    let refreshInFlight = false
    let refreshQueued = false

    const refreshContactList = async (): Promise<void> => {
      if (disposed) return
      if (refreshInFlight) {
        refreshQueued = true
        return
      }
      refreshInFlight = true
      try {
        await loadContactsRef.current?.({
          filterKeyword: contactSearchTermRef.current,
          skipAvatarHydration: true
        })
      } catch (error) {
        if (!disposed) console.warn('[ContactMonitor] 刷新会话列表失败:', error)
      } finally {
        refreshInFlight = false
        if (refreshQueued && !disposed) {
          refreshQueued = false
          if (refreshTimer) window.clearTimeout(refreshTimer)
          refreshTimer = window.setTimeout(() => {
            refreshTimer = null
            void refreshContactList()
          }, MESSAGE_MONITOR_DEBOUNCE_MS)
        }
      }
    }

    const scheduleContactRefresh = (): void => {
      if (disposed) return
      if (refreshTimer) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null
        void refreshContactList()
      }, MESSAGE_MONITOR_DEBOUNCE_MS)
    }

    const unsubscribe = window.api.onWcdbChange(({ json }) => {
      if (!isRelevantMessageMonitorEvent(json)) return
      scheduleContactRefresh()
    })

    return () => {
      disposed = true
      if (refreshTimer) window.clearTimeout(refreshTimer)
      unsubscribe()
    }
  }, [isAuthenticated, isNativeMonitorActive])

  const handleSearchContacts = (keyword: string): void => {
    contactSearchTermRef.current = keyword
    setFilteredContacts(filterContactList(contactSearchIndex, keyword))
  }

  const handleRefreshContacts = async (filterKeyword: string): Promise<void> => {
    contactSearchTermRef.current = filterKeyword
    try {
      await loadContacts({ waitForAvatars: false, filterKeyword })
      setReportNotice('会话列表已刷新')
    } catch (error) {
      console.warn('[Contacts] refresh failed:', error)
      setReportNotice('会话列表刷新失败，请稍后重试')
    }
  }

  const importantRequest = React.useRef(0)
  const openImportantMessage = async (id: string, source?:{group:string;seconds:number;target:string;account:string}): Promise<void> => {
    if (!isDatabaseConnected) {
      setReportNotice('请先连接微信账号。')
      return
    }
    const request = ++importantRequest.current
    try {
      const { account, contact, seconds, target, messages: context } = source ? await (async()=>{
        const contact=contacts.find(c=>c.md5===source.group)||(await window.api.getContacts()).find(c=>c.md5===source.group)
        if(!contact)throw Error('未找到对应群聊')
        const around=await window.api.getMessagesAround(contact.md5,source.target,source.seconds)
        if(!around.found)throw Error('未找到原消息，请检查本地聊天记录')
        return {...source,contact,messages:around.messages}
      })():await locateImportant(id, contacts)
      if (request !== importantRequest.current) return
      const self = await window.api.getSelf()
      if (request !== importantRequest.current) return
      if (!self.ready || self.info?.wxid !== account) {
        setReportNotice('微信账号已切换，请重新选择消息。')
        return
      }
      const focused = sortMessagesChronologically(context)
      setActivePage('archive')
      handleSearchContacts('')
      setContentFilter('')
      setSelectedContact(contact)
      selectedContactMd5Ref.current = contact.md5
      currentGroupSnapshotRef.current = null
      messageHistoryRef.current = focused
      setIsMessagesLoading(false)
      setMessageHistoryStatus('idle')
      setMessages(applyGroupMemberMeta(contact, focused))
      setArchiveJumpTime(seconds)
      setArchiveJumpMessageId(target)
      if(source)return
      void window.api.extensionPageRequest({
        extensionId: monitorId, method: 'extension.request',
        params: { method: 'inbox.markRead', params: { ids: [id] } }
      }).catch(() => undefined)
    } catch (error) {
      if (request === importantRequest.current) {
        setReportNotice(error instanceof Error ? error.message : '暂时无法定位原消息。')
      }
    }
  }

  const openInbox = (start: InboxStart): void => {
    setInboxStart(start)
    handlePageChange('important')
  }
  const configureMonitor = (): void => handlePageChange('extensions')
  const handlePageChange = (page: AppPage): void => {
    importantRequest.current++
    setActivePage(page)
    setModelPage(false)
    setSummaryGroup('')
    if (page === 'extensions') setMonitorPage('rules')
    if (page === 'archive' && selectedContact) void handleSelectContact(selectedContact)
    if (page === 'settings') setSettingsCategory('account-database')
  }

  const openSettings = (): void => {
    setSettingsCategory('account-database')
    setActivePage('settings')
  }

  const openModelSettings = (): void => {
    handlePageChange('ai-config')
    setModelPage(true)
  }
  const openWechatSendSettings = (): void => handlePageChange('push')

  const openLocalIndexSettings = (): void => {
    setSettingsCategory('local-index')
    setActivePage('settings')
  }

  const dismissFirstUseWelcome = (): void => {
    try {
      localStorage.setItem(FIRST_USE_WELCOME_SEEN_KEY, '1')
    } catch {
      // The welcome prompt is optional and should not interrupt normal use.
    }
    setShowFirstUseWelcome(false)
  }

  const maybeShowFirstUseWelcome = (): void => {
    try {
      if (localStorage.getItem(FIRST_USE_WELCOME_SEEN_KEY) === '1') return
    } catch {
      // If localStorage is unavailable, still show the one-time prompt for this session.
    }
    setShowFirstUseWelcome(true)
  }

  const openFirstUseSearch = (): void => { dismissFirstUseWelcome(); handlePageChange('important') }
  const openFirstUseReport = (): void => { dismissFirstUseWelcome(); handlePageChange('complaint') }
  const openFirstUseAISettings = (): void => {
    dismissFirstUseWelcome()
    openModelSettings()
  }

  const openFirstUseGuide = (): void => {
    setShowFirstUseWelcome(true)
  }

  const renderArchiveWorkspace = (): React.ReactElement => (
    <div className="app-container">
      <Sidebar
        contacts={filteredContacts}
        selectedContact={selectedContact}
        onSelectContact={handleSelectContact}
        onSearch={handleSearchContacts}
        onContentFilter={setContentFilter}
        width={sidebarWidth}
        selfInfo={selfInfo}
        dbReady={isDatabaseConnected}
        dbConnecting={isDatabaseConnecting}
        onOpenSettings={openSettings}
        onRefresh={handleRefreshContacts}
      />
      <div className="resizer" onMouseDown={startResizing} />
      <ChatWindow
        key={selectedContact?.md5}
        contact={selectedContact}
        messages={messages}
        isLoadingMessages={isMessagesLoading}
        messageHistoryStatus={messageHistoryStatus}
        contentFilter={contentFilter}
        onContentFilterChange={setContentFilter}
        onRefresh={() => selectedContact && handleSelectContact(selectedContact, true)}
        onReloadAvatars={handleReloadCurrentAvatars}
        onLoadOlderMessages={handleLoadOlderMessages}
        onCreateGroupReport={()=>{
          handlePageChange('complaint')
          if(selectedContact?.type==='group') setSummaryGroup(selectedContact.md5)
        }}
        onOpenLocalIndexSettings={openLocalIndexSettings}
        isAiLoading={false}
        jumpToTime={archiveJumpTime}
        jumpToMessageId={archiveJumpMessageId}
      />
    </div>
  )

  const renderCurrentWorkspace = (): React.ReactElement => {
    switch (activePage) {
      case 'team':
      case 'timeout':
      case 'service-stats':
        return <Desk key={activePage+String(selfInfo?.wxid)+String(isDatabaseConnected)} page={activePage}
          jump={(group,seconds,target)=>void openImportantMessage('',{group,seconds,target,account:selfInfo?.wxid||''})}/>
      case 'overview':
        return <MessageOverview key={selfInfo?.wxid} contacts={contacts} configure={configureMonitor} open={openInbox} />
      case 'important':
        return <ImportantWorkspace
          key={selfInfo?.wxid + ':' + String(isDatabaseConnected)}
          contacts={contacts}
          start={inboxStart}
          configure={configureMonitor}
          jump={openImportantMessage}
          manage={() => { handlePageChange('extensions');setMonitorPage('inbox') }}
        />
      case 'review':
        return (
          <Review
            key={selectedContact?.md5}
            contact={selectedContact}
            ready={isDatabaseConnected}
            onArchive={() => handlePageChange('archive')}
            onAISettings={() => handlePageChange('ai-config')}
            modelLabel={
              aiModelConfig.configured
                ? [aiModelConfig.providerName, aiModelConfig.modelName || aiModelConfig.model]
                    .filter(Boolean)
                    .join(' / ')
                : '尚未配置'
            }
          />
        )
      case 'archive':
        return renderArchiveWorkspace()
      case 'complaint':
      case 'automation':
        return <SummaryCenter key={activePage+String(selfInfo?.wxid)} initialGroup={summaryGroup} schedule={activePage==='automation'} navigate={handlePageChange}/>
      case 'push':
        return <PushPage key={selfInfo?.wxid} ready={isDatabaseConnected} />
      case 'logs':
        return <RunCenter key={selfInfo?.wxid} />
      case 'extensions':
        return <MonitorPage key={monitorPage} page={monitorPage} back={()=>openInbox({filter:'all'})} />
      case 'api':
        return (
          <ApiWorkspace
            selectedContact={selectedContact}
            dbReady={isDatabaseConnected}
            onOpenSettings={openSettings}
          />
        )
      case 'ai-config':
        if(modelPage)return <ModelPage back={()=>setModelPage(false)} onNotice={setReportNotice} onChange={setAiModelConfig} />
        return <RoleWorkspace onModel={openModelSettings} model={aiModelConfig.configured
          ? aiModelConfig.modelName || aiModelConfig.model || '已配置'
          : '尚未配置'} />
      case 'settings':
        return (
          <SettingsWorkspace
            onOpenGuide={openFirstUseGuide}
            onApi={() => handlePageChange('api')}
            selectedCategory={settingsCategory}
            onCategoryChange={setSettingsCategory}
            selfInfo={selfInfo}
            dbReady={isDatabaseConnected}
            dbConnecting={isDatabaseConnecting}
            dbKey={dbKey}
            onDbKeyChange={setDbKey}
            onDatabaseConnectionChange={setIsDatabaseConnected}
            onSelfInfoChange={setSelfInfo}
            onContactsChange={setContacts}
            onFilteredContactsChange={setFilteredContacts}
            onReturnToLogin={handleReturnToLogin}
            onAIRuntimeChange={setAiModelConfig}
            onNotice={setReportNotice}
            onOpenSettings={openSettings}
            onAppearanceChange={handleAppearanceChange}
            onSwitchAccount={handleSwitchAccount}
          />
        )
      case 'export':
        return (
          <ExportCenter
            contacts={contacts}
            initialContact={selectedContact}
            selfInfo={selfInfo}
            dbReady={isDatabaseConnected}
            loadPreviewMessages={loadExportPreviewMessages}
            onOpenSettings={openSettings}
            onOpenSendSettings={openWechatSendSettings}
            exportTasks={exportTasks}
            onStartExport={handleStartExport}
            onCancelExport={handleCancelExport}
          />
        )
    }
  }

  const [sidebarWidth, setSidebarWidth] = useState(300)
  const [isResizing, setIsResizing] = useState(false)
  const sidebarResizeStartRef = React.useRef({ x: 0, width: 300 })

  const startResizing = React.useCallback(
    (mouseDownEvent: React.MouseEvent<HTMLDivElement>) => {
      sidebarResizeStartRef.current = {
        x: mouseDownEvent.clientX,
        width: sidebarWidth
      }
      setIsResizing(true)
    },
    [sidebarWidth]
  )

  const stopResizing = React.useCallback(() => {
    setIsResizing(false)
  }, [])

  const resize = React.useCallback(
    (mouseMoveEvent: MouseEvent) => {
      if (isResizing) {
        const { x, width } = sidebarResizeStartRef.current
        const nextWidth = width + mouseMoveEvent.clientX - x
        setSidebarWidth(Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, nextWidth)))
      }
    },
    [isResizing]
  )

  React.useEffect(() => {
    window.addEventListener('mousemove', resize)
    window.addEventListener('mouseup', stopResizing)
    return () => {
      window.removeEventListener('mousemove', resize)
      window.removeEventListener('mouseup', stopResizing)
    }
  }, [resize, stopResizing])

  if (!isAuthenticated && bootState !== 'login') {
    const title =
      startupProgress?.title ||
      (bootState === 'connecting' ? '正在自动连接数据库...' : '正在准备...')
    const subtitle =
      startupProgress?.subtitle ||
      (bootState === 'connecting'
        ? autoConnectSource === 'env'
          ? '检测到环境变量中的密钥'
          : '使用上次安全保存的密钥'
        : 'TraceMemo')
    return (
      <div className={`boot-splash ${appearanceSettings.showStartupProgress ? '' : 'is-quiet'}`}>
        <div className="boot-splash-spinner" aria-hidden />
        <div className="boot-splash-title">{title}</div>
        <div className="boot-splash-subtitle">{subtitle}</div>
        {startupProgress?.detail && (
          <div className="boot-splash-detail">{startupProgress.detail}</div>
        )}
        {typeof startupProgress?.percent === 'number' && (
          <div className="boot-splash-progress" aria-label="加载进度">
            <div
              className="boot-splash-progress-bar"
              style={{ width: `${Math.max(0, Math.min(100, startupProgress.percent))}%` }}
            />
          </div>
        )}
      </div>
    )
  }

  if (!isAuthenticated) {
    return (
      <DatabaseConnectionPage
        platform={runtimePlatform}
        mode={databaseConnectionMode}
        dbKey={dbKey}
        dbRoot={dbRootInput}
        showDbKey={showDbKey}
        isFetching={isFetchingDbKey}
        isConnecting={isDatabaseConnecting}
        guideStep={connectionGuideStep}
        environment={databaseEnvironment}
        accounts={discoveredAccounts}
        selectedAccountId={selectedAccountId}
        status={dbKeyStatus}
        statusKind={dbKeyStatusKind}
        showMacKeyFaq={showMacKeyFaq}
        macKeyFaqUrl={MAC_KEY_FAQ_URL}
        onModeChange={setDatabaseConnectionMode}
        onDbKeyChange={setDbKey}
        onDbRootChange={(value) => {
          setDbRootInput(value)
          setDiscoveredAccounts([])
          setSelectedAccountId('')
        }}
        onSelectAccount={(account) => {
          setSelectedAccountId(account.id)
          setDbKey('')
          void window.api.getSavedDbKey(account.accountRoot).then((result) => {
            if (result.success && result.key) setDbKey(result.key)
          })
        }}
        onSelectDbRoot={() => {
          void window.api.selectDbRoot().then((result) => {
            if (!result.canceled && result.path) {
              setDbRootInput(result.path)
              void window.api.discoverAccounts(result.path).then((discovery) => {
                if (!discovery.success) {
                  setDiscoveredAccounts([])
                  setSelectedAccountId('')
                  setDbKeyStatus(discovery.error || '账号目录识别失败')
                  setDbKeyStatusKind('error')
                  return
                }
                setDiscoveredAccounts(discovery.accounts)
                setSelectedAccountId(discovery.preselectedAccountId || '')
              })
            }
          })
        }}
        onToggleDbKey={() => setShowDbKey((visible) => !visible)}
        onAutoGetKey={handleAutoGetDbKey}
        onInstallIntelKeyRuntime={handleInstallIntelKeyRuntime}
        onRefreshEnvironment={() => void refreshConnectionEnvironment()}
        onGuideNext={() =>
          setConnectionGuideStep((current) => (current === 1 ? 2 : current === 2 ? 3 : current))
        }
        onGuideBack={() =>
          setConnectionGuideStep((current) =>
            current === 5 ? 3 : current > 1 ? ((current - 1) as 1 | 2 | 3 | 4 | 5 | 6) : 1
          )
        }
        onGuideCancel={() => {
          connectionOperationRef.current += 1
          setIsFetchingDbKey(false)
          setIsDatabaseConnecting(false)
          setBootState('login')
          setStartupProgress(null)
          setConnectionGuideStep(1)
          setDbKeyStatus('已取消，可以重新检查环境')
          setDbKeyStatusKind('normal')
        }}
        onValidateConnection={() => void handleLogin()}
        onCopyDiagnostics={() => {
          if (!databaseEnvironment?.diagnosticSummary) {
            setDbKeyStatus('诊断信息尚未准备好，请先重新检查环境')
            setDbKeyStatusKind('error')
            return
          }
          void window.api.copyText(databaseEnvironment.diagnosticSummary).then(() => {
            setDbKeyStatus('脱敏诊断摘要已复制')
            setDbKeyStatusKind('success')
          })
        }}
        onManualConnect={() => handleLogin()}
        onPasteKey={handlePasteAndSaveDbKey}
        onClearKey={handleClearSavedDbKey}
      />
    )
  }

  return (
    <AppShell
      activePage={activePage}
      selfInfo={selfInfo}
      dbReady={isDatabaseConnected}
      dbConnecting={isDatabaseConnecting}
      onPageChange={handlePageChange}
      onOpenSettings={openSettings}
      appearanceTheme={appearanceSettings.theme}
      compactMode={appearanceSettings.compactMode}
    >
      {showFirstUseWelcome && (
        <FirstUseWelcome
          onDismiss={dismissFirstUseWelcome}
          onOpenSearch={openFirstUseSearch}
          onOpenReport={openFirstUseReport}
          onOpenAISettings={openFirstUseAISettings}
        />
      )}
      <ImportantJumpContext.Provider value={openImportantMessage}>
        {renderCurrentWorkspace()}
      </ImportantJumpContext.Provider>
    </AppShell>
  )
}

export default App
