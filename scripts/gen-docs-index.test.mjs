/**
 * R332-B 自测：scripts/gen-docs-index.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs / scripts/audit-api-test-coverage.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖，样本仓库建在系统临时目录
 * （**不依赖真实 docs/ 目录与真实 docs/INDEX.md** —— 兄弟任务 R332-C 会写
 * docs/INDEX.md 的自动区块，测试必须自洽、可复现）。
 *
 * 运行：node --test scripts/gen-docs-index.test.mjs
 *
 * 隔离方案（关键）：
 *   scripts/gen-docs-index.mjs 的仓库根同样由脚本自身位置推导：
 *       const __dirname = path.dirname(fileURLToPath(import.meta.url))
 *       const ROOT = path.resolve(__dirname, '..')
 *   没有路径参数/环境变量可覆盖，因此测试采用「**临时最小仓库 + 复制脚本**」方案：
 *   把脚本原样复制到 <tmp>/scripts/gen-docs-index.mjs，脚本推导出的 ROOT 即变成 <tmp>，
 *   再在 <tmp>/docs 下造 markdown 与 INDEX.md。脚本本体零改动，真实仓库零影响。
 *   git 依赖：脚本用 `git ls-files --cached -- docs` 取已跟踪文件；临时目录不在 git 仓内，
 *   命令失败后脚本按设计回退到「磁盘遍历」（walk(DOCS)），因此用例自洽且不依赖 git 状态。
 *
 * 覆盖：
 *   - 正向：--write 后 --check 退出 0（幂等）
 *   - 负向：磁盘有新增文档 → --check 退出 1（漂移）
 *   - 负向：INDEX.md 缺失标记区块 → --check / --write 均退出 1
 *   - 负向：INDEX.md 文件不存在 → --check 退出 1
 *   - 分支：--check 优先于 --json（--check --json 仍是硬门禁，退出 1 且不输出 JSON）
 *   - 分支：--json 输出结构、--write 幂等性、手工正文不被覆盖
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'gen-docs-index.mjs');

const START = '<!-- AUTO-DOCS-INDEX:START -->';
const END = '<!-- AUTO-DOCS-INDEX:END -->';

/**
 * 造一个临时最小仓库：复制被测脚本 + 造 docs/ 目录与 INDEX.md。
 * @param {{docs?: Record<string,string>, index?: string|null}} opts
 *   docs: 相对 docs/ 的文件（内容即文件内容）
 *   index: INDEX.md 全文；null = 不创建 INDEX.md
 * @returns {string} 临时仓库根绝对路径
 */
function makeRepo(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r332b-docindex-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'gen-docs-index.mjs'));
  fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
  for (const [rel, content] of Object.entries(opts.docs ?? {})) {
    const abs = path.join(dir, 'docs', rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  if (opts.index !== null) {
    fs.writeFileSync(
      path.join(dir, 'docs', 'INDEX.md'),
      opts.index ?? `# Index\n\n${START}\n旧内容\n${END}\n\n手工正文应保留\n`,
    );
  }
  return dir;
}

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function runCli(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'gen-docs-index.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

// ---------- 正向 ----------
test('R332-B: --write 写入自动区块后 --check 退出 0（幂等）', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n', 'sub/b.md': '# B\n' } });
  try {
    const w = runCli(['--write'], root);
    assert.equal(w.code, 0, `--write 应退出 0：${w.stdout}${w.stderr}`);
    assert.match(w.stdout, /已更新/);
    const c = runCli(['--check'], root);
    assert.equal(c.code, 0, `--check 应退出 0：${c.stdout}${c.stderr}`);
    assert.match(c.stdout, /自动区块与磁盘现状一致/);
    // 幂等：再 --write 再 --check 仍为 0，且区块内容不变
    const before = fs.readFileSync(path.join(root, 'docs', 'INDEX.md'), 'utf8');
    const w2 = runCli(['--write'], root);
    assert.equal(w2.code, 0);
    const after = fs.readFileSync(path.join(root, 'docs', 'INDEX.md'), 'utf8');
    assert.equal(after, before, '重复 --write 必须是幂等的');
    assert.equal(runCli(['--check'], root).code, 0);
  } finally { rm(root); }
});

test('R332-B: --write 只替换自动区块，手工正文原样保留', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' } });
  try {
    assert.equal(runCli(['--write'], root).code, 0);
    const idx = fs.readFileSync(path.join(root, 'docs', 'INDEX.md'), 'utf8');
    assert.ok(idx.includes('手工正文应保留'), '手工正文不得被覆盖');
    const s = idx.indexOf(START);
    const e = idx.indexOf(END);
    assert.ok(s !== -1 && e !== -1 && e > s, '自动区块标记必须存在且顺序正确');
    const block = idx.slice(s + START.length, e);
    assert.match(block, /本区块由 `node scripts\/gen-docs-index\.mjs --write` 自动生成/);
    assert.match(block, /`a\.md`/);
  } finally { rm(root); }
});

// ---------- 负向 ----------
test('R332-B（负向）: 磁盘新增文档 → --check 退出 1 并提示漂移', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' } });
  try {
    assert.equal(runCli(['--write'], root).code, 0);
    assert.equal(runCli(['--check'], root).code, 0, '写入后应先为一致');
    // 新增一篇文档 → 清单漂移
    fs.writeFileSync(path.join(root, 'docs', 'new.md'), '# NEW\n');
    const r = runCli(['--check'], root);
    assert.equal(r.code, 1, `新增文档后 --check 应退出 1，实际 ${r.code}`);
    assert.match(r.stderr, /已漂移/);
    // 重新 --write 后恢复一致
    assert.equal(runCli(['--write'], root).code, 0);
    assert.equal(runCli(['--check'], root).code, 0);
  } finally { rm(root); }
});

test('R332-B（负向）: INDEX.md 缺少 AUTO-DOCS-INDEX 标记 → --check 与 --write 均退出 1', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' }, index: '# Index\n\n没有任何标记\n' });
  try {
    const c = runCli(['--check'], root);
    assert.equal(c.code, 1, '缺标记时 --check 不得退出 0');
    assert.match(c.stderr, /缺少 AUTO-DOCS-INDEX 标记区块/);
    const w = runCli(['--write'], root);
    assert.equal(w.code, 1, '缺标记时 --write 不得退出 0');
    assert.match(w.stderr, /缺少 AUTO-DOCS-INDEX 标记区块/);
  } finally { rm(root); }
});

test('R332-B（负向）: docs/INDEX.md 不存在 → --check 退出 1', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' }, index: null });
  try {
    const r = runCli(['--check'], root);
    assert.equal(r.code, 1, 'INDEX.md 缺失时 --check 不得退出 0');
    assert.match(r.stderr, /docs\/INDEX\.md 不存在/);
  } finally { rm(root); }
});

test('R332-B（负向）: --check 优先于 --json（--check --json 仍是硬门禁）', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' } });
  try {
    // 索引内容故意写成过期状态
    const r = runCli(['--check', '--json'], root);
    assert.equal(r.code, 1, '--check --json 必须以门禁退出码结束');
    assert.match(r.stderr, /已漂移/);
    assert.doesNotMatch(r.stdout, /"total"/, '--check 命中时不应输出 JSON 清单');
  } finally { rm(root); }
});

// ---------- 分支 ----------
test('R332-B: --json 输出结构完整且被 JSON.parse 可解析', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n', 'sub/b.md': '# B\n' } });
  try {
    const r = runCli(['--json'], root);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(typeof j.total, 'number');
    assert.ok(Array.isArray(j.rootFiles));
    assert.ok(Array.isArray(j.dirs));
    assert.ok(j.rootFiles.includes('a.md'));
    assert.ok(j.dirs.includes('sub'));
    assert.ok(j.byDir.sub.files.includes('sub/b.md'));
  } finally { rm(root); }
});

test('R332-B: 无参数时输出预览区块（stdout）且退出 0', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' } });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /本区块由 `node scripts\/gen-docs-index\.mjs --write` 自动生成/);
    assert.match(r.stdout, /`a\.md`/);
  } finally { rm(root); }
});

test('R332-B: 测试不触碰真实仓库文件（隔离性自检）', () => {
  const root = makeRepo({ docs: { 'a.md': '# A\n' } });
  try {
    const copied = fs.readFileSync(path.join(root, 'scripts', 'gen-docs-index.mjs'), 'utf8');
    const source = fs.readFileSync(SOURCE_SCRIPT, 'utf8');
    assert.equal(copied, source, '被测脚本本体不得被测试改写');
    assert.equal(fs.existsSync(path.join(root, 'docs', 'INDEX.md')), true);
  } finally { rm(root); }
});
