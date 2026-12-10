// @ts-nocheck
/**
 * T385 边界回归测试 —— 权限引擎 v2 域
 *
 * 背景：主管基线里 `src/lib/permissions/v2/__tests__/permissions.test.ts`
 * 有 1 例失败（性能用例）。根因是 `checkPermission` 里残留了
 * `console.log('DBG_...')` 调试输出，把一次权限判定硬生生拖慢到
 * 几十~几百毫秒，触发「单次判定必须 < 1ms」的断言。
 * 本文件锁定修复后的性能与行为语义。
 */

import { describe, it, expect, beforeEach } from 'vitest'
import {
  ResourceType,
  ActionType,
  ConditionOperator,
} from '@/lib/permissions/v2/types'
import { createPermissionEngine } from '@/lib/permissions/v2/engine'

const mkPerm = (over: Record<string, any> = {}) => ({
  id: 'perm_1',
  name: 'Read Tasks',
  resourceType: ResourceType.TASK,
  action: ActionType.READ,
  priority: 0,
  isDeny: false,
  ...over,
})

const mkRequest = (over: Record<string, any> = {}) => ({
  user: {
    userId: 'user_1',
    roles: ['member'],
    permissions: ['perm_1'],
    attributes: { userId: 'user_1' },
  },
  resource: {
    resourceType: ResourceType.TASK,
    resourceId: 'task_1',
    attributes: { resourceType: ResourceType.TASK, id: 'task_1' },
  },
  action: ActionType.READ,
  ...over,
})

describe('T385 权限引擎边界', () => {
  describe('性能：不得残留调试输出', () => {
    it('单次 checkPermission 耗时 < 1ms', async () => {
      const engine = createPermissionEngine({
        enableCache: true,
        enableMetrics: true,
        enableAudit: false,
      })
      const permissions = [
        mkPerm(),
        mkPerm({ id: 'perm_2', action: ActionType.CREATE }),
        mkPerm({ id: 'perm_3', action: ActionType.DELETE, isDeny: true, priority: 10 }),
      ]
      const request = mkRequest()

      // 预热一次，排除 JIT 首调用开销
      await engine.checkPermission(request, permissions)

      const start = performance.now()
      await engine.checkPermission(request, permissions)
      const elapsed = performance.now() - start

      expect(elapsed).toBeLessThan(1)
    })

    it('连续 100 次判定的平均耗时 < 5ms', async () => {
      const engine = createPermissionEngine({
        enableCache: true,
        enableMetrics: true,
        enableAudit: false,
      })
      const permissions = [mkPerm()]
      const request = mkRequest()

      const start = performance.now()
      for (let i = 0; i < 100; i++) {
        await engine.checkPermission(request, permissions)
      }
      const avg = (performance.now() - start) / 100
      expect(avg).toBeLessThan(5)
    })

    it('带复杂条件的判定也不应因调试输出而变慢', async () => {
      const engine = createPermissionEngine({
        enableCache: true,
        enableMetrics: true,
        enableAudit: false,
      })
      const permissions = [
        mkPerm({
          id: 'perm_cond',
          conditions: {
            logic: 'AND',
            conditions: [
              {
                field: 'resource.ownerId',
                operator: ConditionOperator.EQUALS,
                value: 'user.userId',
              },
              {
                field: 'user.roles',
                operator: ConditionOperator.IN,
                value: 'user.roles',
              },
            ],
          },
        }),
      ]
      const request = mkRequest({
        resource: {
          resourceType: ResourceType.TASK,
          resourceId: 'task_1',
          attributes: { resourceType: ResourceType.TASK, id: 'task_1', ownerId: 'user_1' },
        },
      })

      await engine.checkPermission(request, permissions)
      const start = performance.now()
      await engine.checkPermission(request, permissions)
      expect(performance.now() - start).toBeLessThan(5)
    })
  })

  describe('缓存行为', () => {
    it('第二次相同请求命中缓存', async () => {
      const engine = createPermissionEngine({ enableCache: true, enableMetrics: true })
      const permissions = [mkPerm()]
      const request = mkRequest()

      const first = await engine.checkPermission(request, permissions)
      const second = await engine.checkPermission(request, permissions)

      expect(first.allowed).toBe(true)
      expect(second.cacheHit).toBe(true)
      expect(engine.getMetrics().cacheHits).toBeGreaterThan(0)
    })

    it('不同请求不共用缓存键', async () => {
      const engine = createPermissionEngine({ enableCache: true, enableMetrics: true })
      const permissions = [mkPerm()]

      const r1 = await engine.checkPermission(mkRequest(), permissions)
      const r2 = await engine.checkPermission(
        mkRequest({
          resource: {
            resourceType: ResourceType.TASK,
            resourceId: 'task_2',
            attributes: { resourceType: ResourceType.TASK, id: 'task_2' },
          },
        }),
        permissions
      )
      expect(r1.allowed).toBe(true)
      // 未命中缓存时 cacheHit 字段缺省（undefined），视为 false
      expect(r2.cacheHit).toBeFalsy()
    })

    it('clearCache 之后再次判定为 cache miss', async () => {
      const engine = createPermissionEngine({ enableCache: true, enableMetrics: true })
      const permissions = [mkPerm()]
      const request = mkRequest()

      await engine.checkPermission(request, permissions)
      engine.clearCache()
      const after = await engine.checkPermission(request, permissions)
      expect(after.cacheHit).toBeFalsy()
    })

    it('enableCache=false 时不缓存也不报 cacheHit', async () => {
      const engine = createPermissionEngine({ enableCache: false, enableMetrics: true })
      const permissions = [mkPerm()]
      const request = mkRequest()

      await engine.checkPermission(request, permissions)
      const second = await engine.checkPermission(request, permissions)
      expect(second.cacheHit).toBeFalsy()
    })

    it('被拒绝的结果不进入缓存', async () => {
      const engine = createPermissionEngine({ enableCache: true, enableMetrics: true })
      // 资源类型完全对不上 -> 判定被拒
      const permissions = [mkPerm({ resourceType: ResourceType.USER })]
      const request = mkRequest()

      const r1 = await engine.checkPermission(request, permissions)
      const r2 = await engine.checkPermission(request, permissions)
      expect(r1.allowed).toBe(false)
      // 被拒的结果不入缓存，第二次仍是 miss
      expect(r2.cacheHit).toBeFalsy()
    })
  })

  describe('决策语义', () => {
    let engine: any

    beforeEach(() => {
      engine = createPermissionEngine({
        enableCache: false,
        enableMetrics: true,
        enableAudit: false,
      })
    })

    it('显式 deny 优先级最高', async () => {
      const permissions = [
        mkPerm(),
        mkPerm({ id: 'perm_deny', isDeny: true, priority: 10 }),
      ]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
      expect(r.source).toBe('deny')
      expect(r.matchedPermissionId).toBe('perm_deny')
    })

    it('无任何匹配权限时返回 deny 并给出 missingPermissions', async () => {
      // 注意：v2 引擎里只要存在同 resourceType+action 的非 deny 权限，
      // 即使用户没显式持有，也走 'inherited' 分支放行。
      // 因此「无匹配」必须让 resourceType/action 都对不上。
      const r = await engine.checkPermission(
        mkRequest({
          user: { userId: 'u', roles: [], permissions: [], attributes: {} },
        }),
        [mkPerm({ resourceType: ResourceType.DOCUMENT, action: ActionType.EXPORT })]
      )
      expect(r.allowed).toBe(false)
      expect(r.missingPermissions).toBeDefined()
      expect(r.missingPermissions!.length).toBeGreaterThan(0)
    })

    it('资源类型不匹配的权限不生效', async () => {
      const permissions = [mkPerm({ resourceType: ResourceType.USER })]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
    })

    it('动作不匹配的权限不生效', async () => {
      const permissions = [mkPerm({ action: ActionType.DELETE })]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
    })

    it('空权限数组返回 deny', async () => {
      const r = await engine.checkPermission(mkRequest(), [])
      expect(r.allowed).toBe(false)
    })

    it('条件不满足时拒绝', async () => {
      const permissions = [
        mkPerm({
          conditions: {
            logic: 'AND',
            conditions: [
              {
                field: 'resource.ownerId',
                operator: ConditionOperator.EQUALS,
                value: 'someone_else',
              },
            ],
          },
        }),
      ]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
    })

    it('effectiveFrom 在未来时权限尚未生效', async () => {
      const future = new Date(Date.now() + 60_000)
      const permissions = [mkPerm({ effectiveFrom: future })]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
    })

    it('effectiveUntil 在过去时权限已失效', async () => {
      const past = new Date(Date.now() - 60_000)
      const permissions = [mkPerm({ effectiveUntil: past })]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(false)
    })

    it('生效区间覆盖当前时间时权限有效', async () => {
      const permissions = [
        mkPerm({
          effectiveFrom: new Date(Date.now() - 60_000),
          effectiveUntil: new Date(Date.now() + 60_000),
        }),
      ]
      const r = await engine.checkPermission(mkRequest(), permissions)
      expect(r.allowed).toBe(true)
    })

    it('租户隔离不匹配的权限不生效', async () => {
      const permissions = [
        mkPerm({
          scope: { resourceType: ResourceType.TASK, tenantId: 'tenant_other' },
        }),
      ]
      const r = await engine.checkPermission(
        mkRequest({ user: { userId: 'u', roles: [], permissions: ['perm_1'], tenantId: 'tenant_a', attributes: {} } }),
        permissions
      )
      expect(r.allowed).toBe(false)
    })

    it('user.permissions 命中时 source 为 direct', async () => {
      const r = await engine.checkPermission(mkRequest(), [mkPerm()])
      expect(r.allowed).toBe(true)
      expect(r.source).toBe('direct')
      expect(r.matchedPermissionId).toBe('perm_1')
    })
  })

  describe('指标', () => {
    it('getMetrics 统计 checkCount 与耗时', async () => {
      const engine = createPermissionEngine({
        enableCache: false,
        enableMetrics: true,
        enableAudit: false,
      })
      const permissions = [mkPerm()]
      await engine.checkPermission(mkRequest(), permissions)
      await engine.checkPermission(mkRequest(), permissions)

      const m = engine.getMetrics()
      expect(m.checkCount).toBe(2)
      expect(m.totalTimeMs).toBeGreaterThanOrEqual(0)
      expect(m.avgTimeMs).toBeGreaterThanOrEqual(0)
    })

    it('条件求值次数被计数', async () => {
      const engine = createPermissionEngine({
        enableCache: false,
        enableMetrics: true,
        enableAudit: false,
      })
      const permissions = [
        mkPerm({
          conditions: {
            logic: 'AND',
            conditions: [
              {
                field: 'resource.ownerId',
                operator: ConditionOperator.EQUALS,
                value: 'user.userId',
              },
            ],
          },
        }),
      ]
      await engine.checkPermission(
        mkRequest({
          resource: {
            resourceType: ResourceType.TASK,
            resourceId: 'task_1',
            attributes: { resourceType: ResourceType.TASK, id: 'task_1', ownerId: 'user_1' },
          },
        }),
        permissions
      )
      expect(engine.getMetrics().conditionEvaluations).toBeGreaterThan(0)
    })

    it('minTimeMs 初始为 Infinity，判定后为有限值', async () => {
      const engine = createPermissionEngine({
        enableCache: false,
        enableMetrics: true,
        enableAudit: false,
      })
      expect(engine.getMetrics().minTimeMs).toBe(Infinity)
      await engine.checkPermission(mkRequest(), [mkPerm()])
      expect(Number.isFinite(engine.getMetrics().minTimeMs)).toBe(true)
    })
  })
})
