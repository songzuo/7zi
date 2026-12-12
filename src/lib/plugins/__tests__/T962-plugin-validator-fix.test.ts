/**
 * T962 (R196-C) — PluginSandbox / PluginValidator 两处真实缺陷修复回归测试
 *
 * 缺陷 1：PluginSandbox.validate 的危险模式正则 `/==(?!=)/` 对 `===` 会误报一条
 *         "Consider using === instead of ==" 警告（从第 2 个 `=` 起开始匹配）。
 *         修复：改为 `/(?<![=!])==(?!=)/`，区分 `==` 与 `===` / `!==`，
 *         且不误伤 `!=` / `>=` / `<=`。
 *
 * 缺陷 2：PluginValidator.validateConfig 用 `limits.maxMemory &&` 判定，
 *         0 / '' / false 被短路放行，负数也不被拒；
 *         与 config.ts 的 validatePluginConfig 口径不一致。
 *         修复：抽出 src/lib/plugins/limits.ts 作为单一事实源，
 *         两处共用同一套判定（undefined/null 缺省、0 合法、负数与非数字被拒）。
 */
import { describe, it, expect, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PluginSandbox } from '../PluginSandbox';
import { PluginValidator } from '../marketplace/PluginValidator';
import { validatePluginConfig } from '../config';

const sandbox = new PluginSandbox();
const validator = new PluginValidator();

const eqWarning = 'Consider using === instead of ==';

describe('PluginSandbox.validate —— == 警告正则（R196-C 修 1）', () => {
  it('`===` 不再误报 == 警告', async () => {
    const r = await sandbox.validate('const ok = a === b;');
    expect(r.warnings.map(w => w.message)).not.toContain(eqWarning);
    expect(r.warnings).toEqual([]);
    expect(r.valid).toBe(true);
  });

  it('`!==` 不再误报 == 警告（负向后顾挡掉前随 `!`）', async () => {
    const r = await sandbox.validate('const ok = a !== b;');
    expect(r.warnings.map(w => w.message)).not.toContain(eqWarning);
    expect(r.warnings).toEqual([]);
  });

  it('`!=` / `>=` / `<=` 不产生 == 警告', async () => {
    for (const code of [
      'const ok = a != b;',
      'const ok = a >= b;',
      'const ok = a <= b;',
      'const ok = a != b && c >= d && e <= f;',
    ]) {
      const r = await sandbox.validate(code);
      expect(r.warnings.map(w => w.message)).not.toContain(eqWarning);
      expect(r.warnings).toEqual([]);
    }
  });

  it('真实 `==` 仍被报出警告（且只报首处）', async () => {
    const r = await sandbox.validate('if (a == b) {}\nif (c == d) {}');
    const eqWarnings = r.warnings.filter(w => w.message === eqWarning);
    expect(eqWarnings).toHaveLength(1);
    expect(eqWarnings[0].line).toBe(1);
    // 仍是警告而非错误，不影响 valid
    expect(r.valid).toBe(true);
  });

  it('`===` 与 `==` 混用时只报真正的 `==` 那一处', async () => {
    const r = await sandbox.validate('const x = a === b;\nconst y = c == d;');
    const eqWarnings = r.warnings.filter(w => w.message === eqWarning);
    expect(eqWarnings).toHaveLength(1);
    expect(eqWarnings[0].line).toBe(2);
  });
});

describe('PluginValidator.validateCode —— == / != 警告正则（R196-C 修 1 同源）', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const makeDir = (code: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't962-'));
    dirs.push(dir);
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ id: 'p', name: 'p', version: '1.0.0' }));
    fs.writeFileSync(path.join(dir, 'index.js'), code);
    return dir;
  };

  it('`===` 不再产生 == 警告', async () => {
    const r = await validator.validateCode(makeDir('if (a === b) {}'));
    expect(r.warnings.map(w => w.message)).not.toContain(eqWarning);
  });

  it('`!=` 仍产生 != 警告，`!==` 不产生 != 警告', async () => {
    const loose = await validator.validateCode(makeDir('if (a != b) {}'));
    expect(loose.warnings.map(w => w.message)).toContain('Consider using !== instead of !=');

    const strict = await validator.validateCode(makeDir('if (a !== b) {}'));
    expect(strict.warnings.map(w => w.message)).not.toContain('Consider using !== instead of !=');
  });

  it('`>=` / `<=` 不产生 == 或 != 警告', async () => {
    const r = await validator.validateCode(makeDir('if (a >= b) {} if (c <= d) {}'));
    expect(r.warnings).toEqual([]);
  });

  it('真实 `==` 仍产生 == 警告', async () => {
    const r = await validator.validateCode(makeDir('if (a == b) {}'));
    expect(r.warnings.map(w => w.message)).toContain(eqWarning);
  });
});

describe('limits 口径 —— PluginValidator 与 config.ts 一致（R196-C 修 2）', () => {
  it('maxMemory = 0 两处都视为合法', async () => {
    const vr = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: 0 } });
    expect(vr.valid).toBe(true);
    expect(vr.errors).toEqual([]);

    const cr = validatePluginConfig({
      id: 'p',
      enabled: true,
      limits: { maxMemory: 0 },
    } as never);
    expect(cr.valid).toBe(true);
    expect(cr.errors).toEqual([]);
  });

  it('maxMemory 为负数两处都被拒，且错误信息口径一致', async () => {
    const vr = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: -1 } });
    expect(vr.valid).toBe(false);
    expect(vr.errors).toContainEqual({
      field: 'limits.maxMemory',
      message: 'maxMemory must be a positive number',
    });

    const cr = validatePluginConfig({
      id: 'p',
      enabled: true,
      limits: { maxMemory: -1 },
    } as never);
    expect(cr.valid).toBe(false);
    expect(cr.errors).toContain('maxMemory must be a positive number');
  });

  it('maxMemory 为 undefined / 缺省时两处都放行', async () => {
    const vr = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: undefined } });
    expect(vr.valid).toBe(true);
    expect(vr.errors).toEqual([]);

    const vr2 = await validator.validateConfig({ id: 'p', enabled: true });
    expect(vr2.valid).toBe(true);

    const cr = validatePluginConfig({ id: 'p', enabled: true } as never);
    expect(cr.valid).toBe(true);
    expect(cr.errors).toEqual([]);
  });

  it('maxMemory 非数字（空串 / 布尔）两处都被拒——不再被 truthy 短路放行', async () => {
    for (const bad of ['', false, true, '512mb']) {
      const vr = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxMemory: bad } });
      expect(vr.valid).toBe(false);
      expect(vr.errors).toContainEqual({
        field: 'limits.maxMemory',
        message: 'maxMemory must be a number',
      });

      const cr = validatePluginConfig({
        id: 'p',
        enabled: true,
        limits: { maxMemory: bad },
      } as never);
      expect(cr.valid).toBe(false);
      expect(cr.errors).toContain('maxMemory must be a number');
    }
  });

  it('maxCpuTime 与 maxMemory 口径相同', async () => {
    const vr = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxCpuTime: -5 } });
    expect(vr.valid).toBe(false);
    expect(vr.errors).toContainEqual({
      field: 'limits.maxCpuTime',
      message: 'maxCpuTime must be a positive number',
    });

    const ok = await validator.validateConfig({ id: 'p', enabled: true, limits: { maxCpuTime: 0 } });
    expect(ok.valid).toBe(true);
  });
});
