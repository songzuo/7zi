/**
 * T1139 — token-blacklist.ts 直测
 *
 * 目标：`src/lib/auth/token-blacklist.ts`（269 行，鉴权关键路径：令牌吊销/黑名单）。
 * 本文件**只锁当前真实行为**（含怪癖），不改生产源码。
 *
 * DB 依赖：源文件通过 `../db` 取连接；本文件用 `vi.mock('@/lib/db/index')`
 * （与源文件解析到同一模块 ID）换成仓内既有的 `helpers/auth-test-db.ts`
 * ——**内存 SQLite（:memory:）**，不连任何真实数据库 / Redis。
 *
 * 覆盖重点：
 *  - hashToken 的摘要形态（SHA-256 hex，64 位小写）
 *  - blacklistToken 返回体字段语义（未传 ipAddress/userAgent 时返回 undefined，
 *    但**入库写的是 NULL**；读回来时又变成 null —— 三个环节三种语义）
 *  - 过期条目：查询侧被过滤，统计侧 totalBlacklisted 仍计入
 *  - revokeAllUserTokens 已在 T1141 真实化：从 user_tokens 读未过期令牌逐个拉黑、
 *    返回真实条数、幂等跳过重复、表缺失时安全降级返回 0（见 revokeAllUserTokens 一节注释）
 *  - getUserBlacklistedTokens 的排序（blacklisted_at DESC）与 NULL 直出
 *  - getBlacklistStats 的 total/active 口径差异 + topReasons 上限 5
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { logger } from '@/lib/logger'
import { getDatabaseAsync } from '@/lib/db/index'
import {
  blacklistToken,
  isTokenBlacklisted,
  getUserBlacklistedTokens,
  revokeAllUserTokens,
  cleanupExpiredBlacklistEntries,
  getBlacklistStats,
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

describe('T1139 token-blacklist', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    await initializeBlacklistTable()
    const db = await getDatabaseAsync()
    db.exec('DELETE FROM token_blacklist')
  })

  describe('hashToken', () => {
    it('hashToken 返回 64 位小写十六进制 SHA-256 摘要（确定性）', () => {
      // 锁定：存储只落哈希，明文 token 不入库；同输入必得同输出
      const digest = hashToken('abc')
      expect(digest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
      expect(digest).toHaveLength(64)
      expect(digest).toMatch(/^[0-9a-f]{64}$/)
      expect(hashToken('abc')).toBe(digest)
    })

    it('hashToken 对空串与中文 token 同样产出合法摘要（不抛错）', () => {
      // 锁定：空串走的是 SHA-256("") 的固定值，不是空结果/报错
      expect(hashToken('')).toBe(
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
      )
      expect(hashToken('令牌')).toMatch(/^[0-9a-f]{64}$/)
      // 不同 token 摘要不同（不发生碰撞）
      expect(hashToken('令牌')).not.toBe(hashToken('令牌 '))
    })
  })

  describe('blacklistToken', () => {
    it('blacklistToken 写入成功并返回 id/tokenHash/时间字段', async () => {
      // 锁定：返回体 id 形如 bl_<时间戳>_<9 位随机串>；tokenHash 是哈希而非明文
      const expiresAt = new Date(Date.now() + HOUR)
      const result = await blacklistToken({
        token: 'tok-1',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt,
      })

      expect(result.id).toMatch(/^bl_\d+_[a-z0-9]{9}$/)
      expect(result.tokenHash).toBe(hashToken('tok-1'))
      expect(result.tokenHash).not.toBe('tok-1')
      expect(result.userId).toBe('u1')
      expect(result.reason).toBe('logout')
      expect(result.expiresAt).toEqual(expiresAt)
      expect(result.blacklistedAt).toBeInstanceOf(Date)
      // 返回体字段是显式 undefined（不是 null），因为源头就没传
      expect(result.ipAddress).toBeUndefined()
      expect(result.userAgent).toBeUndefined()
    })

    it('blacklistToken 对同一 token 二次写入抛「Token is already blacklisted」', async () => {
      // 锁定：先按哈希查重再插入，重复写入被业务层拦下（不是靠 DB 唯一约束报错）
      await blacklistToken({
        token: 'dup',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })

      await expect(
        blacklistToken({
          token: 'dup',
          userId: 'u2',
          reason: BlacklistReason.SECURITY_BREACH,
          expiresAt: new Date(Date.now() + HOUR),
        })
      ).rejects.toThrow('Token is already blacklisted')
    })

    it('blacklistToken 接受任意字符串 reason（不止枚举内的值）', async () => {
      // 锁定：reason 类型是 BlacklistReason | string，自定义字符串原样落库
      const result = await blacklistToken({
        token: 'custom-reason',
        userId: 'u1',
        reason: 'my-own-reason',
        expiresAt: new Date(Date.now() + HOUR),
      })
      expect(result.reason).toBe('my-own-reason')
    })

    it('blacklistToken 写入后调用 logger.info 且 category 固定为 auth', async () => {
      // 锁定：审计日志出口固定为 logger.info + category:'auth'
      await blacklistToken({
        token: 'log-token',
        userId: 'u9',
        reason: BlacklistReason.SUSPICIOUS_ACTIVITY,
        expiresAt: new Date(Date.now() + HOUR),
      })

      expect(logger.info).toHaveBeenCalledWith('Token blacklisted', {
        userId: 'u9',
        reason: 'suspicious_activity',
        category: 'auth',
      })
    })
  })

  describe('isTokenBlacklisted', () => {
    it('isTokenBlacklisted 对已拉黑且未过期的 token 返回 true', async () => {
      // 锁定：命中条件是 token_hash 相同 **且** expires_at > now
      await blacklistToken({
        token: 'live',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })
      await expect(isTokenBlacklisted('live')).resolves.toBe(true)
    })

    it('isTokenBlacklisted 对从未拉黑的 token 返回 false', async () => {
      // 锁定：未知 token 不命中
      await expect(isTokenBlacklisted('never-seen')).resolves.toBe(false)
    })

    it('isTokenBlacklisted 对已过期条目返回 false（过期即失效）', async () => {
      // 锁定：条目仍在表里，但查询带 expires_at > now 条件 → 过期不算黑名单
      await blacklistToken({
        token: 'stale',
        userId: 'u1',
        reason: BlacklistReason.TOKEN_REFRESH,
        expiresAt: new Date(Date.now() - 1000),
      })
      await expect(isTokenBlacklisted('stale')).resolves.toBe(false)
    })
  })

  describe('getUserBlacklistedTokens', () => {
    it('getUserBlacklistedTokens 返回该用户的未过期条目并排除已过期条目', async () => {
      // 锁定：查询同时过滤 user_id 和 expires_at > now
      await blacklistToken({
        token: 'live-1',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })
      await blacklistToken({
        token: 'dead-1',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() - 1000),
      })

      const list = await getUserBlacklistedTokens('u1')
      expect(list).toHaveLength(1)
      expect(list[0].tokenHash).toBe(hashToken('live-1'))
    })

    it('getUserBlacklistedTokens 按 blacklisted_at DESC 排序（新的在前）', async () => {
      // 锁定：SQL 里 ORDER BY blacklisted_at DESC；用间隔毫秒制造不同时间戳
      await blacklistToken({
        token: 'older',
        userId: 'u2',
        reason: 'older-reason',
        expiresAt: new Date(Date.now() + HOUR),
      })
      await new Promise(resolve => setTimeout(resolve, 5))
      await blacklistToken({
        token: 'newer',
        userId: 'u2',
        reason: 'newer-reason',
        expiresAt: new Date(Date.now() + HOUR),
      })

      const list = await getUserBlacklistedTokens('u2')
      expect(list.map(item => item.reason)).toEqual(['newer-reason', 'older-reason'])
    })

    it('getUserBlacklistedTokens 把库里的 NULL 原样读成 null（不是 undefined）', async () => {
      // 锁定：写入时 params.ipAddress || null 落库为 NULL；
      //       读出时 row.ip_address as string | undefined 只是类型断言，运行时仍是 null
      await blacklistToken({
        token: 'null-ip',
        userId: 'u3',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })

      const list = await getUserBlacklistedTokens('u3')
      expect(list).toHaveLength(1)
      expect(list[0].ipAddress).toBeNull()
      expect(list[0].userAgent).toBeNull()
    })

    it('getUserBlacklistedTokens 对无记录用户返回空数组', async () => {
      // 锁定：查不到就是 []，不抛错
      await expect(getUserBlacklistedTokens('ghost-user')).resolves.toEqual([])
    })
  })

  // T1141 起 revokeAllUserTokens 已真实化（此前是恒返回 0 的占位实现）。
  // 旧用例锁的是占位行为，与新契约冲突，按任务书要求改为新契约断言：
  // 本文件不建 user_tokens 表 → 降级路径：返回 0、不写黑名单表、仍打汇总日志
  // （带 count 字段）。真实吊销/幂等/过期跳过的覆盖见 T1141 专测文件。
  describe('revokeAllUserTokens', () => {
    it('user_tokens 表缺失时安全降级返回 0 且不写黑名单表', async () => {
      const count = await revokeAllUserTokens({
        userId: 'u1',
        reason: BlacklistReason.ADMIN_REVOCATION,
      })
      expect(count).toBe(0)
      const db = await getDatabaseAsync()
      const rows = db.prepare('SELECT COUNT(*) as count FROM token_blacklist').get() as {
        count: number
      }
      expect(rows.count).toBe(0)
    })

    it('user_tokens 表缺失时不影响已存在的黑名单条目', async () => {
      await blacklistToken({
        token: 'keep',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })

      await revokeAllUserTokens({
        userId: 'u1',
        reason: BlacklistReason.ADMIN_REVOCATION,
      })

      await expect(isTokenBlacklisted('keep')).resolves.toBe(true)
    })

    it('仍记录汇总 logger.info（文案不变，但新增 count 字段）', async () => {
      await revokeAllUserTokens({
        userId: 'u5',
        reason: BlacklistReason.ADMIN_REVOCATION,
      })

      expect(logger.info).toHaveBeenCalledWith('All tokens revoked for user', {
        userId: 'u5',
        reason: 'admin_revocation',
        count: 0,
        category: 'auth',
      })
    })
  })

  describe('cleanupExpiredBlacklistEntries', () => {
    it('cleanupExpiredBlacklistEntries 删除过期条目并返回删除条数', async () => {
      // 锁定：DELETE ... WHERE expires_at < ?，返回 result.changes
      await blacklistToken({
        token: 'exp',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() - 1000),
      })
      await blacklistToken({
        token: 'keep',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })

      await expect(cleanupExpiredBlacklistEntries()).resolves.toBe(1)
      await expect(isTokenBlacklisted('keep')).resolves.toBe(true)
    })

    it('cleanupExpiredBlacklistEntries 无过期条目时返回 0 且不打日志', async () => {
      // 锁定：只有 changes > 0 才会打 info 日志
      await blacklistToken({
        token: 'alive',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })
      // 清掉上一步 blacklistToken 打的日志，只观察 cleanup 自己的行为
      vi.mocked(logger.info).mockClear()

      await expect(cleanupExpiredBlacklistEntries()).resolves.toBe(0)
      expect(logger.info).not.toHaveBeenCalled()
    })

    it('cleanupExpiredBlacklistEntries 删除过期条目后会记录 count 日志', async () => {
      // 锁定：日志里带被清理的条数
      await blacklistToken({
        token: 'exp2',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() - 1000),
      })

      await cleanupExpiredBlacklistEntries()
      expect(logger.info).toHaveBeenCalledWith('Cleaned up expired blacklist entries', {
        count: 1,
        category: 'auth',
      })
    })
  })

  describe('getBlacklistStats', () => {
    it('getBlacklistStats 的 totalBlacklisted 含过期条目，activeBlacklisted 不含', async () => {
      // 锁定：total 是全表 COUNT(*)，active 带 expires_at > now 条件
      await blacklistToken({
        token: 'a',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })
      await blacklistToken({
        token: 'b',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() - 1000),
      })

      const stats = await getBlacklistStats()
      expect(stats.totalBlacklisted).toBe(2)
      expect(stats.activeBlacklisted).toBe(1)
    })

    it('getBlacklistStats 的 topReasons 按 reason 分组计数且最多 5 条', async () => {
      // 锁定：GROUP BY reason ORDER BY count DESC LIMIT 5
      const reasons = [
        'logout',
        'security_breach',
        'password_change',
        'account_suspended',
        'token_refresh',
        'admin_revocation',
      ]
      for (const reason of reasons) {
        await blacklistToken({
          token: `t-${reason}`,
          userId: 'u1',
          reason,
          expiresAt: new Date(Date.now() + HOUR),
        })
      }

      const stats = await getBlacklistStats()
      expect(stats.topReasons).toHaveLength(5)
      expect(stats.topReasons.every(item => item.count === 1)).toBe(true)
      const counted = stats.topReasons.reduce((sum, item) => sum + item.count, 0)
      expect(counted).toBe(5)
    })

    it('getBlacklistStats 在空表上返回全 0 与空数组', async () => {
      // 锁定：无数据时不抛错
      const stats = await getBlacklistStats()
      expect(stats).toEqual({
        totalBlacklisted: 0,
        activeBlacklisted: 0,
        topReasons: [],
      })
    })
  })

  describe('initializeBlacklistTable', () => {
    it('initializeBlacklistTable 幂等（重复建表不抛错、数据不丢）', async () => {
      // 锁定：CREATE TABLE IF NOT EXISTS + CREATE INDEX IF NOT EXISTS
      await blacklistToken({
        token: 'persist',
        userId: 'u1',
        reason: BlacklistReason.LOGOUT,
        expiresAt: new Date(Date.now() + HOUR),
      })

      await expect(initializeBlacklistTable()).resolves.toBeUndefined()
      await expect(initializeBlacklistTable()).resolves.toBeUndefined()
      await expect(isTokenBlacklisted('persist')).resolves.toBe(true)
    })
  })

  describe('BlacklistReason', () => {
    it('BlacklistReason 枚举的 7 个取值固定为下划线小写字符串', async () => {
      // 锁定：入库的 reason 字面量就是这些值，别名改了会破坏历史数据可比性
      expect(BlacklistReason.LOGOUT).toBe('logout')
      expect(BlacklistReason.SECURITY_BREACH).toBe('security_breach')
      expect(BlacklistReason.PASSWORD_CHANGE).toBe('password_change')
      expect(BlacklistReason.ACCOUNT_SUSPENDED).toBe('account_suspended')
      expect(BlacklistReason.TOKEN_REFRESH).toBe('token_refresh')
      expect(BlacklistReason.ADMIN_REVOCATION).toBe('admin_revocation')
      expect(BlacklistReason.SUSPICIOUS_ACTIVITY).toBe('suspicious_activity')
      expect(Object.keys(BlacklistReason)).toHaveLength(7)
    })
  })
})
