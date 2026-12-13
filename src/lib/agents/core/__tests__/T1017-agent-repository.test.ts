/**
 * T1017 — R207 `src/lib/agents/core/repository.ts` 直测（锁定现状）
 *
 * 背景：仓库内没有任何测试文件直接 import 本模块；既有
 * `src/lib/agents/core/__tests__/*` 只用 `vi.mock('@/lib/agents/core/repository')`
 * 把它当替身，从未验证真实行为。
 *
 * 范式：参照同目录 T886-wallet-repository.test.ts —— 全局 setup（tests/setup.ts →
 * src/test/vi-mocks.ts）把 `@/lib/db/*` 整体替换成内存假库，其 SQL 解析覆盖不了
 * 本模块的查询形态（GROUP BY / 分页 / FK 约束），故这里显式 unmock 真
 * better-sqlite3，库落 `:memory:`。
 *
 * 契约以**真实实现**为准：本文件里的怪癖断言（怪癖1~N）锁的是现状，
 * 不是「理想行为」。禁止为了让断言通过而改生产代码或改断言迎合实现。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// 必须在 import 被测模块**之前** unmock：全局 setup 已把 '@/lib/db/*' mock 成假库。
// vi.hoisted 保证下面的环境变量赋值也早于所有 import 求值，
// 避免 src/lib/db/index.ts 顶层的 `export const db = getDatabase()` 先把
// 默认路径 /tmp/7zi-database.sqlite 打开（副作用），再被本文件切到 :memory:。
vi.hoisted(() => {
  process.env.DATABASE_PATH = ':memory:'
  process.env.AGENT_ENCRYPTION_SECRET = 'test-jwt-secret-key'
})
vi.unmock('@/lib/db')
vi.unmock('@/lib/db/index')
vi.unmock('@/lib/db/connection')
vi.unmock('../../../db')

import { closeDatabase, getDatabaseAsync } from '../../../db'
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
  mapRowToAgent,
  updateAgentStatus,
  updateAgentLastActive,
  getAgentStats,
} from '../repository'
import { AgentStatus, AgentType, AgentProvider } from '../types'

let seq = 0
const uniq = (p: string) => `${p}_${Date.now()}_${++seq}`

/** createAgent 的入参类型（含实现额外支持的 apiKey 字段）。 */
type CreateAgentInput = Parameters<typeof createAgent>[0]

/** 建一个最小可用的 agent（type/provider 必填，createAgent 对二者不做默认值兜底）。 */
async function makeAgent(overrides: Partial<CreateAgentInput> = {}) {
  return createAgent({
    name: uniq('agent'),
    type: AgentType.WORKER,
    provider: AgentProvider.CUSTOM,
    ...overrides,
  })
}

beforeEach(async () => {
  closeDatabase()
  process.env.DATABASE_PATH = ':memory:'
  const db = await getDatabaseAsync()
  await initializeAgentTables()
})

afterEach(() => {
  closeDatabase()
  delete process.env.DATABASE_PATH
})

describe('initializeAgentTables', () => {
  it('幂等：连续调用不抛错（且表只建一次）', async () => {
    await expect(initializeAgentTables()).resolves.toBeUndefined()
    await expect(initializeAgentTables()).resolves.toBeUndefined()
    const db = await getDatabaseAsync()
    const tables = db
      .queryRows<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('agents','agent_tokens','agent_data_access')"
      )
      .map(r => r.name)
      .sort()
    expect(tables).toEqual(['agent_data_access', 'agent_tokens', 'agents'])
  })

  it('建表带索引（现状：索引名固定）', async () => {
    const db = await getDatabaseAsync()
    const idx = db
      .queryRows<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_agent%' ORDER BY name"
      )
      .map(r => r.name)
    expect(idx).toContain('idx_agents_status')
    expect(idx).toContain('idx_agents_api_key')
    expect(idx).toContain('idx_agent_tokens_token')
    expect(idx).toContain('idx_agent_data_access_agent_timestamp')
  })
})

describe('createAgent', () => {
  it('返回新 agent：id 前缀 agent-、status 强制 inactive、permissions/metadata 默认空', async () => {
    const agent = await makeAgent()
    expect(agent.id).toMatch(/^agent-/)
    expect(agent.status).toBe(AgentStatus.INACTIVE)
    expect(agent.permissions).toEqual([])
    expect(agent.metadata).toEqual({})
    expect(agent.createdAt).toBeInstanceOf(Date)
    expect(agent.updatedAt).toBeInstanceOf(Date)
  })

  it('落库后可回读（getAgentById）', async () => {
    const created = await makeAgent({
      name: 'alpha',
      description: 'desc',
      model: 'gpt-x',
      webhookUrl: 'https://example.com/hook',
      permissions: ['read'],
      metadata: { tags: ['a'] },
    })
    const loaded = await getAgentById(created.id)
    expect(loaded?.id).toBe(created.id)
    expect(loaded?.name).toBe('alpha')
    expect(loaded?.description).toBe('desc')
    expect(loaded?.model).toBe('gpt-x')
    expect(loaded?.webhookUrl).toBe('https://example.com/hook')
    expect(loaded?.permissions).toEqual(['read'])
    expect(loaded?.metadata).toEqual({ tags: ['a'] })
    expect(loaded?.status).toBe(AgentStatus.INACTIVE)
  })

  it('不存在返回 null', async () => {
    await expect(getAgentById('agent_nope')).resolves.toBeNull()
  })

  it('怪癖1：createAgent 无视传入的 description 之外的缺省——缺省字段落库为 null（不是 undefined）', async () => {
    const created = await makeAgent()
    const loaded = await getAgentById(created.id)
    // 数据库列值为 NULL；mapRowToAgent 只做类型断言不做归一化 → 运行期是 null
    expect(loaded?.description).toBeNull()
    expect(loaded?.model).toBeNull()
    expect(loaded?.webhookUrl).toBeNull()
  })

  it('怪癖2：createAgent 返回对象的 apiKey 是**明文**（落库是密文）', async () => {
    const created = await makeAgent({ apiKey: 'sk-plain-123' })
    expect(created.apiKey).toBe('sk-plain-123')

    const db = await getDatabaseAsync()
    const row = db.get<{ api_key: string }>('SELECT api_key FROM agents WHERE id = ?', [created.id])
    expect(row?.api_key).not.toBe('sk-plain-123')
    expect(row?.api_key).toMatch(/^[0-9a-f]{32}:/)

    // 回读时 apiKey 是**密文**（mapRowToAgent 不解密）
    const loaded = await getAgentById(created.id)
    expect(loaded?.apiKey).toBe(row?.api_key)
  })

  it('怪癖3：不传 apiKey 时落库 api_key = NULL，回读 apiKey = 空串', async () => {
    const created = await makeAgent()
    const loaded = await getAgentById(created.id)
    expect(loaded?.apiKey).toBe('')
  })

  it('怪癖4：createAgent 不做 name/type/provider 的必填兜底——type/provider 直接写库', async () => {
    // 类型层面 type/provider 是必填，但运行时传 undefined 会写 NULL 并违反 NOT NULL
    await expect(
      createAgent({ name: uniq('bad') } as unknown as CreateAgentInput)
    ).rejects.toThrow(/NOT NULL/i)
  })
})

describe('updateAgent', () => {
  it('部分更新：只改给定字段，其余保持不变', async () => {
    const created = await makeAgent({ name: 'before', model: 'm1' })
    const updated = await updateAgent(created.id, { name: 'after' })
    expect(updated?.name).toBe('after')
    expect(updated?.model).toBe('m1')
    expect(updated?.type).toBe(AgentType.WORKER)
  })

  it('更新 status / permissions / metadata 生效', async () => {
    const created = await makeAgent()
    const updated = await updateAgent(created.id, {
      status: AgentStatus.ACTIVE,
      permissions: ['x', 'y'],
      metadata: { temperature: 0.2 },
    })
    expect(updated?.status).toBe(AgentStatus.ACTIVE)
    expect(updated?.permissions).toEqual(['x', 'y'])
    expect(updated?.metadata).toEqual({ temperature: 0.2 })
  })

  it('不存在返回 null', async () => {
    await expect(updateAgent('agent_nope', { name: 'x' })).resolves.toBeNull()
  })

  it('空更新对象：不写库、原样返回当前 agent（updated_at 不动）', async () => {
    const created = await makeAgent()
    const before = await getAgentById(created.id)
    const after = await updateAgent(created.id, {})
    expect(after?.id).toBe(created.id)
    expect(after?.updatedAt.toISOString()).toBe(before?.updatedAt.toISOString())
  })

  it('怪癖5：apiKey 传空串 = 清除密钥（落库 NULL），不是"不变"', async () => {
    const created = await makeAgent({ apiKey: 'sk-1' })
    const cleared = await updateAgent(created.id, { apiKey: '' })
    expect(cleared?.apiKey).toBe('')
    const db = await getDatabaseAsync()
    const row = db.get<{ api_key: string | null }>('SELECT api_key FROM agents WHERE id = ?', [created.id])
    expect(row?.api_key).toBeNull()
  })

  it('怪癖6：更新 apiKey 会重新加密，回读仍是密文', async () => {
    const created = await makeAgent()
    const updated = await updateAgent(created.id, { apiKey: 'sk-new' })
    expect(updated?.apiKey).not.toBe('sk-new')
    expect(updated?.apiKey).toMatch(/^[0-9a-f]{32}:/)
  })
})

describe('deleteAgent', () => {
  it('删除存在返回 true，之后 getAgentById 为 null', async () => {
    const created = await makeAgent()
    await expect(deleteAgent(created.id)).resolves.toBe(true)
    await expect(getAgentById(created.id)).resolves.toBeNull()
  })

  it('删除不存在返回 false（不抛错）', async () => {
    await expect(deleteAgent('agent_nope')).resolves.toBe(false)
  })

  it('怪癖7：删 agent 会级联删掉它的 token 与 access log（FK ON DELETE CASCADE）', async () => {
    const created = await makeAgent()
    await createAgentToken(created.id)
    await logDataAccess(created.id, 'file', 'f1', 'read')
    await deleteAgent(created.id)

    const db = await getDatabaseAsync()
    const tokens = db.queryRows<{ n: number }>('SELECT COUNT(*) AS n FROM agent_tokens')
    const logs = db.queryRows<{ n: number }>('SELECT COUNT(*) AS n FROM agent_data_access')
    expect(tokens[0]?.n).toBe(0)
    expect(logs[0]?.n).toBe(0)
  })
})

describe('getAllAgents', () => {
  it('无过滤返回全部', async () => {
    const a = await makeAgent()
    const b = await makeAgent()
    const all = await getAllAgents()
    expect(all.map(x => x.id)).toEqual(expect.arrayContaining([a.id, b.id]))
  })

  it('按 status / type / provider 过滤', async () => {
    const active = await makeAgent()
    await updateAgent(active.id, { status: AgentStatus.ACTIVE })
    const worker = await makeAgent({ type: AgentType.WORKER })
    const assistant = await makeAgent({ type: AgentType.ASSISTANT, provider: AgentProvider.OPENAI })

    const byStatus = await getAllAgents({ status: AgentStatus.ACTIVE })
    expect(byStatus.map(x => x.id)).toEqual([active.id])

    const byType = await getAllAgents({ type: AgentType.ASSISTANT })
    expect(byType.map(x => x.id)).toEqual([assistant.id])

    const byProvider = await getAllAgents({ provider: AgentProvider.OPENAI })
    expect(byProvider.map(x => x.id)).toEqual([assistant.id])

    const combined = await getAllAgents({ status: AgentStatus.INACTIVE, type: AgentType.WORKER })
    expect(combined.map(x => x.id)).toContain(worker.id)
    expect(combined.map(x => x.id)).not.toContain(assistant.id)
  })

  it('limit/offset 分页：按 created_at DESC 排序', async () => {
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const a = await makeAgent({ name: `p${i}` })
      ids.push(a.id)
    }
    const page1 = await getAllAgents({ limit: 2 })
    const page2 = await getAllAgents({ limit: 2, offset: 2 })
    expect(page1).toHaveLength(2)
    expect(page2).toHaveLength(1)
    expect(new Set([...page1, ...page2].map(x => x.id)).size).toBe(3)
  })

  it('排序确为 created_at DESC（造三行不同时间戳后验证先后）', async () => {
    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      const a = await makeAgent({ name: `s${i}` })
      ids.push(a.id)
    }
    // 同一毫秒内创建的 agent created_at 完全相同，排序结果不可预期；
    // 这里显式改写时间戳，让排序语义可判定。
    const db = await getDatabaseAsync()
    const stamps = [
      '2026-01-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
      '2026-01-03T00:00:00.000Z',
    ]
    ids.forEach((id, i) => {
      db.query('UPDATE agents SET created_at = ? WHERE id = ?', [stamps[i], id])
    })
    const all = await getAllAgents()
    expect(all.map(x => x.id)).toEqual([ids[2], ids[1], ids[0]])
  })

  it('怪癖8：只传 offset 不传 limit 时分页被完全忽略（query-builder 要求先有 limit）', async () => {
    await makeAgent()
    await makeAgent()
    const all = await getAllAgents({ offset: 1 })
    expect(all).toHaveLength(2)
  })

  it('怪癖9：limit = 0 被当成"没传 limit"，返回全部', async () => {
    await makeAgent()
    await makeAgent()
    const all = await getAllAgents({ limit: 0 })
    expect(all).toHaveLength(2)
  })
})

describe('validateAgentApiKey', () => {
  it('密钥正确返回 agent', async () => {
    const created = await makeAgent({ apiKey: 'sk-ok' })
    const validated = await validateAgentApiKey(created.id, 'sk-ok')
    expect(validated?.id).toBe(created.id)
  })

  it('密钥错误返回 null', async () => {
    const created = await makeAgent({ apiKey: 'sk-ok' })
    await expect(validateAgentApiKey(created.id, 'sk-bad')).resolves.toBeNull()
  })

  it('agent 不存在返回 null', async () => {
    await expect(validateAgentApiKey('agent_nope', 'sk-ok')).resolves.toBeNull()
  })

  it('agent 没有 api_key 返回 null', async () => {
    const created = await makeAgent()
    await expect(validateAgentApiKey(created.id, '')).resolves.toBeNull()
  })

  it('怪癖10：库里 api_key 是坏密文时抛错被吞掉，返回 null（不抛异常）', async () => {
    const created = await makeAgent()
    const db = await getDatabaseAsync()
    db.query('UPDATE agents SET api_key = ? WHERE id = ?', ['not-a-valid-cipher', created.id])
    await expect(validateAgentApiKey(created.id, 'sk-ok')).resolves.toBeNull()
  })
})

describe('createAgentToken / validateAgentToken', () => {
  it('创建令牌：token/refreshToken 各 64 位 hex，默认 30 天过期', async () => {
    const agent = await makeAgent()
    const token = await createAgentToken(agent.id)
    expect(token.id).toMatch(/^token-/)
    expect(token.agentId).toBe(agent.id)
    expect(token.token).toMatch(/^[0-9a-f]{64}$/)
    expect(token.refreshToken).toMatch(/^[0-9a-f]{64}$/)
    expect(token.scopes).toEqual([])
    const days = (token.expiresAt.getTime() - token.createdAt.getTime()) / (24 * 3600 * 1000)
    expect(days).toBeCloseTo(30, 3)
    // refresh 有效期 = 2 × expiresInDays
    const refreshDays = (token.refreshExpiresAt.getTime() - token.createdAt.getTime()) / (24 * 3600 * 1000)
    expect(refreshDays).toBeCloseTo(60, 3)
  })

  it('scopes 与 expiresInDays 生效', async () => {
    const agent = await makeAgent()
    const token = await createAgentToken(agent.id, ['read', 'write'], 1)
    expect(token.scopes).toEqual(['read', 'write'])
    const days = (token.expiresAt.getTime() - token.createdAt.getTime()) / (24 * 3600 * 1000)
    expect(days).toBeCloseTo(1, 3)
  })

  it('校验通过返回 agent + token', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id, ['read'])
    const result = await validateAgentToken(created.token)
    expect(result?.agent.id).toBe(agent.id)
    expect(result?.token.token).toBe(created.token)
    expect(result?.token.scopes).toEqual(['read'])
  })

  it('不存在的 token 返回 null', async () => {
    await expect(validateAgentToken('deadbeef')).resolves.toBeNull()
  })

  it('过期 token 返回 null', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    const db = await getDatabaseAsync()
    db.query('UPDATE agent_tokens SET expires_at = ? WHERE id = ?', [
      new Date(Date.now() - 1000).toISOString(),
      created.id,
    ])
    await expect(validateAgentToken(created.token)).resolves.toBeNull()
  })

  it('校验成功会更新 last_used_at（库里有值）', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    await validateAgentToken(created.token)
    const db = await getDatabaseAsync()
    const row = db.get<{ last_used_at: string | null }>(
      'SELECT last_used_at FROM agent_tokens WHERE id = ?',
      [created.id]
    )
    expect(row?.last_used_at).toBeTruthy()
  })

  it('怪癖11：返回的 token.lastUsedAt 是**更新前**的旧值（首次校验是 undefined）', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    const result = await validateAgentToken(created.token)
    expect(result?.token.lastUsedAt).toBeUndefined()
    // 第二次校验才会带回上次写入的时间戳
    const second = await validateAgentToken(created.token)
    expect(second?.token.lastUsedAt).toBeInstanceOf(Date)
  })

  it('怪癖12：token 关联的 agent 不存在时校验返回 null', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    const db = await getDatabaseAsync()
    // 删 agent 会级联删 token，所以这里临时关 FK，把 agent_id 改成孤儿行
    db.pragma('foreign_keys = OFF')
    db.query('UPDATE agent_tokens SET agent_id = ? WHERE id = ?', ['agent_ghost', created.id])
    db.pragma('foreign_keys = ON')
    await expect(validateAgentToken(created.token)).resolves.toBeNull()
  })

  it('怪癖12b：给不存在的 agent 建 token 会抛 FOREIGN KEY 约束（真库 FK 生效）', async () => {
    await expect(createAgentToken('agent_ghost')).rejects.toThrow(/FOREIGN KEY|constraint/i)
  })
})

describe('refreshAgentToken / revokeAgentToken', () => {
  it('刷新：旧 token 作废、返回新 token，scopes 继承', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id, ['read'])
    const refreshed = await refreshAgentToken(created.refreshToken)
    expect(refreshed).not.toBeNull()
    expect(refreshed?.token).not.toBe(created.token)
    expect(refreshed?.refreshToken).not.toBe(created.refreshToken)
    expect(refreshed?.scopes).toEqual(['read'])
    // 旧 token 不再可用
    await expect(validateAgentToken(created.token)).resolves.toBeNull()
    await expect(validateAgentToken(refreshed!.token)).resolves.not.toBeNull()
  })

  it('怪癖13：刷新出来的新 token 有效期回到默认 30 天（不继承原 remaining 期限）', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id, [], 1)
    const refreshed = await refreshAgentToken(created.refreshToken)
    const days = (refreshed!.expiresAt.getTime() - refreshed!.createdAt.getTime()) / (24 * 3600 * 1000)
    expect(days).toBeCloseTo(30, 3)
  })

  it('刷新不存在的 refreshToken 返回 null', async () => {
    await expect(refreshAgentToken('nope')).resolves.toBeNull()
  })

  it('怪癖14：access token 已过期但 refresh 未过期时，刷新仍然成功', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    const db = await getDatabaseAsync()
    db.query('UPDATE agent_tokens SET expires_at = ? WHERE id = ?', [
      new Date(Date.now() - 1000).toISOString(),
      created.id,
    ])
    const refreshed = await refreshAgentToken(created.refreshToken)
    expect(refreshed).not.toBeNull()
  })

  it('refresh 已过期返回 null', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    const db = await getDatabaseAsync()
    db.query('UPDATE agent_tokens SET refresh_expires_at = ? WHERE id = ?', [
      new Date(Date.now() - 1000).toISOString(),
      created.id,
    ])
    await expect(refreshAgentToken(created.refreshToken)).resolves.toBeNull()
  })

  it('撤销：存在返回 true 且 token 失效；不存在返回 false', async () => {
    const agent = await makeAgent()
    const created = await createAgentToken(agent.id)
    await expect(revokeAgentToken(created.token)).resolves.toBe(true)
    await expect(validateAgentToken(created.token)).resolves.toBeNull()
    await expect(revokeAgentToken(created.token)).resolves.toBe(false)
  })
})

describe('logDataAccess / getAgentDataAccessLog', () => {
  it('写入一条 access log 并可回读', async () => {
    const agent = await makeAgent()
    const entry = await logDataAccess(agent.id, 'file', 'f-1', 'read', { bytes: 10 })
    expect(entry.id).toMatch(/^access-/)
    expect(entry.agentId).toBe(agent.id)
    expect(entry.resourceType).toBe('file')
    expect(entry.resourceId).toBe('f-1')
    expect(entry.action).toBe('read')
    expect(entry.timestamp).toBeInstanceOf(Date)
    expect(entry.metadata).toEqual({ bytes: 10 })

    const logs = await getAgentDataAccessLog(agent.id)
    expect(logs).toHaveLength(1)
    expect(logs[0]?.id).toBe(entry.id)
    expect(logs[0]?.metadata).toEqual({ bytes: 10 })
  })

  it('不传 metadata 时落库 "{}"，但返回对象里 metadata 是 undefined（怪癖15）', async () => {
    const agent = await makeAgent()
    const entry = await logDataAccess(agent.id, 'file', 'f-2', 'write')
    expect(entry.metadata).toBeUndefined()
    const logs = await getAgentDataAccessLog(agent.id)
    expect(logs[0]?.metadata).toEqual({})
  })

  it('写入会顺带更新 agent 的 last_active_at', async () => {
    const agent = await makeAgent()
    await logDataAccess(agent.id, 'file', 'f-3', 'read')
    const loaded = await getAgentById(agent.id)
    expect(loaded?.lastActiveAt).toBeInstanceOf(Date)
  })

  it('按 resourceType / action 过滤', async () => {
    const agent = await makeAgent()
    await logDataAccess(agent.id, 'file', 'f-1', 'read')
    await logDataAccess(agent.id, 'file', 'f-2', 'write')
    await logDataAccess(agent.id, 'db', 'd-1', 'read')

    expect(await getAgentDataAccessLog(agent.id, { resourceType: 'file' })).toHaveLength(2)
    expect(await getAgentDataAccessLog(agent.id, { action: 'read' })).toHaveLength(2)
    expect(
      await getAgentDataAccessLog(agent.id, { resourceType: 'file', action: 'write' })
    ).toHaveLength(1)
  })

  it('limit/offset 分页，按 timestamp DESC', async () => {
    const agent = await makeAgent()
    for (let i = 0; i < 3; i++) {
      await logDataAccess(agent.id, 'file', `f-${i}`, 'read')
    }
    const page1 = await getAgentDataAccessLog(agent.id, { limit: 2 })
    const page2 = await getAgentDataAccessLog(agent.id, { limit: 2, offset: 2 })
    expect(page1).toHaveLength(2)
    expect(page2).toHaveLength(1)
    expect(new Set([...page1, ...page2].map(x => x.id)).size).toBe(3)
  })

  it('别 agent 的日志互不可见', async () => {
    const a = await makeAgent()
    const b = await makeAgent()
    await logDataAccess(a.id, 'file', 'f', 'read')
    expect(await getAgentDataAccessLog(b.id)).toHaveLength(0)
  })

  it('怪癖16：只传 offset 不传 limit 会拼出非法 SQL（无 LIMIT 的 OFFSET）→ 抛错', async () => {
    const agent = await makeAgent()
    await logDataAccess(agent.id, 'file', 'f', 'read')
    await expect(getAgentDataAccessLog(agent.id, { offset: 1 })).rejects.toThrow(/OFFSET|syntax/i)
  })
})

describe('mapRowToAgent', () => {
  const baseRow = {
    id: 'agent-1',
    name: 'n',
    description: 'd',
    type: 'worker',
    provider: 'custom',
    model: 'm',
    api_key: 'k',
    webhook_url: 'w',
    status: 'active',
    permissions: '["a"]',
    metadata: '{"b":1}',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-02T00:00:00.000Z',
    last_active_at: '2026-01-03T00:00:00.000Z',
  }

  it('完整行：字段一一映射，permissions/metadata 解析成对象', () => {
    const agent = mapRowToAgent(baseRow)
    expect(agent.id).toBe('agent-1')
    expect(agent.type).toBe(AgentType.WORKER)
    expect(agent.provider).toBe(AgentProvider.CUSTOM)
    expect(agent.status).toBe(AgentStatus.ACTIVE)
    expect(agent.permissions).toEqual(['a'])
    expect(agent.metadata).toEqual({ b: 1 })
    expect(agent.apiKey).toBe('k')
    expect(agent.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(agent.lastActiveAt?.toISOString()).toBe('2026-01-03T00:00:00.000Z')
  })

  it('缺列：permissions/metadata 兜底成 [] / {}，apiKey 兜底空串，lastActiveAt 为 undefined', () => {
    const agent = mapRowToAgent({
      id: 'agent-2',
      name: 'n',
      type: 'worker',
      provider: 'custom',
      status: 'inactive',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    })
    expect(agent.permissions).toEqual([])
    expect(agent.metadata).toEqual({})
    expect(agent.apiKey).toBe('')
    expect(agent.lastActiveAt).toBeUndefined()
    // 缺列时 description/model/webhookUrl 是 undefined（键不存在）
    expect(agent.description).toBeUndefined()
  })

  it('怪癖17：permissions / metadata 是非法 JSON 时直接抛 SyntaxError（无兜底）', () => {
    expect(() => mapRowToAgent({ ...baseRow, permissions: '{oops' })).toThrow(SyntaxError)
    expect(() => mapRowToAgent({ ...baseRow, metadata: 'nope' })).toThrow(SyntaxError)
  })

  it('怪癖18：类型不符不做转换——permissions 传数组会被 JSON.parse 强转字符串再解析而抛错', () => {
    expect(() => mapRowToAgent({ ...baseRow, permissions: ['a'] })).toThrow(SyntaxError)
  })

  it('怪癖19：created_at 是非法时间串时得到 Invalid Date（不抛错）', () => {
    const agent = mapRowToAgent({ ...baseRow, created_at: 'not-a-date' })
    expect(agent.createdAt.getTime()).toBeNaN()
  })

  it('怪癖20：status/type/provider 不做枚举校验，原样透传字符串', () => {
    const agent = mapRowToAgent({ ...baseRow, status: 'weird', type: 'nope' })
    expect(agent.status).toBe('weird')
    expect(agent.type).toBe('nope')
  })
})

describe('updateAgentStatus / updateAgentLastActive', () => {
  it('updateAgentStatus 更新状态并返回 agent', async () => {
    const created = await makeAgent()
    const updated = await updateAgentStatus(created.id, AgentStatus.BUSY)
    expect(updated?.status).toBe(AgentStatus.BUSY)
  })

  it('updateAgentStatus 对不存在 id 返回 null', async () => {
    await expect(updateAgentStatus('agent_nope', AgentStatus.BUSY)).resolves.toBeNull()
  })

  it('updateAgentLastActive 写入 last_active_at；不存在 id 不抛错', async () => {
    const created = await makeAgent()
    await expect(updateAgentLastActive(created.id)).resolves.toBeUndefined()
    const loaded = await getAgentById(created.id)
    expect(loaded?.lastActiveAt).toBeInstanceOf(Date)
    await expect(updateAgentLastActive('agent_nope')).resolves.toBeUndefined()
  })
})

describe('getAgentStats', () => {
  it('空库返回全零 + 空分组', async () => {
    const stats = await getAgentStats()
    expect(stats).toEqual({
      total: 0,
      active: 0,
      inactive: 0,
      busy: 0,
      offline: 0,
      byProvider: {},
      byType: {},
    })
  })

  it('按 status / provider / type 聚合', async () => {
    const a1 = await makeAgent({ type: AgentType.WORKER, provider: AgentProvider.OPENAI })
    const a2 = await makeAgent({ type: AgentType.WORKER, provider: AgentProvider.OPENAI })
    const a3 = await makeAgent({ type: AgentType.ASSISTANT, provider: AgentProvider.CUSTOM })
    await updateAgentStatus(a1.id, AgentStatus.ACTIVE)
    await updateAgentStatus(a2.id, AgentStatus.ACTIVE)
    await updateAgentStatus(a3.id, AgentStatus.BUSY)

    const stats = await getAgentStats()
    expect(stats.total).toBe(3)
    expect(stats.active).toBe(2)
    expect(stats.busy).toBe(1)
    expect(stats.inactive).toBe(0)
    expect(stats.offline).toBe(0)
    expect(stats.byProvider).toEqual({ openai: 2, custom: 1 })
    expect(stats.byType).toEqual({ worker: 2, assistant: 1 })
  })

  it('怪癖21：total 是所有 status 分组计数之和，未知 status 也计入 total 但不计入四个具名计数', async () => {
    const created = await makeAgent()
    const db = await getDatabaseAsync()
    db.query('UPDATE agents SET status = ? WHERE id = ?', ['mystery', created.id])
    const stats = await getAgentStats()
    expect(stats.total).toBe(1)
    expect(stats.active).toBe(0)
    expect(stats.inactive).toBe(0)
    expect(stats.busy).toBe(0)
    expect(stats.offline).toBe(0)
  })
})
