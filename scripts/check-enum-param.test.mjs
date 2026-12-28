/**
 * R335-B 自测：scripts/check-enum-param.prototype.mjs（枚举参数守卫原型 T999）
 *
 * 风格沿用 scripts/check-env-example.test.mjs：仅 node:test + node:assert/strict，零新增依赖。
 *
 * 该脚本**已导出** stripCommentsAndStrings / analyzeSource → 直接 import 做单测，
 * 被测脚本本体零改动。
 * 另测 CLI 契约（无参 → exit 2；--self-test → exit 0 且输出含当前 self-test 通过数）。
 *
 * 注意：analyzeSource 的 stripCommentsAndStrings 会把字符串字面量内容抹成空格，
 * 因此断言针对「规则命中 / 不命中」，不断言被抹掉的字面量文本本身。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  stripCommentsAndStrings,
  analyzeSource,
} from './check-enum-param.prototype.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'check-enum-param.prototype.mjs');

/** 运行原型 CLI，返回 { status, output }。 */
function runCli(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf-8',
    timeout: 60_000,
  });
  assert.equal(res.error, undefined, `子进程启动失败：${res.error?.message}`);
  return { status: res.status, output: `${res.stdout || ''}\n${res.stderr || ''}` };
}

// —— stripCommentsAndStrings ——

test('stripCommentsAndStrings 抹掉行注释内容（保留换行与行数）', () => {
  const src = "const a = 1; // this is a secret comment\nconst b = 2;";
  const out = stripCommentsAndStrings(src);
  assert.ok(!out.includes('secret comment'), `行注释未被抹除：${out}`);
  assert.ok(out.includes('const a = 1;'));
  assert.ok(out.includes('const b = 2;'));
  assert.equal(out.split('\n').length, src.split('\n').length);
});

test('stripCommentsAndStrings 抹掉块注释内容', () => {
  const src = 'const a = 1; /* block comment\n   with secret words */ const b = 2;';
  const out = stripCommentsAndStrings(src);
  assert.ok(!out.includes('secret words'), `块注释未被抹除：${out}`);
  assert.ok(out.includes('const a = 1;'));
  assert.ok(out.includes('const b = 2;'));
});

test('stripCommentsAndStrings 抹掉字符串字面量内容（保留引号）', () => {
  const src = 'const a = "super secret value"; const b = 2;';
  const out = stripCommentsAndStrings(src);
  assert.ok(!out.includes('super secret value'), `字符串字面量未被抹除：${out}`);
  assert.ok(out.includes('"'), '引号本身应保留');
  assert.ok(out.includes('const b = 2;'));
});

test('stripCommentsAndStrings 抹掉模板字符串字面量内容但保留 ${} 插值', () => {
  const src = 'const a = `tpl secret ${value}`;';
  const out = stripCommentsAndStrings(src);
  assert.ok(!out.includes('tpl secret'), `模板字面量未被抹除：${out}`);
  assert.ok(out.includes('${value}'), '模板插值应保留');
});

// —— analyzeSource ——

test('analyzeSource：无守卫的 as \'a\'|\'b\' 强转 → ENUM-Q01', () => {
  const src = "const e = params.get('export') as 'json' | 'csv' | null";
  const findings = analyzeSource(src);
  assert.equal(findings.length, 1);
  assert.match(findings[0].rule, /^ENUM-Q01/);
  assert.equal(findings[0].param, 'export');
});

test('analyzeSource：split(\',\').map(x => x as Enum) → ENUM-Q02（优先级高于 Q01）', () => {
  const src =
    "const s = params.get('severity')\n" +
    "const sev = s ? s.split(',').map(x => x.trim() as Severity) : undefined";
  const findings = analyzeSource(src);
  assert.equal(findings.length, 1);
  assert.match(findings[0].rule, /^ENUM-Q02/);
  assert.ok(!findings[0].rule.startsWith('ENUM-Q01'), 'Q02 应优先于 Q01');
  assert.equal(findings[0].param, 'severity');
});

test('analyzeSource：同一窗口内 Q02 与 Q01 同时可判时仍取 Q02', () => {
  const src =
    "const s = params.get('export')\n" +
    "const e = s.split(',').map(x => x as 'json' | 'csv')";
  const findings = analyzeSource(src);
  assert.ok(findings.length >= 1);
  assert.match(findings[0].rule, /^ENUM-Q02/);
});

test('analyzeSource：有 includes 守卫 → 空 findings', () => {
  const src =
    "const e = params.get('export')\n" +
    "if (!['json','csv'].includes(e)) return null";
  assert.deepEqual(analyzeSource(src), []);
});

test('analyzeSource：注释里的强转 → 空 findings', () => {
  const src =
    "// const e = params.get('export') as 'json' | 'csv'\n" +
    "const e = params.get('export')\n" +
    "console.log(e)";
  assert.deepEqual(analyzeSource(src), []);
});

test('analyzeSource：ORDER BY ${...} 无守卫 → ENUM-Q05 且 severity = error', () => {
  const src = 'const sql = `SELECT * FROM t WHERE id = ${id} ORDER BY ${sortCol}`';
  const findings = analyzeSource(src);
  const q05 = findings.find((f) => f.rule.startsWith('ENUM-Q05'));
  assert.ok(q05, `未命中 ENUM-Q05：${JSON.stringify(findings)}`);
  assert.equal(q05.severity, 'error');
  assert.equal(q05.param, '(order-by)');
});

test('analyzeSource：ORDER BY ${...} 但存在守卫 → 不命中', () => {
  const src =
    "const ALLOWED = ['name', 'id']\n" +
    'const sql = `SELECT * FROM t ORDER BY ${col}`';
  assert.deepEqual(analyzeSource(src), []);
});

// —— CLI 契约 ——

test('CLI：无参运行 → exit 2 并打印用法', () => {
  const r = runCli([]);
  assert.equal(r.status, 2);
  assert.match(r.output, /--self-test/);
});

test('CLI：--self-test → exit 0 且输出含当前 self-test 通过数 6/6 passed', () => {
  const r = runCli(['--self-test']);
  assert.equal(r.status, 0);
  assert.match(r.output, /self-test:\s*6\/6 passed/);
  assert.ok(!r.output.includes('FAIL'), `self-test 不应出现 FAIL：${r.output}`);
});
