/**
 * T970 新增测试：scripts/env-scan.mjs + scripts/env-catalog.mjs
 *
 * 选取理由（子代理 T970）：
 *  - 既有唯一 scripts/*.test.mjs 是 dev-task-health-summary.test.mjs（5 例），
 *    其回退部分只测 math/format 纯工具；docs/audit-T643-test-gaps.md 与
 *    docs/test-health-review-2026-12-12.md 均未覆盖 scripts/ 工具脚本层。
 *  - env-scan / env-catalog 是 check-env-example.mjs 的纯函数底座（零副作用、
 *    可在临时目录隔离验证目录排除/测试文件排除/点式与括号式 env 读取两种语法），
 *    且目录登记完整性（重名/级别枚举/条目结构）直接决定 env 示例卡口是否可信。
 *
 * 运行：node --test scripts/env-scan-catalog.test.mjs
 * 零新增依赖：仅 node:test + node:assert/strict + 临时目录。
 *
 * 说明：不改被测源码。catalog 全量不变量断言用「登记集合内部自洽」口径，
 * 不硬编码与源码实时同步的清单数量（避免脆弱），数量下限只做粗下界。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  EXCLUDED_DIRS,
  collectSourceFiles,
  scanEnvUsage,
  parseEnvKeys,
  collectEnvConsumption,
  collectComposeLiteralEnvRefs,
  collectToolingEnvUsage,
} from './env-scan.mjs';
import { GROUPS, LEGACY_ONLY } from './env-catalog.mjs';

function makeTree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't970-envscan-'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
  return dir;
}
const rels = (root, list) => list.map((f) => path.relative(root, f)).sort();

// ---------- collectSourceFiles ----------
test('collectSourceFiles: 只收集源码扩展名，跳过 txt/json/md 等', () => {
  const root = makeTree({
    'a.ts': 'process.env.FOO',
    'b.tsx': '',
    'c.mjs': '',
    'd.txt': 'process.env.BAR',
    'e.json': '{}',
    'f.md': 'process.env.BAZ',
  });
  try {
    assert.deepEqual(rels(root, collectSourceFiles(root)), ['a.ts', 'b.tsx', 'c.mjs']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('collectSourceFiles: EXCLUDED_DIRS 与测试目录被排除', () => {
  const root = makeTree({
    'src/main.ts': '',
    'node_modules/pkg/x.ts': '',
    '.next/build/y.ts': '',
    'dist/z.ts': '',
    'src/__tests__/a.test.ts': '',
    'src/tests/b.ts': '',
    'e2e/c.spec.ts': '',
    'some.spec/d.ts': '', // 边界：含 .spec 的目录名并非 spec 段，不应被误排除
    'spec/e.ts': '', // 纯 spec 目录段应排除
  });
  try {
    assert.deepEqual(rels(root, collectSourceFiles(root)), ['some.spec/d.ts', 'src/main.ts']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('collectSourceFiles: 不存在的根目录返回空数组（错误路径：readdir 失败静默跳过）', () => {
  assert.deepEqual(collectSourceFiles(path.join(os.tmpdir(), 't970-definitely-missing-xyz')), []);
});

test('collectSourceFiles: opts.ignoreDirs / ignoreTop 生效', () => {
  const root = makeTree({
    'keep.ts': '',
    'skipme/x.ts': '',
    'botmem/y.ts': '',
    'bot6/z.ts': '',
  });
  try {
    assert.deepEqual(rels(root, collectSourceFiles(root, { ignoreDirs: ['skipme'] })), ['keep.ts']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- scanEnvUsage ----------
test('scanEnvUsage: 点式 process.env.X 与括号式两种语法均命中，重复引用去重', () => {
  const root = makeTree({
    'src/a.ts': 'const a = process.env.FOO; const b = process.env["BAR"]; const c = process.env.FOO;',
    'src/b.js': 'process.env.BAZ; process.env[\'QUX\']',
  });
  try {
    const usage = scanEnvUsage(root);
    assert.deepEqual([...usage.keys()].sort(), ['BAR', 'BAZ', 'FOO', 'QUX']);
    assert.equal(usage.get('FOO').size, 1, '同一文件两次引用应去重为一个文件集');
    assert.ok([...usage.get('BAR')][0].endsWith(path.join('src', 'a.ts')));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scanEnvUsage: 测试文件、不合规命名与无 env 文件均不产生条目', () => {
  const root = makeTree({
    'src/__tests__/t.ts': 'process.env.IN_TEST',
    'src/env.test.ts': 'process.env.IN_TEST_FILE',
    'src/ok.ts': 'process.env._PRIVATE_OK; process.env.9BAD; const x = 1;',
  });
  try {
    const usage = scanEnvUsage(root);
    assert.equal(usage.has('IN_TEST'), false);
    assert.equal(usage.has('IN_TEST_FILE'), false);
    assert.equal(usage.has('_PRIVATE_OK'), true);
    assert.deepEqual([...usage.keys()], ['_PRIVATE_OK']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('scanEnvUsage: 空目录返回空 Map', () => {
  const root = makeTree({});
  try {
    const usage = scanEnvUsage(root);
    assert.ok(usage instanceof Map);
    assert.equal(usage.size, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// ---------- parseEnvKeys ----------
test('parseEnvKeys: 解析键名（含 export 前缀/行首空格/空行/注释行/非法键名）', () => {
  const root = makeTree({
    '.env.example': [
      '# comment with FAKE=1',
      '',
      'FOO=bar',
      ' export BAZ=qux',
      '  Spaced = spaced-val',
      '9INVALID=nope',
      'EMPTY=',
      'NO_EQUALS_LINE',
      'lower_case=ok',
    ].join('\n'),
  });
  try {
    const keys = parseEnvKeys(path.join(root, '.env.example'));
    assert.deepEqual([...keys].sort(), ['BAZ', 'EMPTY', 'FOO', 'Spaced', 'lower_case']);
    assert.ok(keys.has('FOO'));
    assert.ok(keys.has('EMPTY'));
    assert.ok(keys.has('lower_case'));
    assert.equal(keys.has('FAKE'), false, '注释行不应解析');
    assert.equal(keys.has('9INVALID'), false, '数字开头键名非法');
    assert.equal(keys.has('NO_EQUALS_LINE'), false, '无等号行不应解析');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('parseEnvKeys: 文件不存在返回空 Set（错误路径不抛）', () => {
  const keys = parseEnvKeys(path.join(os.tmpdir(), 't970-missing.env'));
  assert.ok(keys instanceof Set);
  assert.equal(keys.size, 0);
});

// ---------- env-catalog 不变量 ----------
const LEVELS = ['required', 'recommended', 'optional', 'dev'];
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

test('env-catalog: GROUPS 结构与条目四元组合法（非空 title、条目数组、level 枚举、键名规范）', () => {
  assert.ok(Array.isArray(GROUPS) && GROUPS.length > 0);
  for (const g of GROUPS) {
    assert.equal(typeof g.title, 'string');
    assert.ok(g.title.length > 0, `group title 不能为空: ${JSON.stringify(g.title)}`);
    assert.ok(Array.isArray(g.entries) && g.entries.length > 0, `${g.title} 应有条目`);
    for (const e of g.entries) {
      assert.equal(e.length, 4, `${g.title}: 条目应为 [name, desc, level, example] 四元组: ${e[0]}`);
      assert.match(e[0], NAME_RE, `键名不规范: ${e[0]}`);
      assert.ok(LEVELS.includes(e[2]), `${e[0]} 的 level 非法: ${e[2]}`);
      assert.equal(typeof e[1], 'string');
      assert.ok(e[1].length > 0, `${e[0]} 缺说明`);
      assert.equal(typeof e[3], 'string', `${e[0]} 示例值应为字符串`);
    }
  }
});

test('env-catalog: 无重复键名（GROUPS 内部、LEGACY_ONLY 内部、两者之间）', () => {
  const groupNames = GROUPS.flatMap((g) => g.entries.map((e) => e[0]));
  assert.equal(new Set(groupNames).size, groupNames.length, 'GROUPS 存在重名键');
  const legacyNames = LEGACY_ONLY.map((e) => e[0]);
  assert.equal(new Set(legacyNames).size, legacyNames.length, 'LEGACY_ONLY 存在重名键');
  assert.deepEqual(legacyNames.filter((n) => groupNames.includes(n)), [], 'LEGACY_ONLY 与 GROUPS 键名重叠');
});

test('env-catalog: LEGACY_ONLY 条目结构与 GROUPS 同口径', () => {
  for (const e of LEGACY_ONLY) {
    assert.equal(e.length, 4);
    assert.match(e[0], NAME_RE);
    assert.ok(LEVELS.includes(e[2]), `${e[0]} level=${e[2]}`);
  }
});

test('env-catalog: T970 后补登记的健康与工作流变量均已在册', () => {
  const names = new Set([...GROUPS.flatMap((g) => g.entries.map((e) => e[0])), ...LEGACY_ONLY.map((e) => e[0])]);
  for (const name of ['HEALTH_MEMORY_LIMIT_MB', 'HEALTH_PROBE_TIMEOUT_MS', 'WORKFLOW_API_URL']) {
    assert.ok(names.has(name), `${name} 应登记在 env-catalog`);
  }
});

test('env-catalog: 示例值不含疑似真实密钥形态（占位/空串约定）', () => {
  const secretRe = /(sk-[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{20,}\.|-----BEGIN)/;
  const all = [...GROUPS.flatMap((g) => g.entries), ...LEGACY_ONLY];
  for (const [name, , , example] of all) {
    assert.equal(secretRe.test(example), false, `${name} 示例值疑似真实密钥`);
  }
});

test('env-scan EXCLUDED_DIRS 含关键目录', () => {
  for (const d of ['node_modules', '.git', 'dist', 'coverage']) {
    assert.ok(EXCLUDED_DIRS.has(d), `EXCLUDED_DIRS 应含 ${d}`);
  }
});

/* ------------------------------------------------------------------ *
 * R350-C：登记项腐化检测的底座 —— 消费点扫描
 * ------------------------------------------------------------------ */

test('R350-C collectEnvConsumption: 解构式读取 const { X } = process.env 也算消费点', () => {
  const root = makeTree({
    'src/config/email.ts': [
      'const {',
      '  SMTP_HOST,',
      "  SMTP_PORT = '587',",
      '  EMAIL_ALERTING_ENABLED,',
      '  SMTP_REJECT_UNAUTHORIZED: REJECT,',
      '} = process.env;',
      'export const t = process.env.OTHER_VAR;',
      'export const b = process.env["BRACKET_VAR"];',
      '',
    ].join('\n'),
  });
  try {
    const c = collectEnvConsumption(root);
    assert.ok(c.has('SMTP_HOST'), '解构属性名应被识别');
    assert.ok(c.has('EMAIL_ALERTING_ENABLED'));
    assert.ok(c.has('SMTP_PORT'), '带默认值的解构项也算');
    assert.ok(c.has('SMTP_REJECT_UNAUTHORIZED'), '被重命名的解构项取属性名而非本地别名');
    assert.ok(!c.has('REJECT'), '本地别名不是环境变量名');
    assert.ok(c.has('OTHER_VAR') && c.get('OTHER_VAR').via.has('dot'));
    assert.ok(c.has('BRACKET_VAR') && c.get('BRACKET_VAR').via.has('bracket'));
    assert.equal(c.get('SMTP_HOST').via.has('destructure'), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R350-C collectEnvConsumption: scanEnvUsage 的历史口径不变（不含解构式读取）', () => {
  const root = makeTree({
    'src/a.ts': 'const { ONLY_DESTRUCTURED } = process.env; const d = process.env.DOT_VAR;',
  });
  try {
    const usage = scanEnvUsage(root);
    assert.ok(usage.has('DOT_VAR'));
    assert.ok(!usage.has('ONLY_DESTRUCTURED'),
      'scanEnvUsage 历史口径只认 dot/bracket，不得因新增解构而改变');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R350-C collectComposeLiteralEnvRefs: 收集 compose environment 段的字面量注入变量名', () => {
  const root = makeTree({
    'docker-compose.prod.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      - HOSTNAME=0.0.0.0',
      '      - LITERAL_ONLY=1',
      '      - PASSTHROUGH=${PASSTHROUGH}',
      '      MAPPED: "x"',
      '    ports:',
      '      - "3000:3000"',
      '',
    ].join('\n'),
    'deploy/docker/docker-compose.dev.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      - DEV_LITERAL=1',
      '',
    ].join('\n'),
  });
  try {
    const m = collectComposeLiteralEnvRefs(root);
    assert.ok(m.has('HOSTNAME'));
    assert.ok(m.has('LITERAL_ONLY'));
    assert.ok(m.has('MAPPED'));
    assert.ok(m.has('DEV_LITERAL'));
    assert.ok(m.has('PASSTHROUGH'), '`- NAME=${NAME}` 也算编排层在管这个名字');
    assert.ok(!m.has('3000'), 'ports 段不在 environment 段里，不得误收');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R350-C collectToolingEnvUsage: 脚本里的 export/赋值算消费点，比较表达式不算', () => {
  const root = makeTree({
    'scripts/quick-perf-test.sh': [
      'export TOOLING_EXPORTED=false',
      'TOOLING_ASSIGNED=1',
      '# export TOOLING_COMMENTED=1',
      'if [ "$TOOLING_COMPARED" = "1" ]; then echo x; fi',
      '',
    ].join('\n'),
    'scripts/other.ps1': '$env:TOOLING_PS = "1"\n',
  });
  try {
    const m = collectToolingEnvUsage(root, [
      'TOOLING_EXPORTED', 'TOOLING_ASSIGNED', 'TOOLING_COMMENTED',
      'TOOLING_COMPARED', 'TOOLING_PS', 'NOT_PRESENT',
    ]);
    assert.ok(m.has('TOOLING_EXPORTED'));
    assert.ok(m.has('TOOLING_ASSIGNED'));
    assert.ok(!m.has('TOOLING_COMMENTED'), '注释行里的赋值不算消费点');
    assert.ok(!m.has('TOOLING_COMPARED'), '比较表达式不算消费点');
    assert.ok(!m.has('NOT_PRESENT'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('R350-C collectToolingEnvUsage: 候选名单为空时返回空 Map（不做无谓的全仓扫描）', () => {
  const root = makeTree({ 'scripts/a.sh': 'export X=1\n' });
  try {
    const m = collectToolingEnvUsage(root, []);
    assert.equal(m.size, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
