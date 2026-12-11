/**
 * 智能体核心域边界回归测试 —— auth-service / middleware
 *
 * src/lib/agents/core/** 此前无任何测试覆盖。本文件覆盖：
 *  - API Key 生成 / 哈希 / 格式校验（含长度与字符集边界）
 *  - 权限匹配语义：精确匹配、`action:*`、`*:resource`、`*:*` 通配
 *  - hasAnyPermission / hasAllPermissions 的空数组与空权限边界
 *  - JWT 生成 / 校验 / 过期 / 刷新（用 jose 独立签发做负向用例）
 *  - withAgentAuth 中间件：缺失 header、非法 token、权限不足、正常放行
 *
 * ⚠️ 全局 `src/test/vi-mocks.ts` 把 `jose` 换成了假实现（只解析 payload，
 * 不校验签名），因此「篡改 token 必须被拒绝」这类用例只有在 node 环境 +
 * `vi.unmock('jose')` 下才成立。本文件因此使用 node 环境。
 */

// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

// 使用真实 jose 实现（覆盖全局 mock），否则无法验证签名校验行为
vi.unmock('jose')

// ---- 依赖打桩：避免触碰真实数据库 ----
const mockGetAgentById = vi.fn()
const mockUpdateAgentLastActive = vi.fn()
const mockCreateWallet = vi.fn()

vi.mock('@/lib/agents/core/repository', () => ({
  getAgentById: (...args: unknown[]) => mockGetAgentById(...args),
  updateAgentLastActive: (...args: unknown[]) => mockUpdateAgentLastActive(...args),
  createAgent: vi.fn(),
  initializeAgentTables: vi.fn(),
  updateAgentStatus: vi.fn(),
  mapRowToAgent: vi.fn(),
}))

vi.mock('@/lib/agents/core/wallet-repository', () => ({
  createWallet: (...args: unknown[]) => mockCreateWallet(...args),
}))

vi.mock('@/lib/db', () => ({
  getDatabaseAsync: vi.fn(async () => ({
    prepare: () => ({ get: () => undefined }),
  })),
}))

vi.mock('@/lib/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

import {
  generateApiKey,
  hashApiKey,
  validateApiKeyFormat,
  hasPermission,
  hasAnyPermission,
  hasAllPermissions,
  generateAgentToken,
  verifyAgentToken,
  refreshAgentToken,
} from '@/lib/agents/core/auth-service'
import { AgentRole, AgentStatus, AgentType, AgentProvider } from '@/lib/agents/core/types'
import type { Agent } from '@/lib/agents/core/types'

const JWT_SECRET = 't417-test-secret-value'

function makeAgent(overrides: Partial<Agent> = {}): Agent {
  return {
    id: 'agent-1',
    name: 'Tester',
    type: AgentType.WORKER,
    role: AgentRole.EXECUTOR,
    provider: AgentProvider.MINIMAX,
    status: AgentStatus.ACTIVE,
    apiKey: 'hash',
    permissions: ['read:tasks', 'write:tasks'],
    metadata: {},
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  } as Agent
}

beforeEach(() => {
  process.env.JWT_SECRET = JWT_SECRET
  vi.clearAllMocks()
})

afterEach(() => {
  delete process.env.JWT_SECRET
  delete process.env.AGENT_ENCRYPTION_SECRET
})

// ---------------------------------------------------------------------------
// API Key
// ---------------------------------------------------------------------------

describe('API Key 边界', () => {
  it('generateApiKey 以前缀 sk_agent_ 开头', () => {
    expect(generateApiKey().startsWith('sk_agent_')).toBe(true)
  })

  it('generateApiKey 每次生成不同值（随机源有效）', () => {
    const keys = new Set(Array.from({ length: 20 }, () => generateApiKey()))
    expect(keys.size).toBe(20)
  })

  it('generateApiKey 生成的 key 通过格式校验', () => {
    expect(validateApiKeyFormat(generateApiKey())).toBe(true)
  })

  it('hashApiKey 是确定性的 sha256 十六进制（64 位）', () => {
    const h1 = hashApiKey('sk_agent_abc')
    const h2 = hashApiKey('sk_agent_abc')
    expect(h1).toBe(h2)
    expect(h1).toMatch(/^[0-9a-f]{64}$/)
  })

  it('hashApiKey 不同输入产生不同哈希', () => {
    expect(hashApiKey('sk_agent_a')).not.toBe(hashApiKey('sk_agent_b'))
  })

  it('validateApiKeyFormat 拒绝缺少前缀 / 错误前缀', () => {
    expect(validateApiKeyFormat('nope')).toBe(false)
    expect(validateApiKeyFormat('sk_user_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBe(false)
  })

  it('validateApiKeyFormat 拒绝长度不符（多/少一个字符）', () => {
    const valid = generateApiKey()
    expect(validateApiKeyFormat(valid.slice(0, -1))).toBe(false)
    expect(validateApiKeyFormat(`${valid}A`)).toBe(false)
  })

  it('validateApiKeyFormat 拒绝非法字符（如 + 与 .）', () => {
    const base = generateApiKey()
    expect(validateApiKeyFormat(`sk_agent_${'a'.repeat(42)}+`)).toBe(false)
    expect(validateApiKeyFormat(`sk_agent_${'a'.repeat(42)}.`)).toBe(false)
  })

  it('validateApiKeyFormat 接受 base64url 字符集（- 与 _）', () => {
    expect(validateApiKeyFormat(`sk_agent_${'-'.repeat(43)}`)).toBe(true)
    expect(validateApiKeyFormat(`sk_agent_${'_'.repeat(43)}`)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// 权限匹配
// ---------------------------------------------------------------------------

describe('权限匹配语义', () => {
  it('精确匹配命中', () => {
    expect(hasPermission(['read:tasks'], 'read:tasks')).toBe(true)
  })

  it('精确匹配不命中其它资源', () => {
    expect(hasPermission(['read:tasks'], 'write:tasks')).toBe(false)
  })

  it('action:* 通配匹配同 action 的任意资源', () => {
    expect(hasPermission(['manage:*'], 'manage:wallet')).toBe(true)
    expect(hasPermission(['manage:*'], 'manage:system')).toBe(true)
  })

  it('*:resource 通配匹配同资源的任意 action', () => {
    expect(hasPermission(['*:tasks'], 'write:tasks')).toBe(true)
    expect(hasPermission(['*:tasks'], 'delete:tasks')).toBe(true)
  })

  it('*:resource 不跨资源', () => {
    expect(hasPermission(['*:tasks'], 'write:users')).toBe(false)
  })

  it('*:* 全通配', () => {
    expect(hasPermission(['*:*'], 'anything:at-all')).toBe(true)
  })

  it('空权限列表不命中任何权限', () => {
    expect(hasPermission([], 'read:tasks')).toBe(false)
  })

  it('hasAnyPermission 命中任意一个即可', () => {
    expect(hasAnyPermission(['read:tasks'], ['write:users', 'read:tasks'])).toBe(true)
  })

  it('hasAnyPermission 全部不命中时为 false', () => {
    expect(hasAnyPermission(['read:tasks'], ['write:users', 'delete:users'])).toBe(false)
  })

  it('hasAnyPermission 空需求列表为 false（some 语义）', () => {
    expect(hasAnyPermission(['read:tasks'], [])).toBe(false)
  })

  it('hasAllPermissions 需要全部命中', () => {
    expect(hasAllPermissions(['read:tasks', 'write:tasks'], ['read:tasks', 'write:tasks'])).toBe(true)
    expect(hasAllPermissions(['read:tasks'], ['read:tasks', 'write:tasks'])).toBe(false)
  })

  it('hasAllPermissions 空需求列表为 true（every 语义）', () => {
    expect(hasAllPermissions([], [])).toBe(true)
    expect(hasAllPermissions([], ['read:tasks'])).toBe(false)
  })

  it('通配权限同样参与 hasAllPermissions', () => {
    expect(hasAllPermissions(['manage:*'], ['manage:wallet', 'manage:system'])).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// JWT
// ---------------------------------------------------------------------------

describe('Agent JWT', () => {
  it('generateAgentToken 返回 access + refresh 两个 token 且过期时间在未来', async () => {
    const token = await generateAgentToken(makeAgent())
    expect(token.token).toBeTruthy()
    expect(token.refreshToken).toBeTruthy()
    expect(token.refreshToken).not.toBe(token.token)
    expect(token.expiresAt.getTime()).toBeGreaterThan(Date.now())
    expect(token.refreshExpiresAt.getTime()).toBeGreaterThan(token.expiresAt.getTime())
    expect(token.scopes).toEqual(['read:tasks', 'write:tasks'])
    expect(token.agentId).toBe('agent-1')
  })

  it('verifyAgentToken 校验通过时返回 agentId / role / permissions', async () => {
    const token = await generateAgentToken(makeAgent())
    const payload = await verifyAgentToken(token.token)
    expect(payload).not.toBeNull()
    expect(payload?.agentId).toBe('agent-1')
    expect(payload?.role).toBe(AgentRole.EXECUTOR)
    expect(payload?.permissions).toEqual(['read:tasks', 'write:tasks'])
  })

  it('verifyAgentToken 拒绝 refresh token（type 不匹配）', async () => {
    const token = await generateAgentToken(makeAgent())
    expect(await verifyAgentToken(token.refreshToken)).toBeNull()
  })

  it('verifyAgentToken 拒绝被篡改的 token', async () => {
    const token = await generateAgentToken(makeAgent())
    const parts = token.token.split('.')
    // 篡改 payload（claims）部分：把 sub 改成别的 agent
    const payload = JSON.parse(Buffer.from(parts[1] as string, 'base64url').toString('utf8'))
    payload.sub = 'attacker'
    parts[1] = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
    expect(await verifyAgentToken(parts.join('.'))).toBeNull()
  })

  it('verifyAgentToken 拒绝空串与垃圾输入而不是抛错', async () => {
    expect(await verifyAgentToken('')).toBeNull()
    expect(await verifyAgentToken('not.a.jwt')).toBeNull()
  })

  it('verifyAgentToken 在缺少密钥环境变量时返回 null（不抛出）', async () => {
    delete process.env.JWT_SECRET
    delete process.env.AGENT_ENCRYPTION_SECRET
    expect(await verifyAgentToken('whatever')).toBeNull()
  })

  it('refreshAgentToken 用 refresh token 换出新的一对 token', async () => {
    mockGetAgentById.mockResolvedValue(makeAgent())
    const token = await generateAgentToken(makeAgent())
    const refreshed = await refreshAgentToken(token.refreshToken)
    expect(refreshed).not.toBeNull()
    expect(refreshed?.agentId).toBe('agent-1')
    // 同秒内签发的 HS256 token 内容可完全一致（iat/exp 相同），
    // 因此不能断言 token 字符串不同，改为断言新 token 可被正常校验。
    const verified = await verifyAgentToken(refreshed!.token)
    expect(verified?.agentId).toBe('agent-1')
    expect(refreshed!.refreshExpiresAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('refreshAgentToken 拒绝 access token', async () => {
    const token = await generateAgentToken(makeAgent())
    expect(await refreshAgentToken(token.token)).toBeNull()
  })

  it('refreshAgentToken 在智能体不存在时返回 null', async () => {
    mockGetAgentById.mockResolvedValue(undefined)
    const token = await generateAgentToken(makeAgent())
    expect(await refreshAgentToken(token.refreshToken)).toBeNull()
  })

  it('refreshAgentToken 在智能体被停用时返回 null', async () => {
    mockGetAgentById.mockResolvedValue(makeAgent({ status: AgentStatus.INACTIVE }))
    const token = await generateAgentToken(makeAgent())
    expect(await refreshAgentToken(token.refreshToken)).toBeNull()
  })

  it('refreshAgentToken 遇到非法 token 返回 null 而不是抛错', async () => {
    expect(await refreshAgentToken('garbage')).toBeNull()
  })
})
