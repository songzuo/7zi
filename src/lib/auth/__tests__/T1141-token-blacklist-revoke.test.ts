/**
 * T1141 — revokeAllUserTokens 真实实现专测
 *
 * 背景：`src/lib/auth/token-blacklist.ts` 的 `revokeAllUserTokens` 此前是
 * 恒返回 0 的空壳占位（只打日志、不写库），导致改密/重置密码后已签发的
 * JWT 仍然有效。本文件验证 T1141 的真实实现：
 *  - 从同库 `user_tokens` 表读该用户未过期令牌，逐个写入黑名单，返回真实条数
 *  - 幂等：重复调用 / 令牌已在黑名单中 → 跳过，不抛错、不重复计数；
 *    且不改变 `blacklistToken` 公开语义（重复直接写入仍抛错）
 *  - 过期令牌（expires_at 已过）不进黑名单
 *  - `user_tokens` 表不存在时安全降级：不抛错、返回 0
 *  - ipAddress/userAgent 透传到黑名单行
 *
 * 与 T1139 的分工：T1139 只在不建 user_tokens 表的前提下测降级路径；
 * 本文件建真实 user_tokens 表（schema 同 repository.ts:104-114）。
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { getDatabaseAsync } from '@/lib/db/index'
import {
  blacklistToken,
  isTokenBlacklisted,
  revokeAllUserTokens,
  initializeBlacklistTable,
  hashToken,
  BlacklistReason,
} from '../token-blacklist'

// 内存 SQLite（:memory:），不触碰真实数据库
vi.mock('@/lib/db/index', async () => {
  const { createAuthTestDbModule } = await import('./helpers/auth-test-db')
  return createAuthTestDbModule()
})

const HOUR = 60 * 60 * 1000

/** 建与 repository.ts 相同的 user_tokens 表（列/约束一致），并清空。 */
async function setupUserTokensTable(): Promise<void> {
  const db = await getDatabaseAsync()
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      refresh_token TEXT UNIQUE NOT NULL,
      expires_at TEXT NOT NULL,
      refresh_expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    )
  `)
  db.exec('DELETE FROM user_tokens')
}

async function insertUserToken(params: {
  id: string
  userId: string
  token: string
  expiresAt: Date
}): Promise<void> {
  const db = await getDatabaseAsync()
  db.prepare(`
    INSERT INTO user_tokens (id, user_id, token, refresh_token, expires_at, refresh_expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    params.id,
    params.userId,
    params.token,
    `${params.token}-refresh`,
    params.expiresAt.toISOString(),
    params.expiresAt.toISOString(),
    new Date().toISOString()
  )
}

describe('T1141 revokeAllUserTokens', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await initializeBlacklistTable()
    const db = await getDatabaseAsync()
    db.exec('DELETE FROM token_blacklist')
    await setupUserTokensTable()
  })

  it('真实吊销：返回未过期令牌条数，且每个令牌确实进黑名单', async () => {
    await insertUserToken({ id: 't1', userId: 'u1', token: 'live-a', expiresAt: new Date(Date.now() + HOUR) })
    await insertUserToken({ id: 't2', userId: 'u1', token: 'live-b', expiresAt: new Date(Date.now() + HOUR) })
    await insertUserToken({ id: 't3', userId: 'other', token: 'other-user-token', expiresAt: new Date(Date.now() + HOUR) })

    const count = await revokeAllUserTokens({
      userId: 'u1',
      reason: BlacklistReason.PASSWORD_CHANGE,
    })

    expect(count).toBe(2)
    await expect(isTokenBlacklisted('live-a')).resolves.toBe(true)
    await expect(isTokenBlacklisted('live-b')).resolves.toBe(true)
    // 别的用户的令牌不受影响
    await expect(isTokenBlacklisted('other-user-token')).resolves.toBe(false)
  })

  it('幂等：重复调用不抛错、第二次返回 0、黑名单不出现重复行', async () => {
    await insertUserToken({ id: 't1', userId: 'u1', token: 'dup-token', expiresAt: new Date(Date.now() + HOUR) })

    await expect(
      revokeAllUserTokens({ userId: 'u1', reason: BlacklistReason.ADMIN_REVOCATION })
    ).resolves.toBe(1)
    await expect(
      revokeAllUserTokens({ userId: 'u1', reason: BlacklistReason.ADMIN_REVOCATION })
    ).resolves.toBe(0)

    const db = await getDatabaseAsync()
    const row = db
      .prepare('SELECT COUNT(*) as count FROM token_blacklist WHERE token_hash = ?')
      .get(hashToken('dup-token')) as { count: number }
    expect(row.count).toBe(1)
  })

  it('幂等：令牌已在黑名单时跳过该条、其余照常吊销，整体不失败', async () => {
    await blacklistToken({
      token: 'already-blacklisted',
      userId: 'u1',
      reason: BlacklistReason.LOGOUT,
      expiresAt: new Date(Date.now() + HOUR),
    })
    await insertUserToken({ id: 't1', userId: 'u1', token: 'already-blacklisted', expiresAt: new Date(Date.now() + HOUR) })
    await insertUserToken({ id: 't2', userId: 'u1', token: 'fresh-token', expiresAt: new Date(Date.now() + HOUR) })

    const count = await revokeAllUserTokens({
      userId: 'u1',
      reason: BlacklistReason.SECURITY_BREACH,
    })

    // 只有新拉黑的算数；已黑的跳过且不计入
    expect(count).toBe(1)
    await expect(isTokenBlacklisted('fresh-token')).resolves.toBe(true)
  })

  it('公开语义不变：blacklistToken 对重复令牌仍抛错', async () => {
    await blacklistToken({
      token: 'public-dup',
      userId: 'u1',
      reason: BlacklistReason.LOGOUT,
      expiresAt: new Date(Date.now() + HOUR),
    })
    await expect(
      blacklistToken({
        token: 'public-dup',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })
    ).rejects.toThrow('Token is already blacklisted')
  })

  it('过期令牌跳过：已过 expires_at 的不进黑名单、不计入返回条数', async () => {
    await insertUserToken({ id: 't1', userId: 'u1', token: 'expired-token', expiresAt: new Date(Date.now() - 1000) })
    await insertUserToken({ id: 't2', userId: 'u1', token: 'live-token', expiresAt: new Date(Date.now() + HOUR) })

    const count = await revokeAllUserTokens({
      userId: 'u1',
      reason: BlacklistReason.PASSWORD_CHANGE,
    })

    expect(count).toBe(1)
    await expect(isTokenBlacklisted('live-token')).resolves.toBe(true)
    await expect(isTokenBlacklisted('expired-token')).resolves.toBe(false)
    const db = await getDatabaseAsync()
    const row = db
      .prepare('SELECT COUNT(*) as count FROM token_blacklist WHERE token_hash = ?')
      .get(hashToken('expired-token')) as { count: number }
    expect(row.count).toBe(0)
  })

  it('无令牌用户返回 0 且不抛错', async () => {
    await expect(
      revokeAllUserTokens({ userId: 'ghost', reason: BlacklistReason.ADMIN_REVOCATION })
    ).resolves.toBe(0)
  })

  it('ipAddress/userAgent 透传到黑名单行', async () => {
    await insertUserToken({ id: 't1', userId: 'u1', token: 'meta-token', expiresAt: new Date(Date.now() + HOUR) })

    await revokeAllUserTokens({
      userId: 'u1',
      reason: BlacklistReason.PASSWORD_CHANGE,
      ipAddress: '203.0.113.7',
      userAgent: 'vitest-agent',
    })

    const db = await getDatabaseAsync()
    const row = db
      .prepare('SELECT reason, ip_address, user_agent FROM token_blacklist WHERE token_hash = ?')
      .get(hashToken('meta-token')) as { reason: string; ip_address: string; user_agent: string }
    expect(row).not.toBeNull()
    expect(row.reason).toBe('password_change')
    expect(row.ip_address).toBe('203.0.113.7')
    expect(row.user_agent).toBe('vitest-agent')
  })

  it('user_tokens 表缺失时安全降级：不抛错、返回 0（改密路径不被炸）', async () => {
    const db = await getDatabaseAsync()
    db.exec('DROP TABLE IF EXISTS user_tokens')

    await expect(
      revokeAllUserTokens({ userId: 'u1', reason: BlacklistReason.PASSWORD_CHANGE })
    ).resolves.toBe(0)

    const row = db.prepare('SELECT COUNT(*) as count FROM token_blacklist').get() as {
      count: number
    }
    expect(row.count).toBe(0)
  })
})
