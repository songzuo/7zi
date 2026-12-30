/**
 * R333-B 自测：scripts/check-env-example.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs / scripts/openapi-sync.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖。
 *
 * 隔离方案：
 *   被测脚本的仓库根由脚本自身位置推导
 *       const ROOT = path.resolve(__dirname, '..')
 *   且它 import './env-scan.mjs' 与 './env-catalog.mjs'（相对脚本自身）。
 *   因此测试把这三个文件**原样复制**到 <tmp>/scripts/ 下 → 脚本推导出的 ROOT
 *   变成 <tmp>；再在 <tmp> 下造 src/ 源码、.env.example、.env.production.example。
 *   真实仓库零影响，被测脚本本体零改动。
 *
 * 覆盖：
 *   - 正向：源码用到的变量都在示例文件里声明 → exit 0
 *   - 负向：源码用到但示例文件未声明 → exit 1 且报告能定位到变量名与引用位置
 *   - 负向：示例文件疑似含真实凭据 → exit 1 且报告能定位到文件:行号与 KEY
 *   - 分支：--report 只报告不判失败；--json 输出可解析结构
 *   - 分支：缺少 .env.production.example → exit 2（用法/必需文件错误）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'check-env-example.mjs');
const DEPS = ['env-scan.mjs', 'env-catalog.mjs'];

/** 造最小仓库 fixture：复制脚本 + 依赖 + 写入给定文件。 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r333b-envexample-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-env-example.mjs'));
  for (const dep of DEPS) {
    fs.copyFileSync(path.join(HERE, dep), path.join(dir, 'scripts', dep));
  }
  // R350-C：被测脚本 import 了 scripts/lib/guard-stale.mjs，必须一并复制，
  // 否则 fixture 里的脚本会因找不到模块而崩（exit 1 且无输出）。
  fs.copyFileSync(
    path.join(HERE, 'lib', 'guard-stale.mjs'),
    path.join(dir, 'scripts', 'lib', 'guard-stale.mjs'),
  );
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function runCli(args, cwd) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'check-env-example.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const SRC_USING_TOKEN = `export const url = process.env.MY_SERVICE_TOKEN;
export const other = process.env['MY_OTHER_TOKEN'];
`;

// ---------- 正向：全部声明 → exit 0 ----------
test('CLI: 正向 —— 源码用到的变量均已在示例文件声明 → exit 0 且打印「检查通过」', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：未声明变量 → exit 1 且定位 ----------
test('CLI: 负向 —— 源码使用但 .env.example 未声明 → exit 1，报告定位到变量名与引用文件', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /MY_OTHER_TOKEN/, '报告必须能定位到具体变量名');
    assert.match(r.stdout, /src\/lib\/config\.ts/, '报告必须能定位到引用该变量的文件');
    assert.match(r.stderr, /检查未通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：疑似真实凭据 → exit 1 且定位 ----------
test('CLI: 负向 —— 示例文件疑似含真实凭据 → exit 1，报告定位到文件:行号与 KEY（不打印值）', () => {
  const root = makeRepo({
    'src/lib/config.ts': 'export const t = process.env.MY_SERVICE_TOKEN;\n',
    '.env.example': `MY_SERVICE_TOKEN=\nLEAKED_OPENAI_KEY=sk-abcdefghijklmnopqrstuvwxyz123456\n`,
    '.env.production.example': 'MY_SERVICE_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /疑似包含真实凭据/);
    assert.match(r.stdout, /LEAKED_OPENAI_KEY/, '报告必须能定位到 KEY 名');
    assert.match(r.stdout, /\.env\.example:\d+/, '报告必须能定位到文件与行号');
    assert.ok(!r.stdout.includes('sk-abcdefghijklmnopqrstuvwxyz123456'), '不得打印疑似真实凭据的值');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--report 只报告不判失败 ----------
test('CLI: 分支 —— --report 模式在存在缺失变量时仍 exit 0（只报告不阻断）', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli(['--report'], root);
    assert.equal(r.code, 0, `--report 应 exit 0，实际 ${r.code}\n${r.stderr}`);
    assert.match(r.stdout, /MY_OTHER_TOKEN/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--json 输出可解析 ----------
test('CLI: 分支 —— --json 输出可解析 JSON，违规时 ok=false 且 missing 列出变量名', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli(['--json'], root);
    assert.equal(r.code, 1, `--json 在违规时仍应 exit 1，实际 ${r.code}`);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, false);
    assert.ok(j.envExample.missing.includes('MY_OTHER_TOKEN'));
    assert.ok(Array.isArray(j.possibleSecretLeaks));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：缺少必需文件 → exit 2 ----------
test('CLI: 分支 —— 缺少 .env.production.example → exit 2 并指出缺失文件', () => {
  const root = makeRepo({
    'src/lib/config.ts': SRC_USING_TOKEN,
    '.env.example': 'MY_SERVICE_TOKEN=\nMY_OTHER_TOKEN=\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 2, `期望 exit 2，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, /\.env\.production\.example/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * R344-A 新增：部署编排层引用（ENV-DEPLOY-REF-MISSING）语义
 * ------------------------------------------------------------------ */

/** 造一份只有编排引用的最小仓库（无 src/ 源码） */
function makeDeployRepo(files) {
  return makeRepo({
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\n',
    ...files,
  });
}

// ---------- 负向：编排引用但示例文件缺失 → exit 1 + ENV-DEPLOY-REF-MISSING ----------
test('CLI: 负向 —— 编排引用 ${VAR} 但示例文件缺失 → exit 1 且输出含 ENV-DEPLOY-REF-MISSING 与变量名', () => {
  const root = makeDeployRepo({
    'deploy/docker/docker-compose.prod.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      - DEPLOY_ONLY_MISSING_VAR=${DEPLOY_ONLY_MISSING_VAR}',
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ENV-DEPLOY-REF-MISSING/, '必须以 ENV-DEPLOY-REF-MISSING 报错');
    assert.match(r.stdout, /DEPLOY_ONLY_MISSING_VAR/, '必须点名缺失的编排变量');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：${VAR:-default} 只取 VAR，default 里的变量名不算第二个引用 ----------
test('CLI: 负向 —— 编排引用 ${VAR:-default} 只取 VAR，default 中的另一变量名不被算作引用', () => {
  const root = makeDeployRepo({
    'deploy/docker/docker-compose.prod.yml': [
      'services:',
      '  app:',
      '    ports:',
      "      - '${DEPLOY_PRIMARY_VAR:-DEPLOY_DEFAULT_VAR}'",
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ENV-DEPLOY-REF-MISSING/);
    assert.match(r.stdout, /DEPLOY_PRIMARY_VAR/, '必须点名 ${VAR:-default} 里的主变量');
    assert.ok(
      !r.stdout.includes('DEPLOY_DEFAULT_VAR'),
      'default 里的变量名不得被算作第二个引用（不应出现在缺失清单里）',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：注释行 / 行内注释里的 ${VAR} 不计入引用 ----------
test('CLI: 正向 —— 编排文件注释（整行 # 与行内 #）里的 ${VAR} 不计入引用 → exit 0', () => {
  const root = makeDeployRepo({
    'deploy/docker/docker-compose.prod.yml': [
      '# 注释行里的引用不算数：${DEPLOY_FULL_COMMENT_VAR}',
      'services:',
      '  app:',
      '    environment:',
      '      - REAL_ENV_VAR=1 # 行内注释里的引用不算数：${DEPLOY_INLINE_COMMENT_VAR}',
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.ok(
      !r.stdout.includes('DEPLOY_FULL_COMMENT_VAR'),
      '整行注释里的变量不得被算作引用',
    );
    assert.ok(
      !r.stdout.includes('DEPLOY_INLINE_COMMENT_VAR'),
      '行内注释里的变量不得被算作引用',
    );
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：编排与示例都存在 → exit 0 ----------
test('CLI: 正向 —— 编排引用与示例文件同时存在 → exit 0 且无 ENV-DEPLOY-REF-MISSING', () => {
  const root = makeDeployRepo({
    '.env.example': '# dev\nMY_SERVICE_TOKEN=\nDEPLOY_PRESENT_VAR=\n',
    '.env.production.example': 'MY_SERVICE_TOKEN=\nDEPLOY_PRESENT_VAR=\n',
    'deploy/docker/docker-compose.prod.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      - DEPLOY_PRESENT_VAR=${DEPLOY_PRESENT_VAR}',
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.ok(!r.stdout.includes('ENV-DEPLOY-REF-MISSING'), '不应报编排引用缺失');
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：CI 构建注入变量不再有白名单豁免 ----------
test('CLI: 负向 —— CI 构建注入变量（VERSION/GIT_COMMIT）无白名单豁免，示例缺失即报缺失', () => {
  const root = makeDeployRepo({
    'deploy/docker/docker-compose.prod.yml': [
      'services:',
      '  app:',
      '    build:',
      '      args:',
      '        - VERSION=${VERSION}',
      '        - GIT_COMMIT=${GIT_COMMIT}',
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ENV-DEPLOY-REF-MISSING/);
    assert.match(r.stdout, /VERSION/, 'VERSION 不得再被白名单豁免');
    assert.match(r.stdout, /GIT_COMMIT/, 'GIT_COMMIT 不得再被白名单豁免');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：白名单常量已从被测脚本中移除 ----------
test('CLI: 正向 —— 被测脚本不再包含编排层白名单常量（收敛 R343-A 的豁免名单）', () => {
  const src = fs.readFileSync(SOURCE_SCRIPT, 'utf8');
  assert.ok(
    !src.includes('DEPLOY_INJECT_ONLY_WHITELIST'),
    'check-env-example.mjs 不得再保留编排层白名单常量',
  );
});


/* ------------------------------------------------------------------ *
 * R346-A 新增：deploy-scripts/** 编排引用纳入 ENV-DEPLOY-REF-MISSING 视野
 * ------------------------------------------------------------------ */

// ---------- 负向：deploy-scripts 编排引用 ${VAR} 但示例缺失 → exit 1 + ENV-DEPLOY-REF-MISSING ----------
test('CLI: 负向 —— deploy-scripts 编排引用 ${VAR} 但示例文件缺失 → exit 1 且输出含 ENV-DEPLOY-REF-MISSING', () => {
  const root = makeDeployRepo({
    'deploy-scripts/docker/docker-compose.v170.yml': [
      'services:',
      '  app:',
      '    environment:',
      '      - DEPLOY_SCRIPTS_ONLY_VAR=${DEPLOY_SCRIPTS_ONLY_VAR}',
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ENV-DEPLOY-REF-MISSING/, '必须以 ENV-DEPLOY-REF-MISSING 报错');
    assert.match(r.stdout, /DEPLOY_SCRIPTS_ONLY_VAR/, '必须点名缺失的编排变量');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：deploy-scripts/cluster 编排引用同样进入缺失清单 ----------
test('CLI: 负向 —— deploy-scripts/cluster 编排引用 ${VAR} 但示例文件缺失 → exit 1 且输出含 ENV-DEPLOY-REF-MISSING', () => {
  const root = makeDeployRepo({
    'deploy-scripts/cluster/docker-compose.cluster.yml': [
      'services:',
      '  app1:',
      '    ports:',
      "      - '${CLUSTER_ONLY_PORT:-3001}:3000'",
      '',
    ].join('\n'),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /ENV-DEPLOY-REF-MISSING/);
    assert.match(r.stdout, /CLUSTER_ONLY_PORT/, '必须点名集群编排里的缺失变量');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：deploy-scripts/scripts/*.sh 的局部变量不算编排引用 → exit 0 ----------
test('CLI: 正向 —— deploy-scripts/scripts/*.sh 里的 ${SH_LOCAL_VAR:-default} 不算编排引用 → exit 0', () => {
  const root = makeDeployRepo({
    'deploy-scripts/scripts/deploy.sh': '#!/bin/bash\nAPP_NAME=${SH_LOCAL_VAR:-myapp}\n',
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.ok(!r.stdout.includes('SH_LOCAL_VAR'), 'shell 局部变量不得被算作编排引用');
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * R350-C：登记项腐化检测（--check-stale）
 * ------------------------------------------------------------------ */

/**
 * 造一份「登记项有/无消费点」可控的 fixture 仓库。
 *
 * ⚠ fixture 的 scripts/env-catalog.mjs 是**精简版**目录（只留 3 条登记项），
 *   因为真实目录有 346 条，任何精简都会连带产生几百条 no-consumer 噪声，
 *   断言会变得脆弱。真实目录的口径由 scripts/env-catalog.test.mjs 守住。
 */
function makeCatalogRepo({ catalog, files }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r350c-stale-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-env-example.mjs'));
  fs.copyFileSync(path.join(HERE, 'env-scan.mjs'), path.join(dir, 'scripts', 'env-scan.mjs'));
  fs.copyFileSync(
    path.join(HERE, 'lib', 'guard-stale.mjs'),
    path.join(dir, 'scripts', 'lib', 'guard-stale.mjs'),
  );
  fs.writeFileSync(path.join(dir, 'scripts', 'env-catalog.mjs'), catalog, 'utf8');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

/** 精简版 env-catalog：1 条 GROUPS + 2 条 LEGACY_ONLY */
const MINI_CATALOG = `export const GROUPS = [
  { title: 'T1', entries: [
    ['CONSUMED_VAR', 'x', 'optional', ''],
    ['DEAD_VAR', 'x', 'optional', ''],
  ] },
];
export const LEGACY_ONLY = [
  ['LEGACY_DEAD_VAR', 'x', 'optional', ''],
  ['LEGACY_DIRECT_VAR', 'x', 'optional', ''],
];
`;

const MINI_EXAMPLE_FILES = {
  '.env.example': 'CONSUMED_VAR=\nDEAD_VAR=\nLEGACY_DEAD_VAR=\nLEGACY_DIRECT_VAR=\n',
  '.env.production.example': 'CONSUMED_VAR=\nDEAD_VAR=\nLEGACY_DEAD_VAR=\nLEGACY_DIRECT_VAR=\n',
};

// ---------- 负向：--check-stale 报出孤儿登记项并判红 ----------
test('R350-C CLI: 负向 —— --check-stale 报出无消费点的孤儿登记项并 exit 1', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const v = process.env.CONSUMED_VAR;\n',
    },
  });
  try {
    const r = runCli(['--check-stale'], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /登记项腐化/, '必须打印腐化小节标题');
    assert.match(r.stdout, /DEAD_VAR/, '必须点名孤儿登记项 DEAD_VAR');
    assert.match(r.stdout, /LEGACY_DEAD_VAR/, '必须点名 LEGACY_ONLY 里的孤儿登记项');
    assert.match(r.stdout, /no-consumer/, '必须给出腐化原因');
    assert.match(r.stderr, /ENV-CATALOG-STALE/, 'stderr 必须给出机器可读的判定码');
    // 有消费点的登记项不得被误报（用 JSON 精确比对，避免子串误伤）
    const j = JSON.parse(runCli(['--json', '--check-stale'], root).stdout);
    assert.ok(
      !j.staleCatalog.some((s) => s.name === 'CONSUMED_VAR'),
      '有消费点的 CONSUMED_VAR 不得出现在腐化清单里',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 兼容性：默认模式不因腐化判红、不打印腐化明细 ----------
test('R350-C CLI: 兼容性 —— 默认模式（无 --check-stale）不因腐化判红，也不打印腐化明细', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const v = process.env.CONSUMED_VAR;\n',
    },
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `默认模式必须 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.ok(!r.stdout.includes('登记项腐化'), '默认模式不得打印腐化小节（输出口径必须与现状兼容）');
    assert.ok(!r.stdout.includes('ENV-CATALOG-STALE'), '默认模式不得输出腐化判定码');
    assert.match(r.stdout, /检查通过/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 兼容性：--json 单独使用时输出结构不变 ----------
test('R350-C CLI: 兼容性 —— 单独 --json 的输出结构与改动前一致（无 staleCatalog 字段）', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const v = process.env.CONSUMED_VAR;\n',
    },
  });
  try {
    const r = runCli(['--json'], root);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.ok(!('staleCatalog' in j), '单独 --json 不得新增 staleCatalog 字段');
    assert.ok(!('staleCatalogCount' in j), '单独 --json 不得新增 staleCatalogCount 字段');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- --json --check-stale 输出可解析的腐化清单 ----------
test('R350-C CLI: --json --check-stale 输出可解析 JSON，staleCatalog 列出变量名与原因', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const v = process.env.CONSUMED_VAR;\n',
    },
  });
  try {
    const r = runCli(['--json', '--check-stale'], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    const j = JSON.parse(r.stdout);
    assert.ok(Array.isArray(j.staleCatalog));
    const names = j.staleCatalog.map((s) => s.name);
    assert.ok(names.includes('DEAD_VAR'));
    assert.ok(names.includes('LEGACY_DEAD_VAR'));
    const orphan = j.staleCatalog.find((s) => s.name === 'DEAD_VAR');
    assert.equal(orphan.reason, 'no-consumer');
    assert.equal(orphan.source, 'GROUPS');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：LEGACY_ONLY 被源码直接消费 → misfiled-legacy ----------
test('R350-C CLI: 负向 —— LEGACY_ONLY 项被源码直接消费 → 报 misfiled-legacy（归类失真）', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const v = process.env.LEGACY_DIRECT_VAR;\n',
    },
  });
  try {
    const r = runCli(['--check-stale'], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /LEGACY_DIRECT_VAR/);
    assert.match(r.stdout, /misfiled-legacy/, '必须报归类失真，而不是 no-consumer');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：解构式读取（const { X } = process.env）也算消费点 ----------
test('R350-C CLI: 正向 —— 解构式读取 const { X } = process.env 也算消费点（不判腐化）', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': 'export const { CONSUMED_VAR } = process.env;\n',
    },
  });
  try {
    const r = runCli(['--json', '--check-stale'], root);
    const j = JSON.parse(r.stdout);
    const names = j.staleCatalog.map((s) => s.name);
    assert.ok(
      !names.includes('CONSUMED_VAR'),
      '解构式读取的 CONSUMED_VAR 不得被判成腐化',
    );
    assert.ok(names.includes('DEAD_VAR'), '其它孤儿登记项仍应被报出');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：编排层消费也算消费点 ----------
test('R350-C CLI: 正向 —— 编排层 ${VAR} 消费也算消费点（不判 no-consumer）', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'deploy/docker/docker-compose.prod.yml': [
        'services:',
        '  app:',
        '    environment:',
        '      - DEAD_VAR=${DEAD_VAR}',
        '',
      ].join('\n'),
    },
  });
  try {
    const r = runCli(['--json', '--check-stale'], root);
    const j = JSON.parse(r.stdout);
    const names = j.staleCatalog.map((s) => s.name);
    assert.ok(
      !names.includes('DEAD_VAR'),
      '被编排层消费的 DEAD_VAR 不得被判成 no-consumer',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 正向：全部登记项都有消费点 → --check-stale 不判红 ----------
test('R350-C CLI: 正向 —— 全部登记项都有消费点 → --check-stale exit 0', () => {
  const root = makeCatalogRepo({
    catalog: MINI_CATALOG,
    files: {
      ...MINI_EXAMPLE_FILES,
      'src/lib/config.ts': [
        'export const a = process.env.CONSUMED_VAR;',
        'export const b = process.env.DEAD_VAR;',
        '',
      ].join('\n'),
      // LEGACY_DIRECT_VAR 由**编排层**消费（符合它「保留项」的登记语义）；
      // 若改成源码直接消费，会被判 misfiled-legacy（那是另一条用例的职责）。
      'deploy/docker/docker-compose.prod.yml': [
        'services:',
        '  app:',
        '    environment:',
        '      - LEGACY_DEAD_VAR=${LEGACY_DEAD_VAR}',
        '      - LEGACY_DIRECT_VAR=${LEGACY_DIRECT_VAR}',
        '',
      ].join('\n'),
    },
  });
  try {
    const r = runCli(['--check-stale'], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /登记项腐化检测：0 条/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
