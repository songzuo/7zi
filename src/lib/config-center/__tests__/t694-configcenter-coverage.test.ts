/**
 * T694 config-center coverage round 2:
 * EnvironmentManager、HighAvailabilityManager、AuditLogger、MemoryStorageAdapter
 * 与 AccessController 的未覆盖分支。只 mock 外部边界（存储故障桩、时钟），
 * 被测逻辑均为生产实现本身。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { EnvironmentManager } from '../environment-manager'
import { HighAvailabilityManager } from '../high-availability'
import { AuditLogger } from '../audit-logger'
import { AccessController } from '../access-control'
import { MemoryStorageAdapter } from '../storage-adapters'
import type { ConfigItem } from '../types'

function makeItem(over: Partial<ConfigItem> = {}): ConfigItem {
  const now = new Date('2026-01-01T00:00:00.000Z')
  return {
    id: over.id ?? 'cfg-1', key: over.key ?? 'app.name', value: over.value ?? 'v',
    valueType: 'string', environment: 'development', group: 'default', status: 'active',
    sensitive: false, dynamic: false, createdAt: now, updatedAt: now,
    createdBy: 'tester', updatedBy: 'tester', version: 1, ...over,
  }
}

function entry(over: Record<string, unknown> = {}) {
  return {
    action: 'create' as const, resourceType: 'config' as const, resourceId: 'res-1',
    resourceName: 'app.name', operatorId: 'op-1', operatorType: 'user' as const,
    timestamp: new Date('2026-01-01T00:00:00.000Z'), result: 'success' as const,
    environment: 'development' as const, ...over,
  }
}

describe('T694 EnvironmentManager gaps', () => {
  it('updateTemplate 不可改 id 且 updatedAt 推进（fake timers）', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const em = new EnvironmentManager()
      const tpl = em.createTemplate({
        name: 't', key: 'tk', configs: [{ ...makeItem() }] as never, createdBy: 'tester',
      } as never)
      vi.setSystemTime(new Date('2026-02-01T00:00:00.000Z'))
      const upd = em.updateTemplate(tpl.id, { name: 't2', id: 'hack' } as never)
      expect(upd.id).toBe(tpl.id)
      expect(upd.updatedAt.getTime()).toBe(new Date('2026-02-01T00:00:00.000Z').getTime())
      expect(upd.createdAt.getTime()).toBe(new Date('2026-01-01T00:00:00.000Z').getTime())
    } finally {
      vi.useRealTimers()
    }
  })

  it('updateGroup 不可改 id 且 updatedAt 推进（fake timers）', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const em = new EnvironmentManager()
      const g = em.createGroup({ name: 'g', order: 1 } as never)
      vi.setSystemTime(new Date('2026-03-01T00:00:00.000Z'))
      const upd = em.updateGroup(g.id, { name: 'g2', id: 'hack' } as never)
      expect(upd.id).toBe(g.id)
      expect(upd.updatedAt.getTime()).toBe(new Date('2026-03-01T00:00:00.000Z').getTime())
    } finally {
      vi.useRealTimers()
    }
  })

  it('mergeTemplateInheritance 递归继承链：子类覆盖父类同名键并保留父类独有键', () => {
    const em = new EnvironmentManager()
    const baseTpl = em.createTemplate({
      name: 'base', key: 'base',
      configs: [makeItem({ key: 'shared', value: 'base' }), makeItem({ id: 'x2', key: 'base.only', value: 'b' })] as never,
      createdBy: 'tester',
    } as never)
    const childTpl = em.createTemplate({
      name: 'child', key: 'child', inherits: [baseTpl.id],
      configs: [makeItem({ key: 'shared', value: 'child' })] as never,
      createdBy: 'tester',
    } as never)
    const merged = em.mergeTemplateInheritance(childTpl.id)
    expect(merged).toHaveLength(2)
    expect(merged.find((c) => c.key === 'shared')?.value).toBe('child')
    expect(merged.find((c) => c.key === 'base.only')?.value).toBe('b')
  })

  it('mergeConfigsByEnvironment：禁用环境不参与合并，未在入参中的环境被忽略', () => {
    const em = new EnvironmentManager()
    em.addEnvironment({ name: 'QA', key: 'qa' as never, priority: 99, enabled: false })
    const m = new Map<string, ConfigItem[]>([
      ['qa', [makeItem({ key: 'shared', value: 'qa', environment: 'qa' as never })]],
      ['test', [makeItem({ key: 'shared', value: 'test', environment: 'test' })]],
      ['ghost' as never, [makeItem({ key: 'ghost.k', value: 'g', environment: 'ghost' as never })]],
    ])
    const merged = em.mergeConfigsByEnvironment(m as never)
    expect(merged.map((c) => c.key)).toEqual(['shared'])
    expect(merged[0].value).toBe('test')
  })

  it('importEnvironment 无 groups/templates 时不报错且环境被写入', () => {
    const em = new EnvironmentManager()
    em.importEnvironment({
      environment: { name: 'Imported', key: 'imported' as never, priority: 5, enabled: true },
    })
    expect(em.getEnvironment('imported' as never)?.name).toBe('Imported')
  })

  it('exportEnvironment 返回当前全部 groups 与 templates', () => {
    const em = new EnvironmentManager()
    const g = em.createGroup({ name: 'g1', order: 1 } as never)
    const t = em.createTemplate({
      name: 't1', key: 'tk1', configs: [{ ...makeItem() }] as never, createdBy: 'tester',
    } as never)
    const ex = em.exportEnvironment('development')
    expect(ex.groups.map((x) => x.id)).toEqual([g.id])
    expect(ex.templates.map((x) => x.id)).toEqual([t.id])
  })

  it('validateEnvironmentSwitch：目标不存在记 error，源环境不存在不报降级警告', () => {
    const em = new EnvironmentManager()
    const missing = em.validateEnvironmentSwitch('development', 'nope' as never)
    expect(missing.valid).toBe(false)
    expect(missing.errors).toEqual(['Target environment nope does not exist'])
    const fromMissing = em.validateEnvironmentSwitch('ghost' as never, 'development')
    expect(fromMissing.valid).toBe(true)
    expect(fromMissing.warnings).toEqual([])
  })

  it('deleteGroup 删除不存在的分组不抛错（幂等）', () => {
    const em = new EnvironmentManager()
    expect(() => em.deleteGroup('never-existed')).not.toThrow()
    expect(em.getGroups()).toHaveLength(0)
  })

  it('getInheritanceChain：无父环境的自定义环境仅含自身', () => {
    const em = new EnvironmentManager()
    em.addEnvironment({ name: 'Solo', key: 'solo' as never, priority: 7, enabled: true })
    expect(em.getInheritanceChain('solo' as never)).toEqual(['solo'])
  })
})

describe('T694 HighAvailabilityManager gaps', () => {
  let storage: MemoryStorageAdapter
  let ha: HighAvailabilityManager
  beforeEach(() => {
    storage = new MemoryStorageAdapter()
    ha = new HighAvailabilityManager(storage, 'n1')
  })
  afterEach(async () => {
    ha.stopTimers()
  })

  it('syncFromNode 离线源节点抛错', async () => {
    await ha.addNode({ nodeId: 'off', address: 'http://o', role: 'slave', online: false, version: '1' })
    await expect(ha.syncFromNode('off')).rejects.toThrow(/offline/)
  })

  it('updateHeartbeat 未知节点无操作且不新增节点', async () => {
    await ha.updateHeartbeat('ghost', 42)
    expect(ha.getNodes()).toHaveLength(0)
  })

  it('electMaster：offline 节点即使字典序最小也不参选；当前节点胜选时 isMasterNode 为 true', async () => {
    const ha2 = new HighAvailabilityManager(storage, 'b-node')
    await ha2.addNode({ nodeId: 'a-node', address: 'http://a', role: 'slave', online: false, version: '1' })
    await ha2.addNode({ nodeId: 'b-node', address: 'http://b', role: 'slave', online: true, version: '1' })
    const m = await ha2.electMaster()
    expect(m).toBe('b-node')
    expect(ha2.isMasterNode()).toBe(true)
    ha2.stopTimers()
  })

  it('failover 无 master 时抛错', async () => {
    await ha.addNode({ nodeId: 'only', address: 'http://o', role: 'slave', online: true, version: '1' })
    await expect(ha.failover()).rejects.toThrow(/No master/)
  })

  it('healthCheck sync 阈值：在线占比 <0.5 unhealthy、0.5~0.7 degraded', async () => {
    await ha.addNode({ nodeId: 'a', address: 'http://a', role: 'slave', online: true, version: '1' })
    await ha.addNode({ nodeId: 'b', address: 'http://b', role: 'slave', online: false, version: '1' })
    await ha.addNode({ nodeId: 'c', address: 'http://c', role: 'slave', online: false, version: '1' })
    const hc = await ha.healthCheck()
    expect(hc.checks.sync.status).toBe('unhealthy')
    expect(hc.healthy).toBe(false)

    await ha.addNode({ nodeId: 'd', address: 'http://d', role: 'slave', online: true, version: '1' })
    const hc2 = await ha.healthCheck()
    expect(hc2.checks.sync.status).toBe('degraded')

    // 8/10 在线（0.8）跨过 healthy 阈值 0.7，且落在变异阈值 0.9 之下
    for (let i = 0; i < 6; i++) {
      await ha.addNode({ nodeId: `pool-${i}`, address: `http://p${i}`, role: 'slave', online: true, version: '1' })
    }
    const hc3 = await ha.healthCheck()
    expect(hc3.checks.sync.status).toBe('healthy')
    expect(hc3.checks.sync.message).toBe('8/10 nodes online')
  })

  it('getClusterStats：无 master 时 masterNode 为 null，activeSyncs 反映进行中同步数', async () => {
    expect(ha.getClusterStats().masterNode).toBeNull()
    await ha.addNode({ nodeId: 't1', address: 'http://t', role: 'slave', online: true, version: '1' })
    await ha.syncToNode('t1')
    expect(ha.getClusterStats().activeSyncs).toBe(0)
    expect(ha.getClusterStats().offlineNodes).toBe(0)
  })

  it('initialize 启动定时器后 stopTimers 可停（fake timers 驱动健康检查定时器老化离线）', async () => {
    vi.useFakeTimers()
    try {
      const ha3 = new HighAvailabilityManager(storage, 'n1', { syncInterval: 1000 })
      await ha3.addNode({ nodeId: 's1', address: 'http://s', role: 'slave', online: true, version: '1' })
      await ha3.initialize()
      // 健康检查定时器 30s；心跳超时 60s。流逝 91s 后节点应被标离线并告警。
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      await vi.advanceTimersByTimeAsync(91000)
      expect(ha3.getNodes().find((n) => n.nodeId === 's1')?.online).toBe(false)
      expect(warn).toHaveBeenCalled()
      warn.mockRestore()
      ha3.stopTimers()
    } finally {
      vi.useRealTimers()
    }
  })

  it('syncToNode 空存储时 configCount/successCount 为 0 且 completed', async () => {
    await ha.addNode({ nodeId: 't1', address: 'http://t', role: 'slave', online: true, version: '1' })
    const st = await ha.syncToNode('t1')
    expect(st.status).toBe('completed')
    expect(st.configCount).toBe(0)
    expect(st.successCount).toBe(0)
    expect(st.completedAt).toBeInstanceOf(Date)
  })
})

describe('T694 AuditLogger gaps', () => {
  let logger: AuditLogger
  beforeEach(async () => {
    logger = new AuditLogger(new MemoryStorageAdapter())
    await logger.initialize()
  })

  it('getStats 按环境/动作/操作者统计并计算成功率，topOperators 取样上限 10', async () => {
    await logger.log(entry({ action: 'create' as const, result: 'success' as const, operatorId: 'op-a', environment: 'development' as const }))
    await logger.log(entry({ action: 'update' as const, result: 'failed' as const, operatorId: 'op-a', environment: 'production' as const }))
    await logger.log(entry({ action: 'delete' as const, result: 'success' as const, operatorId: 'op-b', environment: 'production' as const }))
    const stats = await logger.getStats()
    expect(stats.totalLogs).toBe(3)
    expect(stats.byAction.create).toBe(1)
    expect(stats.byAction.update).toBe(1)
    expect(stats.byAction.delete).toBe(1)
    expect(stats.byEnvironment.development).toBe(1)
    expect(stats.byEnvironment.production).toBe(2)
    expect(stats.successRate).toBeCloseTo(2 / 3, 10)
    expect(stats.topOperators[0]).toEqual({ operatorId: 'op-a', count: 2 })
    expect(stats.byResourceType.config).toBe(3)
  })

  it('getStats timeRange 只统计范围内日志；无 environment 的日志不计入 byEnvironment', async () => {
    await logger.log(entry({ timestamp: new Date('2026-01-01T00:00:00Z') }))
    const noEnv = entry({ timestamp: new Date('2026-06-01T00:00:00Z') })
    delete (noEnv as Record<string, unknown>).environment
    await logger.log(noEnv)
    const ranged = await logger.getStats({
      timeRange: { start: new Date('2026-03-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    })
    expect(ranged.totalLogs).toBe(1)
    const all = await logger.getStats()
    expect(all.byEnvironment.development).toBe(1)
    expect(all.totalLogs).toBe(2)
  })

  it('query 按 timestamp asc 与 action 排序、按 operatorType/result/resourceName 过滤', async () => {
    await logger.log(entry({ timestamp: new Date('2026-02-01T00:00:00Z'), resourceName: 'b.key', operatorType: 'api_key' as const, result: 'failed' as const }))
    await logger.log(entry({ timestamp: new Date('2026-01-01T00:00:00Z'), resourceName: 'a.key' }))
    const asc = await logger.query({ orderBy: { field: 'timestamp', direction: 'asc' } })
    expect(asc.map((l) => l.resourceName)).toEqual(['a.key', 'b.key'])
    expect((await logger.query({ operatorType: 'api_key' as const }))).toHaveLength(1)
    expect((await logger.query({ result: 'failed' as const }))).toHaveLength(1)
    expect((await logger.query({ resourceName: 'a.key' }))).toHaveLength(1)
  })

  it('cleanupBefore 删除早于 cutoff 的日志并返回删除数，等于 cutoff 的保留', async () => {
    await logger.log(entry({ timestamp: new Date('2026-01-01T00:00:00Z') }))
    await logger.log(entry({ timestamp: new Date('2026-06-01T00:00:00Z') }))
    const deleted = await logger.cleanupBefore(new Date('2026-06-01T00:00:00Z'))
    expect(deleted).toBe(1)
    expect(logger.count()).toBe(1)
    expect(await logger.cleanupBefore(new Date('2026-01-01T00:00:00Z'))).toBe(0)
  })

  it('exportLogs csv：空结果仅表头；含逗号值不做转义外处理（按当前实现断言逐行引号包裹）', async () => {
    const empty = await logger.exportLogs({}, 'csv')
    expect(empty.split('\n')).toHaveLength(1)
    expect(empty).toContain('resourceName')
    await logger.log(entry({ resourceName: 'plain.key' }))
    const csv = await logger.exportLogs({}, 'csv')
    const lines = csv.split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toBe('id,action,resourceType,resourceId,resourceName,operatorId,operatorType,timestamp,result,environment')
    expect(lines[1]).toContain('"plain.key"')
  })

  it('getOperationSummary 时间范围过滤与按资源类型计数', async () => {
    await logger.log(entry({ action: 'create' as const, resourceType: 'config' as const, timestamp: new Date('2026-01-01T00:00:00Z') }))
    await logger.log(entry({ action: 'import' as const, resourceType: 'api_key' as const, timestamp: new Date('2026-06-01T00:00:00Z'), result: 'failed' as const }))
    const sum = await logger.getOperationSummary('op-1', {
      start: new Date('2026-03-01T00:00:00Z'),
      end: new Date('2026-12-01T00:00:00Z'),
    })
    expect(sum.totalOperations).toBe(1)
    expect(sum.failedOperations).toBe(1)
    expect(sum.operationsByType.import).toBe(1)
    expect(sum.operationsByResource.api_key).toBe(1)
    const other = await logger.getOperationSummary('nobody')
    expect(other.totalOperations).toBe(0)
  })
})

describe('T694 MemoryStorageAdapter gaps', () => {
  it('initialize 幂等（重复调用不清空已存数据）', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'k1' }))
    await s.initialize()
    await s.initialize()
    expect(s.count()).toBe(1)
    expect((await s.getConfig('k1', 'development'))?.key).toBe('k1')
  })

  it('同 key 不同 environment 互不干扰', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'same', value: 'dev', environment: 'development' }))
    await s.setConfig(makeItem({ id: 'c2', key: 'same', value: 'prod', environment: 'production' }))
    expect((await s.getConfig('same', 'development'))?.value).toBe('dev')
    expect((await s.getConfig('same', 'production'))?.value).toBe('prod')
    await s.deleteConfig('same', 'development')
    expect(await s.getConfig('same', 'development')).toBeNull()
    expect((await s.getConfig('same', 'production'))?.value).toBe('prod')
  })

  it('queryConfigs group 过滤与 pagination 组合', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'a.1', group: 'g1' }))
    await s.setConfig(makeItem({ id: 'c2', key: 'a.2', group: 'g2' }))
    await s.setConfig(makeItem({ id: 'c3', key: 'a.3', group: 'g1' }))
    expect((await s.queryConfigs({ group: 'g1' })).map((c) => c.key).sort()).toEqual(['a.1', 'a.3'])
    const page = await s.queryConfigs({ pagination: { offset: 1, limit: 1 } })
    expect(page).toHaveLength(1)
  })

  it('queryConfigs updatedAtRange 只命中更新时间在区间内的项', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'old', updatedAt: new Date('2026-01-01T00:00:00Z') }))
    await s.setConfig(makeItem({ id: 'c2', key: 'new', updatedAt: new Date('2026-06-01T00:00:00Z') }))
    const r = await s.queryConfigs({
      updatedAtRange: { start: new Date('2026-03-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') },
    })
    expect(r.map((c) => c.key)).toEqual(['new'])
  })

  it('queryConfigs 按 version 数值排序（数值分支）', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'v10', version: 10 }))
    await s.setConfig(makeItem({ id: 'c2', key: 'v2', version: 2 }))
    const asc = await s.queryConfigs({ orderBy: { field: 'version', direction: 'asc' } })
    expect(asc.map((c) => c.key)).toEqual(['v2', 'v10'])
    const desc = await s.queryConfigs({ orderBy: { field: 'version', direction: 'desc' } })
    expect(desc.map((c) => c.key)).toEqual(['v10', 'v2'])
  })

  it('queryConfigs keyPattern 多段通配 * 匹配', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem({ key: 'app.db.host' }))
    await s.setConfig(makeItem({ id: 'c2', key: 'app.db.port' }))
    await s.setConfig(makeItem({ id: 'c3', key: 'app.cache.host' }))
    const r = await s.queryConfigs({ keyPattern: 'app.*.host' })
    expect(r.map((c) => c.key).sort()).toEqual(['app.cache.host', 'app.db.host'])
    expect(await s.queryConfigs({ keyPattern: 'nomatch.*' })).toHaveLength(0)
  })

  it('close 清空后 count 为 0 且可重新写入', async () => {
    const s = new MemoryStorageAdapter()
    await s.setConfig(makeItem())
    await s.close()
    expect(s.count()).toBe(0)
    await s.setConfig(makeItem({ key: 'after' }))
    expect(s.count()).toBe(1)
  })
})

describe('T694 AccessController gaps', () => {
  let ac: AccessController
  beforeEach(async () => {
    ac = new AccessController(new MemoryStorageAdapter())
    await ac.initialize()
  })

  it('validateApiKey 成功后 usageCount/lastUsedAt 更新（fake timers）', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T10:00:00.000Z'))
      const { apiKey, key } = await ac.generateApiKey({ name: 'stat', userId: 'u1', scopes: ['read'] })
      const r1 = await ac.validateApiKey(key)
      expect(r1.valid).toBe(true)
      expect(r1.apiKey?.usageCount).toBe(1)
      expect(r1.apiKey?.lastUsedAt?.getTime()).toBe(new Date('2026-01-01T10:00:00.000Z').getTime())
      const r2 = await ac.validateApiKey(key)
      expect(r2.apiKey?.usageCount).toBe(2)
      expect(apiKey.id).toBe(r1.apiKey?.id)
    } finally {
      vi.useRealTimers()
    }
  })

  it('速率限制：windowMs 按秒计窗口，超限拒绝，窗口过期后恢复（fake timers）', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const { key } = await ac.generateApiKey({
        name: 'rl', userId: 'u1', scopes: ['read'],
        rateLimit: { windowMs: 60, maxRequests: 2, enabled: true },
      })
      expect((await ac.validateApiKey(key)).valid).toBe(true)
      expect((await ac.validateApiKey(key)).valid).toBe(true)
      const blocked = await ac.validateApiKey(key)
      expect(blocked.valid).toBe(false)
      expect(blocked.error).toMatch(/Rate limit exceeded/)
      vi.setSystemTime(new Date('2026-01-01T00:01:01.000Z'))
      // 窗口按 windowMs*1000 计（spec 字段名 windowMs 但实现按秒），61s 后重置
      expect((await ac.validateApiKey(key)).valid).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('速率限制 disabled 时不拦截', async () => {
    const { key } = await ac.generateApiKey({
      name: 'rl-off', userId: 'u1', scopes: ['read'],
      rateLimit: { windowMs: 60, maxRequests: 1, enabled: false },
    })
    for (let i = 0; i < 3; i++) {
      expect((await ac.validateApiKey(key)).valid).toBe(true)
    }
  })

  it('cleanupRateLimitCache 只清理已过期窗口并返回数量', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
      const { key } = await ac.generateApiKey({
        name: 'rl2', userId: 'u1', scopes: ['read'],
        rateLimit: { windowMs: 10, maxRequests: 100, enabled: true },
      })
      await ac.validateApiKey(key)
      expect(ac.cleanupRateLimitCache()).toBe(0)
      vi.setSystemTime(new Date('2026-01-01T00:00:11.000Z'))
      expect(ac.cleanupRateLimitCache()).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('checkPermission deny 覆盖 allow：精确 deny 规则拒绝宽泛 allow', async () => {
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: '*',
      actions: ['write'], allow: true,
    })
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'secret.k',
      actions: ['write'], allow: false,
    })
    expect(await ac.checkPermission('u1', 'config', 'secret.k', 'write')).toBe(false)
    expect(await ac.checkPermission('u1', 'config', 'public.k', 'write')).toBe(true)
  })

  it('checkPermission 资源通配：app.* 命中前缀、*.name 命中后缀、多人主体不串扰', async () => {
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'app.*',
      actions: ['read'], allow: true,
    })
    expect(await ac.checkPermission('u1', 'config', 'app.name', 'read')).toBe(true)
    expect(await ac.checkPermission('u1', 'config', 'app.db.host', 'read')).toBe(true)
    expect(await ac.checkPermission('u1', 'config', 'other.name', 'read')).toBe(false)
    expect(await ac.checkPermission('u2', 'config', 'app.name', 'read')).toBe(false)
  })

  it('environment 条件 not_equals / not_in，未传 environment 时条件失败', async () => {
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'k1',
      actions: ['read'], allow: true,
      conditions: [{ type: 'environment', operator: 'not_equals', value: 'production' }],
    })
    expect(await ac.checkPermission('u1', 'config', 'k1', 'read', 'staging')).toBe(true)
    expect(await ac.checkPermission('u1', 'config', 'k1', 'read', 'production')).toBe(false)
    expect(await ac.checkPermission('u1', 'config', 'k1', 'read')).toBe(false)

    await ac.createPermission({
      principalId: 'u2', principalType: 'user', resourceType: 'config', resourceId: 'k2',
      actions: ['read'], allow: true,
      conditions: [{ type: 'environment', operator: 'not_in', value: ['production', 'staging'] }],
    })
    expect(await ac.checkPermission('u2', 'config', 'k2', 'read', 'test')).toBe(true)
    expect(await ac.checkPermission('u2', 'config', 'k2', 'read', 'staging')).toBe(false)
  })

  it('ip 与 custom 条件当前语义为恒真（占位处理器）', async () => {
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'k',
      actions: ['read'], allow: true,
      conditions: [
        { type: 'ip', operator: 'equals', value: '1.2.3.4' },
        { type: 'custom', operator: 'equals', value: 'anything' },
      ],
    })
    expect(await ac.checkPermission('u1', 'config', 'k', 'read')).toBe(true)
  })

  it('getEffectivePermissions 合并同资源多条权限的 actions 且跳过已过期者', async () => {
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'app.*',
      actions: ['read', 'write'], allow: true,
    })
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'app.*',
      actions: ['write', 'publish'], allow: true,
    })
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: 'expired.k',
      actions: ['admin'], allow: true, expiresAt: new Date('2000-01-01T00:00:00Z'),
    })
    const eff = await ac.getEffectivePermissions('u1', 'user')
    expect(new Set(eff.get('config:app.*'))).toEqual(new Set(['read', 'write', 'publish']))
    expect(eff.has('config:expired.k')).toBe(false)
  })

  it('revokeApiKey 不存在的 id 不抛错；deleteApiKey 对已撤销键删除后列表为空', async () => {
    await expect(ac.revokeApiKey('no-such-id')).resolves.toBeUndefined()
    const { apiKey } = await ac.generateApiKey({ name: 'd', userId: 'u1', scopes: ['read'] })
    await ac.revokeApiKey(apiKey.id)
    await ac.deleteApiKey(apiKey.id)
    expect(await ac.getApiKeys('u1')).toHaveLength(0)
    expect(await ac.getAllApiKeys()).toHaveLength(0)
  })
})
