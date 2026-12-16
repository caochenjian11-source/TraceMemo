import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({
  root: `/tmp/tracememo-agent-api-phase2-${process.pid}`,
  contacts: [
    {
      m_nsUsrName: 'room@chatroom',
      m_nsNickName: '产品群',
      md5: 'room-md5',
      type: 'group' as const
    },
    {
      m_nsUsrName: 'wxid_friend',
      m_nsNickName: 'Alice',
      md5: 'friend-md5',
      type: 'user' as const,
      wxid: 'wxid_friend'
    }
  ]
}))

vi.mock('electron', () => ({
  app: { getPath: () => fixture.root, getVersion: () => 'test-version' },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString()
  }
}))

vi.mock('../../src/main/services/chat-service', () => ({
  isReady: () => true,
  listContacts: () => fixture.contacts,
  listContactsAsync: async () => fixture.contacts,
  listMessages: () => [],
  getGroupSnapshot: () => null,
  listRecentChat: () => [],
  resolveMd5: () => null
}))
vi.mock('../../src/main/group-report-service', () => ({ exportGroupReport: vi.fn() }))
vi.mock('../../src/main/services/agent-group-report-service', () => ({
  generateAgentGroupReport: vi.fn()
}))
vi.mock('../../src/main/services/agent-hub-service', () => ({
  agentHubService: { getStatus: () => ({ connector: 'offline' }) }
}))

import { LocalAgentApiService } from '../../src/main/services/local-agent-api-service'
import { startHttpServer, type HttpServerHandle } from '../../src/main/http-server'
import type { GroupMemberStatsResult } from '../../src/shared/group-stats'

const TOKEN = 'T'.repeat(43)
const handles: HttpServerHandle[] = []

function createApi(): LocalAgentApiService {
  return new LocalAgentApiService({
    automationRuleStore: {
      listRules: () => [],
      getRule: () => undefined,
      createRule: () => {
        throw new Error('not used')
      },
      updateRule: () => undefined,
      deleteRule: () => false,
      setRuleEnabled: () => undefined
    } as never,
    automationExecutionLogService: { list: () => [] } as never,
    listContacts: async () => fixture.contacts,
    isDatabaseReady: () => true,
    getVersion: () => 'test-version',
    getPersonalWechatCapability: async () =>
      ({
        supported: true,
        ready: false,
        status: 'needs_binding',
        capabilities: { text: false, image: false, voice: false }
      }) as never,
    getAgentHubStatus: () => ({ connector: 'offline' }),
    getGroupMemberStats: async (query): Promise<GroupMemberStatsResult> => ({
      conversationId: query.userMd5,
      startTime: query.startTime,
      endTime: query.endTime,
      freshness: 'stale',
      complete: false,
      memberCount: 2,
      activeMemberCount: 1,
      silentMemberCount: 1,
      activeMembers: [
        {
          senderId: 'wxid_a',
          displayName: '甲',
          groupNickname: '群甲',
          messageCount: 3,
          lastMessageTime: 1_728_000_000_000
        }
      ],
      silentMembers: [{ senderId: 'wxid_b', displayName: '乙', groupNickname: '' }],
      unattributedMessages: 4,
      excludedSystemMessages: 5,
      firstMessageTime: 1_727_000_000_000,
      limitations: ['本地索引尚未完全同步，以下结果可能不完整。']
    })
  })
}

async function startServer(): Promise<HttpServerHandle> {
  const handle = await startHttpServer('127.0.0.1', 0, {
    tokenProvider: () => TOKEN,
    agentApiService: createApi()
  })
  handles.push(handle)
  return handle
}

async function request(
  handle: HttpServerHandle,
  pathname: string,
  method = 'GET',
  body?: unknown
): Promise<Response> {
  return fetch(`http://${handle.host}:${handle.port}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  })
}

describe('Agent API Phase 2', () => {
  afterEach(async () => {
    await Promise.all(handles.splice(0).map((handle) => handle.close()))
  })

  afterAll(async () => {
    await Promise.all(handles.splice(0).map((handle) => handle.close()))
  })

  it('advertises stats without the retired monitor', async () => {
    const handle = await startServer()
    const response = await request(handle, '/api/v1/capabilities')
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).not.toHaveProperty('groupExitMonitor')
    expect(body.groupStats.operations).toEqual(['member_stats'])
  })

  it('does not expose the retired monitor routes', async () => {
    const handle = await startServer()
    for (const path of ['/api/v1/monitors/group-exits', '/api/v1/monitors/group-exits/events']) {
      expect((await request(handle, path)).status).toBe(404)
    }
  })

  it('adapts stable group IDs and preserves stats freshness diagnostics', async () => {
    const handle = await startServer()
    const response = await request(
      handle,
      '/api/v1/groups/room%40chatroom/member-stats?start=2026-10-01T00%3A00%3A00%2B07%3A00&end=2026-10-02T00%3A00%3A00%2B07%3A00'
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      conversation: { id: 'room@chatroom', name: '产品群' },
      conversationId: 'room@chatroom',
      freshness: 'stale',
      complete: false,
      unattributedMessages: 4,
      excludedSystemMessages: 5,
      firstMessageAt: new Date(1_727_000_000_000).toISOString()
    })
    expect(body.activeMembers[0]).toMatchObject({
      memberId: 'wxid_a',
      lastMessageAt: new Date(1_728_000_000_000).toISOString()
    })

    const direct = await request(
      handle,
      '/api/v1/groups/wxid_friend/member-stats?start=2026-10-01T00%3A00%3A00%2B07%3A00&end=2026-10-02T00%3A00%3A00%2B07%3A00'
    )
    expect(direct.status).toBe(422)
    expect((await direct.json()).error.code).toBe('NOT_GROUP_CONVERSATION')
  })
})
