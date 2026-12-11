/**
 * VersionManager 单元测试
 * 覆盖：版本创建、历史分页、diff、回滚、统计、旧版本清理、导出。
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { VersionManager } from '../version-manager';
import type { ConfigItem, StorageAdapter } from '../types';

const ENV = 'development' as const;

function makeStorage(): StorageAdapter {
  const store = new Map<string, ConfigItem>();
  return {
    initialize: async () => {},
    getConfig: async (key, environment) => store.get(`${environment}:${key}`) ?? null,
    setConfig: async (config) => {
      store.set(`${config.environment}:${config.key}`, config);
    },
    deleteConfig: async (key, environment) => {
      store.delete(`${environment}:${key}`);
    },
    getConfigs: async (keys, environment) =>
      keys.map(k => store.get(`${environment}:${k}`)).filter(Boolean) as ConfigItem[],
    getAllConfigs: async (environment) =>
      [...store.values()].filter(c => c.environment === environment),
    queryConfigs: async () => [],
    close: async () => {},
  };
}

function makeConfig(key: string, version: number, value: unknown, id?: string): ConfigItem {
  const now = new Date('2026-01-01T00:00:00Z');
  return {
    id: id ?? `cfg-${key}`,
    key,
    value,
    valueType: 'string',
    environment: ENV,
    group: 'app',
    status: 'active',
    sensitive: false,
    dynamic: true,
    createdAt: now,
    updatedAt: now,
    version,
  } as ConfigItem;
}

describe('VersionManager', () => {
  let vm: VersionManager;

  beforeEach(() => {
    vm = new VersionManager(makeStorage(), 100);
  });

  describe('createVersion', () => {
    it('创建版本并返回版本记录', async () => {
      const v = await vm.createVersion(makeConfig('app.name', 1, 'v1'), 'create', 'alice');
      expect(v.version).toBe(1);
      expect(v.key).toBe('app.name');
      expect(v.value).toBe('v1');
      expect(v.changeAction).toBe('create');
      expect(v.changedBy).toBe('alice');
    });

    it('支持 changeDescription 与 isRollback 选项', async () => {
      const v = await vm.createVersion(makeConfig('app.name', 2, 'v2'), 'update', 'bob', {
        changeDescription: '更新名称',
        isRollback: true,
        rollbackFrom: 1,
      });
      expect(v.changeDescription).toBe('更新名称');
      expect(v.isRollback).toBe(true);
      expect(v.rollbackFrom).toBe(1);
    });

    it('initialize 幂等', async () => {
      await vm.initialize();
      await vm.initialize();
      expect(true).toBe(true);
    });
  });

  describe('getVersionHistory', () => {
    beforeEach(async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a'), 'create', 'u1');
      await vm.createVersion(makeConfig('app.name', 2, 'b'), 'update', 'u1');
      await vm.createVersion(makeConfig('app.name', 3, 'c'), 'update', 'u1');
    });

    it('按版本号倒序返回历史', async () => {
      const history = await vm.getVersionHistory('cfg-app.name');
      expect(history.map(v => v.version)).toEqual([3, 2, 1]);
    });

    it('limit 限制返回条数', async () => {
      const history = await vm.getVersionHistory('cfg-app.name', { limit: 2 });
      expect(history).toHaveLength(2);
      expect(history[0].version).toBe(3);
    });

    it('offset 跳过前 N 条', async () => {
      const history = await vm.getVersionHistory('cfg-app.name', { offset: 1, limit: 2 });
      expect(history.map(v => v.version)).toEqual([2, 1]);
    });

    it('未知 configId 返回空数组', async () => {
      expect(await vm.getVersionHistory('unknown')).toEqual([]);
    });
  });

  describe('getVersion / getLatestVersion', () => {
    it('按版本号获取指定版本', async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a'), 'create', 'u');
      await vm.createVersion(makeConfig('app.name', 2, 'b'), 'update', 'u');
      const v = await vm.getVersion('cfg-app.name', 2);
      expect(v!.value).toBe('b');
    });

    it('不存在的版本返回 null', async () => {
      expect(await vm.getVersion('cfg-x', 99)).toBeNull();
    });

    it('getLatestVersion 返回最大版本号', async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a'), 'create', 'u');
      await vm.createVersion(makeConfig('app.name', 5, 'b'), 'update', 'u');
      const latest = await vm.getLatestVersion('cfg-app.name');
      expect(latest!.version).toBe(5);
    });

    it('无版本时 getLatestVersion 返回 null', async () => {
      expect(await vm.getLatestVersion('nothing')).toBeNull();
    });
  });

  describe('rollback', () => {
    beforeEach(async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'v1'), 'create', 'u1');
      await vm.createVersion(makeConfig('app.name', 2, 'v2'), 'update', 'u1');
    });

    it('回滚生成新的版本记录并携带旧值', async () => {
      const rb = await vm.rollback('cfg-app.name', 1, 'admin');
      expect(rb.version).toBe(3);
      expect(rb.value).toBe('v1');
      expect(rb.changeAction).toBe('rollback');
      expect(rb.isRollback).toBe(true);
      expect(rb.rollbackFrom).toBe(2);
      expect(rb.changeDescription).toContain('Rollback to version 1');
    });

    it('回滚后版本历史包含回滚记录', async () => {
      await vm.rollback('cfg-app.name', 1, 'admin');
      const history = await vm.getVersionHistory('cfg-app.name');
      expect(history[0].changeAction).toBe('rollback');
      expect(history).toHaveLength(3);
    });

    it('回滚到不存在的版本抛错', async () => {
      await expect(vm.rollback('cfg-app.name', 99, 'admin')).rejects.toThrow(/not found/);
    });

    it('回滚到不存在的配置抛错', async () => {
      await expect(vm.rollback('unknown-cfg', 1, 'admin')).rejects.toThrow(/not found/);
    });
  });

  describe('compareVersions', () => {
    beforeEach(async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'v1'), 'create', 'u');
      await vm.createVersion(makeConfig('app.name', 2, 'v2'), 'update', 'u');
    });

    it('值不同时 valueChanged 为 true', async () => {
      const res = await vm.compareVersions('cfg-app.name', 1, 2);
      expect(res.diff.valueChanged).toBe(true);
      expect(res.diff.oldValue).toBe('v1');
      expect(res.diff.newValue).toBe('v2');
    });

    it('值相同时 valueChanged 为 false', async () => {
      await vm.createVersion(makeConfig('app.name', 3, 'v2'), 'update', 'u');
      const res = await vm.compareVersions('cfg-app.name', 2, 3);
      expect(res.diff.valueChanged).toBe(false);
    });

    it('返回两个版本的完整记录', async () => {
      const res = await vm.compareVersions('cfg-app.name', 1, 2);
      expect(res.version1.version).toBe(1);
      expect(res.version2.version).toBe(2);
    });

    it('任一版本缺失时抛错', async () => {
      await expect(vm.compareVersions('cfg-app.name', 1, 99)).rejects.toThrow(
        'One or both versions not found'
      );
    });
  });

  describe('getVersionStats', () => {
    it('统计各类动作数量', async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a'), 'create', 'u');
      await vm.createVersion(makeConfig('app.name', 2, 'b'), 'update', 'u');
      await vm.createVersion(makeConfig('app.name', 3, 'c'), 'delete', 'u');
      await vm.rollback('cfg-app.name', 1, 'admin');
      const stats = await vm.getVersionStats('cfg-app.name');
      expect(stats.totalVersions).toBe(4);
      expect(stats.createCount).toBe(1);
      expect(stats.updateCount).toBe(1);
      expect(stats.deleteCount).toBe(1);
      expect(stats.rollbackCount).toBe(1);
      expect(stats.firstVersion!.version).toBe(1);
      expect(stats.latestVersion!.version).toBe(4);
    });

    it('无版本时返回全 0 / null', async () => {
      const stats = await vm.getVersionStats('unknown');
      expect(stats.totalVersions).toBe(0);
      expect(stats.firstVersion).toBeNull();
      expect(stats.latestVersion).toBeNull();
    });
  });

  describe('旧版本清理', () => {
    it('超过 maxVersions 时删除最旧的版本', async () => {
      const small = new VersionManager(makeStorage(), 2);
      await small.createVersion(makeConfig('k', 1, 'a'), 'create', 'u');
      await small.createVersion(makeConfig('k', 2, 'b'), 'update', 'u');
      await small.createVersion(makeConfig('k', 3, 'c'), 'update', 'u');
      const history = await small.getVersionHistory('cfg-k');
      expect(history.map(v => v.version)).toEqual([3, 2]);
    });
  });

  describe('getBatchVersionHistory', () => {
    it('为每个 configId 返回历史', async () => {
      await vm.createVersion(makeConfig('a', 1, 1), 'create', 'u');
      await vm.createVersion(makeConfig('b', 1, 2), 'create', 'u');
      const map = await vm.getBatchVersionHistory(['cfg-a', 'cfg-b']);
      expect(map.size).toBe(2);
      expect(map.get('cfg-a')).toHaveLength(1);
    });
  });

  describe('exportVersionHistory', () => {
    beforeEach(async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a'), 'create', 'u1', 'cfg-app.name');
      await vm.createVersion(makeConfig('app.name', 2, 'b'), 'update', 'u1', 'cfg-app.name');
    });

    it('json 格式导出可解析', async () => {
      const out = await vm.exportVersionHistory('cfg-app.name', 'json');
      const parsed = JSON.parse(out);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed).toHaveLength(2);
    });

    it('csv 格式导出含表头与行', async () => {
      const out = await vm.exportVersionHistory('cfg-app.name', 'csv');
      const lines = out.split('\n');
      expect(lines[0]).toContain('version,key,action');
      expect(lines.length).toBeGreaterThan(1);
    });
  });

  describe('按 key 跨环境查询', () => {
    it('用配置键名也能查到版本历史', async () => {
      await vm.createVersion(makeConfig('app.name', 1, 'a', 'cfg-dev'), 'create', 'u');
      await vm.createVersion(makeConfig('app.name', 2, 'b', 'cfg-prod'), 'create', 'u');
      const history = await vm.getVersionHistory('app.name');
      expect(history).toHaveLength(2);
    });
  });
});
