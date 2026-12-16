import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { app } from 'electron'
import fs from 'fs-extra'
import {
  createDefaultDailyReportRule,
  createDefaultScheduledReportRule,
  normalizeRuleDraft,
  type AutomationRule,
  type AutomationRuleType,
  type ScheduledReportAutomationConfig
} from '../../shared/automation'
import {
  planScheduledReportMigrationBatch,
  type LegacyScheduledReportTask,
  type ScheduledReportMigrationSummary
} from './scheduled-report-migration'

/**
 * AutomationRuleStore —— 自动化规则的持久化与增删改查。
 *
 * 存储形态刻意做到最简：一个 JSON 文件（`{userData}/automation/rules.json`）。
 * 规则总量是个位数到几十条，引入数据库只会增加迁移负担。
 *
 * 单独记录内置日报播种和定时任务迁移状态：
 * 如果靠"文件里有没有那条内置规则"来判断是否播种，用户一旦删掉它，
 * 下次启动就会被重新塞回来 —— 用户会认为删除功能坏了。迁移同理。
 */

const STORAGE_DIR = 'automation'
const RULES_FILE = 'rules.json'
/** 旧定时日报的**任务**文件（迁移时读一次，之后运行期不再读）。 */
const LEGACY_SCHEDULED_DIR = 'scheduled-reports'
const LEGACY_SCHEDULED_TASKS_FILE = 'tasks.json'
const SCHEDULED_MIGRATION_BACKUP_FILE = 'scheduled-report-migration-backup.json'
const CURRENT_VERSION = 4

export class AutomationRulePersistenceError extends Error {
  constructor() {
    super('自动化规则保存失败')
    this.name = 'AutomationRulePersistenceError'
  }
}

interface StoredRules {
  version: number
  /** 内置「@我生成日报」是否已经播种过。**即使随后被删除也保持 true**。 */
  builtinSeeded: boolean
  /**
   * 旧「定时日报」任务是否已经迁移过。
   *
   * ⚠️ 与其它标记有一点不同：迁移需要**把旧群标识解析成稳定会话 id**，
   * 而那需要数据库。数据库没就绪时这一位**保持 false**，等解析器注入后再补跑 ——
   * 否则会把每一条规则都误判成"目标无法确认"。
   */
  scheduledReportMigrated: boolean
  rules: AutomationRule[]
}

export interface AutomationRuleStoreDependencies {
  userDataPath?: () => string
  now?: () => number
  /**
   * 迁移旧定时日报时，把 legacy 群标识（会话 md5 / 群名 / roomId）解析成
   * **稳定会话 id**（`xxx@chatroom`）。解析不到返回 `undefined`。
   *
   * 不注入 ⇒ 迁移**推迟**（不写任何规则、不置标记）。
   */
  resolveLegacyConversationId?: (raw: string) => string | undefined
}

function emptyState(): StoredRules {
  return {
    version: CURRENT_VERSION,
    builtinSeeded: false,
    scheduledReportMigrated: false,
    rules: []
  }
}

function normalizeRuleType(value: unknown): AutomationRuleType {
  return value === 'scheduled_report' ? 'scheduled_report' : 'daily_report'
}

/**
 * 单条规则的读盘归一化。
 *
 * 走 `normalizeRuleDraft` —— 它覆盖了 `AutomationRule` 除 id / 时间戳之外的**全部**字段，
 * 所以这是无损的，同时自动补上历史 rules.json 缺失的 `ruleType` / 各类 config。
 */
function normalizeStoredRule(value: unknown): AutomationRule | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<AutomationRule>
  const id = String(raw.id || '').trim()
  if (!id || id === 'builtin-leave-notification' || String(raw.ruleType) === 'leave_notification')
    return null
  const ruleType = normalizeRuleType(raw.ruleType)
  const normalized = normalizeRuleDraft(
    {
      ...raw,
      ruleType,
      // 历史规则没有这些字段；反过来也要避免脏字段落盘。
      ...(ruleType === 'scheduled_report' ? { scheduledReport: raw.scheduledReport } : {})
    },
    String(raw.name || '').trim() || '未命名自动化'
  )
  const createdAt = Number(raw.createdAt) || 0
  const updatedAt = Number(raw.updatedAt) || createdAt
  return {
    ...normalized,
    id,
    createdAt,
    updatedAt,
    ...(normalized.ruleType === 'scheduled_report' && normalized.scheduledReport
      ? { scheduledReport: normalized.scheduledReport }
      : {})
  }
}

/**
 * 调度游标（`lastRunAt` / `lastScheduledSlot`）**由 scheduler 拥有**，草稿改不动它们。
 *
 * 保存规则时一律从 `current` 取，而不是从草稿取 —— 否则用户进一次编辑页保存，
 * 就会把"已消费的槽位"抹掉，导致当天重复补跑一次日报。
 */
function pickScheduledReportRuntime(
  current: ScheduledReportAutomationConfig | undefined
): Partial<ScheduledReportAutomationConfig> {
  if (!current) return {}
  return {
    ...(current.lastRunAt ? { lastRunAt: current.lastRunAt } : {}),
    ...(current.lastScheduledSlot ? { lastScheduledSlot: current.lastScheduledSlot } : {})
  }
}

/** 读盘容错：任何字段可疑都降级成安全值，绝不因为一个坏文件让功能整体不可用。 */
function normalizeStored(value: unknown): StoredRules {
  if (!value || typeof value !== 'object') return emptyState()
  const input = value as Partial<StoredRules>
  const rules = Array.isArray(input.rules)
    ? input.rules
        .map((rule) => normalizeStoredRule(rule))
        .filter((rule): rule is AutomationRule => rule !== null)
    : []
  return {
    version: Number(input.version) || 1,
    builtinSeeded: input.builtinSeeded === true,
    scheduledReportMigrated: input.scheduledReportMigrated === true,
    rules
  }
}

export class AutomationRuleStore {
  private readonly userDataPath: () => string
  private readonly now: () => number
  private state: StoredRules = emptyState()
  private loaded = false
  private backupBeforeWrite = false
  private lastScheduledMigrationSummary: ScheduledReportMigrationSummary | null = null
  private legacyConversationResolver: ((raw: string) => string | undefined) | null

  constructor(dependencies: AutomationRuleStoreDependencies = {}) {
    this.userDataPath = dependencies.userDataPath ?? (() => app.getPath('userData'))
    this.now = dependencies.now ?? (() => Date.now())
    this.legacyConversationResolver = dependencies.resolveLegacyConversationId ?? null
  }

  /**
   * 注入 / 替换旧定时日报迁移所需的会话解析器（数据库就绪后由 main 调用）。
   *
   * 若之前因为"解析器不可用"推迟了迁移，这里会**立刻补跑**并落盘。
   */
  setLegacyConversationResolver(resolver: (raw: string) => string | undefined): void {
    this.legacyConversationResolver = resolver
    if (!this.loaded) return
    if (this.state.scheduledReportMigrated) return
    const next = structuredClone(this.state)
    if (this.runScheduledReportMigration(next)) this.commitState(next)
  }

  /** 旧定时日报迁移是否仍在等待解析器（仅用于启动日志与测试断言）。 */
  hasPendingScheduledReportMigration(): boolean {
    this.ensureLoaded()
    return !this.state.scheduledReportMigrated && this.readLegacyScheduledTasks().length > 0
  }

  listRules(): AutomationRule[] {
    this.ensureLoaded()
    return this.state.rules.map((rule) => structuredClone(rule))
  }

  getRule(id: string): AutomationRule | undefined {
    const key = String(id || '').trim()
    if (!key) return undefined
    const found = this.listRules().find((rule) => rule.id === key)
    return found
  }

  /** 上一次旧定时日报迁移的统计（未迁移时为 null）。 */
  getLastScheduledReportMigration(): ScheduledReportMigrationSummary | null {
    this.ensureLoaded()
    return this.lastScheduledMigrationSummary ? { ...this.lastScheduledMigrationSummary } : null
  }

  createRule(draft: unknown): AutomationRule {
    this.ensureLoaded()
    const timestamp = this.now()
    const normalized = normalizeRuleDraft(draft)
    const rule: AutomationRule = {
      ...normalized,
      id: randomUUID(),
      createdAt: timestamp,
      updatedAt: timestamp
    }
    this.commitRules([...this.state.rules, rule])
    return structuredClone(rule)
  }

  updateRule(id: string, draft: unknown): AutomationRule | undefined {
    this.ensureLoaded()
    const key = String(id || '').trim()
    const index = this.state.rules.findIndex((rule) => rule.id === key)
    if (index < 0) return undefined
    const current = this.state.rules[index]
    // 名字留空时沿用原名，而不是变成「未命名自动化」—— 编辑页只改开关时不该改名。
    const normalized = normalizeRuleDraft(draft, current.name)
    const rule: AutomationRule = {
      ...current,
      ...normalized,
      id: current.id,
      // ruleType 不允许被草稿改掉：它是规则的**身份**，不是可编辑字段。
      ruleType: current.ruleType,
      ...(current.ruleType === 'scheduled_report' && normalized.scheduledReport
        ? {
            scheduledReport: {
              ...normalized.scheduledReport,
              ...pickScheduledReportRuntime(current.scheduledReport)
            }
          }
        : {}),
      createdAt: current.createdAt,
      updatedAt: this.now()
    }
    // 切类型时不能留下另一种类型才认识的字段。
    if (rule.ruleType === 'daily_report') {
      delete rule.scheduledReport
    }
    this.commitRules(this.state.rules.map((item, at) => (at === index ? rule : item)))
    return structuredClone(rule)
  }

  deleteRule(id: string): boolean {
    this.ensureLoaded()
    const key = String(id || '').trim()
    const before = this.state.rules.length
    const rules = this.state.rules.filter((rule) => rule.id !== key)
    if (rules.length === before) return false
    this.commitRules(rules)
    return true
  }

  setRuleEnabled(id: string, enabled: boolean): AutomationRule | undefined {
    const rule = this.getRule(id)
    if (!rule) return undefined
    return this.updateRule(id, { ...rule, enabled: enabled === true })
  }

  /**
   * 写**调度游标**（`lastRunAt` / `lastScheduledSlot`）。
   *
   * 刻意不走 `updateRule`：这不是用户配置编辑，走草稿归一化会顺带触碰别的字段，
   * 也可能被"草稿里没这个字段"给抹掉。这里只允许改这两个键。
   */
  setScheduledReportRuntime(
    id: string,
    patch: { lastRunAt?: string; lastScheduledSlot?: string }
  ): AutomationRule | undefined {
    this.ensureLoaded()
    const key = String(id || '').trim()
    const index = this.state.rules.findIndex((rule) => rule.id === key)
    if (index < 0) return undefined
    const current = this.state.rules[index]
    if (current.ruleType !== 'scheduled_report' || !current.scheduledReport) return undefined
    const next: AutomationRule = {
      ...current,
      scheduledReport: {
        ...current.scheduledReport,
        ...(patch.lastRunAt !== undefined ? { lastRunAt: patch.lastRunAt } : {}),
        ...(patch.lastScheduledSlot !== undefined
          ? { lastScheduledSlot: patch.lastScheduledSlot }
          : {})
      },
      updatedAt: this.now()
    }
    this.commitRules(this.state.rules.map((item, at) => (at === index ? next : item)))
    return structuredClone(next)
  }

  private ensureLoaded(): void {
    if (this.loaded) return
    this.loaded = true
    let stored: StoredRules
    try {
      const raw = fs.readJsonSync(this.rulesFilePath())
      this.backupBeforeWrite =
        Array.isArray(raw?.rules) &&
        raw.rules.some(
          (item: { id?: string; ruleType?: string } | null) =>
            item?.id === 'builtin-leave-notification' || item?.ruleType === 'leave_notification'
        )
      stored = normalizeStored(raw)
    } catch {
      stored = emptyState()
    }
    if (!stored.builtinSeeded) {
      stored.builtinSeeded = true
      stored.rules = [...stored.rules, createDefaultDailyReportRule(this.now())]
    }
    this.runScheduledReportMigration(stored)
    stored.version = CURRENT_VERSION
    this.state = stored
    try {
      this.persist()
    } catch {
      // Keep the in-memory defaults available; later writes report persistence failures.
    }
  }

  /**
   * 旧「定时日报」任务 → `scheduled_report` 规则。**只跑一次**。
   *
   * 返回 `true` 表示本次真的做了迁移并需要落盘。
   * **解析器不可用时返回 `false` 且不置标记** —— 迁移推迟到数据库就绪后补跑。
   */
  private runScheduledReportMigration(stored: StoredRules): boolean {
    if (stored.scheduledReportMigrated) return false
    const tasks = this.readLegacyScheduledTasks()
    if (!tasks.length) {
      // 全新安装 / 从没用过旧定时日报：没有历史可迁，直接置位。
      stored.scheduledReportMigrated = true
      console.log('[Automation] 定时日报迁移 outcome=fresh_install')
      return true
    }
    const resolver = this.legacyConversationResolver
    if (!resolver) {
      console.log(
        `[Automation] 定时日报迁移已推迟：数据库尚未就绪，无法解析旧群标识（待迁 ${tasks.length} 条）`
      )
      return false
    }
    const { plans, summary } = planScheduledReportMigrationBatch(tasks, resolver, this.now())
    this.lastScheduledMigrationSummary = summary
    this.writeScheduledMigrationBackup(tasks, summary)
    const existing = new Set(stored.rules.map((rule) => rule.id))
    const migrated: AutomationRule[] = []
    for (const plan of plans) {
      // 幂等：同一 id 已存在就不再插入（重复执行迁移也不会多出规则）。
      if (existing.has(plan.ruleId)) continue
      existing.add(plan.ruleId)
      migrated.push({
        ...createDefaultScheduledReportRule(plan.createdAt, {
          id: plan.ruleId,
          name: plan.name,
          enabled: plan.enabled,
          config: plan.config
        }),
        createdAt: plan.createdAt,
        updatedAt: plan.updatedAt
      })
    }
    stored.rules = [...stored.rules, ...migrated]
    stored.scheduledReportMigrated = true
    // 只记数量与判定分布，**禁止**出现群名 / roomId / 群主昵称。
    console.log(
      `[Automation] 定时日报迁移 outcome=done total=${summary.total} migrated=${migrated.length}` +
        ` lossless=${summary.lossless} needsReview=${summary.needsReview}` +
        ` duplicatesSkipped=${summary.duplicatesSkipped}`
    )
    return true
  }

  /**
   * 读旧定时日报**任务**文件。
   *
   * 只读、只在这里读一次；运行期其余代码**不再读** legacy（避免双读）。
   * 读失败视为"没有历史任务"，不抛。
   */
  private readLegacyScheduledTasks(): LegacyScheduledReportTask[] {
    try {
      const value = fs.readJsonSync(
        path.join(this.userDataPath(), LEGACY_SCHEDULED_DIR, LEGACY_SCHEDULED_TASKS_FILE)
      ) as unknown
      return Array.isArray(value) ? (value as LegacyScheduledReportTask[]) : []
    } catch {
      return []
    }
  }

  /** 迁移前把旧任务**原样**落一份 backup（不做不可逆覆盖）。 */
  private writeScheduledMigrationBackup(
    tasks: LegacyScheduledReportTask[],
    summary: ScheduledReportMigrationSummary
  ): void {
    try {
      const filePath = path.join(this.userDataPath(), STORAGE_DIR, SCHEDULED_MIGRATION_BACKUP_FILE)
      fs.ensureDirSync(path.dirname(filePath))
      fs.writeJsonSync(
        filePath,
        {
          migratedAt: this.now(),
          summary,
          // 备份里保留原始字段：这是**用户数据**，不是日志，不进任何用户可见界面。
          legacyTasks: tasks
        },
        { spaces: 2 }
      )
    } catch (error) {
      console.warn(`[Automation] 写入定时日报迁移备份失败: ${errorText(error)}`)
    }
  }

  private rulesFilePath(): string {
    return path.join(this.userDataPath(), STORAGE_DIR, RULES_FILE)
  }

  private persist(): void {
    try {
      const filePath = this.rulesFilePath()
      fs.ensureDirSync(path.dirname(filePath))
      if (this.backupBeforeWrite) {
        fs.copyFileSync(
          filePath,
          filePath + '.before-exit-removal-' + randomUUID() + '.bak',
          fs.constants.COPYFILE_EXCL
        )
        this.backupBeforeWrite = false
      }
      fs.writeJsonSync(filePath, this.state, { spaces: 2 })
    } catch (error) {
      console.warn(
        `[Automation] 保存规则失败: ${error instanceof Error ? error.message : String(error)}`
      )
      throw new AutomationRulePersistenceError()
    }
  }

  private commitRules(rules: AutomationRule[]): void {
    this.commitState({ ...this.state, rules })
  }

  private commitState(next: StoredRules): void {
    const previous = this.state
    this.state = next
    try {
      this.persist()
    } catch (error) {
      this.state = previous
      throw error
    }
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export const automationRuleStore = new AutomationRuleStore()
