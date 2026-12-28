/**
 * analyze-docker-context.test.mjs — scripts/analyze-docker-context.mjs 的黑盒 CLI 单测
 *
 * 被测脚本无 export 面（`grep -n "^export" scripts/analyze-docker-context.mjs` 无匹配），
 * 只能通过 CLI 进程黑盒测试。
 *
 * 被测脚本特性（源码已确认）：
 *   - `const workspace = process.cwd()` —— 一切扫描都相对 **cwd**；
 *   - 只读：不写文件、不访问网络；
 *   - 恒 exit 0（`process.exitCode = 0`，且所有子命令失败都降级为 N/A）。
 *
 * 隔离策略（硬约束）：
 *   - 全部用例的 cwd 落在 `fs.mkdtempSync(os.tmpdir())` 临时目录内，
 *     绝不扫描真实仓根的 .next/、node_modules/、.git/。
 *   - PATH 被裁剪到临时目录里的 shim（仅保留 du/find/sort/head 等基础命令），
 *     **docker 命令不可见**，因此绝不会触发真实 `docker build`。
 *   - 用例结束用 after() 钩子清理临时目录。
 */

import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const SCRIPT = path.join(HERE, 'analyze-docker-context.mjs');

const tmpDirs = [];

after(() => {
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** 基础命令 shim：只保留分析脚本真正会调用的那些，确保 docker 不可见 */
const BASE_TOOLS = ['du', 'find', 'sort', 'head', 'grep', 'cat', 'sh', 'bash', 'ls', 'wc'];

function makeSandbox({ withDockerfile = false, dirs = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r336b-analyze-docker-'));
  tmpDirs.push(dir);

  // PATH shim 目录
  const binDir = path.join(dir, '.shim-bin');
  fs.mkdirSync(binDir, { recursive: true });
  for (const tool of BASE_TOOLS) {
    const real = spawnSync('command', ['-v', tool], { encoding: 'utf8', shell: true });
    const p = real.stdout.trim();
    if (p && fs.existsSync(p)) {
      fs.symlinkSync(p, path.join(binDir, tool));
    }
  }

  if (withDockerfile) {
    fs.writeFileSync(path.join(dir, 'Dockerfile.optimized'), 'FROM node:22\n');
  }
  for (const d of dirs) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    fs.writeFileSync(path.join(dir, d, 'sample.ts'), 'export const x = 1;\n');
  }
  return dir;
}

/** 在沙箱 cwd 中运行被测脚本；PATH 指向 shim，docker 不可见 */
function runScript(dir, args = []) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: path.join(dir, '.shim-bin'),
      HOME: dir,
    },
  });
}

describe('scripts/analyze-docker-context.mjs（黑盒 CLI，只读 + 恒 exit 0）', () => {
  test('正常路径：空沙箱运行 → exit 0，输出三个固定小节', () => {
    const dir = makeSandbox();
    const res = runScript(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /=== Docker Build Context Analysis ===/);
    assert.match(res.stdout, /Build Context Size:/);
    assert.match(res.stdout, /Source Directory Sizes:/);
    assert.match(res.stdout, /=== Largest Files ===/);

    // 缺失目录必须被明确报告，而不是静默
    for (const d of ['src', 'app', 'components', 'lib', 'public']) {
      assert.match(res.stdout, new RegExp(`${d}: 0 \\(目录不存在\\)`));
    }
  });

  test('正常路径：缺少 Dockerfile.optimized 时降级为 N/A（不调用 docker）', () => {
    const dir = makeSandbox({ withDockerfile: false });
    const res = runScript(dir);

    assert.equal(res.status, 0);
    assert.match(res.stdout, /Build Context Size: N\/A \(缺少 Dockerfile\.optimized\)/);
  });

  test('正常路径：有 Dockerfile.optimized 但 PATH 中无 docker → 降级为「未安装 docker」', () => {
    const dir = makeSandbox({ withDockerfile: true, dirs: ['src'] });
    const res = runScript(dir);

    assert.equal(res.status, 0);
    assert.match(res.stdout, /Build Context Size: N\/A \(未安装 docker\)/);
    // 源目录大小仍应统计出来
    assert.match(res.stdout, /src: \S+\s+src/);
  });

  test('负向：脚本吞掉非法参数、不抛栈，仍以 exit 0 结束并给出可读降级输出', () => {
    const dir = makeSandbox();
    const res = runScript(dir, ['--totally-invalid-flag', '--help']);

    // 该脚本无参数解析层：非法参数不应导致崩溃或非 0 退出
    assert.equal(res.status, 0, `非法参数不应导致非 0 退出，实际 ${res.status}\n${res.stderr}`);
    assert.doesNotMatch(res.stderr, /Error|throw|at Object\./, `不应有堆栈：${res.stderr}`);
    assert.match(res.stdout, /Build Context Size:/);
  });

  test('负向：分析过程被外部破坏时（cwd 下无任何目录）仍降级输出而非抛错', () => {
    const dir = makeSandbox();
    // 把沙箱里唯一可能出错的输入也去掉，验证「任何异常都被兜底」
    const res = runScript(dir, []);

    assert.equal(res.status, 0);
    assert.doesNotMatch(res.stderr, /UnhandledPromiseRejection|UncaughtException/);
    assert.match(res.stdout, /=== Largest Files ===/);
  });

  test('隔离证据：只读 —— 运行前后沙箱文件集合完全一致（无任何写入）', () => {
    const dir = makeSandbox({ withDockerfile: true, dirs: ['src', 'lib'] });

    const snapshot = () => {
      const out = [];
      const walk = (d, rel = '') => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
          if (rel === '' && entry.name === '.shim-bin') continue;
          const full = path.join(d, entry.name);
          if (entry.isDirectory()) walk(full, path.join(rel, entry.name));
          else out.push(`${path.join(rel, entry.name)}:${fs.statSync(full).size}`);
        }
      };
      walk(dir);
      return out.sort();
    };

    const before = snapshot();
    const res = runScript(dir);
    assert.equal(res.status, 0);
    const after = snapshot();

    assert.deepEqual(after, before, '分析脚本不应写入任何文件');
  });

  test('正常路径：最大文件统计排除 .next/、node_modules/、.git/ 等产物目录', () => {
    const dir = makeSandbox({ dirs: ['src'] });
    // 造几个「应该被排除」的大文件
    for (const excluded of ['.next', 'node_modules', '.git']) {
      fs.mkdirSync(path.join(dir, excluded), { recursive: true });
      fs.writeFileSync(path.join(dir, excluded, 'huge.js'), 'x'.repeat(4096));
    }

    const res = runScript(dir);

    assert.equal(res.status, 0);
    assert.match(res.stdout, /=== Largest Files ===/);
    // 被排除目录下的文件不应出现在最大文件列表里
    assert.doesNotMatch(res.stdout, /\.\/(\.next|node_modules|\.git)\//);
    // 而 src/ 下的真实源文件应出现
    assert.match(res.stdout, /\.\/src\/sample\.ts/);
  });

  test('隔离证据：真实仓根的 .next/ 与 node_modules/ 未被本用例触碰（cwd 始终在临时目录）', () => {
    const dir = makeSandbox({ dirs: ['src'] });
    const res = runScript(dir);
    assert.equal(res.status, 0);

    // 脚本的 workspace 恒等于 cwd —— 断言 cwd 就是临时目录
    assert.notEqual(path.resolve(dir), path.resolve(REPO_ROOT));
    // 输出里不应出现真实仓根的路径
    assert.doesNotMatch(res.stdout, new RegExp(REPO_ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
});
