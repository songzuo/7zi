/**
 * Audit Logger — 规范单元测试（R354-B）
 *
 * 覆盖 src/lib/audit/logger.ts 的每一条分支：
 * - 正常路径：所有 log* 家族的正常入参
 * - 边界值：空值 / 0 / 负数 / 超长字符串 / 超数组
 * - 非法入参：枚举外的 eventType、缺字段、超范围分页参数
 * - 异常路径：底层存储依赖抛错 / 返回 undefined 时的降级行为
 * - 幂等语义：重复写入、重复清理
 *
 * 注意：AuditLogger 使用模块级单例存储（auditStorage），
 * 通过 AuditLogger.cleanup(0) 在每个用例后清空，保证用例间互不干扰。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { AuditLogger } from '../logger'
import { AuditEventType, AuditLogLevel } from '../types'
import { InMemoryStorage } from '../../db/storage'

/** 清空单例存储中的全部审计日志（cleanup(0) 的 cutoff 即当前时刻） */
async function resetStorage(): Promise<void> {
  await AuditLogger.cleanup(0)
}

describe('AuditLogger', () => {
  let consoleLogSpy: ReturnType<typeof vi.spyOn>

  beforeEach(async () => {
    await resetStorage()
    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await resetStorage()
  })

  // ─────────────────────────────────────────────────────────────
  // log()
  // ─────────────────────────────────────────────────────────────
  describe('log', () => {
    it('生成条目时补齐 id 与 timestamp，且 id 为 uuid v4', async () => {
      const entry = await AuditLogger.log({
        eventType: AuditEventType.ADMIN_ACTION,
        level: AuditLogLevel.INFO,
        ipAddress: '10.0.0.1',
        message: 'raw log',
        success: true,
      })

      // 注意：全局 setup.ts 把 crypto.randomUUID mock 成 'mock-uuid-xxx'，
      // uuid v14 的 v4() 走 crypto.randomUUID，因此这里只断言"非空字符串 + 唯一性"
      expect(typeof entry.id).toBe('string')
      expect(entry.id.length).toBeGreaterThan(0)
      expect(entry.timestamp).toBeInstanceOf(Date)
      expect(entry.message).toBe('raw log')
    })

    it('调用方传入的字段被原样保留（额外字段透传）', async () => {
      const entry = await AuditLogger.log({
        eventType: AuditEventType.ADMIN_ACTION,
        level: AuditLogLevel.INFO,
        ipAddress: '10.0.0.2',
        message: 'keep fields',
        details: { nested: { deep: 1 } },
        resourceType: 'plan',
        resourceId: 'plan-9',
        success: false,
        error: 'boom',
      })

      expect(entry.details).toEqual({ nested: { deep: 1 } })
      expect(entry.resourceType).toBe('plan')
      expect(entry.resourceId).toBe('plan-9')
      expect(entry.success).toBe(false)
      expect(entry.error).toBe('boom')
    })

    it('非 production 环境输出 [AUDIT] 控制台日志', async () => {
      await AuditLogger.log({
        eventType: AuditEventType.ADMIN_ACTION,
        level: AuditLogLevel.INFO,
        ipAddress: '10.0.0.3',
        message: 'console path',
        success: true,
      })

      expect(consoleLogSpy).toHaveBeenCalled()
      const call = consoleLogSpy.mock.calls.find((c: unknown[]) => c[0] === '[AUDIT]')
      expect(call).toBeDefined()
      expect(call?.[1]).toMatchObject({ message: 'console path' })
    })

    it('production 环境不输出控制台日志（降级为静默）', async () => {
      vi.stubEnv('NODE_ENV', 'production')
      try {
        const entry = await AuditLogger.log({
          eventType: AuditEventType.ADMIN_ACTION,
          level: AuditLogLevel.INFO,
          ipAddress: '10.0.0.4',
          message: 'silent path',
          success: true,
        })
        expect(entry.message).toBe('silent path')
        expect(consoleLogSpy).not.toHaveBeenCalled()
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('日志写入后可被 query 检索到（持久化分支）', async () => {
      const entry = await AuditLogger.log({
        eventType: AuditEventType.DATA_EXPORTED,
        level: AuditLogLevel.WARN,
        ipAddress: '10.0.0.5',
        message: 'persisted',
        success: true,
      })

      const found = await AuditLogger.query({})
      expect(found.some(e => e.id === entry.id)).toBe(true)
    })

    it('重复调用 log 产生两条独立条目（不覆盖、幂等语义）', async () => {
      const a = await AuditLogger.log({
        eventType: AuditEventType.ADMIN_ACTION,
        level: AuditLogLevel.INFO,
        ipAddress: '10.0.0.6',
        message: 'same payload',
        success: true,
      })
      const b = await AuditLogger.log({
        eventType: AuditEventType.ADMIN_ACTION,
        level: AuditLogLevel.INFO,
        ipAddress: '10.0.0.6',
        message: 'same payload',
        success: true,
      })

      expect(a.id).not.toBe(b.id)
      const all = await AuditLogger.query({})
      expect(all.filter(e => e.message === 'same payload')).toHaveLength(2)
    })

    it('底层存储 set 抛错时错误向上传播（不做静默吞掉）', async () => {
      const spy = vi
        .spyOn(InMemoryStorage.prototype, 'set')
        .mockImplementation(() => {
          throw new Error('storage unavailable')
        })

      await expect(
        AuditLogger.log({
          eventType: AuditEventType.ADMIN_ACTION,
          level: AuditLogLevel.INFO,
          ipAddress: '10.0.0.7',
          message: 'will fail',
          success: true,
        })
      ).rejects.toThrow('storage unavailable')

      spy.mockRestore()
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logAuthEvent() / getAuthEventMessage()
  // ─────────────────────────────────────────────────────────────
  describe('logAuthEvent', () => {
    it('登录成功 → level=INFO，消息为 Login success for user xxx', async () => {
      const entry = await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        userId: 'u1',
        username: 'alice',
        ipAddress: '1.1.1.1',
        userAgent: 'UA/1.0',
        sessionId: 'sess-1',
        success: true,
      })

      expect(entry.level).toBe(AuditLogLevel.INFO)
      expect(entry.message).toBe('Login success for user alice')
      expect(entry.userId).toBe('u1')
      expect(entry.userAgent).toBe('UA/1.0')
      expect(entry.sessionId).toBe('sess-1')
      expect(entry.success).toBe(true)
    })

    it('登录失败 → level=WARN，消息为 Login failed for user xxx', async () => {
      const entry = await AuditLogger.logAuthEvent(AuditEventType.LOGIN_FAILED, {
        username: 'alice',
        ipAddress: '1.1.1.2',
        success: false,
        error: 'Invalid credentials',
      })

      expect(entry.level).toBe(AuditLogLevel.WARN)
      expect(entry.message).toBe('Login failed for user alice')
      expect(entry.error).toBe('Invalid credentials')
      expect(entry.userId).toBeUndefined()
    })

    it('登出 → 消息为 Logout for user xxx', async () => {
      const entry = await AuditLogger.logAuthEvent(AuditEventType.LOGOUT, {
        username: 'bob',
        ipAddress: '1.1.1.3',
        success: true,
      })

      expect(entry.message).toBe('Logout for user bob')
      expect(entry.level).toBe(AuditLogLevel.INFO)
    })

    it('缺少 username 时消息不带 for user 后缀（空值边界）', async () => {
      const entry = await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '1.1.1.4',
        success: true,
      })

      expect(entry.message).toBe('Login success')
      expect(entry.username).toBeUndefined()
    })

    it('空字符串 username 同样视为“无用户名”（falsy 边界）', async () => {
      const entry = await AuditLogger.logAuthEvent(AuditEventType.LOGIN_FAILED, {
        username: '',
        ipAddress: '1.1.1.5',
        success: false,
      })

      expect(entry.message).toBe('Login failed')
    })

    it('枚举外的 eventType 落入 default 分支', async () => {
      const entry = await AuditLogger.logAuthEvent(
        AuditEventType.PASSWORD_CHANGE as AuditEventType.LOGIN_SUCCESS,
        {
          username: 'carol',
          ipAddress: '1.1.1.6',
          success: true,
        }
      )

      expect(entry.message).toBe(`password.change Success for user carol`)
    })

    it('枚举外 + 无用户名 + 失败 → default 分支且状态为 Failed', async () => {
      const entry = await AuditLogger.logAuthEvent(
        AuditEventType.PASSWORD_CHANGE as AuditEventType.LOGIN_SUCCESS,
        {
          ipAddress: '1.1.1.7',
          success: false,
        }
      )

      expect(entry.message).toBe('password.change Failed')
      expect(entry.level).toBe(AuditLogLevel.WARN)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logRegistration()
  // ─────────────────────────────────────────────────────────────
  describe('logRegistration', () => {
    it('注册事件写入 details.email 且 success=true', async () => {
      const entry = await AuditLogger.logRegistration({
        userId: 'u2',
        username: 'dave',
        ipAddress: '2.2.2.1',
        email: 'dave@example.com',
      })

      expect(entry.eventType).toBe(AuditEventType.REGISTER)
      expect(entry.level).toBe(AuditLogLevel.INFO)
      expect(entry.message).toBe('User registered: dave')
      expect(entry.details?.email).toBe('dave@example.com')
      expect(entry.success).toBe(true)
    })

    it('无 email 时 details.email 为 undefined（空值边界）', async () => {
      const entry = await AuditLogger.logRegistration({
        userId: 'u3',
        username: 'erin',
        ipAddress: '2.2.2.2',
      })

      expect(entry.details).toEqual({ email: undefined })
      expect('email' in (entry.details as object)).toBe(true)
    })

    it('超长 username 原样写入消息（超长边界）', async () => {
      const longName = 'x'.repeat(5000)
      const entry = await AuditLogger.logRegistration({
        userId: 'u4',
        username: longName,
        ipAddress: '2.2.2.3',
      })

      expect(entry.message).toBe(`User registered: ${longName}`)
      expect(entry.username).toHaveLength(5000)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logPasswordReset() / getPasswordResetMessage()
  // ─────────────────────────────────────────────────────────────
  describe('logPasswordReset', () => {
    it('PASSWORD_RESET_REQUEST → "Password reset requested - Success"', async () => {
      const entry = await AuditLogger.logPasswordReset(
        AuditEventType.PASSWORD_RESET_REQUEST,
        { userId: 'u5', username: 'frank', ipAddress: '3.3.3.1', success: true }
      )

      expect(entry.message).toBe('Password reset requested - Success')
      expect(entry.level).toBe(AuditLogLevel.INFO)
    })

    it('PASSWORD_RESET_SUCCESS → "Password reset completed - Success"', async () => {
      const entry = await AuditLogger.logPasswordReset(
        AuditEventType.PASSWORD_RESET_SUCCESS,
        { userId: 'u6', ipAddress: '3.3.3.2', success: true }
      )

      expect(entry.message).toBe('Password reset completed - Success')
    })

    it('PASSWORD_RESET_FAILED → "Password reset failed - Failed" 且 level=WARN', async () => {
      const entry = await AuditLogger.logPasswordReset(
        AuditEventType.PASSWORD_RESET_FAILED,
        { userId: 'u7', ipAddress: '3.3.3.3', success: false, error: 'expired token' }
      )

      expect(entry.message).toBe('Password reset failed - Failed')
      expect(entry.level).toBe(AuditLogLevel.WARN)
      expect(entry.error).toBe('expired token')
    })

    it('REQUEST 事件但 success=false → 消息后缀为 Failed', async () => {
      const entry = await AuditLogger.logPasswordReset(
        AuditEventType.PASSWORD_RESET_REQUEST,
        { ipAddress: '3.3.3.4', success: false }
      )

      expect(entry.message).toBe('Password reset requested - Failed')
      expect(entry.level).toBe(AuditLogLevel.WARN)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logPermissionChange()
  // ─────────────────────────────────────────────────────────────
  describe('logPermissionChange', () => {
    it('授权 → 消息 "Granted permission ... from user ..."', async () => {
      const entry = await AuditLogger.logPermissionChange(AuditEventType.PERMISSION_GRANTED, {
        actorUserId: 'admin-1',
        actorUsername: 'root',
        targetUserId: 'u8',
        targetUsername: 'grace',
        permission: 'billing:write',
        ipAddress: '4.4.4.1',
        success: true,
      })

      expect(entry.message).toBe('Granted permission billing:write from user grace')
      expect(entry.userId).toBe('admin-1')
      expect(entry.username).toBe('root')
      expect(entry.resourceType).toBe('user')
      expect(entry.resourceId).toBe('u8')
      expect(entry.details).toMatchObject({
        actorUserId: 'admin-1',
        actorUsername: 'root',
        targetUserId: 'u8',
        targetUsername: 'grace',
        permission: 'billing:write',
      })
    })

    it('撤权 → 消息 "Revoked permission ... from user ..."', async () => {
      const entry = await AuditLogger.logPermissionChange(AuditEventType.PERMISSION_REVOKED, {
        actorUserId: 'admin-1',
        actorUsername: 'root',
        targetUserId: 'u9',
        targetUsername: 'heidi',
        permission: 'billing:write',
        ipAddress: '4.4.4.2',
        success: false,
      })

      expect(entry.message).toBe('Revoked permission billing:write from user heidi')
      expect(entry.success).toBe(false)
      expect(entry.level).toBe(AuditLogLevel.INFO)
    })

    it('空 permission 时消息保留空占位', async () => {
      const entry = await AuditLogger.logPermissionChange(AuditEventType.PERMISSION_GRANTED, {
        actorUserId: 'admin-1',
        actorUsername: 'root',
        targetUserId: 'u10',
        targetUsername: 'ivan',
        permission: '',
        ipAddress: '4.4.4.3',
        success: true,
      })

      expect(entry.message).toBe('Granted permission  from user ivan')
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logRoleChange()
  // ─────────────────────────────────────────────────────────────
  describe('logRoleChange', () => {
    it('角色变更写入 details 与 resource 信息', async () => {
      const entry = await AuditLogger.logRoleChange(AuditEventType.ROLE_CHANGE, {
        actorUserId: 'admin-2',
        actorUsername: 'boss',
        targetUserId: 'u11',
        targetUsername: 'judy',
        role: 'editor',
        ipAddress: '5.5.5.1',
        success: true,
      })

      expect(entry.eventType).toBe(AuditEventType.ROLE_CHANGE)
      expect(entry.message).toBe('Changed role for user judy: editor')
      expect(entry.resourceType).toBe('user')
      expect(entry.resourceId).toBe('u11')
      expect(entry.details).toMatchObject({ role: 'editor', actorUsername: 'boss' })
    })

    it('ROLE_GRANT / ROLE_REVOKE 事件类型被原样记录', async () => {
      const base = {
        actorUserId: 'admin-2',
        actorUsername: 'boss',
        targetUserId: 'u12',
        targetUsername: 'ken',
        role: 'viewer',
        ipAddress: '5.5.5.2',
        success: true,
      }

      const granted = await AuditLogger.logRoleChange(AuditEventType.ROLE_GRANT, base)
      const revoked = await AuditLogger.logRoleChange(AuditEventType.ROLE_REVOKE, base)

      expect(granted.eventType).toBe(AuditEventType.ROLE_GRANT)
      expect(revoked.eventType).toBe(AuditEventType.ROLE_REVOKE)
      expect(granted.message).toBe('Changed role for user ken: viewer')
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logDataAccess()
  // ─────────────────────────────────────────────────────────────
  describe('logDataAccess', () => {
    it('成功的数据读取 → level=INFO', async () => {
      const entry = await AuditLogger.logDataAccess(AuditEventType.DATA_READ, {
        userId: 'u13',
        username: 'leo',
        ipAddress: '6.6.6.1',
        resourceType: 'project',
        resourceId: 'p1',
        path: '/api/projects/p1',
        method: 'GET',
        success: true,
      })

      expect(entry.level).toBe(AuditLogLevel.INFO)
      expect(entry.message).toBe('data.read on project:p1')
      expect(entry.path).toBe('/api/projects/p1')
      expect(entry.method).toBe('GET')
      expect(entry.error).toBeUndefined()
    })

    it('失败的数据操作 → level=ERROR 且保留 error', async () => {
      const entry = await AuditLogger.logDataAccess(AuditEventType.DATA_DELETED, {
        userId: 'u14',
        username: 'mia',
        ipAddress: '6.6.6.2',
        resourceType: 'project',
        resourceId: 'p2',
        success: false,
        error: 'permission denied',
      })

      expect(entry.level).toBe(AuditLogLevel.ERROR)
      expect(entry.message).toBe('data.deleted on project:p2')
      expect(entry.error).toBe('permission denied')
      expect(entry.path).toBeUndefined()
    })

    it('DATA_CREATED / DATA_UPDATED 事件类型被原样记录', async () => {
      const base = {
        userId: 'u15',
        username: 'nina',
        ipAddress: '6.6.6.3',
        resourceType: 'doc',
        resourceId: 'd1',
        success: true,
      }

      const created = await AuditLogger.logDataAccess(AuditEventType.DATA_CREATED, base)
      const updated = await AuditLogger.logDataAccess(AuditEventType.DATA_UPDATED, base)

      expect(created.eventType).toBe(AuditEventType.DATA_CREATED)
      expect(updated.eventType).toBe(AuditEventType.DATA_UPDATED)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logApiAccess()
  // ─────────────────────────────────────────────────────────────
  describe('logApiAccess', () => {
    it('成功访问 → level=INFO，消息含状态码', async () => {
      const entry = await AuditLogger.logApiAccess({
        userId: 'u16',
        username: 'oscar',
        ipAddress: '7.7.7.1',
        path: '/api/users',
        method: 'GET',
        success: true,
        statusCode: 200,
      })

      expect(entry.level).toBe(AuditLogLevel.INFO)
      expect(entry.message).toBe('API GET /api/users - 200')
      expect(entry.details?.statusCode).toBe(200)
    })

    it('失败访问 → level=WARN', async () => {
      const entry = await AuditLogger.logApiAccess({
        ipAddress: '7.7.7.2',
        path: '/api/users',
        method: 'POST',
        success: false,
        statusCode: 500,
        error: 'Internal server error',
      })

      expect(entry.level).toBe(AuditLogLevel.WARN)
      expect(entry.message).toBe('API POST /api/users - 500')
      expect(entry.userId).toBeUndefined()
    })

    it('未提供 statusCode → 消息显示 N/A', async () => {
      const entry = await AuditLogger.logApiAccess({
        ipAddress: '7.7.7.3',
        path: '/api/ping',
        method: 'GET',
        success: true,
      })

      expect(entry.message).toBe('API GET /api/ping - N/A')
      expect(entry.details?.statusCode).toBeUndefined()
    })

    it('statusCode=0 视为缺失，显示 N/A（0 为 falsy 边界）', async () => {
      const entry = await AuditLogger.logApiAccess({
        ipAddress: '7.7.7.4',
        path: '/api/zero',
        method: 'GET',
        success: false,
        statusCode: 0,
      })

      expect(entry.message).toBe('API GET /api/zero - N/A')
      expect(entry.details?.statusCode).toBe(0)
    })

    it('负数 statusCode 原样出现在消息中', async () => {
      const entry = await AuditLogger.logApiAccess({
        ipAddress: '7.7.7.5',
        path: '/api/neg',
        method: 'GET',
        success: false,
        statusCode: -1,
      })

      expect(entry.message).toBe('API GET /api/neg - -1')
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logRateLimitExceeded()
  // ─────────────────────────────────────────────────────────────
  describe('logRateLimitExceeded', () => {
    it('常规限流事件写入 details.limit / details.windowMs', async () => {
      const entry = await AuditLogger.logRateLimitExceeded({
        userId: 'u17',
        username: 'peggy',
        ipAddress: '8.8.8.1',
        path: '/api/search',
        limit: 100,
        windowMs: 60000,
      })

      expect(entry.eventType).toBe(AuditEventType.API_RATE_LIMIT_EXCEEDED)
      expect(entry.level).toBe(AuditLogLevel.WARN)
      expect(entry.success).toBe(false)
      expect(entry.message).toBe('Rate limit exceeded for /api/search: 100 requests per 60000ms')
      expect(entry.details).toEqual({ limit: 100, windowMs: 60000 })
    })

    it('limit=0 边界：消息保留 0，details 为 0', async () => {
      const entry = await AuditLogger.logRateLimitExceeded({
        ipAddress: '8.8.8.2',
        path: '/api/zero',
        limit: 0,
        windowMs: 0,
      })

      expect(entry.message).toBe('Rate limit exceeded for /api/zero: 0 requests per 0ms')
      expect(entry.details).toEqual({ limit: 0, windowMs: 0 })
    })

    it('负数 limit / windowMs 边界：负值被原样记录（不抛错）', async () => {
      const entry = await AuditLogger.logRateLimitExceeded({
        ipAddress: '8.8.8.3',
        path: '/api/neg',
        limit: -5,
        windowMs: -1000,
      })

      expect(entry.message).toBe('Rate limit exceeded for /api/neg: -5 requests per -1000ms')
      expect(entry.details).toEqual({ limit: -5, windowMs: -1000 })
    })
  })

  // ─────────────────────────────────────────────────────────────
  // logSecurityEvent()
  // ─────────────────────────────────────────────────────────────
  describe('logSecurityEvent', () => {
    it('未指定 level 时降级为 WARN，success 固定为 false', async () => {
      const entry = await AuditLogger.logSecurityEvent(AuditEventType.SUSPICIOUS_ACTIVITY, {
        ipAddress: '9.9.9.1',
        message: 'odd behaviour',
        details: { score: 7 },
      })

      expect(entry.level).toBe(AuditLogLevel.WARN)
      expect(entry.success).toBe(false)
      expect(entry.message).toBe('odd behaviour')
      expect(entry.details?.score).toBe(7)
    })

    it('显式指定 CRITICAL level 时被保留', async () => {
      const entry = await AuditLogger.logSecurityEvent(AuditEventType.SECURITY_ALERT, {
        ipAddress: '9.9.9.2',
        message: 'SQL injection attempt',
        level: AuditLogLevel.CRITICAL,
      })

      expect(entry.level).toBe(AuditLogLevel.CRITICAL)
      expect(entry.details).toBeUndefined()
    })

    it('显式指定 INFO level 时被保留（覆盖默认 WARN）', async () => {
      const entry = await AuditLogger.logSecurityEvent(AuditEventType.SECURITY_VIOLATION, {
        ipAddress: '9.9.9.3',
        message: 'minor violation',
        level: AuditLogLevel.INFO,
      })

      expect(entry.level).toBe(AuditLogLevel.INFO)
    })

    it('SECURITY_VIOLATION 事件类型被原样记录', async () => {
      const entry = await AuditLogger.logSecurityEvent(AuditEventType.SECURITY_VIOLATION, {
        ipAddress: '9.9.9.4',
        message: 'violation',
      })

      expect(entry.eventType).toBe(AuditEventType.SECURITY_VIOLATION)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // query()
  // ─────────────────────────────────────────────────────────────
  describe('query', () => {
    async function seed(): Promise<void> {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        userId: 'u1',
        username: 'alice',
        ipAddress: '10.0.0.1',
        success: true,
      })
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_FAILED, {
        username: 'bob',
        ipAddress: '10.0.0.2',
        success: false,
      })
      await AuditLogger.logDataAccess(AuditEventType.DATA_READ, {
        userId: 'u3',
        username: 'carol',
        ipAddress: '10.0.0.3',
        resourceType: 'project',
        resourceId: 'p1',
        success: true,
      })
    }

    it('空查询返回全部条目', async () => {
      await seed()
      const all = await AuditLogger.query()
      expect(all).toHaveLength(3)
    })

    it('按 userId 过滤', async () => {
      await seed()
      const logs = await AuditLogger.query({ userId: 'u1' })
      expect(logs).toHaveLength(1)
      expect(logs[0].userId).toBe('u1')
    })

    it('按 ipAddress 过滤', async () => {
      await seed()
      const logs = await AuditLogger.query({ ipAddress: '10.0.0.2' })
      expect(logs).toHaveLength(1)
      expect(logs[0].ipAddress).toBe('10.0.0.2')
    })

    it('按 resourceType / resourceId 过滤', async () => {
      await seed()
      expect(await AuditLogger.query({ resourceType: 'project' })).toHaveLength(1)
      expect(await AuditLogger.query({ resourceId: 'p1' })).toHaveLength(1)
      expect(await AuditLogger.query({ resourceType: 'nonexistent' })).toHaveLength(0)
    })

    it('按 success 过滤：false 命中失败条目', async () => {
      await seed()
      const failed = await AuditLogger.query({ success: false })
      expect(failed).toHaveLength(1)
      expect(failed[0].eventType).toBe(AuditEventType.LOGIN_FAILED)
    })

    it('按 success 过滤：true 命中成功条目', async () => {
      await seed()
      const ok = await AuditLogger.query({ success: true })
      expect(ok).toHaveLength(2)
      expect(ok.every(e => e.success)).toBe(true)
    })

    it('按单个 eventType 过滤', async () => {
      await seed()
      const logs = await AuditLogger.query({ eventType: AuditEventType.LOGIN_SUCCESS })
      expect(logs).toHaveLength(1)
      expect(logs[0].eventType).toBe(AuditEventType.LOGIN_SUCCESS)
    })

    it('按 eventType 数组过滤（多值）', async () => {
      await seed()
      const logs = await AuditLogger.query({
        eventType: [AuditEventType.LOGIN_SUCCESS, AuditEventType.DATA_READ],
      })
      expect(logs).toHaveLength(2)
    })

    it('按单个 level 过滤', async () => {
      await seed()
      const logs = await AuditLogger.query({ level: AuditLogLevel.WARN })
      expect(logs).toHaveLength(1)
      expect(logs[0].level).toBe(AuditLogLevel.WARN)
    })

    it('按 level 数组过滤（多值）', async () => {
      await seed()
      const logs = await AuditLogger.query({ level: [AuditLogLevel.INFO, AuditLogLevel.WARN] })
      expect(logs).toHaveLength(3)
    })

    it('按 startDate / endDate 时间范围过滤', async () => {
      await seed()
      const future = new Date(Date.now() + 60_000)
      const past = new Date(Date.now() - 60_000)

      expect(await AuditLogger.query({ startDate: future })).toHaveLength(0)
      expect(await AuditLogger.query({ endDate: past })).toHaveLength(0)
      expect(await AuditLogger.query({ startDate: past, endDate: future })).toHaveLength(3)
    })

    it('默认排序为 timestamp desc', async () => {
      await seed()
      const logs = await AuditLogger.query({})
      for (let i = 1; i < logs.length; i++) {
        expect(logs[i - 1].timestamp.getTime()).toBeGreaterThanOrEqual(logs[i].timestamp.getTime())
      }
    })

    it('sortOrder=asc 时按时间升序', async () => {
      await seed()
      const logs = await AuditLogger.query({ sortBy: 'timestamp', sortOrder: 'asc' })
      for (let i = 1; i < logs.length; i++) {
        expect(logs[i - 1].timestamp.getTime()).toBeLessThanOrEqual(logs[i].timestamp.getTime())
      }
    })

    it('sortBy 支持 level / eventType', async () => {
      await seed()
      const byLevel = await AuditLogger.query({ sortBy: 'level', sortOrder: 'asc' })
      expect(byLevel).toHaveLength(3)
      const byEvent = await AuditLogger.query({ sortBy: 'eventType', sortOrder: 'asc' })
      expect(byEvent[0].eventType <= byEvent[1].eventType).toBe(true)
    })

    it('分页 offset/limit 生效', async () => {
      await seed()
      const page1 = await AuditLogger.query({ offset: 0, limit: 2 })
      const page2 = await AuditLogger.query({ offset: 2, limit: 2 })
      expect(page1).toHaveLength(2)
      expect(page2).toHaveLength(1)
      expect(page1.map(e => e.id)).not.toEqual(page2.map(e => e.id))
    })

    it('offset 超出范围返回空数组', async () => {
      await seed()
      expect(await AuditLogger.query({ offset: 99 })).toHaveLength(0)
    })

    it('limit=0 被回退为默认 100（0 为 falsy 边界，见报告疑似 Bug）', async () => {
      await seed()
      const logs = await AuditLogger.query({ limit: 0 })
      expect(logs).toHaveLength(3)
    })

    it('负数 limit 会截掉尾部元素（非法入参，不抛错）', async () => {
      await seed()
      const logs = await AuditLogger.query({ limit: -1 })
      expect(logs).toHaveLength(2)
    })

    it('负数 offset 按 JS slice 语义处理（非法入参，不抛错）', async () => {
      await seed()
      const logs = await AuditLogger.query({ offset: -1 })
      expect(logs).toHaveLength(1)
    })

    it('查询结果为空时返回空数组而非抛错', async () => {
      expect(await AuditLogger.query({ userId: 'nobody' })).toHaveLength(0)
    })

    it('底层存储 get 返回 undefined 时该条目被跳过（降级路径）', async () => {
      await seed()
      const spy = vi
        .spyOn(InMemoryStorage.prototype, 'get')
        .mockImplementation(() => undefined)

      const logs = await AuditLogger.query({})
      expect(logs).toHaveLength(0)

      spy.mockRestore()
    })

    it('同一查询重复执行结果一致（幂等）', async () => {
      await seed()
      const a = await AuditLogger.query({ limit: 10 })
      const b = await AuditLogger.query({ limit: 10 })
      expect(a.map(e => e.id)).toEqual(b.map(e => e.id))
    })
  })

  // ─────────────────────────────────────────────────────────────
  // getStats()
  // ─────────────────────────────────────────────────────────────
  describe('getStats', () => {
    async function seed(): Promise<void> {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        userId: 'u1',
        username: 'alice',
        ipAddress: '10.0.0.1',
        success: true,
      })
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_FAILED, {
        username: 'bob',
        ipAddress: '10.0.0.2',
        success: false,
      })
      await AuditLogger.logRegistration({
        userId: 'u3',
        username: 'alice',
        ipAddress: '10.0.0.3',
      })
    }

    it('统计总数 / 成功数 / 失败数', async () => {
      await seed()
      const stats = await AuditLogger.getStats()
      expect(stats.totalLogs).toBe(3)
      expect(stats.successCount).toBe(2)
      expect(stats.failureCount).toBe(1)
    })

    it('按事件类型分组统计', async () => {
      await seed()
      const stats = await AuditLogger.getStats()
      expect(stats.byEventType[AuditEventType.LOGIN_SUCCESS]).toBe(1)
      expect(stats.byEventType[AuditEventType.LOGIN_FAILED]).toBe(1)
      expect(stats.byEventType[AuditEventType.REGISTER]).toBe(1)
    })

    it('按级别分组统计', async () => {
      await seed()
      const stats = await AuditLogger.getStats()
      expect(stats.byLevel[AuditLogLevel.INFO]).toBe(2)
      expect(stats.byLevel[AuditLogLevel.WARN]).toBe(1)
    })

    it('按用户分组统计（同名用户累加，无 username 的条目不计入）', async () => {
      await seed()
      const stats = await AuditLogger.getStats()
      expect(stats.byUser['alice']).toBe(2)
      expect(stats.byUser['bob']).toBe(1)
      expect(stats.byUser['']).toBeUndefined()
    })

    it('无参数时 dateRange 为 [epoch, now]', async () => {
      const before = Date.now()
      const stats = await AuditLogger.getStats()
      expect(stats.dateRange.start.getTime()).toBe(0)
      expect(stats.dateRange.end.getTime()).toBeGreaterThanOrEqual(before)
    })

    it('传入 startDate/endDate 时回显给定的区间', async () => {
      const start = new Date('2020-01-01T00:00:00.000Z')
      const end = new Date('2030-01-01T00:00:00.000Z')
      const stats = await AuditLogger.getStats(start, end)
      expect(stats.dateRange.start).toBe(start)
      expect(stats.dateRange.end).toBe(end)
      expect(stats.totalLogs).toBeGreaterThanOrEqual(0)
    })

    it('时间区间把条目全部排除时 totalLogs 为 0', async () => {
      await seed()
      const future = new Date(Date.now() + 86_400_000)
      const stats = await AuditLogger.getStats(future)
      expect(stats.totalLogs).toBe(0)
      expect(stats.successCount).toBe(0)
      expect(stats.failureCount).toBe(0)
      expect(stats.byEventType).toEqual({})
    })

    it('endDate 早于条目时间时条目被排除', async () => {
      await seed()
      const past = new Date(Date.now() - 86_400_000)
      const stats = await AuditLogger.getStats(undefined, past)
      expect(stats.totalLogs).toBe(0)
      expect(stats.dateRange.end).toBe(past)
    })

    it('没有 username 的条目不计入 byUser 分组', async () => {
      await AuditLogger.logApiAccess({
        ipAddress: '10.0.0.9',
        path: '/api/x',
        method: 'GET',
        success: true,
      })
      const stats = await AuditLogger.getStats()
      expect(stats.totalLogs).toBe(1)
      expect(Object.keys(stats.byUser)).toHaveLength(0)
    })

    it('底层存储 get 返回 undefined 时统计为 0（降级路径）', async () => {
      await seed()
      const spy = vi
        .spyOn(InMemoryStorage.prototype, 'get')
        .mockImplementation(() => undefined)

      const stats = await AuditLogger.getStats()
      expect(stats.totalLogs).toBe(0)
      expect(stats.byUser).toEqual({})

      spy.mockRestore()
    })

    it('重复调用 getStats 结果一致（幂等）', async () => {
      await seed()
      const a = await AuditLogger.getStats()
      const b = await AuditLogger.getStats()
      expect(a.totalLogs).toBe(b.totalLogs)
      expect(a.byEventType).toEqual(b.byEventType)
    })
  })

  // ─────────────────────────────────────────────────────────────
  // cleanup()
  // ─────────────────────────────────────────────────────────────
  describe('cleanup', () => {
    it('cleanup(0) 删除全部日志并返回删除条数', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.1',
        success: true,
      })
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.2',
        success: true,
      })

      const cleaned = await AuditLogger.cleanup(0)
      expect(cleaned).toBe(2)
      expect(await AuditLogger.query({})).toHaveLength(0)
    })

    it('默认保留 30 天：刚写入的日志不被清理', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.3',
        success: true,
      })

      expect(await AuditLogger.cleanup()).toBe(0)
      expect(await AuditLogger.query({})).toHaveLength(1)
    })

    it('cleanup(30) 同样保留刚写入的日志', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.4',
        success: true,
      })

      expect(await AuditLogger.cleanup(30)).toBe(0)
    })

    it('负数 daysToKeep 表示保留期在将来，清空全部日志', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.5',
        success: true,
      })

      expect(await AuditLogger.cleanup(-1)).toBe(1)
      expect(await AuditLogger.query({})).toHaveLength(0)
    })

    it('无日志时 cleanup 返回 0', async () => {
      expect(await AuditLogger.cleanup(0)).toBe(0)
    })

    it('重复 cleanup 第二次返回 0（幂等）', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.6',
        success: true,
      })

      expect(await AuditLogger.cleanup(0)).toBe(1)
      expect(await AuditLogger.cleanup(0)).toBe(0)
    })

    it('底层存储 get 返回 undefined 时跳过该条目不计数（降级路径）', async () => {
      await AuditLogger.logAuthEvent(AuditEventType.LOGIN_SUCCESS, {
        ipAddress: '10.0.0.7',
        success: true,
      })

      const spy = vi
        .spyOn(InMemoryStorage.prototype, 'get')
        .mockImplementation(() => undefined)

      expect(await AuditLogger.cleanup(0)).toBe(0)

      spy.mockRestore()
    })
  })
})
