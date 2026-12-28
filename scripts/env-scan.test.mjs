/**
 * R339-C：scripts/env-scan.mjs 单元测试
 *
 * 风格：node:test + node:assert/strict，零新增依赖，直接 import 被测模块。
 * 以当前磁盘版本 env-scan.mjs 为准（R339-B 并行中可能补充 case-insensitive EXCLUDED_DIRS）。
 *
 * 运行：node --test scripts/env-scan.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { collectSourceFiles, EXCLUDED_DIRS, collectDeploymentEnvRefs } from './env-scan.mjs';

function makeTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r339c-envscan-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}

function rels(root, list) {
  return list.map((f) => path.relative(root, f)).sort();
}

// ---------- collectSourceFiles ----------

test('env-scan: collectSourceFiles 返回非空字符串数组', () => {
  const root = makeTree({ 'src/main.ts': '' });
  try {
    const out = collectSourceFiles(root);
    assert.ok(Array.isArray(out));
    assert.ok(out.length > 0);
    assert.strictEqual(typeof out[0], 'string');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectSourceFiles 每条返回的路径是绝对路径（以 / 开头）', () => {
  const root = makeTree({ 'sub/dir/file.js': '' });
  try {
    const out = collectSourceFiles(root);
    for (const p of out) {
      assert.ok(p.startsWith('/'), `路径应以 / 开头: ${p}`);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectSourceFiles({ignoreDirs:["node_modules"]}) 结果长度 ≤ 原始调用结果长度', () => {
  const root = makeTree({
    'keep.ts': '',
    'node_modules/pkg/x.ts': '',
  });
  try {
    const withIgnore = collectSourceFiles(root, { ignoreDirs: ['node_modules'] });
    const withoutIgnore = collectSourceFiles(root);
    assert.ok(withIgnore.length <= withoutIgnore.length);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: node_modules 下的文件被排除', () => {
  const root = makeTree({
    'src/main.ts': '',
    'node_modules/pkg/x.ts': '',
  });
  try {
    const out = collectSourceFiles(root);
    assert.ok(!out.some((p) => p.includes('node_modules')), '不应包含 node_modules 下的文件');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectSourceFiles 在不存在的根目录返回空数组', () => {
  assert.deepEqual(
    collectSourceFiles(path.join(os.tmpdir(), 'r339c-definitely-missing-xyz')),
    [],
  );
});

test('env-scan: opts.ignoreDirs 生效', () => {
  const root = makeTree({
    'keep.ts': '',
    'skipme/x.ts': '',
    'botmem/y.ts': '',
  });
  try {
    assert.deepEqual(
      rels(root, collectSourceFiles(root, { ignoreDirs: ['botmem'] })),
      ['keep.ts', 'skipme/x.ts'],
    );
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- EXCLUDED_DIRS ----------

test('env-scan: EXCLUDED_DIRS 是 Set 实例', () => {
  assert.ok(EXCLUDED_DIRS instanceof Set);
});

test('env-scan: EXCLUDED_DIRS 包含关键目录', () => {
  for (const d of ['node_modules', '.git', 'dist', 'coverage']) {
    assert.ok(EXCLUDED_DIRS.has(d), `EXCLUDED_DIRS 应含 ${d}`);
  }
});

test('env-scan: EXCLUDED_DIRS 包含 .cache（当前磁盘版本）', () => {
  assert.ok(EXCLUDED_DIRS.has('.cache'), 'EXCLUDED_DIRS 应含 .cache');
});

// ---------- 负向 ----------

test('env-scan: 负向 —— node_modules 下文件不应出现在结果中', () => {
  const root = makeTree({
    'src/main.ts': '',
    'node_modules/pkg/x.ts': '',
  });
  try {
    const out = collectSourceFiles(root);
    assert.equal(out.some((p) => p.includes('node_modules')), false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: 负向 —— 忽略目录参数应减少返回的文件数', () => {
  const root = makeTree({
    'keep.ts': '',
    'skipme/x.ts': '',
  });
  try {
    const original = collectSourceFiles(root);
    const ignored = collectSourceFiles(root, { ignoreDirs: ['skipme'] });
    assert.ok(ignored.length < original.length);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
