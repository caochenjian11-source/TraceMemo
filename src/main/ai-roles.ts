import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  initialRoles,
  validateRoles,
  selectedRole,
  withRole,
  type RoleConfig,
  type Scene
} from '../shared/ai-roles'
const path = () => join(app.getPath('userData'), 'ai-roles.json')
export function readRoles() {
  const file = path()
  return existsSync(file) ? validateRoles(JSON.parse(readFileSync(file, 'utf8'))) : initialRoles()
}
export function saveRoles(input: RoleConfig) {
  const data = validateRoles(input),
    file = path()
  writeFileSync(file + '.tmp', JSON.stringify(data, null, 2), { mode: 0o600 })
  renameSync(file + '.tmp', file)
  return data
}
export function applyRole(scene: Scene, messages: Parameters<typeof withRole>[0]) {
  return withRole(messages, selectedRole(readRoles(), scene))
}
