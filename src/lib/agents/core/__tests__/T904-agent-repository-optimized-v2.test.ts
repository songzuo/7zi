/**
 * T904 — R171-B repository-optimized-v2 直测（锁定现状）
 *
 * 真实 import 被测模块，数据库用 :memory:（同 T886 惯例）。
 *
 * 本文件锁定的现状怪癖（断言即锁现状；发现问题写报告，不改源码）：
 * 1. initializeAgentTables 每次业务调用都会被重新 exec 一遍建表 DDL（幂等，无异常）。
 * 2. createAgent 强制 status = AgentStatus.INACTIVE —— 传 status 也不生效。
 * 3. createAgent 返回对象里的 apiKey 是**明文原样回显**，不是加密值；
 *    但落库的 api_key 列是 AES-256-CBC 密文（iv:hex 格式）。
 * 4. getAgentById/mapRowToAgent 把落库的**密文**直接放进 Agent.apiKey 字段。
 * 5. updateAgent 无可更新字段时直接返回原 Agent，不写库、不刷新 updated_at。
 * 6. updateAgent({ apiKey: '' }) 会把 api_key 置 NULL（'' 是 falsy）。
 * 7. getAllAgents 用 buildWhereQuery：filter 值为 undefined/null/'' 时被跳过；
 *    分页 limit 未定义时 offset 也被忽略（offset 单独给不生效）。
 * 8. getAllAgents 排序固定 created_at DESC（同一毫秒创建的记录顺序不保证）。
 * 9. validateAgentApiKey 对解密异常（密文损坏）吞异常返回 null。
 * 10. createAgentToken 的 refresh 有效期 = expiresInDays * 2。
 * 11. validateAgentToken 会顺手 UPDATE last_used_at，但返回对象里的
 *     lastUsedAt 仍是**更新前**的行值（即 undefined/旧值）。
 * 12. refreshAgentToken 新令牌用默认 30 天有效期（不继承旧令牌剩余寿命），
 *     且旧令牌被删除；scopes 从旧令牌 JSON 继承。
 * 13. logDataAccess 同时 UPDATE agents.last_active_at（智能体不存在时更新 0 行，
 *     但 access 记录仍写入 —— 外键未强制）。
 * 14. getAgentStats 用 json_group_object + 窗口函数，**同一 provider/type 会出现重复键**
 *     （每个 agent 一行），JSON.parse 后重复键取最后一个 —— 数值仍是该分区的总数。
 * 15. getAgentStats 在空表时 total=0，各 SUM 也是 0，byProvider/byType 为 {}。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
// 全局 setup（src/test/vi-mocks.ts）把 '@/lib/db/*' 换成内存假库，
// 其 SQL 解析不覆盖 json_group_object / 窗口函数 —— 这里显式 unmock 走真 better-sqlite3。
vi.unmock('@/lib/db')
vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../../../db')

import { closeDatabase } from '../../../db'
import {
  initializeAgentTables,
  createAgent,
  getAgentById,
  getAllAgents,
  updateAgent,
  deleteAgent,
  validateAgentApiKey,
  createAgentToken,
  validateAgentToken,
  refreshAgentToken,
  revokeAgentToken,
  logDataAccess,
  getAgentDataAccessLog,
  updateAgentStatus,
  updateAgentLastActive,
  getAgentStats,
} from '../repository-optimized-v2'
import { AgentStatus, AgentType, AgentProvider } from '../types'
import type { AgentMetadata } from '../types'

let seq = 0
const uniq = (p: string) => `${p}_${++seq}`

// AgentMetadata（types.ts:164）无索引签名，但仓储层 JSON 透传任意 metadata 键，故用 unknown 收敛
function asMetadata(v: Record<string, string>): AgentMetadata { return v as unknown as AgentMetadata }
async function db() {
  const { getDatabaseAsync } = await import('../../../db')
  return getDatabaseAsync()
}

beforeEach(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  await initializeAgentTables()
})

afterEach(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

describe('initializeAgentTables', () => {
  it('幂等：连续调用不抛错，且表存在', async () => {
    await expect(initializeAgentTables()).resolves.toBeUndefined()
    await expect(initializeAgentTables()).resolves.toBeUndefined()
    const d = await db()
    const row = d
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='agents'`)
      .get() as { name?: string } | null
    expect(row?.name).toBe('agents')
  })

  it('同时建出 agent_tokens / agent_data_access 两张表', async () => {
    const d = await db()
    const names = d
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`)
      .all()
      .map(r => (r as { name: string }).name)
    expect(names).toContain('agents')
    expect(names).toContain('agent_tokens')
    expect(names).toContain('agent_data_access')
  })
})

describe('createAgent', () => {
  it('生成的 id 带 agent- 前缀，status 强制 INACTIVE', async () => {
    const agent = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
    })
    expect(agent.id.startsWith('agent-')).toBe(true)
    expect(agent.status).toBe(AgentStatus.INACTIVE)
  })

  it('apiKey 以明文回显在返回对象里', async () => {
    const agent = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-plain-value',
    })
    expect(agent.apiKey).toBe('sk-plain-value')
  })

  it('落库的 api_key 是密文（iv:hex 形态），不是明文', async () => {
    const agent = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-plain-value',
    })
    const d = await db()
    const row = d.prepare('SELECT api_key FROM agents WHERE id = ?').get(agent.id) as {
      api_key: string
    }
    expect(row.api_key).not.toBe('sk-plain-value')
    expect(row.api_key.split(':')).toHaveLength(2)
  })

  it('permissions / metadata 缺省时落库为 [] 与 {}', async () => {
    const agent = await createAgent({
      name: uniq('agent'),
      type: AgentType.ASSISTANT,
      provider: AgentProvider.OPENAI,
    })
    const d = await db()
    const row = d
      .prepare('SELECT permissions, metadata FROM agents WHERE id = ?')
      .get(agent.id) as { permissions: string; metadata: string }
    expect(row.permissions).toBe('[]')
    expect(row.metadata).toBe('{}')
  })

  it('createdAt / updatedAt 是同一个 Date（创建时）', async () => {
    const agent = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
    })
    expect(agent.createdAt.getTime()).toBe(agent.updatedAt.getTime())
  })
})

describe('getAgentById', () => {
  it('查不到时返回 null', async () => {
    await expect(getAgentById('nope-' + uniq('x'))).resolves.toBeNull()
  })

  it('读回时 apiKey 字段是落库的密文（不是明文）', async () => {
    const created = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-plain-value',
    })
    const fetched = await getAgentById(created.id)
    expect(fetched).not.toBeNull()
    expect(fetched!.apiKey).not.toBe('sk-plain-value')
    expect(fetched!.apiKey.split(':')).toHaveLength(2)
  })

  it('permissions / metadata 被 JSON.parse 还原成数组与对象', async () => {
    const created = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      permissions: ['read', 'write'],
      metadata: asMetadata({ region: 'cn' }),
    })
    const fetched = await getAgentById(created.id)
    expect(fetched!.permissions).toEqual(['read', 'write'])
    expect(fetched!.metadata).toEqual({ region: 'cn' })
  })

  it('lastActiveAt 在从未活跃过时是 undefined', async () => {
    const created = await createAgent({
      name: uniq('agent'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
    })
    const fetched = await getAgentById(created.id)
    expect(fetched!.lastActiveAt).toBeUndefined()
  })
})

describe('getAllAgents', () => {
  it('无过滤条件时返回全部记录', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const all = await getAllAgents()
    expect(all.length).toBeGreaterThanOrEqual(2)
    expect(all.map(x => x.id)).toContain(a.id)
  })

  it('status 过滤生效', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await updateAgentStatus(a.id, AgentStatus.ACTIVE)
    const actives = await getAllAgents({ status: AgentStatus.ACTIVE })
    expect(actives.map(x => x.id)).toEqual([a.id])
  })

  it('type / provider 过滤生效', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.SUPERVISOR, provider: AgentProvider.ANTHROPIC })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.OPENAI })
    const byType = await getAllAgents({ type: AgentType.SUPERVISOR })
    expect(byType.map(x => x.id)).toEqual([a.id])
    const byProvider = await getAllAgents({ provider: AgentProvider.ANTHROPIC })
    expect(byProvider.map(x => x.id)).toEqual([a.id])
  })

  it('limit 生效', async () => {
    await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const limited = await getAllAgents({ limit: 1 })
    expect(limited).toHaveLength(1)
  })

  it('只给 offset 不给 limit 时分页被忽略（offset 单独给不生效）', async () => {
    await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const all = await getAllAgents({ offset: 1 })
    expect(all.length).toBeGreaterThanOrEqual(2)
  })
})

describe('updateAgent', () => {
  it('更新 name 后读回是新值', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const updated = await updateAgent(a.id, { name: 'renamed' })
    expect(updated!.name).toBe('renamed')
  })

  it('目标不存在时返回 null', async () => {
    await expect(updateAgent('nope-' + uniq('x'), { name: 'x' })).resolves.toBeNull()
  })

  it('没有可更新字段时直接返回原 Agent（不写库）', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const same = await updateAgent(a.id, {})
    expect(same!.name).toBe(a.name)
    const d = await db()
    const row = d.prepare('SELECT updated_at FROM agents WHERE id = ?').get(a.id) as {
      updated_at: string
    }
    expect(row.updated_at).toBe(a.createdAt.toISOString())
  })

  it('apiKey: "" 会把 api_key 置 NULL（空串是 falsy）', async () => {
    const a = await createAgent({
      name: uniq('a'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-x',
    })
    await updateAgent(a.id, { apiKey: '' })
    const d = await db()
    const row = d.prepare('SELECT api_key FROM agents WHERE id = ?').get(a.id) as {
      api_key: string | null
    }
    expect(row.api_key).toBeNull()
  })

  it('status 字段可经 updateAgent 更新', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const updated = await updateAgent(a.id, { status: AgentStatus.BUSY })
    expect(updated!.status).toBe(AgentStatus.BUSY)
  })

  it('description / type / provider / model / webhookUrl / permissions / metadata 都可更新', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const updated = await updateAgent(a.id, {
      description: 'desc',
      type: AgentType.ASSISTANT,
      provider: AgentProvider.OPENAI,
      model: 'gpt-x',
      webhookUrl: 'https://example.com/hook',
      permissions: ['read'],
      metadata: asMetadata({ k: 'v' }),
    })
    expect(updated!.description).toBe('desc')
    expect(updated!.type).toBe(AgentType.ASSISTANT)
    expect(updated!.provider).toBe(AgentProvider.OPENAI)
    expect(updated!.model).toBe('gpt-x')
    expect(updated!.webhookUrl).toBe('https://example.com/hook')
    expect(updated!.permissions).toEqual(['read'])
    expect(updated!.metadata).toEqual({ k: 'v' })
  })

  it('updateAgent 传 apiKey 时落库为密文', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await updateAgent(a.id, { apiKey: 'sk-new' })
    const d = await db()
    const row = d.prepare('SELECT api_key FROM agents WHERE id = ?').get(a.id) as {
      api_key: string
    }
    expect(row.api_key).not.toBe('sk-new')
    expect(row.api_key.split(':')).toHaveLength(2)
  })
})

describe('deleteAgent', () => {
  it('删除存在的记录返回 true，再删返回 false', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await expect(deleteAgent(a.id)).resolves.toBe(true)
    await expect(deleteAgent(a.id)).resolves.toBe(false)
  })

  it('删除不存在的 id 返回 false', async () => {
    await expect(deleteAgent('nope-' + uniq('x'))).resolves.toBe(false)
  })
})

describe('validateAgentApiKey', () => {
  it('正确的 key 返回 Agent', async () => {
    const a = await createAgent({
      name: uniq('a'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-good',
    })
    const ok = await validateAgentApiKey(a.id, 'sk-good')
    expect(ok).not.toBeNull()
    expect(ok!.id).toBe(a.id)
  })

  it('错误的 key 返回 null', async () => {
    const a = await createAgent({
      name: uniq('a'),
      type: AgentType.WORKER,
      provider: AgentProvider.CUSTOM,
      apiKey: 'sk-good',
    })
    await expect(validateAgentApiKey(a.id, 'sk-bad')).resolves.toBeNull()
  })

  it('智能体不存在时返回 null', async () => {
    await expect(validateAgentApiKey('nope-' + uniq('x'), 'k')).resolves.toBeNull()
  })

  it('api_key 为 NULL 时返回 null', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await expect(validateAgentApiKey(a.id, '')).resolves.toBeNull()
  })

  it('api_key 是损坏密文时吞掉解密异常返回 null', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const d = await db()
    d.prepare('UPDATE agents SET api_key = ? WHERE id = ?').run('garbage-not-iv-hex', a.id)
    await expect(validateAgentApiKey(a.id, 'sk-good')).resolves.toBeNull()
  })
})

describe('token 生命周期', () => {
  it('createAgentToken 返回 64 位十六进制 token 与 refreshToken', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, ['read'])
    expect(token.token).toMatch(/^[0-9a-f]{64}$/)
    expect(token.refreshToken).toMatch(/^[0-9a-f]{64}$/)
    expect(token.scopes).toEqual(['read'])
  })

  it('refresh 有效期是 expiresInDays 的两倍', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [], 10)
    const days = (token.refreshExpiresAt.getTime() - token.expiresAt.getTime()) / 86400000
    expect(days).toBe(10)
  })

  it('validateAgentToken 对有效 token 返回 agent + token', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, ['read'])
    const res = await validateAgentToken(token.token)
    expect(res).not.toBeNull()
    expect(res!.agent.id).toBe(a.id)
    expect(res!.token.scopes).toEqual(['read'])
  })

  it('validateAgentToken 对未知 token 返回 null', async () => {
    await expect(validateAgentToken('deadbeef')).resolves.toBeNull()
  })

  it('validateAgentToken 对已过期 token 返回 null', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [])
    const d = await db()
    d.prepare('UPDATE agent_tokens SET expires_at = ? WHERE id = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      token.id
    )
    await expect(validateAgentToken(token.token)).resolves.toBeNull()
  })

  it('validateAgentToken 会写 last_used_at，但返回对象里的 lastUsedAt 仍是旧值', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [])
    const res = await validateAgentToken(token.token)
    expect(res!.token.lastUsedAt).toBeUndefined()
    const d = await db()
    const row = d.prepare('SELECT last_used_at FROM agent_tokens WHERE id = ?').get(token.id) as {
      last_used_at: string | null
    }
    expect(row.last_used_at).toBeTruthy()
  })

  it('refreshAgentToken 用 refreshToken 换出新 token，并删除旧 token', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, ['read', 'write'])
    const refreshed = await refreshAgentToken(token.refreshToken)
    expect(refreshed).not.toBeNull()
    expect(refreshed!.token).not.toBe(token.token)
    expect(refreshed!.scopes).toEqual(['read', 'write'])
    await expect(validateAgentToken(token.token)).resolves.toBeNull()
  })

  it('refreshAgentToken 对未知 refreshToken 返回 null', async () => {
    await expect(refreshAgentToken('deadbeef')).resolves.toBeNull()
  })

  it('refreshAgentToken 对已过期的 refreshToken 返回 null', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [])
    const d = await db()
    d.prepare('UPDATE agent_tokens SET refresh_expires_at = ? WHERE id = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      token.id
    )
    await expect(refreshAgentToken(token.refreshToken)).resolves.toBeNull()
  })

  it('validateAgentToken 在 token 对应的智能体已被删除时返回 null', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [])
    const d = await db()
    d.prepare('DELETE FROM agents WHERE id = ?').run(a.id)
    await expect(validateAgentToken(token.token)).resolves.toBeNull()
  })

  it('revokeAgentToken 删除存在的 token 返回 true', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const token = await createAgentToken(a.id, [])
    await expect(revokeAgentToken(token.token)).resolves.toBe(true)
    await expect(revokeAgentToken(token.token)).resolves.toBe(false)
  })
})

describe('数据访问日志', () => {
  it('logDataAccess 写入记录并返回入参形态的 metadata', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const rec = await logDataAccess(a.id, 'document', 'doc-1', 'read', { page: 1 })
    expect(rec.agentId).toBe(a.id)
    expect(rec.resourceType).toBe('document')
    expect(rec.metadata).toEqual({ page: 1 })
  })

  it('logDataAccess 同时更新 agents.last_active_at', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    expect((await getAgentById(a.id))!.lastActiveAt).toBeUndefined()
    await logDataAccess(a.id, 'document', 'doc-1', 'read')
    expect((await getAgentById(a.id))!.lastActiveAt).toBeInstanceOf(Date)
  })

  it('getAgentDataAccessLog 按 agent 过滤并按 timestamp DESC 排序', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const other = await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await logDataAccess(a.id, 'doc', 'r1', 'read')
    await logDataAccess(a.id, 'doc', 'r2', 'write')
    await logDataAccess(other.id, 'doc', 'r3', 'read')
    const logs = await getAgentDataAccessLog(a.id)
    expect(logs).toHaveLength(2)
    expect(logs.every(l => l.agentId === a.id)).toBe(true)
    expect(logs[0].timestamp.getTime()).toBeGreaterThanOrEqual(logs[1].timestamp.getTime())
  })

  it('getAgentDataAccessLog 支持 resourceType / action 过滤', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await logDataAccess(a.id, 'doc', 'r1', 'read')
    await logDataAccess(a.id, 'image', 'r2', 'write')
    const byType = await getAgentDataAccessLog(a.id, { resourceType: 'image' })
    expect(byType).toHaveLength(1)
    expect(byType[0].resourceType).toBe('image')
    const byAction = await getAgentDataAccessLog(a.id, { action: 'read' })
    expect(byAction).toHaveLength(1)
    expect(byAction[0].action).toBe('read')
  })

  it('getAgentDataAccessLog 支持 limit 分页', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await logDataAccess(a.id, 'doc', 'r1', 'read')
    await logDataAccess(a.id, 'doc', 'r2', 'read')
    const limited = await getAgentDataAccessLog(a.id, { limit: 1 })
    expect(limited).toHaveLength(1)
  })

  it('metadata 缺省时落库为 {}', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await logDataAccess(a.id, 'doc', 'r1', 'read')
    const logs = await getAgentDataAccessLog(a.id)
    expect(logs[0].metadata).toEqual({})
  })
})

describe('updateAgentStatus / updateAgentLastActive', () => {
  it('updateAgentStatus 改状态并读回一致', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    const updated = await updateAgentStatus(a.id, AgentStatus.OFFLINE)
    expect(updated!.status).toBe(AgentStatus.OFFLINE)
  })

  it('updateAgentStatus 对不存在的 id 返回 null', async () => {
    await expect(updateAgentStatus('nope-' + uniq('x'), AgentStatus.ACTIVE)).resolves.toBeNull()
  })

  it('updateAgentLastActive 写入 last_active_at 且不返回值', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await expect(updateAgentLastActive(a.id)).resolves.toBeUndefined()
    expect((await getAgentById(a.id))!.lastActiveAt).toBeInstanceOf(Date)
  })

  it('updateAgentLastActive 对不存在的 id 不抛错', async () => {
    await expect(updateAgentLastActive('nope-' + uniq('x'))).resolves.toBeUndefined()
  })
})

describe('getAgentStats', () => {
  it('空表时各项计数为 0、byProvider/byType 为空对象', async () => {
    const stats = await getAgentStats()
    expect(stats.total).toBe(0)
    expect(stats.active).toBe(0)
    expect(stats.inactive).toBe(0)
    expect(stats.byProvider).toEqual({})
    expect(stats.byType).toEqual({})
  })

  it('统计 total 与各 status 计数', async () => {
    const a = await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await updateAgentStatus(a.id, AgentStatus.ACTIVE)
    const stats = await getAgentStats()
    expect(stats.total).toBe(2)
    expect(stats.active).toBe(1)
    expect(stats.inactive).toBe(1)
    expect(stats.busy).toBe(0)
    expect(stats.offline).toBe(0)
  })

  it('byProvider / byType 按分区计数（重复键 JSON.parse 后取最后一个）', async () => {
    await createAgent({ name: uniq('a'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('b'), type: AgentType.WORKER, provider: AgentProvider.CUSTOM })
    await createAgent({ name: uniq('c'), type: AgentType.ASSISTANT, provider: AgentProvider.CUSTOM })
    const stats = await getAgentStats()
    expect(stats.byProvider[AgentProvider.CUSTOM]).toBe(3)
    expect(stats.byType[AgentType.WORKER]).toBe(2)
    expect(stats.byType[AgentType.ASSISTANT]).toBe(1)
  })
})
