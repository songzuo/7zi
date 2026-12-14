/**
 * T558 — AuditLogService 生命周期/处理器/全局单例弱覆盖补齐
 * 配置经全局 AuditConfigManager 指向临时路径（外部边界：FS/UI 落盘走临时文件），存储用真实 MemoryAuditStorage。
 * 注意：AuditConfigManager 全局单例在本文件内以 resetConfigManager 隔离，afterEach 还原默认路径单例以免污染同进程其它文件。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AuditLogService, getAuditLogService, initializeAuditLog, shutdownAuditLog, resetAuditLogService } from '../audit-log.js';
import { MemoryAuditStorage } from '../storage/memory-storage.js';
import type { AuditEvent } from '../types.js';
import { getConfigManager, resetConfigManager, updateCurrentConfig, DEFAULT_AUDIT_CONFIG } from '../config.js';

let tmpDir: string;
let cfgPath: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 't558-auditlog-'));
  cfgPath = path.join(tmpDir, 'audit-log.json');
  resetConfigManager();
  getConfigManager(cfgPath);
  resetAuditLogService();
});

afterEach(async () => {
  await shutdownAuditLog().catch(() => {});
  resetAuditLogService();
  resetConfigManager();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('AuditLogService 生命周期 (T558)', () => {
  it('initialize 写 system_start 事件、二次 initialize 幂等不重复写', async () => {
    updateCurrentConfig({ asyncWrite: false });
    const svc = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    await svc.initialize();
    await svc.initialize();
    const res = await svc.query({});
    const starts = res.data.filter((e) => e.action === 'system_start');
    expect(starts).toHaveLength(1);
    await svc.shutdown();
  });

  it('配置非法（batchSize=0）时 initialize 抛 Invalid audit config（含修复回归）', async () => {
    updateCurrentConfig({ asyncWrite: false, batchSize: 0 });
    const svc = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    await expect(svc.initialize()).rejects.toThrow(/Invalid audit config:.*batchSize must be at least 1/);
    await svc.shutdown().catch(() => {});
  });

  it('log 低于 levelThreshold 被丢弃返回空串、达阈值返回 id 并可查得（含脱敏+签名后 verifySignature)', async () => {
    updateCurrentConfig({ asyncWrite: false, levelThreshold: 'warn' });
    const svc = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    expect(await svc.log({ level: 'info', message: 'too low' })).toBe('');
    const id = await svc.log({ level: 'error', message: 'boom', user: { userId: 'u9', email: 'u9@example.com', password: 'secret' } as any });
    expect(id).toBeTruthy();
    const ev = await svc.getById(id);
    expect(ev).toBeTruthy();
    expect(ev!.message).toBe('boom');
    expect((ev!.user as any)?.email).toBe('u9***om'); // 默认敏感字段部分脱敏
    expect(ev!.signature).toBeTruthy();
    expect(svc.verifySignature(ev!)).toBe(true);
    expect(svc.verifySignature({ ...ev!, message: 'tampered' })).toBe(false);
    await svc.shutdown();
  });

  it('自定义 processor 按序改写事件、removeProcessor 按名摘除；重复摘除安全', async () => {
    updateCurrentConfig({ asyncWrite: false });
    const svc = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    const seen: string[] = [];
    svc.addProcessor({ name: 'p1', process: async (e: AuditEvent) => { seen.push('p1'); return { ...e, message: e.message + ' [p1]' }; } } as any);
    svc.addProcessor({ name: 'p2', process: async (e: AuditEvent) => { seen.push('p2'); return e; } } as any);
    const id = await svc.log({ message: 'base' });
    expect(seen).toEqual(['p1', 'p2']);
    expect((await svc.getById(id))!.message).toBe('base [p1]');
    svc.removeProcessor('p1');
    svc.removeProcessor('p1'); // 不存在的名再次摘除不应报错
    const id2 = await svc.log({ message: 'second' });
    expect(seen).toEqual(['p1', 'p2', 'p2']);
    expect((await svc.getById(id2))!.message).toBe('second');
    await svc.shutdown();
  });

  it('flush 空缓冲安全；getStorageStats/cleanup 透传存储', async () => {
    updateCurrentConfig({ asyncWrite: true });
    const storage = new MemoryAuditStorage({ maxEvents: 100 });
    const svc = new AuditLogService(storage);
    await expect(svc.flush()).resolves.toBeUndefined();
    const stats = await svc.getStorageStats();
    expect(stats).toBeTruthy();
    expect(typeof await svc.cleanup()).toBe('number');
    await svc.shutdown();
  });

  it('全局单例：get 缓存同一实例、reset 后新建、shutdownAuditLog 清空、initialize 幂等（内存存储断言）', async () => {
    updateCurrentConfig({ asyncWrite: false });
    // 全局默认实例走文件存储且 write 仅进缓冲（落盘靠定时 flush），计数断言不可靠；
    // 改用真实 MemoryAuditStorage 的同类服务验证 initialize 幂等，全局侧只验实例身份语义。
    const mem = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    await mem.initialize();
    await mem.initialize();
    const inserted = (await mem.query({})).data.filter((e) => e.action === 'system_start');
    expect(inserted).toHaveLength(1);
    await mem.shutdown();

    const a = getAuditLogService();
    expect(getAuditLogService()).toBe(a);
    await shutdownAuditLog();
    const b = getAuditLogService();
    expect(b).not.toBe(a);
    resetAuditLogService();
    expect(getAuditLogService()).not.toBe(b);
    await b.shutdown().catch(() => {});
  });

  it('禁用配置时 log 返回空串、initialize 不写事件（边界）', async () => {
    updateCurrentConfig({ asyncWrite: false, enabled: false });
    const svc = new AuditLogService(new MemoryAuditStorage({ maxEvents: 100 }));
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await svc.initialize();
    expect(info.mock.calls.some((c) => String(c[0]).includes('disabled'))).toBe(true);
    expect(await svc.log({ message: 'x' })).toBe('');
    expect((await svc.query({})).data).toEqual([]);
    info.mockRestore();
    updateCurrentConfig({ enabled: true });
    expect(DEFAULT_AUDIT_CONFIG.enabled).toBe(true);
    await svc.shutdown().catch(() => {});
  });
});
