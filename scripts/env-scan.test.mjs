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
import { fileURLToPath } from 'node:url';

import { collectSourceFiles, EXCLUDED_DIRS, collectDeploymentEnvRefs, collectDeploymentFiles } from './env-scan.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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

// ---------- collectDeploymentEnvRefs ----------

test('env-scan: collectDeploymentEnvRefs 正向测试 - compose - NAME= 项能解析', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': 'environment:\n  - NAME=',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].name, 'NAME');
    assert.strictEqual(refs[0].file, 'deploy/docker-compose.yml');
    assert.strictEqual(refs[0].line, 2);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectDeploymentEnvRefs 负向测试 - compose - NAME=value 不计入', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': 'environment:\n  - NAME=value',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 0);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectDeploymentEnvRefs 正向测试 - ${VAR} 插值', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': 'environment:\n  - NAME=${VAR_NAME}',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].name, 'VAR_NAME');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectDeploymentEnvRefs 正向测试 - ${VAR:-default} 只取 VAR', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': 'environment:\n  - NAME=${VAR_NAME:-default}',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].name, 'VAR_NAME');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectDeploymentEnvRefs 负向测试 - 注释行不计入', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': '# environment:\n#   - NAME=\n  - OTHER=',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].name, 'OTHER');
    assert.strictEqual(refs[0].line, 3);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: collectDeploymentEnvRefs 负向测试 - 真实值文件被排除', () => {
  const root = makeTree({
    'deploy/docker-compose.yml': 'environment:\n  - NAME=real_value',
    '.env.production': 'VAR=real_value',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    // Should NOT include VAR from .env.production
    for (const r of refs) {
      assert.ok(!r.name.includes('VAR'), '应排除 .env.production 中的变量');
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
/* ------------------------------------------------------------------ *
 * R346-A 新增：deploy-scripts/** 纳入编排扫描视野
 * ------------------------------------------------------------------ */

test('env-scan: R346-A —— deploy-scripts 下的编排 YAML 被收集（真实仓库）', () => {
  const files = collectDeploymentFiles(REPO_ROOT);
  assert.ok(
    files.includes('deploy-scripts/docker/docker-compose.v170.yml'),
    'deploy-scripts/docker/docker-compose.v170.yml 必须进入编排扫描集合',
  );
  assert.ok(
    files.includes('deploy-scripts/cluster/docker-compose.cluster.yml'),
    'deploy-scripts/cluster/docker-compose.cluster.yml 必须进入编排扫描集合',
  );
});

test('env-scan: R346-A —— deploy-scripts/docker/docker-compose.v170.yml 里的 ${SMTP_HOST} 能被扫到（真实仓库）', () => {
  const refs = collectDeploymentEnvRefs(REPO_ROOT);
  const smtpHost = refs.find(
    (r) => r.name === 'SMTP_HOST' && r.file === 'deploy-scripts/docker/docker-compose.v170.yml',
  );
  assert.ok(smtpHost, 'deploy-scripts 的 ${SMTP_HOST} 必须被扫到');
  assert.strictEqual(smtpHost.line, 191);
});

test('env-scan: R346-A —— deploy-scripts 临时目录里的 ${FOO_BAR} 被识别为编排引用', () => {
  const root = makeTree({
    'deploy-scripts/x.yml': 'services:\n  app:\n    environment:\n      - FOO_BAR=${FOO_BAR}\n',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    assert.strictEqual(refs.length, 1);
    assert.strictEqual(refs[0].name, 'FOO_BAR');
    assert.strictEqual(refs[0].file, 'deploy-scripts/x.yml');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: R346-A —— deploy-scripts/scripts/*.sh 里的 ${APP_NAME:-myapp} 不被算作编排引用', () => {
  const root = makeTree({
    'deploy-scripts/scripts/deploy.sh': '#!/bin/bash\nAPP_NAME=${APP_NAME:-myapp}\nPORT=${PORT:-3000}\n',
    'deploy-scripts/x.yml': 'services:\n  app:\n    image: img:${VERSION:-latest}\n',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    const names = refs.map((r) => r.name);
    assert.ok(!names.includes('APP_NAME'), 'shell 脚本局部变量不得被算作编排引用');
    assert.ok(!names.includes('PORT'), 'shell 脚本局部变量不得被算作编排引用');
    assert.deepEqual(names, ['VERSION'], '只有 YAML 编排里的引用才计入');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('env-scan: R346-A —— 扩目录后仓库根的 docker-compose.yml 仍被扫到（三层收集不回归）', () => {
  const root = makeTree({
    'docker-compose.yml': 'services:\n  app:\n    environment:\n      - ROOT_COMPOSE_VAR=${ROOT_COMPOSE_VAR}\n',
    'deploy/docker-compose.prod.yml': 'services:\n  app:\n    environment:\n      - DEPLOY_DIR_VAR=${DEPLOY_DIR_VAR}\n',
    'deploy-scripts/docker/docker-compose.v170.yml': 'services:\n  app:\n    environment:\n      - DEPLOY_SCRIPTS_VAR=${DEPLOY_SCRIPTS_VAR}\n',
  });
  try {
    const refs = collectDeploymentEnvRefs(root);
    const byFile = new Map(refs.map((r) => [r.file, r.name]));
    assert.strictEqual(byFile.get('docker-compose.yml'), 'ROOT_COMPOSE_VAR');
    assert.strictEqual(byFile.get('deploy/docker-compose.prod.yml'), 'DEPLOY_DIR_VAR');
    assert.strictEqual(byFile.get('deploy-scripts/docker/docker-compose.v170.yml'), 'DEPLOY_SCRIPTS_VAR');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
