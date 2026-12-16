import type { Message } from '../../../../shared/types'

const rules = [
  ['投诉意向', /投诉|举报|找你们领导|找你们主管|消协|12315/],
  ['服务态度', /态度.{0,4}(差|恶劣)|敷衍|不负责任|推卸责任/],
  ['处理延迟', /没人(回|理|管)|一直没(回|处理)|还没解决|一拖再拖|催了.{0,4}次/],
  ['退款争议', /拒绝退款|退款.{0,8}(没到|不到账|不退)|不给退/]
] as const

export function classify(m: Pick<Message, 'isSender' | 'content' | 'recalled'>): string[] {
  if (m.isSender !== false || m.recalled || !m.content?.trim()) return []
  return rules.filter(([, re]) => re.test(m.content)).map(([label]) => label)
}

export function dayRange(day: string): [number, number] {
  const start = new Date(day + 'T00:00:00')
  if (!Number.isFinite(start.getTime())) throw new Error('日期无效')
  const next = new Date(start)
  next.setDate(next.getDate() + 1)
  return [start.getTime() / 1000, next.getTime() / 1000 - 1]
}
