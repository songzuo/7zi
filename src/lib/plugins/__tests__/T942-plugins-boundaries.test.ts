/**
 * T942 (R180-B) — plugins 未改动文件的纯函数/边界补测
 *
 * 审计（git status：PluginSDK/types/AuthPlugin/WebhookPlugin 为在制品，未触碰）：
 * 未改动且此前零覆盖的安全可测点：
 *  - builtin/plugins/LoggingPlugin.ts: isLogHookInput / isErrorHookInput
 *  - PluginSandbox.ts: getActiveSandboxes / getStatus(未知插件) / destroy(不存在) /
 *    create(重复) / clear / validate(多行定位·警告·语法错误·空串)
 *  - marketplace/PluginValidator.ts: validateDependencies 边界、validateConfig falsy limits
 * 其余 (PluginManager/Loader/Registry/Hooks/CachePlugin/marketplace 全类) 已有测试覆盖，
 * 不重复造轮子。
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { isLogHookInput, isErrorHookInput } from '../builtin/plugins/LoggingPlugin';
import { PluginSandbox } from '../PluginSandbox';
import { PluginValidator } from '../marketplace/PluginValidator';

describe('LoggingPlugin.isLogHookInput (T942)', () => {
  it('合法：空对象、全字段、合法 level 均通过', () => {
    expect(isLogHookInput({})).toBe(true);
    expect(isLogHookInput({ level: 'info', pluginId: 'p', message: 'm', meta: {}, context: {} })).toBe(true);
    for (const lvl of ['debug', 'info', 'warn', 'error', 'fatal']) {
      expect(isLogHookInput({ level: lvl })).toBe(true);
    }
  });

  it('边界：显式 undefined 视为缺省字段，通过', () => {
    expect(isLogHookInput({ level: undefined, meta: undefined })).toBe(true);
  });

  it('非对象一律拒绝：null/数组外的原始值', () => {
    for (const v of [null, undefined, 42, 'info', true, () => {}]) {
      expect(isLogHookInput(v)).toBe(false);
    }
    // typeof [] === 'object'：数组字段全为 undefined，按实现判定为通过（记录现状）
    expect(isLogHookInput([])).toBe(true);
  });

  it('字段类型错误逐一拒绝', () => {
    expect(isLogHookInput({ level: 'verbose' })).toBe(false);      // 非法枚举
    expect(isLogHookInput({ level: 'INFO' })).toBe(false);          // 大小写敏感
    expect(isLogHookInput({ level: 1 })).toBe(false);
    expect(isLogHookInput({ pluginId: 7 })).toBe(false);
    expect(isLogHookInput({ message: null })).toBe(false);          // null !== undefined
    expect(isLogHookInput({ meta: 'x' })).toBe(false);
    expect(isLogHookInput({ meta: null })).toBe(false);
    expect(isLogHookInput({ context: [] })).toBe(true);             // 数组是 object（现状）
  });
});

describe('LoggingPlugin.isErrorHookInput (T942)', () => {
  it('合法：空对象 / 仅 pluginId / error 含 message+stack / error 空对象', () => {
    expect(isErrorHookInput({})).toBe(true);
    expect(isErrorHookInput({ pluginId: 'p' })).toBe(true);
    expect(isErrorHookInput({ error: { message: 'boom', stack: 'at x' } })).toBe(true);
    expect(isErrorHookInput({ error: {} })).toBe(true);
    expect(isErrorHookInput({ error: { message: undefined } })).toBe(true);
  });

  it('非对象与字段类型错误拒绝', () => {
    for (const v of [null, undefined, 0, 'x']) expect(isErrorHookInput(v)).toBe(false);
    expect(isErrorHookInput({ pluginId: 1 })).toBe(false);
    expect(isErrorHookInput({ meta: 1 })).toBe(false);
    expect(isErrorHookInput({ error: 'boom' })).toBe(false);
    expect(isErrorHookInput({ error: null })).toBe(false);
    expect(isErrorHookInput({ error: { message: 500 } })).toBe(false);
    expect(isErrorHookInput({ error: { stack: ['a'] } })).toBe(false);
    // error 仅校验 message/stack 类型，其余字段不影响判定
    expect(isErrorHookInput({ error: { code: 42 } })).toBe(true);
  });
});

describe('PluginSandbox 状态/生命周期边界 (T942)', () => {
  const sandbox = new PluginSandbox();
  afterEach(() => sandbox.clear());

  it('getStatus 未知插件返回 inactive 占位状态', () => {
    expect(sandbox.getStatus('nope')).toEqual({
      pluginId: 'nope', active: false, memoryUsage: 0, cpuUsage: 0, uptime: 0, errors: [],
    });
  });

  it('destroy 不存在插件幂等（不抛错）；getActiveSandboxes 反映创建/销毁', async () => {
    await expect(sandbox.destroy('ghost')).resolves.toBeUndefined();
    expect(sandbox.getActiveSandboxes()).toEqual([]);
    await sandbox.create('a', []);
    await sandbox.create('b', []);
    expect(sandbox.getActiveSandboxes().sort()).toEqual(['a', 'b']);
    await sandbox.destroy('a');
    expect(sandbox.getActiveSandboxes()).toEqual(['b']);
    expect(sandbox.getStatus('b').active).toBe(true);
  });

  it('重复 create 同一 pluginId 抛错且原沙箱保留', async () => {
    await sandbox.create('dup', []);
    await expect(sandbox.create('dup', [])).rejects.toThrow(/already exists/);
    expect(sandbox.getActiveSandboxes()).toEqual(['dup']);
  });

  it('clear 清空全部沙箱且重复 clear 幂等', async () => {
    await sandbox.create('x', []);
    await sandbox.create('y', []);
    sandbox.clear();
    expect(sandbox.getActiveSandboxes()).toEqual([]);
    expect(sandbox.getStatus('x').active).toBe(false);
    expect(() => sandbox.clear()).not.toThrow();
  });

  it('execute 未创建的沙箱抛 PluginSandboxError', async () => {
    await expect(sandbox.execute('ghost', '1+1')).rejects.toThrow(/Sandbox not found/);
  });
});

describe('PluginSandbox.validate 边界 (T942)', () => {
  const sandbox = new PluginSandbox();
  const msgs = (r: { errors: { message: string }[] }) => r.errors.map(e => e.message);

  it('空串合法；多行危险代码定位到正确行列', async () => {
    expect((await sandbox.validate('')).valid).toBe(true);
    const r = await sandbox.validate('const a = 1;\neval(x)');
    expect(r.valid).toBe(false);
    expect(r.errors).toContainEqual(expect.objectContaining({ line: 2, column: 1, message: expect.stringContaining('eval') }));
  });

  it('每类危险模式各报一次：Function/process.exit/import/child_process', async () => {
    const code = [
      'Function("x")', "require('child_process')", "require('fs')", 'process.exit(0)', 'import fs from "fs"',
    ].join('\n');
    const r = await sandbox.validate(code);
    expect(r.valid).toBe(false);
    expect(msgs(r)).toEqual(expect.arrayContaining([
      expect.stringContaining('Function'),
      expect.stringContaining('Child process'),
      expect.stringContaining('File system'),
      expect.stringContaining('Process exit'),
      expect.stringContaining('transpiled'),
    ]));
    expect(r.errors).toHaveLength(5);
  });

  it('警告模式只进 warnings 不影响 valid；=== 与 >= 不误报 ==', async () => {
    const r = await sandbox.validate('console.log(a == b); var c = 1;');
    expect(r.valid).toBe(true);
    expect(r.warnings.map(w => w.message)).toEqual(expect.arrayContaining([
      expect.stringContaining('logger'), expect.stringContaining('let or const'),
    ]));
    const clean = await sandbox.validate('const ok = a === b && c >= d;');
    // R196-C 修复：`==` 警告正则改为 /(?<![=!])==(?!=)/，
    // `===`（后随 =）与 `!==`（前随 !）不再误报，>= / <= 亦不命中。
    expect(clean.warnings.map(w => w.message)).toEqual([]);
  });

  it('同一模式多处出现只报首处', async () => {
    const r = await sandbox.validate('eval(1); eval(2)');
    expect(r.errors.filter(e => e.message.includes('eval'))).toHaveLength(1);
  });
});

describe('PluginValidator.validateDependencies / validateConfig 边界 (T942)', () => {
  const validator = new PluginValidator();
  const dirs: string[] = [];
  afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
  const makeDir = (manifest?: object) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't942-'));
    dirs.push(dir);
    if (manifest !== undefined) fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify(manifest));
    return dir;
  };

  it('无 dependencies 字段 / 空依赖列表 → valid 且无警告', async () => {
    expect(await validator.validateDependencies(makeDir({ id: 'p' }), [])).toEqual({ valid: true, errors: [], warnings: [] });
    expect((await validator.validateDependencies(makeDir({ dependencies: [] }), [])).valid).toBe(true);
  });

  it('可选依赖已安装 → 无警告；依赖 id 大小写敏感', async () => {
    const dir = makeDir({ dependencies: [{ id: '@scope/Opt', optional: true }] });
    expect((await validator.validateDependencies(dir, ['@scope/Opt'])).warnings).toEqual([]);
    const r = await validator.validateDependencies(dir, ['@scope/opt']);
    expect(r.valid).toBe(true);
    expect(r.warnings).toHaveLength(1);
  });

  it('混合已装/缺失必需+可选：只报缺失项', async () => {
    const dir = makeDir({ dependencies: [
      { id: 'installed' }, { id: 'missing-req' }, { id: 'missing-opt', optional: true }, { id: 'installed-opt', optional: true },
    ] });
    const r = await validator.validateDependencies(dir, ['installed', 'installed-opt']);
    expect(r.valid).toBe(false);
    expect(r.errors.map(e => e.message)).toEqual(['Required dependency missing-req is not installed']);
    expect(r.warnings.map(e => e.message)).toEqual(['Optional dependency missing-opt is not installed']);
  });

  it('validateConfig falsy limits 边界：R196-C 修复后 0 合法、非数字被拒（口径对齐 config.ts）', async () => {
    // 0 合法（config.ts 口径：只拒负数，0 是有效限额）
    expect((await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: 0, maxCpuTime: 0 } })).valid).toBe(true);
    expect((await validator.validateConfig({ id: 'p', enabled: true, limits: {} })).valid).toBe(true);
    // 非数字（空串 / 布尔）不再被 truthy 短路放行
    const r = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: true } });
    expect(r.errors).toContainEqual({ field: 'limits.maxMemory', message: 'maxMemory must be a number' });
    expect((await validator.validateConfig({ id: 'p', enabled: true, limits: { maxCpuTime: '' } })).valid).toBe(false);
  });

  it('validateConfig priority=0 与 NaN 均 typeof number → 通过（现状）', async () => {
    expect((await validator.validateConfig({ id: 'p', enabled: true, priority: 0 })).valid).toBe(true);
    expect((await validator.validateConfig({ id: 'p', enabled: true, priority: NaN })).valid).toBe(true);
  });
});
