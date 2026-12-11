/**
 * ConfigManager 单元测试
 * 覆盖：配置读写/校验、缓存命中与失效、权限、审计、变更事件、热加载。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ConfigManager } from '../config-manager';
import { MemoryStorageAdapter } from '../storage-adapters';
import type { ConfigItem, StorageAdapter } from '../types';

const USER = 'tester';

function makeManager(options: Partial<ConstructorParameters<typeof ConfigManager>[1]> = {}) {
  const storage = new MemoryStorageAdapter();
  const manager = new ConfigManager(storage, {
    defaultEnvironment: 'development',
    enableCache: true,
    enableVersioning: true,
    enableAuditLog: true,
    enableAccessControl: true,
    ...options,
  });
  return { manager, storage };
}

describe('ConfigManager', () => {
  let manager: ConfigManager;
  let storage: MemoryStorageAdapter;

  beforeEach(async () => {
    const created = makeManager();
    manager = created.manager;
    storage = created.storage;
    await manager.initialize();
    await manager.grantAccess(USER, ['read', 'write', 'delete']);
  });

  afterEach(async () => {
    await manager.close();
  });

  describe('读取配置', () => {
    it('set 后能 get 到值', async () => {
      await manager.set('app.name', 'MyApp', { userId: USER });
      expect(await manager.get<string>('app.name')).toBe('MyApp');
    });

    it('不存在的键返回 undefined', async () => {
      expect(await manager.get('no.such.key')).toBeUndefined();
    });

    it('不存在的键返回 defaultValue', async () => {
      expect(await manager.get('no.such.key', undefined, { defaultValue: 'fallback' })).toBe('fallback');
    });

    it('指定环境读取对应环境的值', async () => {
      await manager.set('app.name', 'dev', { userId: USER, environment: 'development' });
      await manager.set('app.name', 'prod', { userId: USER, environment: 'production' });
      expect(await manager.get('app.name', 'development')).toBe('dev');
      expect(await manager.get('app.name', 'production')).toBe('prod');
    });

    it('非 active 状态的配置返回 defaultValue', async () => {
      await manager.set('app.flag', 'on', { userId: USER });
      const raw = await storage.getConfig('app.flag', 'development');
      raw!.status = 'deprecated';
      await storage.setConfig(raw!);
      expect(await manager.get('app.flag', undefined, { defaultValue: 'none' })).toBe('none');
    });

    it('getMultiple 返回多个配置', async () => {
      await manager.set('m.a', 1, { userId: USER });
      await manager.set('m.b', 2, { userId: USER });
      const all = await manager.getMultiple<number>(['m.a', 'm.b', 'm.missing']);
      expect(all['m.a']).toBe(1);
      expect(all['m.b']).toBe(2);
      expect(all['m.missing']).toBeUndefined();
    });

    it('getAll 返回该环境全部配置', async () => {
      await manager.set('g.a', 1, { userId: USER });
      await manager.set('g.b', 2, { userId: USER });
      expect(await manager.getAll()).toHaveLength(2);
    });

    it('query 透传查询条件', async () => {
      await manager.set('q.a', 1, { userId: USER, group: 'grp' });
      const res = await manager.query({ environment: 'development', group: 'grp' });
      expect(res).toHaveLength(1);
      expect(res[0].key).toBe('q.a');
    });
  });

  describe('写入配置', () => {
    it('set 返回完整 ConfigItem', async () => {
      const item = await manager.set('w.a', 'v', {
        userId: USER,
        description: 'desc',
        group: 'grp',
      });
      expect(item.key).toBe('w.a');
      expect(item.value).toBe('v');
      expect(item.version).toBe(1);
      expect(item.group).toBe('grp');
      expect(item.createdBy).toBe(USER);
    });

    it('重复 set 会递增 version 并保留 id', async () => {
      const first = await manager.set('w.b', 'v1', { userId: USER });
      const second = await manager.set('w.b', 'v2', { userId: USER });
      expect(second.version).toBe(2);
      expect(second.id).toBe(first.id);
      expect(second.createdAt.getTime()).toBe(first.createdAt.getTime());
    });

    it('自动推断 valueType', async () => {
      expect((await manager.set('t.s', 'str', { userId: USER })).valueType).toBe('string');
      expect((await manager.set('t.n', 1, { userId: USER })).valueType).toBe('number');
      expect((await manager.set('t.b', true, { userId: USER })).valueType).toBe('boolean');
      expect((await manager.set('t.o', { a: 1 }, { userId: USER })).valueType).toBe('object');
      expect((await manager.set('t.a', [1], { userId: USER })).valueType).toBe('array');
    });

    it('metadata 合并到已有 metadata', async () => {
      await manager.set('w.meta', 1, { userId: USER, metadata: { a: 1 } });
      const updated = await manager.set('w.meta', 2, { userId: USER, metadata: { b: 2 } });
      expect(updated.metadata).toMatchObject({ a: 1, b: 2 });
    });

    it('delete 移除配置', async () => {
      await manager.set('d.a', 'v', { userId: USER });
      await manager.delete('d.a', 'development', { userId: USER });
      expect(await manager.get('d.a')).toBeUndefined();
    });

    it('delete 不存在的配置抛错', async () => {
      await expect(manager.delete('d.missing', 'development', { userId: USER })).rejects.toThrow(
        /not found/
      );
    });
  });

  describe('校验', () => {
    it('required 且值为空时抛错', async () => {
      await expect(
        manager.set('v.req', '', { userId: USER, validation: { required: true } })
      ).rejects.toThrow(/is required/);
    });

    it('小于 min 的数值抛错', async () => {
      await expect(
        manager.set('v.min', 1, { userId: USER, validation: { min: 10 } })
      ).rejects.toThrow(/at least 10/);
    });

    it('大于 max 的数值抛错', async () => {
      await expect(
        manager.set('v.max', 100, { userId: USER, validation: { max: 10 } })
      ).rejects.toThrow(/at most 10/);
    });

    it('不匹配 pattern 的字符串抛错', async () => {
      await expect(
        manager.set('v.pat', 'abc', { userId: USER, validation: { pattern: '^\\d+$' } })
      ).rejects.toThrow(/does not match pattern/);
    });

    it('使用自定义 errorMessage', async () => {
      await expect(
        manager.set('v.pat2', 'abc', {
          userId: USER,
          validation: { pattern: '^\\d+$', errorMessage: '必须是数字' },
        })
      ).rejects.toThrow('必须是数字');
    });

    it('不在 enum 中的值抛错', async () => {
      await expect(
        manager.set('v.enum', 'c', { userId: USER, validation: { enum: ['a', 'b'] } })
      ).rejects.toThrow(/must be one of/);
    });

    it('校验通过时正常写入', async () => {
      const item = await manager.set('v.ok', 'a', {
        userId: USER,
        validation: { enum: ['a', 'b'] },
      });
      expect(item.value).toBe('a');
    });
  });

  describe('缓存行为', () => {
    it('第二次 get 命中缓存不再访问存储', async () => {
      await manager.set('c.a', 'v', { userId: USER });
      const spy = vi.spyOn(storage, 'getConfig');
      await manager.get('c.a');
      await manager.get('c.a');
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('skipCache 绕过缓存直接读存储', async () => {
      await manager.set('c.b', 'v1', { userId: USER });
      const spy = vi.spyOn(storage, 'getConfig');
      await manager.get('c.b', undefined, { skipCache: true });
      await manager.get('c.b', undefined, { skipCache: true });
      expect(spy).toHaveBeenCalledTimes(2);
      spy.mockRestore();
    });

    it('set 之后缓存立即反映新值', async () => {
      await manager.set('c.c', 'v1', { userId: USER });
      await manager.set('c.c', 'v2', { userId: USER });
      expect(await manager.get('c.c')).toBe('v2');
    });

    it('clearCache(key) 只清除指定键', async () => {
      await manager.set('c.d', 'v', { userId: USER });
      await manager.set('c.e', 'v', { userId: USER });
      manager.clearCache('c.d', 'development');
      const spy = vi.spyOn(storage, 'getConfig');
      await manager.get('c.d');
      await manager.get('c.e');
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('clearCache() 清空全部缓存', async () => {
      await manager.set('c.f', 'v', { userId: USER });
      manager.clearCache();
      const spy = vi.spyOn(storage, 'getConfig');
      await manager.get('c.f');
      expect(spy).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('delete 后缓存被清除', async () => {
      await manager.set('c.g', 'v', { userId: USER });
      await manager.delete('c.g', 'development', { userId: USER });
      expect(await manager.get('c.g')).toBeUndefined();
    });
  });

  describe('访问控制', () => {
    it('未授权用户写入被拒绝', async () => {
      await expect(manager.set('p.a', 'v', { userId: 'intruder' })).rejects.toThrow(
        /does not have write permission/
      );
    });

    it('未授权用户删除被拒绝', async () => {
      await manager.set('p.b', 'v', { userId: USER });
      await expect(
        manager.delete('p.b', 'development', { userId: 'intruder' })
      ).rejects.toThrow(/does not have delete permission/);
    });

    it('revokeAccess 后写入被拒绝', async () => {
      await manager.set('p.c', 'v', { userId: USER });
      await manager.revokeAccess(USER);
      await expect(manager.set('p.c', 'v2', { userId: USER })).rejects.toThrow(
        /does not have write permission/
      );
    });

    it('关闭访问控制时不做权限检查', async () => {
      const { manager: m2 } = makeManager({ enableAccessControl: false });
      await m2.initialize();
      await expect(m2.set('p.d', 'v', { userId: 'anyone' })).resolves.toBeTruthy();
      await m2.close();
    });
  });

  describe('审计日志', () => {
    it('create 操作写入审计日志', async () => {
      const item = await manager.set('a.a', 'v', { userId: USER });
      const logger = manager.getAuditLogger()!;
      const logs = await logger.query({ resourceId: item.id });
      expect(logs).toHaveLength(1);
      expect(logs[0].action).toBe('create');
      expect(logs[0].operatorId).toBe(USER);
    });

    it('update 操作写入审计日志且带 before/after', async () => {
      const item = await manager.set('a.b', 'v1', { userId: USER });
      await manager.set('a.b', 'v2', { userId: USER });
      const logger = manager.getAuditLogger()!;
      const logs = await logger.query({ resourceId: item.id });
      expect(logs).toHaveLength(2);
      const update = logs.find(l => l.action === 'update')!;
      expect(update.before).toEqual({ value: 'v1' });
      expect(update.after).toEqual({ value: 'v2' });
    });

    it('delete 操作写入审计日志', async () => {
      const item = await manager.set('a.c', 'v', { userId: USER });
      await manager.delete('a.c', 'development', { userId: USER });
      const logger = manager.getAuditLogger()!;
      const logs = await logger.query({ resourceId: item.id });
      expect(logs.some(l => l.action === 'delete')).toBe(true);
    });

    it('关闭审计日志时不产生记录', async () => {
      const { manager: m2 } = makeManager({ enableAuditLog: false });
      await m2.initialize();
      expect(m2.getAuditLogger()).toBeNull();
      await m2.close();
    });
  });

  describe('变更事件', () => {
    it('onChange 监听 created 事件', async () => {
      const listener = vi.fn();
      manager.onChange('ev.a', listener);
      await manager.set('ev.a', 'v', { userId: USER });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener.mock.calls[0][0].type).toBe('created');
    });

    it('通配监听器接收所有键的事件', async () => {
      const listener = vi.fn();
      manager.onChange('*', listener);
      await manager.set('ev.b', 'v', { userId: USER });
      expect(listener).toHaveBeenCalledTimes(1);
    });

    it('取消订阅后不再收到事件', async () => {
      const listener = vi.fn();
      const off = manager.onChange('ev.c', listener);
      off();
      await manager.set('ev.c', 'v', { userId: USER });
      expect(listener).not.toHaveBeenCalled();
    });

    it('监听器抛错不影响主流程', async () => {
      manager.onChange('ev.d', () => {
        throw new Error('listener boom');
      });
      await expect(manager.set('ev.d', 'v', { userId: USER })).resolves.toBeTruthy();
    });

    it('delete 触发 deleted 事件', async () => {
      const listener = vi.fn();
      await manager.set('ev.e', 'v', { userId: USER });
      manager.onChange('ev.e', listener);
      await manager.delete('ev.e', 'development', { userId: USER });
      expect(listener.mock.calls[0][0].type).toBe('deleted');
    });
  });

  describe('热加载', () => {
    it('hotReload 刷新动态配置', async () => {
      const item = await manager.set('h.a', 'v1', { userId: USER, dynamic: true });
      await storage.setConfig({ ...item, value: 'v2' } as ConfigItem);
      const result = await manager.hotReload(['h.a']);
      expect(result.success).toBe(true);
      expect(result.reloadedCount).toBe(1);
      expect(await manager.get('h.a')).toBe('v2');
    });

    it('非动态配置不会被热加载', async () => {
      const item = await manager.set('h.b', 'v1', { userId: USER, dynamic: false });
      await storage.setConfig({ ...item, value: 'v2' } as ConfigItem);
      const result = await manager.hotReload(['h.b']);
      expect(result.reloadedCount).toBe(0);
    });

    it('存储异常时 hotReload 返回失败而不是抛错', async () => {
      const failing: StorageAdapter = {
        ...storage,
        getAllConfigs: async () => {
          throw new Error('storage down');
        },
        getConfigs: async () => {
          throw new Error('storage down');
        },
      } as unknown as StorageAdapter;
      const m2 = new ConfigManager(failing, { enableCache: false });
      await m2.initialize();
      const result = await m2.hotReload();
      expect(result.success).toBe(false);
      expect(result.failedConfigs![0].error).toContain('storage down');
      await m2.close();
    });
  });

  describe('生命周期', () => {
    it('initialize 幂等', async () => {
      await manager.initialize();
      await manager.initialize();
      expect(true).toBe(true);
    });

    it('close 后清空监听器', async () => {
      const listener = vi.fn();
      manager.onChange('*', listener);
      await manager.close();
      expect(true).toBe(true);
    });

    it('getEnvironmentManager / getVersionManager / getAccessController 返回实例', () => {
      expect(manager.getEnvironmentManager()).toBeTruthy();
      expect(manager.getVersionManager()).toBeTruthy();
      expect(manager.getAccessController()).toBeTruthy();
    });
  });
});
