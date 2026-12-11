/**
 * T558 — audit-log/config.ts (AuditConfigManager) 与 signature-handler.ts 链/指纹零覆盖补齐
 * 外部边界：文件系统 IO 用临时目录真实落盘（实现本身调 fs 同步读写），不 mock 被测逻辑。
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AuditConfigManager, getConfigManager, resetConfigManager, getCurrentConfig, updateCurrentConfig, DEFAULT_AUDIT_CONFIG } from '../config.js';
import { AuditSignatureHandler } from '../signature-handler.js';
import type { AuditEvent } from '../types.js';

const tmpDirs: string[] = [];
function tmpConfigPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't558-auditcfg-'));
  tmpDirs.push(dir);
  return path.join(dir, 'nested', 'audit-log.json');
}
afterEach(() => {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  resetConfigManager();
});

function baseEvent(over: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 'evt-1',
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
    level: 'info',
    category: 'user',
    action: 'create',
    status: 'success',
    severity: 'low',
    message: 'did thing',
    ...over,
  } as AuditEvent;
}

describe('AuditConfigManager (T558)', () => {
  it('无文件时用默认配置；有 JSON 文件时合并覆盖默认值且保留未指定字段', () => {
    const missing = new AuditConfigManager(tmpConfigPath());
    expect(missing.getConfig().serviceName).toBe(DEFAULT_AUDIT_CONFIG.serviceName);
    expect(missing.isEnabled()).toBe(true);

    const p = tmpConfigPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ serviceName: 'custom-svc', enabled: false, batchSize: 7 }), 'utf-8');
    const loaded = new AuditConfigManager(p);
    expect(loaded.getConfig().serviceName).toBe('custom-svc');
    expect(loaded.isEnabled()).toBe(false);
    expect(loaded.getConfig().retention.retentionDays).toBe(DEFAULT_AUDIT_CONFIG.retention.retentionDays);
  });

  it('坏 JSON 文件回退默认配置而不抛错（异常边界）', () => {
    const p = tmpConfigPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, '{not-json', 'utf-8');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mgr = new AuditConfigManager(p);
    expect(mgr.getConfig().serviceName).toBe(DEFAULT_AUDIT_CONFIG.serviceName);
    warn.mockRestore();
  });

  it('updateConfig 落盘可重载；resetToDefaults 恢复默认；saveConfig 自动建目录', () => {
    const p = tmpConfigPath();
    const mgr = new AuditConfigManager(p);
    mgr.updateConfig({ serviceName: 'changed' });
    expect(fs.existsSync(p)).toBe(true);
    expect(new AuditConfigManager(p).getConfig().serviceName).toBe('changed');
    mgr.resetToDefaults();
    expect(new AuditConfigManager(p).getConfig().serviceName).toBe(DEFAULT_AUDIT_CONFIG.serviceName);
  });

  it('shouldLog 按 levelThreshold 过滤（边界：阈值本身放行、低于阈值拦截）', () => {
    const mgr = new AuditConfigManager(tmpConfigPath());
    mgr.updateConfig({ levelThreshold: 'warn' });
    expect(mgr.shouldLog('debug')).toBe(false);
    expect(mgr.shouldLog('info')).toBe(false);
    expect(mgr.shouldLog('warn')).toBe(true);
    expect(mgr.shouldLog('critical')).toBe(true);
  });

  it('isPathExcluded 精确匹配、* 前缀通配匹配、无 excludePaths 时恒 false', () => {
    const mgr = new AuditConfigManager(tmpConfigPath());
    expect(mgr.isPathExcluded('/health')).toBe(true);
    expect(mgr.isPathExcluded('/healthz')).toBe(false);
    mgr.updateConfig({ excludePaths: ['/internal/*'] });
    expect(mgr.isPathExcluded('/internal/users')).toBe(true);
    expect(mgr.isPathExcluded('/internal')).toBe(false);
    mgr.updateConfig({ excludePaths: undefined as any });
    expect(mgr.isPathExcluded('/health')).toBe(false);
  });

  it('敏感字段 add/remove 持久化、保留策略部分更新合并、getConfigSummary 字段', () => {
    const p = tmpConfigPath();
    const mgr = new AuditConfigManager(p);
    const before = mgr.getSensitiveFields().length;
    mgr.addSensitiveField({ path: 'customSecret', mask: 'full' });
    expect(mgr.getSensitiveFields().map((f) => f.path)).toContain('customSecret');
    expect(new AuditConfigManager(p).getSensitiveFields()).toHaveLength(before + 1);
    mgr.removeSensitiveField('customSecret');
    expect(mgr.getSensitiveFields().some((f) => f.path === 'customSecret')).toBe(false);
    mgr.updateRetentionPolicy({ retentionDays: 30 });
    expect(mgr.getRetentionPolicy().retentionDays).toBe(30);
    expect(mgr.getRetentionPolicy().archive).toBe(DEFAULT_AUDIT_CONFIG.retention.archive);
    const summary = mgr.getConfigSummary();
    expect(summary).toMatchObject({ serviceName: DEFAULT_AUDIT_CONFIG.serviceName, retentionDays: 30 });
    expect(typeof summary.sensitiveFieldsCount).toBe('number');
  });

  it('validateConfig：默认合法；逐项造坏配置各产生对应错误（异常）', () => {
    const mgr = new AuditConfigManager(tmpConfigPath());
    expect(mgr.validateConfig().valid).toBe(true);
    mgr.updateConfig({ retention: { ...DEFAULT_AUDIT_CONFIG.retention, retentionDays: 0 } });
    expect(mgr.validateConfig().errors).toContain('retentionDays must be at least 1');
    mgr.resetToDefaults();
    mgr.updateConfig({ enableSigning: true, signingKey: '' });
    expect(mgr.validateConfig().errors).toContain('signingKey is required when enableSigning is true');
    mgr.resetToDefaults();
    mgr.updateConfig({ batchSize: 0, batchInterval: 50, maxStorageSize: 1024 });
    expect(mgr.validateConfig().errors).toEqual(expect.arrayContaining([
      'batchSize must be at least 1', 'batchInterval must be at least 100ms', 'maxStorageSize must be at least 1MB',
    ]));
  });

  it('全局单例：getConfigManager 缓存、reset 后新建、getCurrentConfig/updateCurrentConfig 透传（指向临时路径避免污染默认落盘）', () => {
    const p = tmpConfigPath();
    const a = getConfigManager(p);
    expect(getConfigManager()).toBe(a);
    expect(getCurrentConfig().serviceName).toBe(DEFAULT_AUDIT_CONFIG.serviceName);
    updateCurrentConfig({ serviceName: 'via-global' });
    expect(getCurrentConfig().serviceName).toBe('via-global');
    resetConfigManager();
    const b = getConfigManager(p);
    expect(b).not.toBe(a);
    expect(b.getConfig().serviceName).toBe('via-global'); // 已落盘文件被重新加载
  });
});

describe('AuditSignatureHandler 链与指纹 (T558)', () => {
  const KEY = 't558-signing-key-with-at-least-32-chars!!';

  it('signEventChain 空数组原样返回；非空链首个无 previousEventHash、后续 metadata 带上前一签名且 verifyBatch 全过', () => {
    const h = new AuditSignatureHandler(true, KEY);
    expect(h.signEventChain([])).toEqual([]);
    const events = [baseEvent({ id: 'c1' }), baseEvent({ id: 'c2', timestamp: new Date('2026-01-01T00:01:00.000Z') })];
    const signed = h.signEventChain(events);
    expect(signed[0].signature).toBeTruthy();
    expect((signed[0].metadata as any)?.previousEventHash).toBeUndefined();
    expect((signed[1].metadata as any).previousEventHash).toBe(signed[0].signature);
    expect(h.verifyBatch(signed).invalid).toEqual([]);
    expect(h.verifyBatch(signed).valid).toHaveLength(2);
  });

  it('verifyEventChain：空链 valid；篡改中间事件在排序后下标处断链；parentId 不符产生 Warning 但仍 valid', () => {
    const h = new AuditSignatureHandler(true, KEY);
    expect(h.verifyEventChain([])).toEqual({ valid: true, details: ['Empty event chain'] });
    const signed = h.signEventChain([baseEvent({ id: 'v1' }), baseEvent({ id: 'v2', timestamp: new Date('2026-01-01T00:02:00.000Z') })]);
    expect(h.verifyEventChain(signed).valid).toBe(true);
    const tampered = signed.map((e, i) => (i === 1 ? { ...e, message: 'forged' } : e));
    const res = h.verifyEventChain(tampered);
    expect(res.valid).toBe(false);
    expect(res.breakIndex).toBe(1);
    const wrongParent = h.signEventChain([
      baseEvent({ id: 'p1' }),
      baseEvent({ id: 'p2', timestamp: new Date('2026-01-01T00:03:00.000Z'), parentId: 'not-p1' } as any),
    ]);
    const res2 = h.verifyEventChain(wrongParent);
    expect(res2.valid).toBe(true);
    expect(res2.details.some((d) => d.includes('Warning'))).toBe(true);
  });

  it('hashEvent 只依赖可签名串（改 message 变、改 metadata 内的 previousEventHash 不变于 hash 本身之外的字段无关项）、calculateFingerprint 对等价事件稳定且区分用户', () => {
    const h = new AuditSignatureHandler(true, KEY);
    const e1 = baseEvent({ user: { userId: 'u1' } as any, resource: { type: 'doc', id: 'd1' } as any });
    expect(h.hashEvent(e1)).toMatch(/^[0-9a-f]{64}$/);
    expect(h.hashEvent({ ...e1, message: 'changed' })).not.toBe(h.hashEvent(e1));
    expect(h.calculateFingerprint(e1)).toBe(h.calculateFingerprint({ ...e1 }));
    expect(h.calculateFingerprint({ ...e1, user: { userId: 'u2' } as any })).not.toBe(h.calculateFingerprint(e1));
    expect(h.calculateFingerprint(baseEvent())).toBeTruthy(); // 无 user 时 'anonymous'
  });

  it('updateSecretKey 短密钥抛错、合法后旧签名失效；generateNewKey 64 hex 且两次不同；enable/disable 切换语义', () => {
    const h = new AuditSignatureHandler(true, KEY);
    expect(() => h.updateSecretKey('short')).toThrow('at least 32');
    expect(() => h.updateSecretKey('')).toThrow('at least 32');
    const signed = h.sign(baseEvent());
    expect(h.verify(signed)).toBe(true);
    h.updateSecretKey('another-valid-key-with-32-plus-chars!');
    expect(h.verify(signed)).toBe(false);
    const k1 = AuditSignatureHandler.generateNewKey();
    const k2 = AuditSignatureHandler.generateNewKey();
    expect(k1).toMatch(/^[0-9a-f]{64}$/); expect(k1).not.toBe(k2);
    h.disable();
    expect(h.isEnabled()).toBe(false);
    expect(h.verify(baseEvent())).toBe(true); // 禁用时 verify 恒 true（设计如此，既有测试已覆盖）
    expect(h.sign(baseEvent()).signature).toBeUndefined();
    h.enable();
    expect(h.isEnabled()).toBe(true);
    expect(h.verify(baseEvent())).toBe(false); // 启用后无签名不可信
  });

  it('verifyBatch 空数组返回空 valid/invalid；混合签名正确分流', () => {
    const h = new AuditSignatureHandler(true, KEY);
    expect(h.verifyBatch([])).toEqual({ valid: [], invalid: [] });
    const good = h.sign(baseEvent({ id: 'g1' }));
    const bad = baseEvent({ id: 'b1' }); // 未签名
    const res = h.verifyBatch([good, bad]);
    expect(res.valid.map((e) => e.id)).toEqual(['g1']);
    expect(res.invalid.map((e) => e.id)).toEqual(['b1']);
  });
});
