/**
 * T559 新增覆盖（config-center）
 *
 * 覆盖此前零/弱覆盖面：ConfigCache TTL/LRU/统计、VersionManager 历史/回滚/清理上限、
 * AuditLogger 查询/统计/清理/导出、EnvironmentManager 继承链/模板继承/环境守卫、
 * AccessController 过期与条件拒绝、MemoryStorageAdapter 查询模式、ConfigManager 边界校验。
 *
 * 外部边界仅时间（vi fake timers）；被测实现全部真实引用。
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ConfigCache } from '../config-cache'
import { VersionManager } from '../version-manager'
import { AuditLogger } from '../audit-logger'
import { EnvironmentManager } from '../environment-manager'
import { AccessController } from '../access-control'
import { MemoryStorageAdapter } from '../storage-adapters'
import { ConfigManager } from '../config-manager'
import type { ConfigItem } from '../types'

function makeItem(overrides: Partial<ConfigItem> = {}): ConfigItem {
  const now = new Date('2024-01-01T00:00:00.000Z')
  return {
    id: 'cfg-1',
    key: 'app.name',
    value: 'v',
    valueType: 'string',
    environment: 'development',
    group: 'default',
    status: 'active',
    sensitive: false,
    dynamic: false,
    createdAt: now,
    updatedAt: now,
    createdBy: 'tester',
    updatedBy: 'tester',
    version: 1,
    ...overrides,
  }
}

describe('T559 ConfigCache', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('TTL 过期后 get 返回 undefined（fake timers）', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'))
    const cache = new ConfigCache(10, { cleanupInterval: 3_600_000 })
    cache.set('k', 'v', 'development', 1)
    expect(cache.get('k', 'development')?.value).toBe('v')

    vi.advanceTimersByTime(11_000)
    expect(cache.get('k', 'development')).toBeUndefined()
    cache.destroy()
  })

  it('LRU：maxSize=2 时最久未访问的项被淘汰（fake timers 保证时间序）', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'))
    const cache = new ConfigCache(300, { maxSize: 2, cleanupInterval: 3_600_000 })
    cache.set('a', 1, 'development', 1)
    vi.advanceTimersByTime(1)
    cache.set('b', 2, 'development', 1)
    vi.advanceTimersByTime(1)
    cache.get('a', 'development') // a 变为最近访问
    vi.advanceTimersByTime(1)
    cache.set('c', 3, 'development', 1) // 触发淘汰 b

    expect(cache.get('b', 'development')).toBeUndefined()
    expect(cache.get('a', 'development')?.value).toBe(1)
    expect(cache.get('c', 'development')?.value).toBe(3)
    expect(cache.size()).toBe(2)
    cache.destroy()
  })

  it('getStats 命中/未命中计数与 hitRate，resetStats 清零', () => {
    const cache = new ConfigCache(300)
    cache.set('k', 'v', 'development', 1)
    cache.get('k', 'development')
    cache.get('missing', 'development')
    const stats = cache.getStats()
    expect(stats.hits).toBe(1)
    expect(stats.misses).toBe(1)
    expect(stats.hitRate).toBe(0.5)
    expect(stats.size).toBe(1)

    cache.resetStats()
    expect(cache.getStats().hits).toBe(0)
    cache.destroy()
  })

  it('clearByEnvironment 只清目标环境', () => {
    const cache = new ConfigCache(300)
    cache.set('k1', 1, 'development', 1)
    cache.set('k2', 2, 'production', 1)
    const cleared = cache.clearByEnvironment('development')
    expect(cleared).toBe(1)
    expect(cache.get('k1', 'development')).toBeUndefined()
    expect(cache.get('k2', 'production')?.value).toBe(2)
    cache.destroy()
  })

  it('refresh 延长 TTL 后过期点后移（fake timers）', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2024-01-01T00:00:00.000Z'))
    const cache = new ConfigCache(10, { cleanupInterval: 3_600_000 })
    cache.set('k', 'v', 'development', 1)
    vi.advanceTimersByTime(8_000)
    expect(cache.refresh('k', 'development')).toBe(true)
    vi.advanceTimersByTime(5_000) // 距刷新 5s < TTL 10s，未过期
    expect(cache.get('k', 'development')?.value).toBe('v')
    vi.advanceTimersByTime(6_000) // 距刷新 11s > TTL，已过期
    expect(cache.get('k', 'development')).toBeUndefined()
    cache.destroy()
  })

  it('setMultiple/getMultiple 批量存取', () => {
    const cache = new ConfigCache(300)
    cache.setMultiple([
      { key: 'a', value: 1, environment: 'development', version: 1 },
      { key: 'b', value: 2, environment: 'development', version: 3 },
    ])
    const got = cache.getMultiple(['a', 'b', 'nope'], 'development')
    expect(got.get('a')?.value).toBe(1)
    expect(got.get('b')?.version).toBe(3)
    expect(got.has('nope')).toBe(false)
    cache.destroy()
  })
})

describe('T559 VersionManager', () => {
  let storage: MemoryStorageAdapter

  beforeEach(() => {
    storage = new MemoryStorageAdapter()
  })

  it('getVersionHistory 按版本号倒序并支持 limit/offset', async () => {
    const vm = new VersionManager(storage, 100)
    for (let v = 1; v <= 4; v++) {
      await vm.createVersion(makeItem({ version: v, value: `v${v}` }), 'update', 'tester')
    }
    const all = await vm.getVersionHistory('cfg-1')
    expect(all.map(x => x.version)).toEqual([4, 3, 2, 1])

    const page = await vm.getVersionHistory('cfg-1', { limit: 2, offset: 1 })
    expect(page.map(x => x.version)).toEqual([3, 2])
  })

  it('超过 maxVersions 时最旧版本被清理（边界）', async () => {
    const vm = new VersionManager(storage, 3)
    for (let v = 1; v <= 5; v++) {
      await vm.createVersion(makeItem({ version: v, value: `v${v}` }), 'update', 'tester')
    }
    const history = await vm.getVersionHistory('cfg-1')
    expect(history.map(x => x.version)).toEqual([5, 4, 3])
  })

  it('rollback 生成新版本且值等于目标版本值', async () => {
    const vm = new VersionManager(storage, 100)
    await vm.createVersion(makeItem({ version: 1, value: 'first' }), 'create', 'tester')
    await vm.createVersion(makeItem({ version: 2, value: 'second' }), 'update', 'tester')

    const rolled = await vm.rollback('cfg-1', 1, 'tester')
    expect(rolled.value).toBe('first')
    expect(rolled.changeAction).toBe('rollback')
    expect(rolled.isRollback).toBe(true)
    expect(rolled.version).toBe(3)
  })

  it('compareVersions 找不到版本时抛错（异常）', async () => {
    const vm = new VersionManager(storage, 100)
    await vm.createVersion(makeItem({ version: 1 }), 'create', 'tester')
    await expect(vm.compareVersions('cfg-1', 1, 99)).rejects.toThrow(/not found/)
  })

  it('getVersionStats 无版本时全零（边界）', async () => {
    const vm = new VersionManager(storage, 100)
    const stats = await vm.getVersionStats('no-such-config')
    expect(stats.totalVersions).toBe(0)
    expect(stats.latestVersion).toBeNull()
    expect(stats.rollbackCount).toBe(0)
  })
})

describe('T559 AuditLogger', () => {
  let logger: AuditLogger

  function entry(over: Record<string, unknown> = {}) {
    return {
      action: 'create' as const,
      resourceType: 'config' as const,
      resourceId: 'res-1',
      resourceName: 'app.name',
      operatorId: 'op-1',
      operatorType: 'user' as const,
      timestamp: new Date('2024-01-01T00:00:00.000Z'),
      result: 'success' as const,
      environment: 'development' as const,
      ...over,
    }
  }

  beforeEach(async () => {
    logger = new AuditLogger(new MemoryStorageAdapter())
    await logger.initialize()
  })

  it('query 多条件过滤 + 分页', async () => {
    await logger.log(entry())
    await logger.log(entry({ action: 'delete', result: 'failed', operatorId: 'op-2' }))
    await logger.log(entry({ action: 'update', resourceId: 'res-2' }))

    const failed = await logger.query({ result: 'failed' })
    expect(failed).toHaveLength(1)
    expect(failed[0].action).toBe('delete')

    const page = await logger.query({ pagination: { offset: 1, limit: 1 } })
    expect(page).toHaveLength(1)
  })

  it('getStats 统计成功率与按动作分布', async () => {
    await logger.log(entry())
    await logger.log(entry({ result: 'failed' }))
    const stats = await logger.getStats()
    expect(stats.totalLogs).toBe(2)
    expect(stats.successRate).toBe(0.5)
    expect(stats.byAction.create).toBe(2)
    expect(stats.topOperators[0].operatorId).toBe('op-1')
  })

  it('cleanupBefore 删除 cutoff 之前的日志', async () => {
    await logger.log(entry({ timestamp: new Date('2024-01-01T00:00:00.000Z') }))
    await logger.log(entry({ timestamp: new Date('2024-06-01T00:00:00.000Z') }))
    const removed = await logger.cleanupBefore(new Date('2024-03-01T00:00:00.000Z'))
    expect(removed).toBe(1)
    expect(logger.count()).toBe(1)
  })

  it('exportLogs csv 含表头与数据行', async () => {
    await logger.log(entry())
    const csv = await logger.exportLogs({}, 'csv')
    const lines = csv.split('\n')
    expect(lines[0]).toContain('id,action,resourceType')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('create')
  })

  it('search 大小写不敏感匹配 resourceName', async () => {
    await logger.log(entry({ resourceName: 'App.Name' }))
    await logger.log(entry({ resourceName: 'other.key' }))
    const hits = await logger.search('app.name')
    expect(hits).toHaveLength(1)
  })
})

describe('T559 EnvironmentManager', () => {
  it('getInheritanceChain 返回完整继承链', () => {
    const em = new EnvironmentManager()
    expect(em.getInheritanceChain('production')).toEqual(['production', 'staging', 'development'])
    expect(em.getInheritanceChain('development')).toEqual(['development'])
  })

  it('addEnvironment 重复 key 抛错（异常）', () => {
    const em = new EnvironmentManager()
    expect(() =>
      em.addEnvironment({ name: 'Dup', key: 'development', priority: 9, enabled: true })
    ).toThrow(/already exists/)
  })

  it('deleteEnvironment 拒绝删除默认环境（异常）', () => {
    const em = new EnvironmentManager()
    expect(() => em.deleteEnvironment('staging')).toThrow(/Cannot delete default/)
  })

  it('validateEnvironmentSwitch 目标环境禁用时报错', () => {
    const em = new EnvironmentManager()
    em.updateEnvironment('test', { enabled: false })
    const res = em.validateEnvironmentSwitch('development', 'test')
    expect(res.valid).toBe(false)
    expect(res.errors.join(' ')).toMatch(/disabled/)
  })

  it('mergeTemplateInheritance 子模板覆盖父模板同名配置', () => {
    const em = new EnvironmentManager()
    const parentCfg: any = {
      key: 'shared', value: 'parent', valueType: 'string', environment: 'development',
      group: 'default', status: 'active', sensitive: false, dynamic: false,
    }
    const parent = em.createTemplate({
      name: 'parent', configs: [parentCfg], createdBy: 'tester',
    } as any)
    const child = em.createTemplate({
      name: 'child',
      inherits: [parent.id],
      configs: [{ ...parentCfg, value: 'child' }, { ...parentCfg, key: 'extra', value: 'x' }],
      createdBy: 'tester',
    } as any)
    const merged = em.mergeTemplateInheritance(child.id)
    expect(merged.find(c => c.key === 'shared')?.value).toBe('child')
    expect(merged.find(c => c.key === 'extra')?.value).toBe('x')
  })
})

describe('T559 AccessController 条件与过期', () => {
  let ac: AccessController

  beforeEach(async () => {
    ac = new AccessController(new MemoryStorageAdapter())
    await ac.initialize()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('已过期权限被拒绝（fake timers）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2024-06-01T00:00:00.000Z'))
    await ac.createPermission({
      principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: '*',
      actions: ['read'], allow: true, expiresAt: new Date('2024-01-01T00:00:00.000Z'),
    })
    expect(await ac.checkPermission('u1', 'config', 'app.name', 'read', 'development')).toBe(false)
  })

  it('environment 条件不匹配时拒绝、匹配时放行', async () => {
    await ac.createPermission({
      principalId: 'u2', principalType: 'user', resourceType: 'config', resourceId: '*',
      actions: ['write'], allow: true,
      conditions: [{ type: 'environment', operator: 'equals', value: 'production' }],
    })
    expect(await ac.checkPermission('u2', 'config', 'app.name', 'write', 'development')).toBe(false)
    expect(await ac.checkPermission('u2', 'config', 'app.name', 'write', 'production')).toBe(true)
  })

  it('time range 条件按当前小时判定（fake timers）', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(new Date('2024-01-01T10:00:00'))
    await ac.createPermission({
      principalId: 'u3', principalType: 'user', resourceType: 'config', resourceId: '*',
      actions: ['read'], allow: true,
      conditions: [{ type: 'time', operator: 'range', value: { start: 9, end: 17 } }],
    })
    await ac.createPermission({
      principalId: 'u4', principalType: 'user', resourceType: 'config', resourceId: '*',
      actions: ['read'], allow: true,
      conditions: [{ type: 'time', operator: 'range', value: { start: 18, end: 23 } }],
    })
    expect(await ac.checkPermission('u3', 'config', 'app.name', 'read')).toBe(true)
    expect(await ac.checkPermission('u4', 'config', 'app.name', 'read')).toBe(false)
  })
})

describe('T559 MemoryStorageAdapter 查询与 ConfigManager 边界', () => {
  it('queryConfigs keyPattern 通配与分页', async () => {
    const storage = new MemoryStorageAdapter()
    await storage.initialize()
    await storage.setConfig(makeItem({ id: '1', key: 'app.name' }))
    await storage.setConfig(makeItem({ id: '2', key: 'app.port', valueType: 'number', value: 8080 }))
    await storage.setConfig(makeItem({ id: '3', key: 'db.host' }))

    const appKeys = await storage.queryConfigs({ keyPattern: 'app.*' })
    expect(appKeys.map(c => c.key).sort()).toEqual(['app.name', 'app.port'])

    const page = await storage.queryConfigs({ pagination: { offset: 1, limit: 1 } })
    expect(page).toHaveLength(1)
    expect(storage.count('development')).toBe(3)
    expect(storage.count('production')).toBe(0)
  })

  it('校验边界：值恰等于 min/max 时通过', async () => {
    const storage = new MemoryStorageAdapter()
    const manager = new ConfigManager(storage, {
      enableCache: false, enableAccessControl: false, enableAuditLog: false, enableVersioning: false,
    })
    await manager.initialize()
    await expect(
      manager.set('n.min', 10, { userId: 'u', validation: { min: 10, max: 10 } })
    ).resolves.toBeTruthy()
    await manager.close()
  })

  it('非 active 配置在 skipCache/无缓存下返回 defaultValue（边界，状态过滤的正确路径）', async () => {
    const storage = new MemoryStorageAdapter()
    const manager = new ConfigManager(storage, {
      enableCache: false, enableAccessControl: false, enableAuditLog: false, enableVersioning: false,
    })
    await manager.initialize()
    await manager.set('flag', 'on', { userId: 'u' })
    const raw = await storage.getConfig('flag', 'development')
    await storage.setConfig({ ...raw!, status: 'deprecated' })

    expect(await manager.get('flag', undefined, { defaultValue: 'none' })).toBe('none')
    await manager.close()
  })

  it('getMultiple 排除非 active 配置（无缓存）', async () => {
    const storage = new MemoryStorageAdapter()
    const manager = new ConfigManager(storage, {
      enableCache: false, enableAccessControl: false, enableAuditLog: false, enableVersioning: false,
    })
    await manager.initialize()
    await manager.set('m.on', 1, { userId: 'u' })
    await manager.set('m.off', 2, { userId: 'u' })
    const raw = await storage.getConfig('m.off', 'development')
    await storage.setConfig({ ...raw!, status: 'archived' })

    const all = await manager.getMultiple<number>(['m.on', 'm.off'])
    expect(all['m.on']).toBe(1)
    expect(all['m.off']).toBeUndefined()
    await manager.close()
  })
})
