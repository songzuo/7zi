/**
 * Tests for scripts/dev-task-health-summary.* + fallback pure utils.
 *
 * 并行任务脚本 `scripts/dev-task-health-summary.mjs` 尚未生成时，本测试不会硬造脚本，
 * 而是测试现有未修改（git status 干净）的纯工具模块：
 *   - src/lib/utils/math.ts   (clamp / mapRange / lerp)
 *   - src/lib/utils/format.ts (formatFileSize / formatNumber)
 * 选择理由：目标文件 7zi-frontend/src/core/utils/utils.ts 在 git status 中为已修改，
 * 按任务约束避开；上述两文件未修改、无 I/O 副作用、Node 22 可直接 import。
 * 脚本一旦出现，健康摘要的 --json 校验用例会自动启用（不再 skip）。
 *
 * 运行: node --test scripts/dev-task-health-summary.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const healthScript = path.join(root, 'scripts', 'dev-task-health-summary.mjs');

// ---------- 若并行脚本已生成：校验 --json 输出 ----------
test('dev-task-health-summary --json 输出合法且包含预期字段', { skip: !existsSync(healthScript) && 'health script not generated yet' }, () => {
  const r = spawnSync(process.execPath, [healthScript, '--json'], { cwd: root, encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const data = JSON.parse(r.stdout);
  assert.equal(typeof data, 'object');
  assert.ok(data !== null);
  // 与并行脚本实际输出对齐的预期字段
  assert.ok(!Number.isNaN(Date.parse(data.generatedAt)), `generatedAt 应为 ISO 时间: ${data.generatedAt}`);
  assert.equal(data.repoRoot, root);
  assert.equal(typeof data.node?.version, 'string');
  assert.ok(data.node.version.startsWith('v'));
  assert.equal(typeof data.system?.hostname, 'string');
  assert.ok(data.system.cpuCount > 0);
  assert.ok(data.memory.totalBytes > 0 && data.memory.usedPercent >= 0 && data.memory.usedPercent <= 100);
  assert.ok(data.disk.totalBytes > 0 && data.disk.usedPercent >= 0 && data.disk.usedPercent <= 100);
  assert.equal(data.git.isGitRepo, true);
  assert.ok(typeof data.git.branch === 'string' && data.git.branch.length > 0);
  assert.ok(Number.isInteger(data.git.totalChanged) && data.git.totalChanged >= 0);
  assert.ok(Number.isInteger(data.git.modified) && Number.isInteger(data.git.untracked));
});

// ---------- 回退：未修改纯工具模块 math.ts ----------
test('math.clamp 边界行为', async () => {
  const { clamp } = await import(path.join(root, 'src/lib/utils/math.ts'));
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(0, 0, 10), 0);
});

test('math.mapRange / lerp 线性映射', async () => {
  const { mapRange, lerp } = await import(path.join(root, 'src/lib/utils/math.ts'));
  assert.equal(mapRange(5, 0, 10, 0, 100), 50);
  assert.equal(mapRange(0.5, 0, 1, 0, 360), 180);
  assert.equal(lerp(0, 100, 0.5), 50);
  assert.equal(lerp(10, 20, 0), 10);
  assert.equal(lerp(10, 20, 1), 20);
});

// ---------- 回退：未修改纯工具模块 format.ts ----------
test('format.formatFileSize 常见单位与非法输入', async () => {
  const { formatFileSize } = await import(path.join(root, 'src/lib/utils/format.ts'));
  assert.equal(formatFileSize(1024), '1.0 KB');
  assert.equal(formatFileSize(1048576), '1.0 MB');
  assert.equal(formatFileSize(NaN), 'NaN B');
  assert.equal(formatFileSize(Infinity), 'Infinity B');
  assert.equal(formatFileSize(-1024), '-1.0 KB');
});

test('format.formatNumber 千分位与负数/小数', async () => {
  const { formatNumber } = await import(path.join(root, 'src/lib/utils/format.ts'));
  assert.equal(formatNumber(1000000), '1,000,000');
  assert.equal(formatNumber(1000000, '.'), '1.000.000');
  assert.equal(formatNumber(-1234567.89), '-1,234,567.89');
  assert.equal(formatNumber(0), '0');
});
