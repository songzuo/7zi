/**
 * Audit Types — 规范单元测试（R354-B）
 *
 * types.ts 只含枚举与接口（编译期），无运行时逻辑。
 * 这里对枚举做契约级断言：值唯一性、稳定性、必填项完整性，
 * 防止枚举成员被误改/误删导致审计日志口径漂移。
 */

import { describe, it, expect } from 'vitest'
import { AuditEventType, AuditLogLevel } from '../types'

describe('audit types', () => {
  describe('AuditEventType', () => {
    it('所有枚举值唯一（无重复）', () => {
      const values = Object.values(AuditEventType)
      expect(new Set(values).size).toBe(values.length)
    })

    it('枚举值为非空字符串', () => {
      for (const value of Object.values(AuditEventType)) {
        expect(typeof value).toBe('string')
        expect(value.length).toBeGreaterThan(0)
      }
    })

    it('认证类事件值保持稳定', () => {
      expect(AuditEventType.LOGIN_SUCCESS).toBe('login.success')
      expect(AuditEventType.LOGIN_FAILED).toBe('login.failed')
      expect(AuditEventType.LOGOUT).toBe('logout')
      expect(AuditEventType.REGISTER).toBe('register')
    })

    it('密码重置类事件值保持稳定', () => {
      expect(AuditEventType.PASSWORD_RESET_REQUEST).toBe('password.reset.request')
      expect(AuditEventType.PASSWORD_RESET_SUCCESS).toBe('password.reset.success')
      expect(AuditEventType.PASSWORD_RESET_FAILED).toBe('password.reset.failed')
    })

    it('权限 / 角色类事件值保持稳定', () => {
      expect(AuditEventType.PERMISSION_GRANTED).toBe('permission.granted')
      expect(AuditEventType.PERMISSION_REVOKED).toBe('permission.revoked')
      expect(AuditEventType.ROLE_CHANGE).toBe('role.change')
      expect(AuditEventType.ROLE_GRANT).toBe('role.grant')
      expect(AuditEventType.ROLE_REVOKE).toBe('role.revoke')
    })

    it('数据访问类事件值保持稳定', () => {
      expect(AuditEventType.DATA_READ).toBe('data.read')
      expect(AuditEventType.DATA_CREATED).toBe('data.created')
      expect(AuditEventType.DATA_UPDATED).toBe('data.updated')
      expect(AuditEventType.DATA_DELETED).toBe('data.deleted')
      expect(AuditEventType.DATA_EXPORTED).toBe('data.exported')
    })

    it('API 类事件值保持稳定', () => {
      expect(AuditEventType.API_ACCESS).toBe('api.access')
      expect(AuditEventType.API_RATE_LIMIT_EXCEEDED).toBe('api.rate_limit.exceeded')
      expect(AuditEventType.API_ERROR).toBe('api.error')
    })

    it('安全类事件值保持稳定', () => {
      expect(AuditEventType.SECURITY_VIOLATION).toBe('security.violation')
      expect(AuditEventType.SECURITY_ALERT).toBe('security.alert')
      expect(AuditEventType.SUSPICIOUS_ACTIVITY).toBe('suspicious.activity')
    })

    it('枚举成员数量符合预期（新增需同步更新本测试）', () => {
      expect(Object.values(AuditEventType)).toHaveLength(29)
    })
  })

  describe('AuditLogLevel', () => {
    it('四个级别值保持稳定', () => {
      expect(AuditLogLevel.INFO).toBe('info')
      expect(AuditLogLevel.WARN).toBe('warn')
      expect(AuditLogLevel.ERROR).toBe('error')
      expect(AuditLogLevel.CRITICAL).toBe('critical')
    })

    it('级别值唯一', () => {
      const values = Object.values(AuditLogLevel)
      expect(new Set(values).size).toBe(values.length)
      expect(values).toHaveLength(4)
    })
  })
})
