/**
 * T527 — PluginInstaller 单元测试
 *
 * 覆盖：安装流程（下载→校验→解包→注册）、安全扫描拦截、验证失败回滚、
 *      重复安装、版本冲突、卸载、可用更新检查、版本比较、已安装列表。
 *
 * 实现引用：真实 `src/lib/plugins/marketplace/PluginInstaller.ts`（不 mock 被测逻辑）。
 * 仅 mock 外部边界：全局 fetch（网络）。fs 用真实临时目录；解包用真实 tar。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execSync } from 'child_process';
import { PluginInstaller } from '../PluginInstaller';
import { PluginValidator } from '../PluginValidator';
import { PluginSecurity } from '../PluginSecurity';
import type { PluginMarketEntry } from '../../types';

let tmpRoot: string;
let pluginDir: string;
let installer: PluginInstaller;
let loader: {
  getPlugin: ReturnType<typeof vi.fn>;
  unload: ReturnType<typeof vi.fn>;
};

function marketEntry(overrides: Partial<PluginMarketEntry> = {}): PluginMarketEntry {
  return {
    marketplaceId: 'test-plugin',
    id: '@scope/test-plugin',
    name: 'Test Plugin',
    version: '1.0.0',
    description: 'test',
    category: 'logging',
    tags: [],
    author: { name: 'Tester' },
    license: { type: 'MIT' },
    downloadUrl: 'https://example.com/plugin.tar.gz',
    installCount: 0,
    rating: { average: 4.0, count: 1 },
    verified: true,
    featured: false,
    official: false,
    securityScan: { status: 'passed', issues: [], scannedAt: new Date() },
    ...overrides,
  } as PluginMarketEntry;
}

/** 构造一个真实 tar.gz，返回 Buffer */
function buildTarball(files: Record<string, string>): Buffer {
  const stage = fs.mkdtempSync(path.join(tmpRoot, 'stage-'));
  for (const [name, content] of Object.entries(files)) {
    const target = path.join(stage, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  const archive = path.join(tmpRoot, `archive-${Math.random().toString(36).slice(2)}.tar.gz`);
  execSync(`tar -czf ${archive} -C ${stage} .`, { stdio: 'ignore' });
  return fs.readFileSync(archive);
}

function mockFetchOk(buffer: Buffer) {
  global.fetch = vi.fn().mockResolvedValue({
    ok: true,
    statusText: 'OK',
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  }) as unknown as typeof fetch;
}

const VALID_FILES = {
  'plugin.json': JSON.stringify({
    id: '@scope/test-plugin',
    name: 'Test Plugin',
    version: '1.0.0',
    description: 'test',
    category: 'logging',
  }),
  'index.js': 'export const activate = () => {};',
  'package.json': JSON.stringify({ name: 'test-plugin', version: '1.0.0' }),
  'README.md': '# test',
};

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 't527-installer-'));
  pluginDir = path.join(tmpRoot, 'plugins');
  fs.mkdirSync(pluginDir, { recursive: true });
  loader = {
    getPlugin: vi.fn(),
    unload: vi.fn().mockResolvedValue(undefined),
  };
  installer = new PluginInstaller(
    pluginDir,
    loader as never,
    new PluginValidator(),
    new PluginSecurity()
  );
});

afterEach(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
  fs.rmSync(path.join('/tmp', 'plugin-downloads'), { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('PluginInstaller — 安装成功路径', () => {
  it('下载→校验→解包→注册 成功并返回安装路径', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(true);
    expect(result.pluginId).toBe('@scope/test-plugin');
    expect(result.version).toBe('1.0.0');
    expect(result.path).toBe(path.join(pluginDir, '-scope-test-plugin'));
    expect(fs.existsSync(path.join(result.path!, 'plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(result.path!, 'index.js'))).toBe(true);
  });

  it('安装后 isInstalled 返回 true', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    expect(installer.isInstalled('@scope/test-plugin')).toBe(true);
  });

  it('getInstallPath 把 @ 与 / 替换为连字符', () => {
    expect(installer.getInstallPath('@scope/test-plugin')).toBe(
      path.join(pluginDir, '-scope-test-plugin')
    );
  });

  it('下载时使用 downloadUrl', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry({ downloadUrl: 'https://example.com/x.tar.gz' }));
    expect(global.fetch).toHaveBeenCalledWith('https://example.com/x.tar.gz');
  });

  it('临时下载子目录在成功后被清理', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    // 实现只清理 /tmp/plugin-downloads/<plugin-id> 这一层，父目录保留
    expect(fs.existsSync(path.join('/tmp', 'plugin-downloads', '-scope-test-plugin'))).toBe(false);
  });

  it('manifest 缺 README 时安装成功且带 warning', async () => {
    mockFetchOk(buildTarball({ 'plugin.json': VALID_FILES['plugin.json'], 'index.js': VALID_FILES['index.js'] }));
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(true);
    expect(result.warnings?.some((w) => w.includes('readme'))).toBe(true);
  });
});

describe('PluginInstaller — 重复安装与 force', () => {
  it('已安装且未传 force 时拒绝并给出提示', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    const second = await installer.install(marketEntry());
    expect(second.success).toBe(false);
    expect(second.error).toContain('already installed');
  });

  it('force:true 时允许重装', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    const second = await installer.install(marketEntry(), { force: true });
    expect(second.success).toBe(true);
  });
});

describe('PluginInstaller — 安全相关拦截', () => {
  it('marketplace 安全扫描 status=failed 时拒绝安装', async () => {
    const entry = marketEntry({
      securityScan: {
        status: 'failed',
        issues: [{ severity: 'high', message: 'malware' }],
        scannedAt: new Date(),
      },
    });
    const result = await installer.install(entry);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin failed security scan');
    expect(result.securityIssues).toEqual(['malware']);
  });

  it('marketplace 安全扫描 status=warning 时安装成功并带警告', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    const entry = marketEntry({
      securityScan: {
        status: 'warning',
        issues: [{ severity: 'medium', message: 'review me' }],
        scannedAt: new Date(),
      },
    });
    const result = await installer.install(entry);
    expect(result.success).toBe(true);
    expect(result.warnings?.some((w) => w.includes('review me'))).toBe(true);
  });

  it('securityCheck:false 时跳过 marketplace 安全扫描拦截', async () => {
    const entry = marketEntry({
      securityScan: {
        status: 'failed',
        issues: [{ severity: 'high', message: 'malware' }],
        scannedAt: new Date(),
      },
    });
    mockFetchOk(buildTarball(VALID_FILES));
    const result = await installer.install(entry, { securityCheck: false });
    expect(result.success).toBe(true);
  });

  it('代码含 eval() 时本地安全检查失败并回滚安装目录', async () => {
    mockFetchOk(
      buildTarball({
        ...VALID_FILES,
        'index.js': 'const x = eval("1");',
      })
    );
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin security check failed');
    expect(fs.existsSync(installer.getInstallPath('@scope/test-plugin'))).toBe(false);
  });
});

describe('PluginInstaller — 校验失败回滚', () => {
  it('manifest 非法时安装失败且清理安装目录', async () => {
    mockFetchOk(buildTarball({ 'plugin.json': '{ bad json', 'index.js': 'export default {};' }));
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin validation failed');
    expect(fs.existsSync(installer.getInstallPath('@scope/test-plugin'))).toBe(false);
  });

  it('缺少入口文件时安装失败', async () => {
    mockFetchOk(buildTarball({ 'plugin.json': VALID_FILES['plugin.json'] }));
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin validation failed');
  });

  it('下载失败（非 2xx）时安装失败并清理临时目录', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      statusText: 'Not Found',
      arrayBuffer: async () => new ArrayBuffer(0),
    }) as unknown as typeof fetch;
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toContain('Failed to download plugin');
    expect(fs.existsSync(path.join('/tmp', 'plugin-downloads', '-scope-test-plugin'))).toBe(false);
  });

  it('网络异常（fetch reject）时安装失败且不抛异常', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toBe('network down');
  });

  it('归档损坏导致解包失败时安装失败并回滚', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      statusText: 'OK',
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    }) as unknown as typeof fetch;
    const result = await installer.install(marketEntry());
    expect(result.success).toBe(false);
    expect(fs.existsSync(installer.getInstallPath('@scope/test-plugin'))).toBe(false);
  });
});

describe('PluginInstaller.update — 版本冲突与回滚', () => {
  it('插件未安装时报 "Plugin not installed"', async () => {
    loader.getPlugin.mockReturnValue(undefined);
    const result = await installer.update('@scope/test-plugin', marketEntry());
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin not installed');
  });

  it('版本相同且未 force 时报 "already up to date"', async () => {
    loader.getPlugin.mockReturnValue({ metadata: { version: '1.0.0' } });
    const result = await installer.update('@scope/test-plugin', marketEntry({ version: '1.0.0' }));
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin is already up to date');
  });

  it('版本相同时 force:true 允许更新', async () => {
    loader.getPlugin.mockReturnValue({ metadata: { version: '1.0.0' } });
    mockFetchOk(buildTarball(VALID_FILES));
    const result = await installer.update('@scope/test-plugin', marketEntry({ version: '1.0.0' }), {
      force: true,
    });
    expect(result.success).toBe(true);
    expect(result.oldVersion).toBe('1.0.0');
    expect(result.newVersion).toBe('1.0.0');
  });

  it('升级成功时先卸载旧插件并返回变更说明', async () => {
    loader.getPlugin.mockReturnValue({ metadata: { version: '1.0.0' } });
    mockFetchOk(buildTarball(VALID_FILES));
    const result = await installer.update('@scope/test-plugin', marketEntry({ version: '2.0.0' }));
    expect(result.success).toBe(true);
    expect(result.oldVersion).toBe('1.0.0');
    expect(result.newVersion).toBe('2.0.0');
    expect(result.changes?.[0]).toContain('1.0.0');
    expect(loader.unload).toHaveBeenCalledWith('@scope/test-plugin');
  });

  it('新版本安装失败时 update 返回失败', async () => {
    loader.getPlugin.mockReturnValue({ metadata: { version: '1.0.0' } });
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      statusText: 'Not Found',
      arrayBuffer: async () => new ArrayBuffer(0),
    }) as unknown as typeof fetch;
    const result = await installer.update('@scope/test-plugin', marketEntry({ version: '2.0.0' }));
    expect(result.success).toBe(false);
    expect(result.error).toContain('Failed to download plugin');
  });
});

describe('PluginInstaller.uninstall', () => {
  it('插件未安装时报错', async () => {
    loader.getPlugin.mockReturnValue(undefined);
    const result = await installer.uninstall('@scope/test-plugin');
    expect(result.success).toBe(false);
    expect(result.error).toBe('Plugin not installed');
  });

  it('卸载成功后卸载插件并删除目录', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    loader.getPlugin.mockReturnValue({ metadata: { version: '1.0.0' } });
    const result = await installer.uninstall('@scope/test-plugin');
    expect(result.success).toBe(true);
    expect(loader.unload).toHaveBeenCalledWith('@scope/test-plugin');
    expect(fs.existsSync(installer.getInstallPath('@scope/test-plugin'))).toBe(false);
  });
});

describe('PluginInstaller.checkUpdates', () => {
  it('可用版本更高时返回更新项', async () => {
    const updates = await installer.checkUpdates(
      [{ id: '@scope/test-plugin', version: '1.0.0' }],
      [marketEntry({ version: '1.1.0' })]
    );
    expect(updates).toHaveLength(1);
    expect(updates[0].currentVersion).toBe('1.0.0');
    expect(updates[0].latestVersion).toBe('1.1.0');
  });

  it('版本相同则不返回更新项', async () => {
    const updates = await installer.checkUpdates(
      [{ id: '@scope/test-plugin', version: '1.0.0' }],
      [marketEntry({ version: '1.0.0' })]
    );
    expect(updates).toEqual([]);
  });

  it('可用版本更旧则不返回更新项', async () => {
    const updates = await installer.checkUpdates(
      [{ id: '@scope/test-plugin', version: '2.0.0' }],
      [marketEntry({ version: '1.0.0' })]
    );
    expect(updates).toEqual([]);
  });

  it('已安装插件不在市场中时被跳过', async () => {
    const updates = await installer.checkUpdates(
      [{ id: '@scope/ghost', version: '1.0.0' }],
      [marketEntry({ version: '9.0.0' })]
    );
    expect(updates).toEqual([]);
  });

  it('多段版本号按数值比较（1.10.0 > 1.9.0）', async () => {
    const updates = await installer.checkUpdates(
      [{ id: '@scope/test-plugin', version: '1.9.0' }],
      [marketEntry({ version: '1.10.0' })]
    );
    expect(updates).toHaveLength(1);
  });

  it('空输入返回空数组', async () => {
    expect(await installer.checkUpdates([], [])).toEqual([]);
  });
});

describe('PluginInstaller.listInstalled / isInstalled', () => {
  it('未安装时列表为空', () => {
    expect(installer.listInstalled()).toEqual([]);
  });

  it('安装后列表包含 id 与版本', async () => {
    mockFetchOk(buildTarball(VALID_FILES));
    await installer.install(marketEntry());
    const list = installer.listInstalled();
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe('@scope/test-plugin');
    expect(list[0].version).toBe('1.0.0');
  });

  it('非目录条目被忽略', () => {
    fs.writeFileSync(path.join(pluginDir, 'stray.txt'), 'x');
    expect(installer.listInstalled()).toEqual([]);
  });

  it('manifest 非法 JSON 的目录被跳过', () => {
    const dir = path.join(pluginDir, 'broken');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), '{ broken');
    expect(installer.listInstalled()).toEqual([]);
  });

  it('缺少 manifest 的目录被跳过', () => {
    fs.mkdirSync(path.join(pluginDir, 'no-manifest'), { recursive: true });
    expect(installer.listInstalled()).toEqual([]);
  });

  it('manifest 缺 id/version 时回退到目录名与 0.0.0', () => {
    const dir = path.join(pluginDir, 'fallback');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ name: 'x' }));
    const list = installer.listInstalled();
    expect(list[0].id).toBe('fallback');
    expect(list[0].version).toBe('0.0.0');
  });

  it('isInstalled 对未安装插件返回 false', () => {
    expect(installer.isInstalled('@scope/nothing')).toBe(false);
  });
});
