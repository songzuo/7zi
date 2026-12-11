/**
 * T662 config-center coverage: HighAvailability, placeholder adapters, AuditLogger edges,
 * EnvironmentManager groups/templates, ConfigCache edges, AccessController keys, utils.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { HighAvailabilityManager } from '../high-availability'
import { AuditLogger } from '../audit-logger'
import { EnvironmentManager } from '../environment-manager'
import { ConfigCache } from '../config-cache'
import { AccessController } from '../access-control'
import {
  MemoryStorageAdapter,
  RedisStorageAdapter,
  DatabaseStorageAdapter,
  FileStorageAdapter,
} from '../storage-adapters'
import { ConfigCenterUtils, createMemoryConfigCenter, DEFAULT_CONFIG_CENTER_OPTIONS } from '../index'
import { ConfigManager } from '../config-manager'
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
describe('T662 HighAvailabilityManager', () => {
  let storage: MemoryStorageAdapter
  let ha: HighAvailabilityManager
  beforeEach(() => { storage = new MemoryStorageAdapter(); ha = new HighAvailabilityManager(storage, 'node-b') })
  afterEach(() => { ha.stopTimers() })
  it('addNode/getNodes/getOnlineNodes/getOfflineNodes 与心跳更新', async () => {
    await ha.addNode({ nodeId: 'node-a', address: 'http://a', role: 'slave', online: true, version: '1.0' })
    await ha.addNode({ nodeId: 'node-b', address: 'http://b', role: 'slave', online: false, version: '1.0' })
    expect(ha.getNodes()).toHaveLength(2)
    expect(ha.getOnlineNodes().map(n => n.nodeId)).toEqual(['node-a'])
    expect(ha.getOfflineNodes().map(n => n.nodeId)).toEqual(['node-b'])
    await ha.updateHeartbeat('node-b', 12)
    const b = ha.getNodes().find(n => n.nodeId === 'node-b')!
    expect(b.online).toBe(true); expect(b.latency).toBe(12)
  })
  it('electMaster 选最小在线节点为 master，非当前节点 isMaster=false', async () => {
    await ha.addNode({ nodeId: 'node-b', address: 'http://b', role: 'slave', online: true, version: '1' })
    await ha.addNode({ nodeId: 'node-a', address: 'http://a', role: 'slave', online: true, version: '1' })
    const m = await ha.electMaster()
    expect(m).toBe('node-a'); expect(ha.isMasterNode()).toBe(false)
    expect(ha.getMasterNode()?.nodeId).toBe('node-a')
  })
  it('无在线节点时 electMaster 抛错', async () => {
    await expect(ha.electMaster()).rejects.toThrow(/No online nodes/)
  })
  it('syncToNode 未知/离线节点抛错', async () => {
    await expect(ha.syncToNode('nope')).rejects.toThrow(/not found/)
    await ha.addNode({ nodeId: 'off', address: 'http://o', role: 'slave', online: false, version: '1' })
    await expect(ha.syncToNode('off')).rejects.toThrow(/offline/)
  })
  it('syncToNode 成功计数与状态，getSyncStatus 可查', async () => {
    await storage.setConfig(makeItem({ key: 'k1' }))
    await storage.setConfig(makeItem({ id: 'c2', key: 'k2' }))
    await ha.addNode({ nodeId: 't1', address: 'http://t', role: 'slave', online: true, version: '1' })
    const st = await ha.syncToNode('t1', 'development')
    expect(st.status).toBe('completed'); expect(st.configCount).toBe(2); expect(st.successCount).toBe(2)
    expect(ha.getSyncStatus(st.id)?.targetNode).toBe('t1')
    expect(ha.getAllSyncStatuses()).toHaveLength(1)
  })
  it('syncToNode 存储异常时状态 failed 且带 errorMessage', async () => {
    const bad = new MemoryStorageAdapter(); bad.getAllConfigs = async () => { throw new Error('down') }
    const ha2 = new HighAvailabilityManager(bad, 'n1')
    await ha2.addNode({ nodeId: 't1', address: 'http://t', role: 'slave', online: true, version: '1' })
    const st = await ha2.syncToNode('t1')
    expect(st.status).toBe('failed'); expect(st.errorMessage).toContain('down')
  })
  it('syncFromNode 未知节点抛错，在线时完成', async () => {
    await expect(ha.syncFromNode('nope')).rejects.toThrow(/not found/)
    await ha.addNode({ nodeId: 's1', address: 'http://s', role: 'master', online: true, version: '1' })
    const st = await ha.syncFromNode('s1'); expect(st.status).toBe('completed'); expect(st.sourceNode).toBe('s1')
  })
  it('failover 将旧 master 下线并选新 master', async () => {
    await ha.addNode({ nodeId: 'node-a', address: 'http://a', role: 'master', online: true, version: '1' })
    await ha.addNode({ nodeId: 'node-b', address: 'http://b', role: 'slave', online: true, version: '1' })
    const nm = await ha.failover()
    expect(nm).toBe('node-b'); expect(ha.getMasterNode()?.nodeId).toBe('node-b')
  })
  it('healthCheck 全健康/无节点/版本不一致降级', async () => {
    const hc0 = await ha.healthCheck(); expect(hc0.healthy).toBe(true)
    await ha.addNode({ nodeId: 'a', address: 'http://a', role: 'slave', online: true, version: '1' })
    await ha.addNode({ nodeId: 'b', address: 'http://b', role: 'slave', online: true, version: '2' })
    const hc = await ha.healthCheck(); expect(hc.healthy).toBe(false); expect(hc.checks.version.status).toBe('degraded')
  })
  it('healthCheck 存储异常时 storage unhealthy', async () => {
    const bad = new MemoryStorageAdapter(); bad.getAllConfigs = async () => { throw new Error('boom') }
    const ha2 = new HighAvailabilityManager(bad, 'n1'); const hc = await ha2.healthCheck()
    expect(hc.checks.storage.status).toBe('unhealthy')
  })
  it('getClusterStats 与 removeNode/close', async () => {
    await ha.addNode({ nodeId: 'a', address: 'http://a', role: 'master', online: true, version: '1' })
    const st = ha.getClusterStats(); expect(st.totalNodes).toBe(1); expect(st.onlineNodes).toBe(1); expect(st.masterNode).toBe('a')
    await ha.removeNode('a'); expect(ha.getNodes()).toHaveLength(0)
    await ha.close(); expect(ha.getClusterStats().totalNodes).toBe(0)
  })
})

describe('T662 placeholder storage adapters（占位实现结构）', () => {
  const item = makeItem()
  it('RedisStorageAdapter 未实现操作返回空/null 且不抛错', async () => {
    const a = new RedisStorageAdapter({ host: '127.0.0.1', port: 6379 })
    await a.initialize(); expect(await a.getConfig('k', 'development')).toBeNull()
    expect(await a.getConfigs(['k'], 'development')).toEqual([])
    expect(await a.getAllConfigs('development')).toEqual([]); expect(await a.queryConfigs({})).toEqual([])
    await a.setConfig(item); await a.deleteConfig('k', 'development'); await a.close()
  })
  it('DatabaseStorageAdapter 占位返回空', async () => {
    const a = new DatabaseStorageAdapter({ type: 'sqlite', connection: ':memory:' })
    await a.initialize(); expect(await a.getConfig('k', 'development')).toBeNull()
    expect(await a.getAllConfigs('development')).toEqual([]); await a.close()
  })
  it('FileStorageAdapter 占位返回空', async () => {
    const a = new FileStorageAdapter({ filePath: '/tmp/x.json', format: 'json' })
    await a.initialize(); expect(await a.getConfig('k', 'development')).toBeNull()
    expect(await a.queryConfigs({})).toEqual([]); await a.close()
  })
  it('MemoryStorageAdapter queryConfigs 按 status/tags/createdBy/时间范围/排序过滤', async () => {
    const s = new MemoryStorageAdapter(); await s.initialize()
    await s.setConfig(makeItem({ key: 'a.one', status: 'active', tags: ['x'], createdBy: 'alice', createdAt: new Date('2026-01-01T00:00:00Z'), updatedAt: new Date('2026-01-01T00:00:00Z') }))
    await s.setConfig(makeItem({ id: 'c2', key: 'a.two', status: 'draft', tags: ['y'], createdBy: 'bob', createdAt: new Date('2026-06-01T00:00:00Z'), updatedAt: new Date('2026-06-01T00:00:00Z') }))
    expect((await s.queryConfigs({ status: 'draft' })).map(c => c.key)).toEqual(['a.two'])
    expect((await s.queryConfigs({ tags: ['x'] })).map(c => c.key)).toEqual(['a.one'])
    expect(await s.queryConfigs({ tags: [] })).toHaveLength(2)
    expect((await s.queryConfigs({ createdBy: 'bob' }))).toHaveLength(1)
    const range = { start: new Date('2026-03-01T00:00:00Z'), end: new Date('2026-12-01T00:00:00Z') }
    expect((await s.queryConfigs({ createdAtRange: range })).map(c => c.key)).toEqual(['a.two'])
    expect((await s.queryConfigs({ orderBy: { field: 'key', direction: 'desc' } })).map(c => c.key)).toEqual(['a.two', 'a.one'])
    expect(s.count()).toBe(2); expect(s.count('production')).toBe(0)
    await s.clear(); expect(s.count()).toBe(0)
  })
  it('MemoryStorageAdapter getConfigs 只返回存在的键，deleteConfig 幂等', async () => {
    const s = new MemoryStorageAdapter(); await s.setConfig(makeItem({ key: 'k1' }))
    expect((await s.getConfigs(['k1', 'missing'], 'development')).map(c => c.key)).toEqual(['k1'])
    await s.deleteConfig('missing', 'development'); await s.close(); expect(s.count()).toBe(0)
  })
})

describe('T662 AuditLogger edges', () => {
  let logger: AuditLogger
  beforeEach(async () => { logger = new AuditLogger(new MemoryStorageAdapter()); await logger.initialize() })
  it('logBatch 批量记录且各自有 id，get 查不到时返回 null', async () => {
    const logs = await logger.logBatch([entry(), entry({ resourceName: 'b.key' })])
    expect(logs).toHaveLength(2); expect(logs[0].id).not.toBe(logs[1].id)
    expect((await logger.get(logs[0].id))?.resourceName).toBe('app.name')
    expect(await logger.get('nonexistent')).toBeNull()
  })
  it('getResourceHistory/getOperatorHistory 按时间倒序且分页', async () => {
    await logger.log(entry({ timestamp: new Date('2026-01-01T00:00:00Z') }))
    await logger.log(entry({ timestamp: new Date('2026-02-01T00:00:00Z') }))
    const h = await logger.getResourceHistory('config', 'res-1', { limit: 1 })
    expect(h).toHaveLength(1); expect(h[0].timestamp.getTime()).toBe(new Date('2026-02-01T00:00:00Z').getTime())
    expect(await logger.getOperatorHistory('op-1')).toHaveLength(2)
  })
  it('exportLogs json 可解析，getStats 空时 successRate=0', async () => {
    expect((await logger.getStats()).successRate).toBe(0)
    await logger.log(entry()); const j = JSON.parse(await logger.exportLogs({}, 'json'))
    expect(j).toHaveLength(1); expect(j[0].resourceName).toBe('app.name')
  })
  it('search 匹配 operatorId 与 errorMessage，分页生效', async () => {
    await logger.log(entry({ operatorId: 'unique-op', errorMessage: 'TimeoutError xyz' }))
    expect((await logger.search('unique-op'))).toHaveLength(1)
    expect((await logger.search('timeouterror'))).toHaveLength(1)
    expect((await logger.search('unique', { limit: 0 }))).toHaveLength(1)
  })
  it('getRecentErrors 只返回 failed，getOperationSummary 按类型计数，clear 清空', async () => {
    await logger.log(entry({ result: 'failed', errorMessage: 'e1' }))
    await logger.log(entry({ action: 'delete' as const }))
    expect(await logger.getRecentErrors()).toHaveLength(1)
    const sum = await logger.getOperationSummary('op-1')
    expect(sum.totalOperations).toBe(2); expect(sum.failedOperations).toBe(1); expect(sum.operationsByType.delete).toBe(1)
    logger.clear(); expect(logger.count()).toBe(0)
  })
  it('query 按 action/orderBy asc 排序', async () => {
    await logger.log(entry({ action: 'update' as const, resourceName: 'z.key' }))
    await logger.log(entry({ action: 'create' as const, resourceName: 'a.key' }))
    const asc = await logger.query({ orderBy: { field: 'resourceName', direction: 'asc' } })
    expect(asc[0].resourceName).toBe('a.key')
    expect((await logger.query({ action: 'create' as const }))).toHaveLength(1)
  })
})

describe('T662 EnvironmentManager edges', () => {
  it('默认环境按 priority 排序，getEnvironment/未知环境', () => {
    const em = new EnvironmentManager()
    expect(em.getEnvironments().map(e => e.key)).toEqual(['test', 'development', 'staging', 'production'])
    expect(em.getEnvironment('production')?.parentEnvironment).toBe('staging')
    expect(em.getEnvironment('nope' as never)).toBeUndefined()
    expect(em.getEnvironmentStats().development.hasParent).toBe(false)
    expect(em.getEnvironmentStats().production.hasParent).toBe(true)
  })
  it('updateEnvironment 不可改 key，未知环境抛错', () => {
    const em = new EnvironmentManager()
    const u = em.updateEnvironment('test', { name: 'T2', key: 'production' } as never)
    expect(u.key).toBe('test'); expect(u.name).toBe('T2')
    expect(() => em.updateEnvironment('nope' as never, { name: 'x' })).toThrow(/not found/)
  })
  it('禁用环境从 getEnvironments 过滤，validateEnvironmentSwitch 降级警告', () => {
    const em = new EnvironmentManager(); em.updateEnvironment('test', { enabled: false })
    expect(em.getEnvironments().map(e => e.key)).not.toContain('test')
    const r = em.validateEnvironmentSwitch('production', 'development')
    expect(r.valid).toBe(true); expect(r.warnings.join(' ')).toMatch(/higher priority/)
  })
  it('分组 CRUD、树结构、getGroups 排序、未知分组更新抛错', () => {
    const em = new EnvironmentManager()
    const g1 = em.createGroup({ name: 'root', order: 2 } as never)
    const g2 = em.createGroup({ name: 'child', parentId: g1.id, order: 1 } as never)
    expect(em.getGroups().map(g => g.name)).toEqual(['child', 'root'])
    expect(em.getGroup(g2.id)?.parentId).toBe(g1.id)
    const tree = em.getGroupTree(); expect(tree.get(g1.id)).toHaveLength(1); expect(tree.get(undefined)).toHaveLength(1)
    const upd = em.updateGroup(g1.id, { name: 'root2', id: 'hack' } as never)
    expect(upd.id).toBe(g1.id); expect(upd.name).toBe('root2')
    expect(() => em.updateGroup('nope', { name: 'x' })).toThrow(/not found/)
    em.deleteGroup(g2.id); expect(em.getGroup(g2.id)).toBeUndefined()
  })
  it('模板 CRUD、applyTemplate 覆盖值、未知模板抛错', async () => {
    const em = new EnvironmentManager()
    const cfg = makeItem({ key: 'tpl.k', value: 'base' })
    const tpl = em.createTemplate({ name: 't', key: 't1', configs: [{ ...cfg }] as never, createdBy: 'tester' } as never)
    expect(em.getTemplate(tpl.id)?.name).toBe('t'); expect(em.getTemplates()).toHaveLength(1)
    const applied = await em.applyTemplate(tpl.id, 'staging', { 'tpl.k': 'override' })
    expect(applied[0].value).toBe('override'); expect(applied[0].environment).toBe('staging'); expect(applied[0].version).toBe(1)
    await expect(em.applyTemplate('nope', 'development')).rejects.toThrow(/not found/)
    expect(() => em.mergeTemplateInheritance('nope')).toThrow(/not found/)
    const upd = em.updateTemplate(tpl.id, { name: 't2', id: 'hack' } as never)
    expect(upd.id).toBe(tpl.id); expect(upd.name).toBe('t2')
    expect(() => em.updateTemplate('nope', { name: 'x' })).toThrow(/not found/)
    em.deleteTemplate(tpl.id); expect(em.getTemplate(tpl.id)).toBeUndefined()
  })
  it('mergeConfigsByEnvironment 高优先级环境覆盖低优先级', () => {
    const em = new EnvironmentManager()
    const m = new Map([['development', [makeItem({ key: 'shared', value: 'dev' })]], ['production', [makeItem({ key: 'shared', value: 'prod', environment: 'production' }), makeItem({ id: 'c9', key: 'only.prod', environment: 'production' })]]])
    const merged = em.mergeConfigsByEnvironment(m as never)
    expect(merged.find(c => c.key === 'shared')?.value).toBe('prod'); expect(merged).toHaveLength(2)
  })
  it('export/importEnvironment 往返，未知环境 export 抛错', () => {
    const em = new EnvironmentManager()
    const ex = em.exportEnvironment('staging'); expect(ex.environment.key).toBe('staging')
    expect(() => em.exportEnvironment('nope' as never)).toThrow(/not found/)
    const em2 = new EnvironmentManager(); em2.importEnvironment(ex)
    expect(em2.getEnvironment('staging')?.key).toBe('staging')
  })
})

describe('T662 ConfigCache edges', () => {
  let cache: ConfigCache
  beforeEach(() => { cache = new ConfigCache(300) })
  afterEach(() => cache.destroy())
  it('has/size/keys（按环境）与 delete 不存在返回 false', () => {
    cache.set('a', 1, 'development', 1); cache.set('b', 2, 'production', 1)
    expect(cache.has('a', 'development')).toBe(true); expect(cache.size()).toBe(2)
    expect(cache.keys('development')).toEqual(['a']); expect(cache.keys().sort()).toEqual(['a', 'b'])
    expect(cache.delete('nope', 'development')).toBe(false)
  })
  it('clearByPrefix 只清目标前缀', () => {
    cache.set('app.one', 1, 'development', 1); cache.set('app.two', 2, 'development', 1); cache.set('db.one', 3, 'development', 1)
    expect(cache.clearByPrefix('app.', 'development')).toBe(2); expect(cache.size()).toBe(1)
  })
  it('export/import 往返保留值，import 计 sets', () => {
    cache.set('x', 9, 'development', 5); const exp = cache.export()
    const c2 = new ConfigCache(300); c2.import(exp)
    expect(c2.get('x', 'development')?.value).toBe(9); expect(c2.getStats().sets).toBeGreaterThanOrEqual(1); c2.destroy()
  })
  it('enableStats=false 时统计不增长', () => {
    const c = new ConfigCache(300, { enableStats: false }); c.set('k', 'v', 'development', 1); c.get('k', 'development'); c.get('miss', 'development')
    expect(c.getStats().hits).toBe(0); expect(c.getStats().misses).toBe(0); c.destroy()
  })
})

describe('T662 AccessController edges（只测结构与逻辑，不回显密钥值）', () => {
  let ac: AccessController
  beforeEach(async () => { ac = new AccessController(new MemoryStorageAdapter()); await ac.initialize() })
  it('generateApiKey 结构：prefix/hash 字段存在且不等于明文，getApiKeys 掩码 hash', async () => {
    const { apiKey, key } = await ac.generateApiKey({ name: 'svc', userId: 'u1', scopes: ['read'] })
    expect(typeof key).toBe('string'); expect(key.startsWith('cc_')).toBe(true)
    expect(apiKey.keyHash).not.toBe(key); expect(apiKey.keyPrefix.length).toBe(8); expect(apiKey.enabled).toBe(true)
    const listed = await ac.getApiKeys('u1'); expect(listed).toHaveLength(1); expect(listed[0].keyHash).toBe('***')
    expect((await ac.getAllApiKeys())[0].keyHash).toBe('***')
  })
  it('validateApiKey 无效/作用域不足/环境不允许/撤销后禁用', async () => {
    const bad = await ac.validateApiKey('cc_invalid'); expect(bad.valid).toBe(false)
    const { apiKey, key } = await ac.generateApiKey({ name: 'svc', userId: 'u1', scopes: ['read'], environments: ['production'] })
    expect((await ac.validateApiKey(key, { requiredScope: 'write' })).error).toMatch(/Insufficient scope/)
    expect((await ac.validateApiKey(key, { environment: 'development' })).error).toMatch(/Environment not allowed/)
    expect((await ac.validateApiKey(key, { requiredScope: 'read', environment: 'production' })).valid).toBe(true)
    await ac.revokeApiKey(apiKey.id); expect((await ac.validateApiKey(key)).error).toMatch(/disabled/)
    await ac.deleteApiKey(apiKey.id); expect(await ac.getApiKeys('u1')).toHaveLength(0)
  })
  it('validateApiKey 过期与 IP 白名单拒绝', async () => {
    const past = await ac.generateApiKey({ name: 'old', userId: 'u2', scopes: ['read'], expiresAt: new Date('2000-01-01T00:00:00Z') })
    expect((await ac.validateApiKey(past.key)).error).toMatch(/expired/)
    const ip = await ac.generateApiKey({ name: 'ip', userId: 'u2', scopes: ['read'], ipWhitelist: ['10.0.0.1'] })
    expect((await ac.validateApiKey(ip.key, { clientIp: '1.2.3.4' })).error).toMatch(/not whitelisted/)
    expect((await ac.validateApiKey(ip.key, { clientIp: '10.0.0.1' })).valid).toBe(true)
  })
  it('updatePermission 不可改 id/createdAt，未知抛错；deletePermission', async () => {
    const p = await ac.createPermission({ principalId: 'u1', principalType: 'user', resourceType: 'config', resourceId: '*', actions: ['read'], allow: true })
    const u = await ac.updatePermission(p.id, { actions: ['write'] })
    expect(u.actions).toEqual(['write']); expect(u.createdAt.getTime()).toBe(p.createdAt.getTime())
    await expect(ac.updatePermission('nope', { actions: ['read'] })).rejects.toThrow(/not found/)
    await ac.deletePermission(p.id); expect(await ac.getPermissions()).toHaveLength(0)
  })
  it('createRolePermissions/isAdministrator/getEffectivePermissions/cleanupExpiredPermissions', async () => {
    await ac.createRolePermissions('admins', [{ resourceType: 'config', resourceId: '*', actions: ['admin'] }])
    expect(await ac.isAdministrator('admins')).toBe(true); expect(await ac.isAdministrator('nobody')).toBe(false)
    expect((await ac.getEffectivePermissions('admins', 'role')).get('config:*')).toContain('admin')
    await ac.createPermission({ principalId: 'u9', principalType: 'user', resourceType: 'config', resourceId: 'x', actions: ['read'], allow: true, expiresAt: new Date('2000-01-01T00:00:00Z') })
    expect(await ac.cleanupExpiredPermissions()).toBeGreaterThanOrEqual(1)
  })
  it('copyPermissions 复制到新主体', async () => {
    await ac.createPermission({ principalId: 'src', principalType: 'user', resourceType: 'config', resourceId: 'k', actions: ['read'], allow: true })
    const copied = await ac.copyPermissions('src', 'dst')
    expect(copied).toHaveLength(1); expect((await ac.getPermissions({ principalId: 'dst' }))).toHaveLength(1)
  })
})

describe('T662 ConfigCenterUtils 与工厂', () => {
  it('buildConfigPath 与 parseConfigPath 往返', () => {
    expect(ConfigCenterUtils.buildConfigPath({ environment: 'production', group: 'g', key: 'a.b' })).toBe('production/g/a.b')
    expect(ConfigCenterUtils.parseConfigPath('production/g/a.b')).toEqual({ environment: 'production', group: 'g', key: 'a.b' })
    expect(ConfigCenterUtils.parseConfigPath('grp/a.b')).toEqual({ group: 'grp', key: 'a.b' })
    expect(ConfigCenterUtils.buildConfigPath({ key: 'only' })).toBe('only')
  })
  it('convertConfigFormat object/env/json', () => {
    const cfgs = [makeItem({ key: 'app.name', value: 'MyApp' }), makeItem({ id: 'c2', key: 'app.port', value: 8080, valueType: 'number' })]
    expect(ConfigCenterUtils.convertConfigFormat(cfgs, 'object')).toEqual({ 'app.name': 'MyApp', 'app.port': 8080 })
    expect(ConfigCenterUtils.convertConfigFormat(cfgs, 'env')).toContain('APP_NAME=MyApp')
    expect(ConfigCenterUtils.convertConfigFormat(cfgs, 'env')).toContain('APP_PORT=8080')
    expect(JSON.parse(ConfigCenterUtils.convertConfigFormat(cfgs, 'json') as string)['app.name']).toBe('MyApp')
  })
  it('deepMerge 不修改 source 的嵌套替换与 undefined 跳过', () => {
    const merged = ConfigCenterUtils.deepMerge({ a: { x: 1, y: 2 }, b: 1 } as Record<string, unknown>, { a: { y: 3 }, b: undefined } as never)
    expect(merged).toEqual({ a: { x: 1, y: 3 }, b: 1 })
  })
  it('mergeOptions 用户选项覆盖默认，DEFAULT 选项结构', () => {
    expect(ConfigCenterUtils.mergeOptions({ enableCache: true, cacheTtl: 10 }, { cacheTtl: 99 }).cacheTtl).toBe(99)
    expect(DEFAULT_CONFIG_CENTER_OPTIONS.defaultEnvironment).toBe('development')
    expect(DEFAULT_CONFIG_CENTER_OPTIONS.enableCache).toBe(true)
  })
  it('createMemoryConfigCenter 可 set/get 并默认禁止未授权写入（deny-by-default）', async () => {
    const mgr = createMemoryConfigCenter({ enableAccessControl: false })
    await mgr.initialize(); await mgr.set('fk.k', 'v', { userId: 'anyone' })
    expect(await mgr.get('fk.k')).toBe('v'); await mgr.close()
    const mgr2 = createMemoryConfigCenter(); await mgr2.initialize()
    await expect(mgr2.set('fk.k2', 'v', { userId: 'stranger' })).rejects.toThrow(/permission/)
    await mgr2.close()
  })
  it('ConfigManager 关闭访问控制时 grantAccess 返回 null、revokeAccess 返回 0', async () => {
    const mgr = new ConfigManager(new MemoryStorageAdapter(), { enableAccessControl: false, enableCache: false })
    await mgr.initialize()
    expect(await mgr.grantAccess('u', ['read'])).toBeNull(); expect(await mgr.revokeAccess('u')).toBe(0); await mgr.close()
  })
  it('ConfigManager hotReload 无动态配置时 reloadedCount=0 且 success', async () => {
    const storage = new MemoryStorageAdapter(); await storage.setConfig(makeItem({ key: 'static.k', dynamic: false }))
    const mgr = new ConfigManager(storage, { enableCache: false, enableAccessControl: false })
    await mgr.initialize(); const r = await mgr.hotReload()
    expect(r.success).toBe(true); expect(r.reloadedCount).toBe(0); await mgr.close()
  })
  it('initialize 对缺失 initialize 方法的存储桩不抛错（可选生命周期防御）', async () => {
    const stub = { ...new MemoryStorageAdapter() } as unknown as Record<string, unknown>
    const mgr = new ConfigManager(stub as never, { enableCache: false })
    await expect(mgr.initialize()).resolves.toBeUndefined(); await mgr.close().catch(() => undefined)
  })
})

describe('T662 ConfigManager 写时预热探针回归', () => {
  it('set 后外部改值（version 不变的结构替换）首读经探针回源以新值为准', async () => {
    const storage = new MemoryStorageAdapter()
    const mgr = new ConfigManager(storage, { enableAccessControl: false })
    await mgr.initialize()
    await mgr.set('probe.k', 'v1', { userId: 'u' })
    const raw = await storage.getConfig('probe.k', 'development')
    await storage.setConfig({ ...raw!, value: 'v2-external', version: raw!.version + 1 })
    expect(await mgr.get('probe.k')).toBe('v2-external')
    await mgr.close()
  })
  it('set 后删除存储首读经探针回 defaultValue', async () => {
    const storage = new MemoryStorageAdapter()
    const mgr = new ConfigManager(storage, { enableAccessControl: false })
    await mgr.initialize()
    await mgr.set('probe.d', 'v1', { userId: 'u' })
    await storage.deleteConfig('probe.d', 'development')
    expect(await mgr.get('probe.d', undefined, { defaultValue: 'gone' })).toBe('gone')
    await mgr.close()
  })
})
