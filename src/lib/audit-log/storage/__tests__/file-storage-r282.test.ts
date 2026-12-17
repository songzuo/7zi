/**
 * R282-B —— 审计日志「文件存储」直测用例
 * @module lib/audit-log/storage/__tests__/file-storage-r282.test
 *
 * 背景：file-storage.ts 长期只被 file-storage-factory.test.ts（mock 掉整个 fs）
 * 间接覆盖，行覆盖率仅 ~54%，是审计日志模块最大的直测缺口之一。
 *
 * 本文件特点：
 * 1. **不 mock fs**——用 fs.mkdtemp 建真实临时目录作为 basePath，afterEach 清理；
 * 2. **不 mock 被测逻辑**——只 mock `cleanup()` 唯一的外来依赖
 *    （`../config.js` 的 getConfigManager），因为 retentionDays 来自全局配置，
 *    不 mock 就无法稳定构造「过期 / 未过期」样本；
 * 3. **先实测再断言**——所有期望值均由探针脚本实测得出（含若干反直觉的真实行为，
 *    见文件内 `已知行为` 注释块），不是凭源码想象写的。
 *
 * 注意：本文件只做「行为锁定」，不修改任何生产代码。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import { existsSync } from 'fs';
import os from 'os';
import path from 'path';
import zlib from 'zlib';
import { promisify } from 'util';

const gunzip = promisify(zlib.gunzip);

// ---------------------------------------------------------------------------
// cleanup() 依赖 ../config.js 的 getConfigManager()（动态 import）。
// 用 vi.mock 只替换这一个入口，其余走真实实现，避免污染其它模块。
// vi.hoisted 保证 mock 工厂执行时该变量已初始化。
// ---------------------------------------------------------------------------
const configState = vi.hoisted(() => ({ retentionDays: 90 }));

vi.mock('../../config.js', async () => {
  const actual = await vi.importActual<typeof import('../../config.js')>(
    '../../config.js'
  );
  return {
    ...actual,
    getConfigManager: () => ({
      getConfig: () => ({
        ...actual.DEFAULT_AUDIT_CONFIG,
        retention: {
          ...actual.DEFAULT_AUDIT_CONFIG.retention,
          retentionDays: configState.retentionDays,
        },
      }),
    }),
  };
});

const { FileAuditStorage } = await import('../file-storage.js');
type FileAuditStorageType = InstanceType<typeof FileAuditStorage>;

import type { AuditEvent } from '../../types.js';

// ---------------------------------------------------------------------------
// 事件工厂
// ---------------------------------------------------------------------------
let eventCounter = 0;

function makeEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  eventCounter += 1;
  return {
    id: `evt-${eventCounter}`,
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    level: 'info',
    category: 'data',
    action: 'update',
    status: 'success',
    severity: 'low',
    message: 'test event',
    details: { note: 'keep me' },
    changes: [{ field: 'title', oldValue: 'a', newValue: 'b' }],
    metadata: { meta: 'value' },
    ...overrides,
  };
}

const DAY = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// 套件
// ---------------------------------------------------------------------------
describe('FileAuditStorage（R282-B 直测）', () => {
  let tmpDir: string;
  let storage: FileAuditStorageType;

  beforeEach(() => {
    eventCounter = 0;
    configState.retentionDays = 90;
  });

  afterEach(async () => {
    if (storage) {
      await storage.close().catch(() => undefined);
    }
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  /** 建一个临时目录 + 一个 storage 实例（默认关闭压缩，避免 .jsonl/.jsonl.gz 双份干扰断言） */
  async function makeStorage(
    options: { compressionEnabled?: boolean } = {}
  ): Promise<FileAuditStorageType> {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r282-b-audit-'));
    storage = new FileAuditStorage({
      basePath: tmpDir,
      compressionEnabled: options.compressionEnabled ?? false,
    });
    return storage;
  }

  /** 读取 basePath 下的日志文件名（不含 archive 子目录） */
  async function logFileNames(dir: string): Promise<string[]> {
    const entries = await fs.readdir(dir);
    return entries.filter((f) => f.endsWith('.jsonl') || f.endsWith('.jsonl.gz'));
  }

  // =======================================================================
  // 1. 构造 / 目录
  // =======================================================================
  describe('构造与目录', () => {
    it('构造时会创建 basePath 目录', async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r282-b-audit-'));
      const nested = path.join(tmpDir, 'nested', 'audit');
      storage = new FileAuditStorage({ basePath: nested });
      expect(existsSync(nested)).toBe(true);
    });

    it('空目录下 query 返回空结果，totalPages 为 0', async () => {
      await makeStorage();
      const result = await storage.query({ filter: {} });

      expect(result.data).toEqual([]);
      expect(result.total).toBe(0);
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(50);
      expect(result.totalPages).toBe(0);
      expect(typeof result.duration).toBe('number');
    });

    it('空目录下 getStats 返回零值', async () => {
      await makeStorage();
      const stats = await storage.getStats();

      expect(stats.totalEvents).toBe(0);
      expect(stats.storageSize).toBe(0);
      expect(stats.byCategory).toEqual({});
      expect(stats.byLevel).toEqual({});
      expect(stats.earliestEvent).toBeUndefined();
      expect(stats.latestEvent).toBeUndefined();
    });
  });

  // =======================================================================
  // 2. write / writeBatch / 缓冲
  // =======================================================================
  describe('写入与缓冲', () => {
    it('write 的事件在 close() 之前不可见，close() 之后可读回', async () => {
      await makeStorage();
      const event = makeEvent({ id: 'w1' });
      await storage.write(event);

      // 真实行为：写入先进内存缓冲，未落盘
      expect(await logFileNames(tmpDir)).toEqual([]);
      expect((await storage.query({ filter: {} })).total).toBe(0);

      await storage.close();

      expect((await logFileNames(tmpDir)).length).toBe(1);
      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('w1');
    });

    it('writeBatch 一次写入多条，全部可读回', async () => {
      await makeStorage();
      const events = [
        makeEvent({ id: 'b1' }),
        makeEvent({ id: 'b2' }),
        makeEvent({ id: 'b3' }),
      ];
      await storage.writeBatch(events);
      await storage.close();

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(3);
      expect(result.data.map((e) => e.id).sort()).toEqual(['b1', 'b2', 'b3']);
    });

    it('缓冲区未达阈值时 close() 会把缓冲刷盘', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'flush-1' }));
      expect(await logFileNames(tmpDir)).toEqual([]); // 未落盘

      await storage.close();

      const files = await logFileNames(tmpDir);
      expect(files.length).toBe(1);
      const content = await fs.readFile(path.join(tmpDir, files[0]), 'utf8');
      expect(content.trim().split('\n').length).toBe(1);
      expect(content).toContain('flush-1');
    });

    it('写入达到 100 条阈值时自动落盘（无需 close）', async () => {
      await makeStorage();
      const events = Array.from({ length: 100 }, (_, i) =>
        makeEvent({ id: `t${i}` })
      );
      await storage.writeBatch(events);

      // 实测：达到 maxBufferSize(100) 即触发 flushBuffer
      expect((await logFileNames(tmpDir)).length).toBe(1);
      expect((await storage.query({ filter: {} })).total).toBe(100);
    });

    it('逐条 write 累计到 100 条时同样自动落盘', async () => {
      await makeStorage();
      for (let i = 0; i < 100; i += 1) {
        await storage.write(makeEvent({ id: `w${i}` }));
      }

      // 实测：write() 单条路径同样在缓冲达到阈值时落盘
      expect((await logFileNames(tmpDir)).length).toBe(1);
      expect((await storage.query({ filter: {} })).total).toBe(100);
    });

    it('close() 幂等：多次调用不报错且数据不丢失', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'idem-1' }));

      await storage.close();
      await storage.close();
      await storage.close();

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('idem-1');
    });
  });

  // =======================================================================
  // 3. getById
  // =======================================================================
  describe('getById', () => {
    it('能读回刚写入的事件', async () => {
      await makeStorage();
      await storage.write(
        makeEvent({
          id: 'gid-1',
          message: 'hello',
          user: { userId: 'u1', username: 'alice' },
        })
      );
      await storage.close();

      const found = await storage.getById('gid-1');
      expect(found).not.toBeNull();
      expect(found?.id).toBe('gid-1');
      expect(found?.message).toBe('hello');
      expect(found?.user?.username).toBe('alice');
    });

    it('不存在的 id 返回 null', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'gid-2' }));
      await storage.close();

      expect(await storage.getById('does-not-exist')).toBeNull();
    });
  });

  // =======================================================================
  // 4. query 过滤
  // =======================================================================
  describe('query 过滤', () => {
    async function seed(): Promise<void> {
      await makeStorage();
      await storage.writeBatch([
        makeEvent({
          id: 'f-a',
          level: 'error',
          category: 'security',
          action: 'login',
          status: 'failure',
          severity: 'high',
          timestamp: new Date('2026-01-03T00:00:00.000Z'),
          message: 'alpha bravo',
          user: { userId: 'u1', username: 'alice' },
          resource: { type: 'user' },
        }),
        makeEvent({
          id: 'f-b',
          level: 'info',
          category: 'data',
          action: 'read',
          status: 'success',
          severity: 'low',
          timestamp: new Date('2026-01-02T00:00:00.000Z'),
          message: 'bravo charlie',
          user: { userId: 'u2', username: 'bob' },
        }),
        makeEvent({
          id: 'f-c',
          level: 'warn',
          category: 'admin',
          action: 'export',
          status: 'partial',
          severity: 'medium',
          timestamp: new Date('2026-01-01T00:00:00.000Z'),
          message: 'delta',
          user: { userId: 'u1', username: 'alice' },
        }),
      ]);
      await storage.close();
    }

    it('按 level 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { levels: ['error'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-a');
    });

    it('按 category 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { categories: ['admin'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-c');
    });

    it('按 action 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { actions: ['export'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-c');
    });

    it('按 status 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { statuses: ['partial'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-c');
    });

    it('按 severity 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { severities: ['high'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-a');
    });

    it('按 userIds 过滤（多个用户 ID 命中两条）', async () => {
      await seed();
      const result = await storage.query({ filter: { userIds: ['u1'] } });
      expect(result.total).toBe(2);
      expect(result.data.map((e) => e.id).sort()).toEqual(['f-a', 'f-c']);
    });

    it('按 resourceTypes 过滤', async () => {
      await seed();
      const result = await storage.query({ filter: { resourceTypes: ['user'] } });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('f-a');
    });

    it('全文搜索大小写不敏感，命中 message / username / details', async () => {
      await seed();
      const result = await storage.query({ filter: { searchQuery: 'BRAVO' } });
      expect(result.total).toBe(2);
      expect(result.data.map((e) => e.id).sort()).toEqual(['f-a', 'f-b']);

      const byUser = await storage.query({ filter: { searchQuery: 'alice' } });
      expect(byUser.total).toBe(2);
    });

    it('按 timeRange 过滤（事件级时间戳裁剪）', async () => {
      await seed();
      const result = await storage.query({
        filter: {
          timeRange: {
            start: new Date('2026-01-02T00:00:00.000Z'),
            end: new Date('2026-01-03T23:00:00.000Z'),
          },
        },
      });
      expect(result.total).toBe(2);
      expect(result.data.map((e) => e.id).sort()).toEqual(['f-a', 'f-b']);
    });

    it('时间范围之外的事件被排除', async () => {
      await seed();
      const result = await storage.query({
        filter: {
          timeRange: {
            start: new Date('2027-01-01T00:00:00.000Z'),
            end: new Date('2027-12-31T00:00:00.000Z'),
          },
        },
      });
      expect(result.total).toBe(0);
    });

    it('多个过滤条件是「与」关系', async () => {
      await seed();
      const result = await storage.query({
        filter: { levels: ['error'], categories: ['data'] },
      });
      expect(result.total).toBe(0);
    });
  });

  // =======================================================================
  // 5. query 排序
  // =======================================================================
  describe('query 排序', () => {
    beforeEach(async () => {
      await makeStorage();
      await storage.writeBatch([
        makeEvent({
          id: 's-a',
          level: 'error',
          severity: 'high',
          category: 'security',
          timestamp: new Date('2026-01-03T00:00:00.000Z'),
        }),
        makeEvent({
          id: 's-b',
          level: 'info',
          severity: 'low',
          category: 'data',
          timestamp: new Date('2026-01-01T00:00:00.000Z'),
        }),
        makeEvent({
          id: 's-c',
          level: 'warn',
          severity: 'medium',
          category: 'admin',
          timestamp: new Date('2026-01-02T00:00:00.000Z'),
        }),
      ]);
      await storage.close();
    });

    it('不传 sort 时按 timestamp 倒序（新的在前）', async () => {
      const result = await storage.query({ filter: {} });
      expect(result.data.map((e) => e.id)).toEqual(['s-a', 's-c', 's-b']);
    });

    it('按 timestamp 升序', async () => {
      const result = await storage.query({
        filter: {},
        sort: { field: 'timestamp', order: 'asc' },
      });
      expect(result.data.map((e) => e.id)).toEqual(['s-b', 's-c', 's-a']);
    });

    it('按 level 升序（debug<info<warn<error<critical）', async () => {
      const result = await storage.query({
        filter: {},
        sort: { field: 'level', order: 'asc' },
      });
      expect(result.data.map((e) => e.id)).toEqual(['s-b', 's-c', 's-a']);
    });

    it('按 level 降序', async () => {
      const result = await storage.query({
        filter: {},
        sort: { field: 'level', order: 'desc' },
      });
      expect(result.data.map((e) => e.id)).toEqual(['s-a', 's-c', 's-b']);
    });

    it('按 severity 升序', async () => {
      const result = await storage.query({
        filter: {},
        sort: { field: 'severity', order: 'asc' },
      });
      expect(result.data.map((e) => e.id)).toEqual(['s-b', 's-c', 's-a']);
    });

    it('按 category 升序（字典序 admin<data<security）', async () => {
      const result = await storage.query({
        filter: {},
        sort: { field: 'category', order: 'asc' },
      });
      expect(result.data.map((e) => e.id)).toEqual(['s-c', 's-b', 's-a']);
    });
  });

  // =======================================================================
  // 6. query 分页
  // =======================================================================
  describe('query 分页', () => {
    beforeEach(async () => {
      await makeStorage();
      await storage.writeBatch(
        Array.from({ length: 5 }, (_, i) =>
          makeEvent({
            id: `p${i}`,
            timestamp: new Date(`2026-01-0${i + 1}T00:00:00.000Z`),
          })
        )
      );
      await storage.close();
    });

    it('默认分页为 page=1 / pageSize=50', async () => {
      const result = await storage.query({ filter: {} });
      expect(result.page).toBe(1);
      expect(result.pageSize).toBe(50);
      expect(result.totalPages).toBe(1);
      expect(result.data.length).toBe(5);
    });

    it('page / pageSize 切片，total 为过滤后总数，totalPages 向上取整', async () => {
      const page1 = await storage.query({
        filter: {},
        pagination: { page: 1, pageSize: 2 },
      });
      expect(page1.total).toBe(5);
      expect(page1.totalPages).toBe(3);
      expect(page1.data.map((e) => e.id)).toEqual(['p4', 'p3']);

      const page2 = await storage.query({
        filter: {},
        pagination: { page: 2, pageSize: 2 },
      });
      expect(page2.data.map((e) => e.id)).toEqual(['p2', 'p1']);

      const page3 = await storage.query({
        filter: {},
        pagination: { page: 3, pageSize: 2 },
      });
      expect(page3.data.map((e) => e.id)).toEqual(['p0']);
    });

    it('超出范围的页返回空数组', async () => {
      const result = await storage.query({
        filter: {},
        pagination: { page: 99, pageSize: 2 },
      });
      expect(result.data).toEqual([]);
      expect(result.total).toBe(5);
    });
  });

  // =======================================================================
  // 7. include* 开关
  // =======================================================================
  describe('include* 字段裁剪', () => {
    beforeEach(async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'inc-1' }));
      await storage.close();
    });

    it('不传 include* 时保留 details / changes / metadata', async () => {
      const result = await storage.query({ filter: {} });
      expect(result.data[0].details).toEqual({ note: 'keep me' });
      expect(result.data[0].changes).toHaveLength(1);
      expect(result.data[0].metadata).toEqual({ meta: 'value' });
    });

    it('显式 includeDetails=false 裁掉 details，其它字段保留', async () => {
      const result = await storage.query({ filter: {}, includeDetails: false });
      expect(result.data[0].details).toBeUndefined();
      expect(result.data[0].changes).toHaveLength(1);
      expect(result.data[0].metadata).toEqual({ meta: 'value' });
    });

    it('显式 includeChanges=false 裁掉 changes，其它字段保留', async () => {
      const result = await storage.query({ filter: {}, includeChanges: false });
      expect(result.data[0].changes).toBeUndefined();
      expect(result.data[0].details).toEqual({ note: 'keep me' });
    });

    it('显式 includeMetadata=false 裁掉 metadata，其它字段保留', async () => {
      const result = await storage.query({ filter: {}, includeMetadata: false });
      expect(result.data[0].metadata).toBeUndefined();
      expect(result.data[0].details).toEqual({ note: 'keep me' });
    });

    it('三个开关全 false 时只保留基础字段', async () => {
      const result = await storage.query({
        filter: {},
        includeDetails: false,
        includeChanges: false,
        includeMetadata: false,
      });
      const event = result.data[0];
      expect(event.details).toBeUndefined();
      expect(event.changes).toBeUndefined();
      expect(event.metadata).toBeUndefined();
      expect(event.id).toBe('inc-1');
      expect(event.message).toBe('test event');
    });
  });

  // =======================================================================
  // 8. delete / deleteByFilter
  // =======================================================================
  describe('删除', () => {
    it('delete 命中返回 true，且该事件不再可查询', async () => {
      await makeStorage();
      await storage.writeBatch([makeEvent({ id: 'd1' }), makeEvent({ id: 'd2' })]);
      await storage.close();

      const deleted = await storage.delete('d1');
      expect(deleted).toBe(true);

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('d2');
      expect(await storage.getById('d1')).toBeNull();
    });

    it('delete 未命中返回 false', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'd3' }));
      await storage.close();

      expect(await storage.delete('missing-id')).toBe(false);
      expect((await storage.query({ filter: {} })).total).toBe(1);
    });

    it('deleteByFilter 返回实际删除条数并落盘生效', async () => {
      await makeStorage();
      await storage.writeBatch([
        makeEvent({ id: 'x1', level: 'error' }),
        makeEvent({ id: 'x2', level: 'info' }),
        makeEvent({ id: 'x3', level: 'error' }),
      ]);
      await storage.close();

      const deletedCount = await storage.deleteByFilter({ levels: ['error'] });
      expect(deletedCount).toBe(2);

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('x2');
    });

    it('deleteByFilter 无命中时返回 0，数据不变', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'x4', level: 'info' }));
      await storage.close();

      expect(await storage.deleteByFilter({ levels: ['critical'] })).toBe(0);
      expect((await storage.query({ filter: {} })).total).toBe(1);
    });

    it('deleteByFilter 按 category 过滤同样生效', async () => {
      await makeStorage();
      await storage.writeBatch([
        makeEvent({ id: 'c1', category: 'admin' }),
        makeEvent({ id: 'c2', category: 'data' }),
      ]);
      await storage.close();

      expect(await storage.deleteByFilter({ categories: ['admin'] })).toBe(1);
      const result = await storage.query({ filter: {} });
      expect(result.data.map((e) => e.id)).toEqual(['c2']);
    });
  });

  // =======================================================================
  // 9. getStats
  // =======================================================================
  describe('getStats', () => {
    it('统计 totalEvents / storageSize / byCategory / byLevel 及时间边界', async () => {
      await makeStorage();
      await storage.writeBatch([
        makeEvent({
          id: 'st1',
          level: 'info',
          category: 'data',
          timestamp: new Date('2026-01-01T00:00:00.000Z'),
        }),
        makeEvent({
          id: 'st2',
          level: 'error',
          category: 'security',
          timestamp: new Date('2026-01-05T00:00:00.000Z'),
        }),
        makeEvent({
          id: 'st3',
          level: 'error',
          category: 'security',
          timestamp: new Date('2026-01-03T00:00:00.000Z'),
        }),
      ]);
      await storage.close();

      const stats = await storage.getStats();
      expect(stats.totalEvents).toBe(3);
      expect(stats.storageSize).toBeGreaterThan(0);
      expect(stats.byCategory).toEqual({ data: 1, security: 2 });
      expect(stats.byLevel).toEqual({ info: 1, error: 2 });
      expect(stats.earliestEvent?.toISOString()).toBe(
        '2026-01-01T00:00:00.000Z'
      );
      expect(stats.latestEvent?.toISOString()).toBe('2026-01-05T00:00:00.000Z');
    });

    it('storageSize 等于磁盘上日志文件的字节数之和', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'sz1' }));
      await storage.close();

      const files = await logFileNames(tmpDir);
      let expected = 0;
      for (const f of files) {
        const st = await fs.stat(path.join(tmpDir, f));
        expected += st.size;
      }

      const stats = await storage.getStats();
      expect(stats.storageSize).toBe(expected);
    });
  });

  // =======================================================================
  // 10. cleanup
  // =======================================================================
  describe('cleanup 过期清理', () => {
    it('删除超出 retentionDays 的事件，保留未过期事件，返回删除条数', async () => {
      configState.retentionDays = 1;
      await makeStorage();
      await storage.writeBatch([
        makeEvent({ id: 'old', timestamp: new Date(Date.now() - 10 * DAY) }),
        makeEvent({ id: 'fresh', timestamp: new Date() }),
      ]);
      await storage.close();

      const deleted = await storage.cleanup();
      expect(deleted).toBe(1);

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('fresh');
    });

    it('全部事件都过期时删除整个日志文件', async () => {
      configState.retentionDays = 1;
      await makeStorage();
      await storage.writeBatch([
        makeEvent({ id: 'o1', timestamp: new Date(Date.now() - 10 * DAY) }),
        makeEvent({ id: 'o2', timestamp: new Date(Date.now() - 20 * DAY) }),
      ]);
      await storage.close();
      expect((await logFileNames(tmpDir)).length).toBe(1);

      const deleted = await storage.cleanup();
      expect(deleted).toBe(2);
      expect(await logFileNames(tmpDir)).toEqual([]);
    });

    it('没有过期事件时返回 0 且文件保留', async () => {
      configState.retentionDays = 90;
      await makeStorage();
      await storage.write(makeEvent({ id: 'keep', timestamp: new Date() }));
      await storage.close();

      const deleted = await storage.cleanup();
      expect(deleted).toBe(0);
      expect((await logFileNames(tmpDir)).length).toBe(1);
      expect((await storage.query({ filter: {} })).total).toBe(1);
    });
  });

  // =======================================================================
  // 11. archive
  // =======================================================================
  describe('archive 归档', () => {
    it('产出 .jsonl.gz 归档文件且原日志文件被删除', async () => {
      await makeStorage();
      await storage.writeBatch([makeEvent({ id: 'ar1' }), makeEvent({ id: 'ar2' })]);
      await storage.close();
      expect((await logFileNames(tmpDir)).length).toBe(1);

      const archivePath = await storage.archive();

      expect(archivePath.endsWith('.jsonl.gz')).toBe(true);
      expect(path.dirname(archivePath)).toBe(path.join(tmpDir, 'archive'));
      expect(path.basename(archivePath)).toMatch(
        /^audit-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.jsonl\.gz$/
      );

      // 原文件被删除
      expect(await logFileNames(tmpDir)).toEqual([]);

      // 归档内容可解压且包含全部事件
      const raw = await fs.readFile(archivePath);
      const text = (await gunzip(raw)).toString('utf8');
      const ids = text
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).id);
      expect(ids.sort()).toEqual(['ar1', 'ar2']);
    });

    it('归档后原日志目录不再被 query 统计到事件', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'ar3' }));
      await storage.close();

      await storage.archive();

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(0);
    });
  });

  // =======================================================================
  // 12. 容错：坏行 / 坏 gzip
  // =======================================================================
  describe('容错读取', () => {
    it('跳过非法 JSON 行，其余事件照常返回', async () => {
      tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'r282-b-audit-'));
      await fs.writeFile(
        path.join(tmpDir, 'audit-bad.jsonl'),
        '{"id":"good","timestamp":"2026-01-01T00:00:00.000Z"}\n{ this is broken\n',
        'utf8'
      );
      storage = new FileAuditStorage({
        basePath: tmpDir,
        compressionEnabled: false,
      });

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('good');
    });

    it('损坏的 .gz 文件被忽略，不影响其它文件', async () => {
      await makeStorage();
      await storage.write(makeEvent({ id: 'ok-1' }));
      await storage.close();
      await fs.writeFile(path.join(tmpDir, 'broken.jsonl.gz'), 'not gzip', 'utf8');

      const result = await storage.query({ filter: {} });
      expect(result.total).toBe(1);
      expect(result.data[0].id).toBe('ok-1');
    });
  });

  // =======================================================================
  // 13. 已知行为（缺陷记录，供后续修复参考）
  // =======================================================================
  describe('已知行为（当前实现的真实副作用）', () => {
    it('开启压缩时 delete 实际不生效：改动写进了 .jsonl.gz，原 .jsonl 未被更新', async () => {
      await makeStorage({ compressionEnabled: true });
      await storage.write(makeEvent({ id: 'dup-1' }));
      await storage.close();
      expect(await logFileNames(tmpDir)).toEqual([
        expect.stringMatching(/\.jsonl$/),
      ]);

      const deleted = await storage.delete('dup-1');
      expect(deleted).toBe(true);

      // 实测：compressionEnabled=true 时 writeEventsToFile 把结果写到 <file>.gz，
      // 而原 <file>.jsonl 原封不动 → 被删事件仍留在 .jsonl 里，
      // 且目录里同时存在 .jsonl 与 .jsonl.gz 两份（内容可能不一致）。
      const files = await logFileNames(tmpDir);
      expect(files.some((f) => f.endsWith('.jsonl'))).toBe(true);
      expect(files.some((f) => f.endsWith('.jsonl.gz'))).toBe(true);

      // 缺陷表现：delete 返回 true，但 getById 仍能查到该事件
      expect(await storage.getById('dup-1')).not.toBeNull();
    });
  });
});
