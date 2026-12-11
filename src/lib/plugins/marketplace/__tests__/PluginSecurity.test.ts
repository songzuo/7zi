/**
 * T527 — PluginSecurity 单元测试
 *
 * 覆盖：权限校验 / 危险 API 名单检测 / 沙箱逃逸尝试 / 签名与来源校验 /
 *      漏洞依赖检测 / 敏感信息扫描 / 安全评分与报告生成。
 *
 * 实现引用：真实 `src/lib/plugins/marketplace/PluginSecurity.ts`（不 mock 被测逻辑）。
 * 仅使用真实临时目录（fs 真实 IO）。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PluginSecurity } from '../PluginSecurity';

let tmpRoot: string;

function makeDir(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'sec-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't527-security-'));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('PluginSecurity.scan — 依赖漏洞', () => {
  it('干净插件通过且满分', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'package.json': JSON.stringify({ dependencies: { express: '^4.18.0' } }),
      'index.js': 'export const ok = true;',
    });
    const result = await security.scan(dir);
    expect(result.passed).toBe(true);
    expect(result.score).toBe(100);
    expect(result.issues).toEqual([]);
  });

  it('检测到已知漏洞依赖 event-stream@3.3.6 判为 issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'package.json': JSON.stringify({ dependencies: { 'event-stream': '3.3.6' } }),
      'index.js': 'export const ok = true;',
    });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Vulnerable dependency: event-stream'))).toBe(true);
    expect(result.passed).toBe(false);
  });

  it('漏洞范围 "<4.17.21" 命中 lodash 任意版本', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'package.json': JSON.stringify({ dependencies: { lodash: '4.17.20' } }),
      'index.js': 'export const ok = true;',
    });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('lodash'))).toBe(true);
  });

  it('devDependencies 中的漏洞同样被检出', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'package.json': JSON.stringify({ devDependencies: { 'flatmap-stream': '0.1.1' } }),
      'index.js': 'export const ok = true;',
    });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('flatmap-stream'))).toBe(true);
  });

  it('无 package.json 时跳过依赖扫描不报错', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'export const ok = true;' });
    const result = await security.scan(dir);
    expect(result.issues).toEqual([]);
    expect(result.passed).toBe(true);
  });
});

describe('PluginSecurity.scan — 危险 API 名单', () => {
  it('eval() 命中危险 API issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'const r = eval("1");' });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('eval()'))).toBe(true);
  });

  it('Function() 构造命中 issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'const f = Function("return 1");' });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Dynamic Function creation'))).toBe(true);
  });

  it('child_process 命中 issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': "import cp from 'child_process';" });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Child process usage'))).toBe(true);
  });

  it('vm.runInNewContext 沙箱逃逸尝试被检出', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'vm.runInNewContext("code");' });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('VM context execution'))).toBe(true);
  });

  it('process.env 访问只产生 warning', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'const k = process.env.SECRET;' });
    const result = await security.scan(dir);
    expect(result.warnings.some((w) => w.includes('Environment variable access'))).toBe(true);
    expect(result.issues.some((i) => i.includes('Environment variable'))).toBe(false);
  });

  it('fs 写入访问只产生 warning', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'fs.writeFileSync("/tmp/x", "x");' });
    const result = await security.scan(dir);
    expect(result.warnings.some((w) => w.includes('File system access'))).toBe(true);
  });

  it('嵌套子目录中的 .ts 文件也被扫描', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'src/index.ts': 'const x = eval("1");' });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('eval()'))).toBe(true);
  });

  it('node_modules 目录被跳过不扫描', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'node_modules/pkg/index.js': 'const x = eval("1");' });
    const result = await security.scan(dir);
    expect(result.issues).toEqual([]);
  });

  it('隐藏目录被跳过不扫描', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ '.cache/index.js': 'const x = eval("1");' });
    const result = await security.scan(dir);
    expect(result.issues).toEqual([]);
  });

  it('非 js/ts 文件不扫描', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'notes.txt': 'eval("1");' });
    const result = await security.scan(dir);
    expect(result.issues).toEqual([]);
  });
});

describe('PluginSecurity.scan — 敏感信息', () => {
  it('硬编码 password 被检出为 issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': "const password = 'hunter2';" });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Hardcoded password'))).toBe(true);
  });

  it('硬编码 api_key 被检出为 issue', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': "const api_key = 'abcd1234';" });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Hardcoded API key'))).toBe(true);
  });

  it('PEM private key 块被检出', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'key.js': 'const k = "-----BEGIN RSA PRIVATE KEY-----\\nabc\\n-----END RSA PRIVATE KEY-----";',
    });
    const result = await security.scan(dir);
    expect(result.issues.some((i) => i.includes('Private key detected'))).toBe(true);
  });

  it('硬编码 token 只产生 warning', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': "const token = 'abc123';" });
    const result = await security.scan(dir);
    expect(result.warnings.some((w) => w.includes('Potential hardcoded token'))).toBe(true);
  });
});

describe('PluginSecurity.scan — 评分与分级', () => {
  it('score 不会低于 0', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'package.json': JSON.stringify({
        dependencies: { lodash: '4.17.20', 'event-stream': '3.3.6', handlebars: '4.0.0' },
      }),
      'index.js': 'eval("1"); const password = "x";',
    });
    const result = await security.scan(dir);
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.passed).toBe(false);
  });

  it('多个 issue 累加扣分', async () => {
    const security = new PluginSecurity();
    const clean = await security.scan(makeDir({ 'index.js': 'export const a = 1;' }));
    const dirty = await security.scan(makeDir({ 'index.js': 'eval("1");' }));
    expect(dirty.score).toBeLessThan(clean.score);
  });
});

describe('PluginSecurity.generateSecurityReport', () => {
  it('干净插件报告状态为 passed', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'export const a = 1;' });
    const report = await security.generateSecurityReport(dir);
    expect(report.status).toBe('passed');
    expect(report.issues).toEqual([]);
    expect(report.scannedAt).toBeInstanceOf(Date);
  });

  it('危险插件报告状态为 warning 或 failed', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'eval("1");' });
    const report = await security.generateSecurityReport(dir);
    expect(['warning', 'failed']).toContain(report.status);
  });

  it('issues 被映射为 severity high/medium', async () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'index.js': 'eval("1"); const k = process.env.X;' });
    const report = await security.generateSecurityReport(dir);
    const severities = report.issues.map((i) => i.severity);
    expect(severities).toContain('high');
    expect(severities).toContain('medium');
  });
});

describe('PluginSecurity.checkPermissions', () => {
  it('manifest 不存在时全部权限缺失', () => {
    const security = new PluginSecurity();
    const dir = makeDir({});
    const result = security.checkPermissions(dir, ['fs:read', 'net:fetch']);
    expect(result.allowed).toBe(false);
    expect(result.missing).toEqual(['fs:read', 'net:fetch']);
  });

  it('manifest 未声明 permissions 时全部缺失', () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'plugin.json': JSON.stringify({ id: 'p' }) });
    const result = security.checkPermissions(dir, ['fs:read']);
    expect(result.allowed).toBe(false);
    expect(result.missing).toEqual(['fs:read']);
  });

  it('权限齐全时 allowed=true 且 missing 为空', () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'plugin.json': JSON.stringify({ id: 'p', permissions: ['fs:read', 'net:fetch'] }),
    });
    const result = security.checkPermissions(dir, ['fs:read', 'net:fetch']);
    expect(result.allowed).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('部分权限缺失时只列出缺失项', () => {
    const security = new PluginSecurity();
    const dir = makeDir({
      'plugin.json': JSON.stringify({ id: 'p', permissions: ['fs:read'] }),
    });
    const result = security.checkPermissions(dir, ['fs:read', 'net:fetch']);
    expect(result.allowed).toBe(false);
    expect(result.missing).toEqual(['net:fetch']);
  });

  it('空 requiredPermissions 时 allowed=true', () => {
    const security = new PluginSecurity();
    const dir = makeDir({ 'plugin.json': JSON.stringify({ id: 'p' }) });
    const result = security.checkPermissions(dir, []);
    expect(result.allowed).toBe(true);
  });
});

describe('PluginSecurity 签名 / 来源校验', () => {
  it('generateKeyPair 返回可用 PEM 密钥对', () => {
    const security = new PluginSecurity();
    const { publicKey, privateKey } = security.generateKeyPair();
    expect(publicKey).toContain('BEGIN PUBLIC KEY');
    expect(privateKey).toContain('BEGIN PRIVATE KEY');
  });

  it('signPlugin + verifySignature 往返验证成功', () => {
    const security = new PluginSecurity();
    const { publicKey, privateKey } = security.generateKeyPair();
    const dir = makeDir({});
    fs.writeFileSync(path.join(dir, 'plugin.tar.gz'), Buffer.from('archive-bytes'));
    const signature = security.signPlugin(dir, privateKey);
    expect(typeof signature).toBe('string');
    const result = security.verifySignature(dir, signature, publicKey);
    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });

  it('归档不存在时 verifySignature 返回错误', () => {
    const security = new PluginSecurity();
    const { publicKey } = security.generateKeyPair();
    const dir = makeDir({});
    const result = security.verifySignature(dir, 'deadbeef', publicKey);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Plugin archive not found');
  });

  it('签名被篡改（内容变化）时验证失败', () => {
    const security = new PluginSecurity();
    const { publicKey, privateKey } = security.generateKeyPair();
    const dir = makeDir({});
    fs.writeFileSync(path.join(dir, 'plugin.tar.gz'), Buffer.from('archive-bytes'));
    const signature = security.signPlugin(dir, privateKey);
    fs.writeFileSync(path.join(dir, 'plugin.tar.gz'), Buffer.from('tampered-bytes'));
    const result = security.verifySignature(dir, signature, publicKey);
    expect(result.valid).toBe(false);
  });

  it('用别的公钥验证时失败', () => {
    const security = new PluginSecurity();
    const kp1 = security.generateKeyPair();
    const kp2 = security.generateKeyPair();
    const dir = makeDir({});
    fs.writeFileSync(path.join(dir, 'plugin.tar.gz'), Buffer.from('archive-bytes'));
    const signature = security.signPlugin(dir, kp1.privateKey);
    const result = security.verifySignature(dir, signature, kp2.publicKey);
    expect(result.valid).toBe(false);
  });

  it('非法 publicKey 抛错被捕获并返回 error', () => {
    const security = new PluginSecurity();
    const dir = makeDir({});
    fs.writeFileSync(path.join(dir, 'plugin.tar.gz'), Buffer.from('archive-bytes'));
    const result = security.verifySignature(dir, 'abcd', 'not-a-key');
    expect(result.valid).toBe(false);
    expect(result.error).toBeTruthy();
  });

  it('signPlugin 对缺失归档抛错（无静默吞异常）', () => {
    const security = new PluginSecurity();
    const { privateKey } = security.generateKeyPair();
    const dir = makeDir({});
    expect(() => security.signPlugin(dir, privateKey)).toThrow();
  });
});
