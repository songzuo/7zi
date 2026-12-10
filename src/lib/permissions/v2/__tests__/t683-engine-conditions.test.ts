/**
 * T683 — 权限 v2 引擎：条件求值 / 作用域 / 决策语义 覆盖补齐
 *
 * 全部用例直接引用生产实现 src/lib/permissions/v2/engine.ts，
 * 只 mock 时间（fake timers），不 mock 被测逻辑。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  ResourceType,
  ActionType,
  ConditionOperator,
  FineGrainedPermission,
  PermissionCheckRequest,
  PermissionConditionGroup,
} from '../types'
import { PermissionEngine, createPermissionEngine } from '../engine'

const NOW = new Date('2026-06-01T00:00:00.000Z')

function mkPerm(overrides: Partial<FineGrainedPermission> = {}): FineGrainedPermission {
  return {
    id: 'perm_base',
    name: 'base',
    resourceType: ResourceType.TASK,
    action: ActionType.READ,
    priority: 0,
    isDeny: false,
    ...overrides,
  }
}

function mkRequest(overrides: Partial<PermissionCheckRequest> = {}): PermissionCheckRequest {
  return {
    user: {
      userId: 'user_1',
      roles: ['member'],
      permissions: [],
      attributes: { userId: 'user_1' },
    },
    resource: {
      resourceType: ResourceType.TASK,
      resourceId: 'task_1',
      attributes: { id: 'task_1', status: 'active', priority: 10, title: 'Hello World' },
    },
    action: ActionType.READ,
    ...overrides,
  }
}

function withCondition(
  condition: unknown,
  resourceOverrides: Record<string, unknown> = {},
  userOverrides: Record<string, unknown> = {}
): PermissionCheckRequest {
  const base = mkRequest()
  return {
    ...base,
    user: { ...base.user, attributes: { ...base.user.attributes, ...userOverrides } },
    resource: {
      ...base.resource,
      attributes: { ...base.resource.attributes, ...resourceOverrides },
    },
    // conditions 挂在权限上，这里通过 resourceType 特化无用，直接在调用处传入
  } as PermissionCheckRequest
}

describe('T683 PermissionEngine 条件求值', () => {
  let engine: PermissionEngine

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    engine = createPermissionEngine({
      enableCache: false,
      enableMetrics: true,
      enableAudit: false,
    })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  async function checkWith(
    condition: PermissionConditionGroup['conditions'][number] | PermissionConditionGroup,
    request: PermissionCheckRequest = mkRequest(),
    permOverrides: Partial<FineGrainedPermission> = {}
  ) {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [condition as never],
      },
      ...permOverrides,
    })
    return engine.checkPermission(request, [perm])
  }

  it('EQUALS 条件成立时放行', async () => {
    const r = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.EQUALS,
      value: 'active',
    })
    expect(r.allowed).toBe(true)
    expect(r.source).toBe('inherited')
  })

  it('EQUALS 条件不成立时拒绝', async () => {
    const r = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.EQUALS,
      value: 'archived',
    })
    expect(r.allowed).toBe(false)
    expect(r.denyReason).toBe('No matching permission found')
  })

  it('EQUALS 默认大小写不敏感，caseSensitive=true 时严格比较', async () => {
    const loose = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.EQUALS,
      value: 'ACTIVE',
    })
    expect(loose.allowed).toBe(true)

    const strict = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.EQUALS,
      value: 'ACTIVE',
      caseSensitive: true,
    })
    expect(strict.allowed).toBe(false)
  })

  it('NOT_EQUALS 条件成立时放行', async () => {
    const r = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.NOT_EQUALS,
      value: 'archived',
    })
    expect(r.allowed).toBe(true)
  })

  it('IN / NOT_IN 作用于字段值', async () => {
    const inList = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.IN,
      value: ['active', 'draft'],
    })
    expect(inList.allowed).toBe(true)

    const notIn = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.NOT_IN,
      value: ['archived', 'done'],
    })
    expect(notIn.allowed).toBe(true)

    const notInFail = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.NOT_IN,
      value: ['active'],
    })
    expect(notInFail.allowed).toBe(false)
  })

  it('CONTAINS / STARTS_WITH / ENDS_WITH 支持字符串比较', async () => {
    const contains = await checkWith({
      field: 'resource.title',
      operator: ConditionOperator.CONTAINS,
      value: 'World',
    })
    expect(contains.allowed).toBe(true)

    const starts = await checkWith({
      field: 'resource.title',
      operator: ConditionOperator.STARTS_WITH,
      value: 'hello',
    })
    expect(starts.allowed).toBe(true)

    const ends = await checkWith({
      field: 'resource.title',
      operator: ConditionOperator.ENDS_WITH,
      value: 'WORLD',
    })
    expect(ends.allowed).toBe(true)
  })

  it('CONTAINS 作用于数组字段时按元素匹配', async () => {
    const req = mkRequest()
    req.resource.attributes.tags = ['red', 'blue']
    const r = await checkWith(
      { field: 'resource.tags', operator: ConditionOperator.CONTAINS, value: 'blue' },
      req
    )
    expect(r.allowed).toBe(true)
  })

  it('数值比较运算符 gt/lt/gte/lte 生效', async () => {
    const gt = await checkWith({
      field: 'resource.priority',
      operator: ConditionOperator.GREATER_THAN,
      value: 5,
    })
    expect(gt.allowed).toBe(true)

    const lt = await checkWith({
      field: 'resource.priority',
      operator: ConditionOperator.LESS_THAN,
      value: 5,
    })
    expect(lt.allowed).toBe(false)

    const gte = await checkWith({
      field: 'resource.priority',
      operator: ConditionOperator.GREATER_THAN_OR_EQUAL,
      value: 10,
    })
    expect(gte.allowed).toBe(true)

    const lte = await checkWith({
      field: 'resource.priority',
      operator: ConditionOperator.LESS_THAN_OR_EQUAL,
      value: 10,
    })
    expect(lte.allowed).toBe(true)
  })

  it('EXISTS 在字段缺失时拒绝、存在时放行', async () => {
    const exists = await checkWith({
      field: 'resource.status',
      operator: ConditionOperator.EXISTS,
      value: null,
    })
    expect(exists.allowed).toBe(true)

    const missing = await checkWith({
      field: 'resource.notExist',
      operator: ConditionOperator.EXISTS,
      value: null,
    })
    expect(missing.allowed).toBe(false)
  })

  it('REGEX 匹配成功与非法正则回退为不匹配', async () => {
    const ok = await checkWith({
      field: 'resource.title',
      operator: ConditionOperator.REGEX,
      value: '^Hello',
    })
    expect(ok.allowed).toBe(true)

    const bad = await checkWith({
      field: 'resource.title',
      operator: ConditionOperator.REGEX,
      value: '([',
    })
    expect(bad.allowed).toBe(false)
  })

  it('条件组 AND 语义：任一不满足即拒绝', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' },
          { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 100 },
        ],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(false)
  })

  it('条件组 OR 语义：任一满足即放行', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'OR',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'archived' },
          { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 5 },
        ],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('嵌套条件组按 AND/OR 组合求值', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' },
          {
            logic: 'OR',
            conditions: [
              { field: 'resource.priority', operator: ConditionOperator.GREATER_THAN, value: 1000 },
              { field: 'resource.title', operator: ConditionOperator.EQUALS, value: 'Hello World' },
            ],
          },
        ],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('字段路径默认从 resource.attributes 取值', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'status', operator: ConditionOperator.EQUALS, value: 'active' }],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('user.* 前缀从用户属性取值', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'user.userId', operator: ConditionOperator.EQUALS, value: 'user_1' }],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('IN 的右值是字段引用时按「字段值 ∈ 该列表」判定（T683 回归）', async () => {
    // 真实缺陷回归：原实现对 IN 只认字面量数组，
    // { field: 'teamId', operator: IN, value: 'user.teamIds' } 这种
    // 「本组成员才可见」的团队权限恒不成立。
    const perm = mkPerm({
      scope: {
        resourceType: ResourceType.TASK,
        attributeFilters: [
          { field: 'resource.teamId', operator: ConditionOperator.IN, value: 'user.teamIds' },
        ],
      },
    })

    const req = mkRequest()
    req.resource.attributes.teamId = 'team_1'
    req.user.attributes.teamIds = ['team_1', 'team_2']

    const ok = await engine.checkPermission(req, [perm])
    expect(ok.allowed).toBe(true)

    // 不在团队列表里 → 拒绝
    req.resource.attributes.teamId = 'team_9'
    const bad = await engine.checkPermission(req, [perm])
    expect(bad.allowed).toBe(false)
  })

  it('user.* 字段回落到 user.attributes（T683 回归）', async () => {
    // 真实缺陷回归：原实现 user.* 只查 user 自身属性，
    // 只存在于 user.attributes 里的字段恒为 undefined。
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'user.department', operator: ConditionOperator.EQUALS, value: 'eng' },
        ],
      },
    })
    const req = mkRequest()
    req.user.attributes.department = 'eng'
    const r = await engine.checkPermission(req, [perm])
    expect(r.allowed).toBe(true)
  })

  it('数值运算符的右值也支持字段引用（T683 回归）', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [
          {
            field: 'resource.priority',
            operator: ConditionOperator.GREATER_THAN_OR_EQUAL,
            value: 'user.minPriority',
          },
        ],
      },
    })
    const req = mkRequest()
    req.user.attributes.minPriority = 10
    const r = await engine.checkPermission(req, [perm])
    expect(r.allowed).toBe(true)
  })

  it('条件的右值可以是字段引用（资源属主 == 当前用户）', async () => {
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [
          { field: 'resource.ownerId', operator: ConditionOperator.EQUALS, value: 'user.userId' },
        ],
      },
    })
    const own = mkRequest()
    own.resource.ownerId = 'user_1'
    const ok = await engine.checkPermission(own, [perm])
    expect(ok.allowed).toBe(true)

    const other = mkRequest()
    other.resource.ownerId = 'user_2'
    const bad = await engine.checkPermission(other, [perm])
    expect(bad.allowed).toBe(false)
  })
})

describe('T683 PermissionEngine 作用域与生效期', () => {
  let engine: PermissionEngine

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    engine = createPermissionEngine({ enableCache: false, enableAudit: false })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('scope.resourceIdPattern 通配符匹配通过', async () => {
    const perm = mkPerm({
      scope: { resourceType: ResourceType.TASK, resourceIdPattern: 'task_*' },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('scope.resourceIdPattern 不匹配时拒绝', async () => {
    const perm = mkPerm({
      scope: { resourceType: ResourceType.TASK, resourceIdPattern: 'doc_*' },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(false)
  })

  it('scope.resourceIdPattern="*" 匹配任意资源 ID', async () => {
    const perm = mkPerm({
      scope: { resourceType: ResourceType.TASK, resourceIdPattern: '*' },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })

  it('scope.tenantId 与用户租户不一致时拒绝', async () => {
    const perm = mkPerm({
      scope: { resourceType: ResourceType.TASK, tenantId: 'tenant_a' },
    })
    const req = mkRequest()
    req.user.tenantId = 'tenant_b'
    const r = await engine.checkPermission(req, [perm])
    expect(r.allowed).toBe(false)

    req.user.tenantId = 'tenant_a'
    const ok = await engine.checkPermission(req, [perm])
    expect(ok.allowed).toBe(true)
  })

  it('scope.attributeFilters 任一不满足即拒绝', async () => {
    const perm = mkPerm({
      scope: {
        resourceType: ResourceType.TASK,
        attributeFilters: [
          { field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'done' },
        ],
      },
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(false)
  })

  it('effectiveFrom 未来 / effectiveUntil 过去时权限不生效', async () => {
    const future = mkPerm({ effectiveFrom: new Date('2026-07-01T00:00:00.000Z') })
    const past = mkPerm({ effectiveUntil: new Date('2026-05-01T00:00:00.000Z') })
    const r1 = await engine.checkPermission(mkRequest(), [future])
    const r2 = await engine.checkPermission(mkRequest(), [past])
    expect(r1.allowed).toBe(false)
    expect(r2.allowed).toBe(false)
  })

  it('生效区间覆盖当前时间时权限有效', async () => {
    const perm = mkPerm({
      effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
      effectiveUntil: new Date('2027-01-01T00:00:00.000Z'),
    })
    const r = await engine.checkPermission(mkRequest(), [perm])
    expect(r.allowed).toBe(true)
  })
})

describe('T683 PermissionEngine 决策源与自定义权限', () => {
  let engine: PermissionEngine

  beforeEach(() => {
    engine = createPermissionEngine({ enableCache: false, enableAudit: false })
  })

  it('user.permissions 命中时 source=direct', async () => {
    const req = mkRequest()
    req.user.permissions = ['perm_base']
    const r = await engine.checkPermission(req, [mkPerm()])
    expect(r.allowed).toBe(true)
    expect(r.source).toBe('direct')
  })

  it('未显式持有但同资源同动作的权限走 inherited 分支', async () => {
    const r = await engine.checkPermission(mkRequest(), [mkPerm()])
    expect(r.allowed).toBe(true)
    expect(r.source).toBe('inherited')
  })

  it('customPermissions 命中时按 direct 放行', async () => {
    const req = mkRequest()
    req.user.customPermissions = ['perm_custom']
    const r = await engine.checkPermission(
      req,
      [mkPerm({ id: 'perm_custom' })]
    )
    expect(r.allowed).toBe(true)
    expect(r.source).toBe('direct')
  })

  it('显式 deny 优先于任何允许路径', async () => {
    const req = mkRequest()
    req.user.permissions = ['perm_base']
    const r = await engine.checkPermission(req, [
      mkPerm(),
      mkPerm({ id: 'perm_deny', isDeny: true, priority: 10 }),
    ])
    expect(r.allowed).toBe(false)
    expect(r.source).toBe('deny')
    expect(r.matchedPermissionId).toBe('perm_deny')
  })

  it('资源类型/动作全不匹配时返回 deny 与 missingPermissions', async () => {
    const r = await engine.checkPermission(mkRequest(), [
      mkPerm({ resourceType: ResourceType.DOCUMENT, action: ActionType.EXPORT }),
    ])
    expect(r.allowed).toBe(false)
    expect(r.source).toBe('deny')
    expect(r.missingPermissions).toEqual(['task:read'])
  })
})

describe('T683 PermissionEngine 缓存与指标', () => {
  it('相同请求第二次命中缓存', async () => {
    const engine = createPermissionEngine({ enableCache: true, enableAudit: false })
    const perm = mkPerm()
    const first = await engine.checkPermission(mkRequest(), [perm])
    const second = await engine.checkPermission(mkRequest(), [perm])
    expect(first.cacheHit).toBeFalsy()
    expect(second.cacheHit).toBe(true)
    expect(engine.getCacheStats().hitRate).toBeGreaterThan(0)
  })

  it('权限集变化不复用旧缓存结果', async () => {
    const engine = createPermissionEngine({ enableCache: true, enableAudit: false })
    const req = mkRequest()
    await engine.checkPermission(req, [mkPerm()])
    // 换成一条会拒绝的权限集（action 不匹配）
    const r = await engine.checkPermission(req, [
      mkPerm({ action: ActionType.DELETE }),
    ])
    expect(r.allowed).toBe(false)
    expect(r.cacheHit).toBeFalsy()
  })

  it('资源属性变化不复用旧缓存结果', async () => {
    const engine = createPermissionEngine({ enableCache: true, enableAudit: false })
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' }],
      },
    })
    const req = mkRequest()
    const first = await engine.checkPermission(req, [perm])
    expect(first.allowed).toBe(true)

    req.resource.attributes.status = 'done'
    const second = await engine.checkPermission(req, [perm])
    expect(second.allowed).toBe(false)
    expect(second.cacheHit).toBeFalsy()
  })

  it('getMetrics 统计 checkCount / conditionEvaluations，resetMetrics 后归零', async () => {
    const engine = createPermissionEngine({ enableCache: false, enableAudit: false })
    const perm = mkPerm({
      conditions: {
        logic: 'AND',
        conditions: [{ field: 'resource.status', operator: ConditionOperator.EQUALS, value: 'active' }],
      },
    })
    await engine.checkPermission(mkRequest(), [perm])
    const m = engine.getMetrics()
    expect(m.checkCount).toBe(1)
    expect(m.conditionEvaluations).toBeGreaterThan(0)

    engine.resetMetrics()
    const after = engine.getMetrics()
    expect(after.checkCount).toBe(0)
    expect(after.conditionEvaluations).toBe(0)
  })

  it('onAudit 回调收到判定日志', async () => {
    const engine = createPermissionEngine({ enableCache: false, enableAudit: true })
    const logs: unknown[] = []
    engine.onAudit(log => logs.push(log))
    await engine.checkPermission(mkRequest(), [mkPerm()])
    expect(logs.length).toBe(1)
    expect(logs[0]).toMatchObject({ userId: 'user_1', allowed: true })
  })
})
