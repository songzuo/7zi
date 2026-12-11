/**
 * T527 — PluginValidator 单元测试
 *
 * 覆盖：manifest schema 校验 / 必填字段缺失 / 版本号格式 / 非法类型与枚举 /
 *      警告与错误分级 / 依赖校验 / 配置校验 / 代码危险模式检测。
 *
 * 实现引用：真实 `src/lib/plugins/marketplace/PluginValidator.ts`（不 mock 被测逻辑）。
 * 仅使用真实临时目录作为外部边界（fs 真实 IO，无 mock）。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { PluginValidator } from '../PluginValidator';

let tmpRoot: string;

function makePluginDir(manifest?: unknown, files?: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(tmpRoot, 'plugin-'));
  if (manifest !== undefined) {
    fs.writeFileSync(
      path.join(dir, 'plugin.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest, null, 2)
    );
  }
  for (const [name, content] of Object.entries(files || {})) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return dir;
}

const VALID_MANIFEST = {
  id: '@scope/my-plugin',
  name: 'My Plugin',
  version: '1.2.3',
  description: 'A test plugin',
  category: 'logging',
  minCoreVersion: '1.0.0',
  maxCoreVersion: '2.0.0',
  dependencies: [{ id: '@scope/dep', version: '1.0.0' }],
};

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't527-validator-'));
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('PluginValidator.validate — 目录结构', () => {
  it('目录不存在时返回 path 错误且无警告', async () => {
    const validator = new PluginValidator();
    const result = await validator.validate(path.join(tmpRoot, 'nope'));
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].field).toBe('path');
    expect(result.warnings).toEqual([]);
  });

  it('缺少 plugin.json 报 manifest 错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(undefined, { 'index.js': 'export default {};' });
    const result = await validator.validate(dir);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.field === 'manifest')).toBe(true);
  });

  it('缺少 index.js/index.ts 报 entry 错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST);
    const result = await validator.validate(dir);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.field === 'entry')).toBe(true);
  });

  it('存在 index.ts 时不报 entry 错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.ts': 'export default {};' });
    const result = await validator.validate(dir);
    expect(result.errors.some((e) => e.field === 'entry')).toBe(false);
  });

  it('缺少 package.json / README.md 属警告不影响 valid', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'export default {};' });
    const result = await validator.validate(dir);
    expect(result.valid).toBe(true);
    const warnFields = result.warnings.map((w) => w.field);
    expect(warnFields).toContain('package');
    expect(warnFields).toContain('readme');
  });

  it('文件齐全时无错误无警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, {
      'index.js': 'export default {};',
      'package.json': '{}',
      'README.md': '# hi',
    });
    const result = await validator.validate(dir);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it('manifest 非法时 validate 把 manifest 错误合并进来', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir('{ broken json', { 'index.js': 'export default {};' });
    const result = await validator.validate(dir);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.message === 'Invalid JSON format')).toBe(true);
  });
});

describe('PluginValidator.validateManifest — 必填字段', () => {
  it('缺少 id 报 "Plugin ID is required"', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ name: 'n', version: '1.0.0' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual({ field: 'id', message: 'Plugin ID is required' });
  });

  it('缺少 name 报 "Plugin name is required"', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ id: 'my-plugin', version: '1.0.0' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({ field: 'name', message: 'Plugin name is required' });
  });

  it('缺少 version 报 "Plugin version is required"', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ id: 'my-plugin', name: 'n' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'version',
      message: 'Plugin version is required',
    });
  });

  it('JSON 非法返回 Invalid JSON format 且无 metadata', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir('{oops');
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([{ field: 'manifest', message: 'Invalid JSON format' }]);
    expect(result.metadata).toBeUndefined();
  });

  it('合法 manifest 返回 metadata 且 valid=true', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST);
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.valid).toBe(true);
    expect(result.metadata?.id).toBe('@scope/my-plugin');
  });
});

describe('PluginValidator — ID / 版本 / 枚举格式', () => {
  it('id 含大写字母判为非法格式', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, id: 'MyPlugin' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({ field: 'id', message: 'Invalid plugin ID format' });
  });

  it('id 带 @scope 前缀合法', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, id: '@openclaw/plugin-log' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors.some((e) => e.field === 'id')).toBe(false);
  });

  it('id 含非法字符（空格）判为非法', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, id: 'my plugin' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors.some((e) => e.message === 'Invalid plugin ID format')).toBe(true);
  });

  it('version 非 semver（两段）报错', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, version: '1.0' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'version',
      message: 'Invalid version format (use semver)',
    });
  });

  it('version 带 prerelease 后缀合法', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, version: '1.0.0-beta.1' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors.some((e) => e.field === 'version')).toBe(false);
  });

  it('version 带 build metadata 合法', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, version: '1.0.0+build.7' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors.some((e) => e.field === 'version')).toBe(false);
  });

  it('非法 category 枚举报错', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, category: 'not-a-category' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'category',
      message: 'Invalid plugin category',
    });
  });

  it('合法 category 枚举不报错', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, category: 'security' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors.some((e) => e.field === 'category')).toBe(false);
  });

  it('非法 minCoreVersion 报错', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, minCoreVersion: 'abc' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'minCoreVersion',
      message: 'Invalid minCoreVersion format',
    });
  });

  it('非法 maxCoreVersion 报错', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, maxCoreVersion: '2.0' });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'maxCoreVersion',
      message: 'Invalid maxCoreVersion format',
    });
  });
});

describe('PluginValidator — 警告分级与依赖', () => {
  it('缺少 description 只产生警告不产生错误', async () => {
    const validator = new PluginValidator();
    const { description, ...noDesc } = VALID_MANIFEST;
    void description;
    const dir = makePluginDir(noDesc);
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.valid).toBe(true);
    expect(result.warnings).toContainEqual({
      field: 'description',
      message: 'Plugin description is recommended',
    });
  });

  it('依赖缺少 id 报依赖错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({ ...VALID_MANIFEST, dependencies: [{ version: '1.0.0' }] });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'dependencies',
      message: 'Dependency ID is required',
    });
  });

  it('依赖版本非法报错并带依赖 id', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({
      ...VALID_MANIFEST,
      dependencies: [{ id: '@scope/dep', version: 'not-semver' }],
    });
    const result = await validator.validateManifest(path.join(dir, 'plugin.json'));
    expect(result.errors).toContainEqual({
      field: 'dependencies',
      message: 'Invalid version for dependency @scope/dep',
    });
  });
});

describe('PluginValidator.validateCode — 危险模式', () => {
  it('代码文件不存在时报 code 错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST);
    const result = await validator.validateCode(dir);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([{ field: 'code', message: 'Plugin code not found' }]);
  });

  it('eval() 被判为错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'const x = eval("1+1");' });
    const result = await validator.validateCode(dir);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.message.includes('eval()'))).toBe(true);
  });

  it('require(child_process) 被判为错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, {
      'index.js': "const cp = require('child_process');",
    });
    const result = await validator.validateCode(dir);
    expect(result.errors.some((e) => e.message.includes('Child process'))).toBe(true);
  });

  it('process.exit 被判为错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'process.exit(1);' });
    const result = await validator.validateCode(dir);
    expect(result.errors.some((e) => e.message.includes('Process exit'))).toBe(true);
  });

  it('__proto__ 被判为原型污染风险', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'obj.__proto__.x = 1;' });
    const result = await validator.validateCode(dir);
    expect(result.errors.some((e) => e.message.includes('Prototype pollution'))).toBe(true);
  });

  it('console.log 只产生警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'console.log("hi");' });
    const result = await validator.validateCode(dir);
    expect(result.valid).toBe(true);
    expect(result.warnings.some((w) => w.message.includes('console.log'))).toBe(true);
  });

  it('var 声明只产生警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'var a = 1;' });
    const result = await validator.validateCode(dir);
    expect(result.valid).toBe(true);
    expect(result.warnings.some((w) => w.message.includes('let or const'))).toBe(true);
  });

  it('宽松等号 == 只产生警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'if (a == b) {}' });
    const result = await validator.validateCode(dir);
    expect(result.warnings.some((w) => w.message.includes('==='))).toBe(true);
  });

  it('严格等号 === 仍会命中 == 警告（实现假阳性，刻画测试）', async () => {
    // 已知实现缺陷：warningPatterns 里 `/==(?!=)/` 会匹配到 "===" 的第 2、3 个字符，
    // 因此严格等号也会被误报为 "Consider using === instead of =="。
    // 此处按真实行为断言，作为回归护栏 + 遗留项记录。
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'if (a === b) {}' });
    const result = await validator.validateCode(dir);
    expect(result.warnings.some((w) => w.message.includes('==='))).toBe(true);
  });

  it('宽松不等号 != 产生警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'if (a != b) {}' });
    const result = await validator.validateCode(dir);
    expect(result.warnings.some((w) => w.message.includes('!=='))).toBe(true);
  });

  it('clean code 无错误无警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(VALID_MANIFEST, { 'index.js': 'export const add = (a: number) => a + 1;' });
    const result = await validator.validateCode(dir);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});

describe('PluginValidator.validateDependencies', () => {
  it('manifest 不存在时报错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir(undefined);
    const result = await validator.validateDependencies(dir, []);
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toBe('plugin.json not found');
  });

  it('必需依赖未安装报错误', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({
      ...VALID_MANIFEST,
      dependencies: [{ id: '@scope/dep', version: '1.0.0' }],
    });
    const result = await validator.validateDependencies(dir, []);
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toBe('Required dependency @scope/dep is not installed');
  });

  it('必需依赖已安装则通过', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({
      ...VALID_MANIFEST,
      dependencies: [{ id: '@scope/dep', version: '1.0.0' }],
    });
    const result = await validator.validateDependencies(dir, ['@scope/dep']);
    expect(result.valid).toBe(true);
  });

  it('可选依赖未安装只产生警告', async () => {
    const validator = new PluginValidator();
    const dir = makePluginDir({
      ...VALID_MANIFEST,
      dependencies: [{ id: '@scope/opt', version: '1.0.0', optional: true }],
    });
    const result = await validator.validateDependencies(dir, []);
    expect(result.valid).toBe(true);
    expect(result.warnings[0].message).toBe('Optional dependency @scope/opt is not installed');
  });
});

describe('PluginValidator.validateConfig', () => {
  it('缺少 id 报错', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({ enabled: true });
    expect(result.valid).toBe(false);
    expect(result.errors[0].message).toBe('Plugin ID is required');
  });

  it('enabled 非布尔报错', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({ id: 'p', enabled: 'yes' });
    expect(result.errors).toContainEqual({
      field: 'enabled',
      message: 'enabled must be a boolean',
    });
  });

  it('priority 非数字报错', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({ id: 'p', enabled: true, priority: 'high' });
    expect(result.errors).toContainEqual({
      field: 'priority',
      message: 'priority must be a number',
    });
  });

  it('limits.maxMemory 非数字报错', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({
      id: 'p',
      enabled: true,
      limits: { maxMemory: '512mb' },
    });
    expect(result.errors).toContainEqual({
      field: 'limits.maxMemory',
      message: 'maxMemory must be a number',
    });
  });

  it('limits.maxCpuTime 非数字报错', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({
      id: 'p',
      enabled: true,
      limits: { maxCpuTime: '10s' },
    });
    expect(result.errors).toContainEqual({
      field: 'limits.maxCpuTime',
      message: 'maxCpuTime must be a number',
    });
  });

  it('合法配置通过且无警告', async () => {
    const validator = new PluginValidator();
    const result = await validator.validateConfig({
      id: 'p',
      enabled: true,
      priority: 10,
      limits: { maxMemory: 100, maxCpuTime: 5 },
    });
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
  });
});
