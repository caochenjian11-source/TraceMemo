import { expect, test, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { extensionScene, initialRoles, validateRoles, withRole } from '../../src/shared/ai-roles'
import { applyRole, readRoles, saveRoles } from '../../src/main/ai-roles'
const getPath = vi.hoisted(() => vi.fn())
vi.mock('electron', () => ({ app: { getPath } }))
test('persist and resolve default, overrides and opt-out roles without changing system rules', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-roles-'))
  getPath.mockReturnValue(dir)
  try {
    const messages = [
      { role: 'system', content: '仅返回 JSON' },
      { role: 'user', content: '消息' }
    ]
    expect(applyRole('review', messages)).toBe(messages)
    const config = initialRoles()
    config.defaultId = 'quality'
    config.bindings.monitor = 'risk'
    config.bindings.digest = 'brief'
    config.bindings.report = ''
    saveRoles(config)
    expect(readRoles()).toEqual(config)
    expect(applyRole('review', messages)[0].content).toContain('投诉质检员')
    expect(applyRole(extensionScene('com.example.smart-monitor')!, messages)[0].content).toContain(
      '重要消息分析员'
    )
    const digest = applyRole(extensionScene('com.example.morning-digest')!, messages)
    expect(digest[0].content).toContain('运营晨报编辑')
    expect(digest[0].content.endsWith('仅返回 JSON')).toBe(true)
    expect(digest[1]).toBe(messages[1])
    expect(applyRole('report', messages)).toBe(messages)
    expect(extensionScene('unrelated')).toBeUndefined()
    expect(withRole([messages[1]], config.roles[0])[0].role).toBe('system')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('reject stale references, duplicate names and blank prompts', () => {
  const cfg = initialRoles()
  expect(() => validateRoles({ ...cfg, defaultId: 'bad' })).toThrow()
  cfg.roles[0].name = cfg.roles[1].name
  expect(() => validateRoles(cfg)).toThrow()
  cfg.roles[0].prompt = ' '
  expect(() => validateRoles(cfg)).toThrow()
})
