/**
 * R339-C：scripts/env-catalog.mjs 单元测试
 *
 * 风格：node:test + node:assert/strict，零新增依赖，直接 import 被测模块。
 * 以当前磁盘版本 env-catalog.mjs 为准（R339-A 并行中，可能改动 LEGACY_ONLY/GROUPS）。
 *
 * 运行：node --test scripts/env-catalog.test.mjs
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as catalog from './env-catalog.mjs';

const { GROUPS } = catalog;

const LEVELS = ['required', 'recommended', 'optional', 'dev'];
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

// ---------- 正向 ----------

test('env-catalog: GROUPS 是非空数组', () => {
  assert.ok(Array.isArray(GROUPS));
  assert.ok(GROUPS.length > 0);
});

test('env-catalog: GROUPS[0].title 等于 "应用运行时与基础配置"', () => {
  assert.equal(GROUPS[0].title, '应用运行时与基础配置');
});

test('env-catalog: GROUPS[1].title 等于当前磁盘版本的 "本地开发工具（本地 CLI 专用）"', () => {
  assert.equal(GROUPS[1].title, '本地开发工具（本地 CLI 专用）');
});

test('env-catalog: GROUPS[2].title 等于 "数据库"', () => {
  assert.equal(GROUPS[2].title, '数据库');
});

test('env-catalog: LEGACY_ONLY 导出契约（R340-A 恢复：非空数组、长度 ≥ 20、四元组、与 GROUPS 键名无重叠）', () => {
  const { LEGACY_ONLY } = catalog;
  assert.ok(Array.isArray(LEGACY_ONLY), 'LEGACY_ONLY 必须是数组');
  assert.ok(LEGACY_ONLY.length > 0, 'LEGACY_ONLY 不得为空');
  assert.ok(LEGACY_ONLY.length >= 20, `LEGACY_ONLY 长度应 ≥ 20，实际 ${LEGACY_ONLY.length}`);

  // 每项必须是 [name, desc, level, example] 四元组
  for (const e of LEGACY_ONLY) {
    assert.equal(e.length, 4, `条目应为 [name, desc, level, example] 四元组: ${JSON.stringify(e)}`);
    assert.ok(NAME_RE.test(e[0]), `键名不规范: ${e[0]}`);
    assert.ok(typeof e[1] === 'string' && e[1].length > 0, `${e[0]} 缺说明`);
    assert.ok(LEVELS.includes(e[2]), `${e[0]} level 非法: ${e[2]}`);
    assert.equal(typeof e[3], 'string', `${e[0]} 示例值应为字符串`);
  }

  // LEGACY_ONLY 内部不得重名
  const legacyNames = LEGACY_ONLY.map((e) => e[0]);
  assert.equal(new Set(legacyNames).size, legacyNames.length, 'LEGACY_ONLY 内部存在重名键');

  // 与 GROUPS 键名无重叠（GROUPS = 源码直接读取；LEGACY_ONLY = 编排层消费）
  const groupNames = GROUPS.flatMap((g) => g.entries.map((e) => e[0]));
  assert.deepEqual(
    legacyNames.filter((n) => groupNames.includes(n)),
    [],
    'LEGACY_ONLY 与 GROUPS 键名重叠',
  );
});

test('env-catalog: 每个 group 的 entries 长度 ≥ 1', () => {
  for (const g of GROUPS) {
    assert.ok(Array.isArray(g.entries) && g.entries.length >= 1, `${g.title} 应有条目`);
  }
});

test('env-catalog: 所有 entries 的 level 皆为四个合法枚举之一；违例应 process.exit(1)', () => {
  let sawInvalid = false;
  for (const g of GROUPS) {
    for (const e of g.entries) {
      if (!LEVELS.includes(e[2])) {
        sawInvalid = true;
      }
    }
  }
  if (sawInvalid) {
    // 规范要求：违例 → process.exit(1)
    process.exit(1);
  }
  assert.ok(true, '全部 entries level 合法');
});

// ---------- 负向 ----------

test('env-catalog: 负向 —— GROUPS[0].title 不应是错误/占位标题', () => {
  assert.notEqual(GROUPS[0].title, '错误标题');
  assert.notEqual(GROUPS[0].title, '');
  assert.notEqual(GROUPS[0].title, '未命名分组');
});

test('env-catalog: 负向 —— 不应存在 level 不合法的 entry', () => {
  let invalidFound = null;
  for (const g of GROUPS) {
    for (const e of g.entries) {
      if (!LEVELS.includes(e[2])) {
        invalidFound = e;
        break;
      }
    }
    if (invalidFound) break;
  }
  assert.equal(invalidFound, null, `发现非法 level 的 entry: ${JSON.stringify(invalidFound)}`);
});
