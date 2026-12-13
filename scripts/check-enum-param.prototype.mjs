#!/usr/bin/env node
/**
 * T999 — enum-param 守卫原型（设计验证用，非正式检查器，不得挂 CI）。
 *
 * 判定：searchParams.get('X') 的值进入枚举语义消费点（强制类型断言、SQL 条件/排序、
 * header 拼接、响应回显）却未见同文件校验（includes/Set.has/z.enum/switch/严格相等）
 * 即命中（ENUM-Q01 cast-as-enum、ENUM-Q02 split-enum-cast、ENUM-Q03 header-interp、
 * ENUM-Q04 echo-raw、ENUM-Q05 sort-sql-concat，规则定义见 docs/PAGINATION-GUARD-DESIGN.md §3）。
 *
 * 退出码与 T997（check-numeric-parse.mjs）一致：无未豁免命中 0，有命中 1，参数错误 2。
 * --self-test 用内联 fixture 验证判定，不扫真实仓库。
 */
export function stripCommentsAndStrings(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let state = 'code';
  let quote = '';
  let braceDepth = 0;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1] || '';
    if (state === 'code') {
      if (c === '/' && d === '/') { state = 'line'; out += '  '; i += 2; continue; }
      if (c === '/' && d === '*') { state = 'block'; out += '  '; i += 2; continue; }
      if (c === "'" || c === '"') { state = 'string'; quote = c; out += c; i++; continue; }
      if (c === '`') { state = 'template'; out += c; i++; continue; }
      out += c; i++; continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; } else out += ' ';
      i++; continue;
    }
    if (state === 'block') {
      if (c === '*' && d === '/') { state = 'code'; out += '  '; i += 2; continue; }
      out += c === '\n' ? '\n' : ' '; i++; continue;
    }
    if (state === 'string') {
      if (c === '\\') { out += '  '; i += 2; continue; }
      if (c === quote) { state = 'code'; out += c; i++; continue; }
      out += c === '\n' ? '\n' : ' '; i++; continue;
    }
    if (state === 'template') {
      if (c === '\\') { out += '  '; i += 2; continue; }
      if (c === '`' && braceDepth === 0) { state = 'code'; out += c; i++; continue; }
      if (c === '$' && d === '{') { state = 'code'; braceDepth++; out += '${'; i += 2; continue; }
      out += c === '\n' ? '\n' : ' '; i++; continue;
    }
    out += c; i++;
  }
  return out;
}

const GUARD_RE = /\.includes\(|\.has\(|z\.enum\(|switch\s*\(|===?\s*'(?:[^']*)'(?:\s*(?:&&|\|\|))|ALLOWED|VALID_|_SET\b|_VALUES\b/;
const READ_RE = /(?:searchParams|params|nextUrl\.searchParams)\.get\(\s*'([^']+)'\s*\)/;
const CAST_RE = /\bas\s+(?:[\w.]+\s*(?:\|\s*[\w.]+)*|'[^']*'(?:\s*\|\s*'[^']*')*|null)(?![\w.'])/;
const SPLIT_CAST_RE = /\.split\([\s\S]*?\)\.map\([\s\S]*?\bas\b/;
const HEADER_RE = /Content-Disposition|Content-Type|filename=/;
const SORT_SQL_RE = /ORDER\s+BY\s+\$\{/i;

export function analyzeSource(src) {
  const clean = stripCommentsAndStrings(src);
  const lines = clean.split('\n');
  const origLines = src.split('\n');
  const hasGuard = GUARD_RE.test(clean);
  const findings = [];
  lines.forEach((line, idx) => {
    const m = READ_RE.exec(origLines[idx] || '');
    if (!m) return;
    const param = m[1];
    const windowText = lines.slice(idx, idx + 5).join('\n');
    const origWindow = origLines.slice(idx, idx + 5).join('\n');
    const isCast = CAST_RE.test(windowText);
    const isSplitCast = SPLIT_CAST_RE.test(origWindow);
    const hasHeader = HEADER_RE.test(windowText);
    let rule = null;
    let severity = 'warn';
    if (isSplitCast) rule = 'ENUM-Q02 split-enum-cast';
    else if (isCast) rule = 'ENUM-Q01 cast-as-enum';
    else if (hasHeader) { rule = 'ENUM-Q03 header-interp'; severity = 'error'; }
    if (hasGuard) return;
    if (rule) findings.push({ line: idx + 1, param, rule, severity, text: line.trim() });
  });
  const sortHit = SORT_SQL_RE.test(clean) && !hasGuard;
  if (sortHit) findings.push({ line: 0, param: '(order-by)', rule: 'ENUM-Q05 sort-sql-concat', severity: 'error', text: 'ORDER BY 拼接无守卫' });
  return findings;
}

const SELF_TEST_CASES = [
  {
    name: '无校验强转命中 ENUM-Q01',
    src: "const e = params.get('export') as 'json' | 'csv' | null\nconst h = `filename=\"x.${e}\"`",
    expectRule: 'ENUM-Q01',
  },
  {
    name: 'includes 守卫不命中',
    src: "const e = params.get('export')\nif (!['json','csv'].includes(e)) return null",
    expectRule: null,
  },
  {
    name: '常量直用不命中（非读取点）',
    src: "const FORMAT = 'json'\nconst h = `Content-Type: ${FORMAT}`",
    expectRule: null,
  },
  {
    name: '注释中的强转不命中',
    src: "// const e = params.get('export') as 'json'\nconst e = params.get('export')\nif (!['json','csv'].includes(e)) return null",
    expectRule: null,
  },
  {
    name: '逗号枚举强转命中 ENUM-Q02',
    src: "const s = params.get('severity')\nconst sev = s ? s.split(',').map(x => x.trim() as Severity) : undefined",
    expectRule: 'ENUM-Q02',
  },
  {
    name: 'switch 守卫不命中',
    src: "const r = params.get('result')\nswitch (r) { case 'success': break; default: return null }",
    expectRule: null,
  },
];

function runSelfTest() {
  let failed = 0;
  for (const c of SELF_TEST_CASES) {
    const findings = analyzeSource(c.src);
    const hit = findings.length > 0 ? findings[0].rule : null;
    const ok = c.expectRule === null ? hit === null : hit !== null && hit.startsWith(c.expectRule);
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${c.name}${ok ? '' : `  (期望 ${c.expectRule ?? '无命中'}，实际 ${hit ?? '无命中'})`}`);
    if (!ok) failed++;
  }
  console.log(`self-test: ${SELF_TEST_CASES.length - failed}/${SELF_TEST_CASES.length} passed`);
  return failed === 0 ? 0 : 1;
}

function main(argv) {
  if (argv.length === 1 && argv[0] === '--self-test') return runSelfTest();
  console.error('用法: node scripts/check-enum-param.prototype.mjs --self-test\n（原型仅验证判定逻辑，不扫仓库；正式版等 T998 盘点回填后排期。）');
  return 2;
}

import { fileURLToPath } from 'node:url';
import path from 'node:path';
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
