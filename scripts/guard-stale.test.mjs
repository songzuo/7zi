/**
 * scripts/lib/guard-stale.mjs 的单元测试（R349-C 补齐）
 *
 * 背景：
 *   R348-A 落地了共享库 scripts/lib/guard-stale.mjs（死豁免检测 + 清单漂移检测），
 *   但**当时没有为该库补齐独立的 node:test 单测** —— 它的行为只被
 *   scripts/check-numeric-parse.test.mjs 与 scripts/check-image-loading.test.mjs
 *   **间接**覆盖。一旦两个调用方同时改动，共享库的回归就没有护栏。
 *   R349-C 补齐本文件：直接 import 被测库，对**每个导出**逐条断言。
 *
 * 风格：node:test + node:assert/strict，零新增依赖。
 * 运行：node --test scripts/guard-stale.test.mjs
 *
 * ⚠️ 分层说明：本文件位于 scripts/lib/ 下，而 scripts/ci/run-script-tests.cjs 的
 *   「磁盘实测分层」只扫描 scripts/*.test.mjs 与 scripts/ci/*.test.cjs 两处，
 *   **不会**自动纳入 scripts/lib/*.test.mjs。因此本文件被登记进
 *   scripts/check-numeric-parse.test.mjs 之外的**显式清单**：
 *   scripts/ci/run-script-tests.cjs 的 NODE_TEST_FILES 显式清单已包含它
 *   （见该文件「显式文件清单，不使用通配符」的约束）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  STALE_REASON,
  STALE_REASON_TEXT,
  detectStaleExemptions,
  detectStaleAnchors,
  detectStaleCatalogEntries,
  detectListDrift,
  formatStaleLines,
  formatDriftLines,
} from './lib/guard-stale.mjs';

// ===================== R348-A：死豁免检测（detectStaleExemptions） =====================

test('guard-stale: STALE_REASON 常量包含 R348-A 三种原因与 R349-C 两种锚点原因', () => {
  assert.equal(STALE_REASON.FILE_MISSING, 'file-missing');
  assert.equal(STALE_REASON.NOT_SCANNED, 'not-scanned');
  assert.equal(STALE_REASON.NO_HITS, 'no-hits');
  assert.equal(STALE_REASON.ANCHOR_MISSING, 'anchor-missing');
  assert.equal(STALE_REASON.ANCHOR_UNUSED, 'anchor-unused');
  // 每个原因都必须有中文说明（报告用），否则报告会输出裸 reason 字符串
  for (const key of Object.keys(STALE_REASON)) {
    assert.equal(typeof STALE_REASON_TEXT[STALE_REASON[key]], 'string',
      `原因 ${key} 缺少中文说明`);
  }
});

test('guard-stale: detectStaleExemptions —— 文件不存在 / 不在扫描范围 / 无命中 三种归因互斥', () => {
  const { stale, active } = detectStaleExemptions([
    { file: 'missing.ts', exists: false, scanned: false, hits: 0 },
    { file: 'moved.ts', exists: true, scanned: false, hits: 9 },
    { file: 'clean.ts', exists: true, scanned: true, hits: 0 },
    { file: 'live.ts', exists: true, scanned: true, hits: 2 },
  ]);
  assert.equal(stale.length, 3);
  assert.equal(active.length, 1);
  const byFile = Object.fromEntries(stale.map((s) => [s.file, s.reason]));
  // 判定顺序：先到先得（文件不存在优先于「不在扫描范围」）
  assert.equal(byFile['missing.ts'], STALE_REASON.FILE_MISSING);
  assert.equal(byFile['moved.ts'], STALE_REASON.NOT_SCANNED);
  assert.equal(byFile['clean.ts'], STALE_REASON.NO_HITS);
  assert.deepEqual(active.map((a) => a.file), ['live.ts']);
  assert.equal(active[0].hits, 2);
});

test('guard-stale: detectStaleExemptions —— 缺省字段按「存在 / 在扫描范围 / 0 命中」处理', () => {
  const { stale, active } = detectStaleExemptions([{ file: 'x.ts' }]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].reason, STALE_REASON.NO_HITS);
  // 传入 null / undefined 不得抛错（调用方可能拿到空清单）
  assert.deepEqual(detectStaleExemptions(null), { stale: [], active: [] });
  assert.deepEqual(detectStaleExemptions(undefined), { stale: [], active: [] });
});

// ===================== R348-A：清单漂移检测（detectListDrift） =====================

test('guard-stale: detectListDrift —— 双向漂移分别归类', () => {
  const drift = detectListDrift(['a.ts', 'b.ts'], ['b.ts', 'c.ts']);
  assert.deepEqual(drift.declaredMissing, ['a.ts']);
  assert.deepEqual(drift.discoveredUndeclared, ['c.ts']);
});

test('guard-stale: detectListDrift —— 空清单与完全一致都不产生漂移', () => {
  assert.deepEqual(detectListDrift([], []), { declaredMissing: [], discoveredUndeclared: [] });
  assert.deepEqual(detectListDrift(['a.ts'], ['a.ts']), { declaredMissing: [], discoveredUndeclared: [] });
  assert.deepEqual(detectListDrift(), { declaredMissing: [], discoveredUndeclared: [] });
});

// ===================== R349-C：锚点型豁免腐化检测（detectStaleAnchors） =====================

test('R349-C guard-stale: detectStaleAnchors —— 锚点文本找不到 → anchor-missing（豁免静默失效）', () => {
  const { stale, active } = detectStaleAnchors([
    {
      file: 'src/app/api/a/route.ts',
      anchor: 'Number.parseInt(portRaw, 10)',
      exists: true,
      scanned: true,
      anchorFound: false,
      anchorHits: 0,
    },
    {
      file: 'src/app/api/b/route.ts',
      anchor: 'parseInt(parts[parts.length - 1], 10)',
      exists: true,
      scanned: true,
      anchorFound: true,
      anchorHits: 1,
    },
  ]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].file, 'src/app/api/a/route.ts');
  assert.equal(stale[0].reason, STALE_REASON.ANCHOR_MISSING);
  assert.equal(stale[0].anchor, 'Number.parseInt(portRaw, 10)');
  assert.deepEqual(active.map((a) => a.file), ['src/app/api/b/route.ts']);
});

test('R349-C guard-stale: detectStaleAnchors —— 锚点还在但无命中行使用它 → anchor-unused（豁免名存实亡）', () => {
  const { stale, active } = detectStaleAnchors([
    {
      file: 'src/app/api/c/route.ts',
      anchor: 'parseInt(raw, 10)',
      exists: true,
      scanned: true,
      anchorFound: true, // 文本还在（可能只残留在注释里）
      anchorHits: 0,     // 但没有任何真实命中行包含它
    },
  ]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].reason, STALE_REASON.ANCHOR_UNUSED);
  assert.equal(stale[0].anchorHits, 0);
  assert.deepEqual(active, []);
});

test('R349-C guard-stale: detectStaleAnchors —— 文件缺失 / 不在扫描范围 优先于锚点判定', () => {
  const { stale } = detectStaleAnchors([
    { file: 'gone.ts', anchor: 'x', exists: false, scanned: false, anchorFound: false, anchorHits: 0 },
    { file: 'moved.ts', anchor: 'x', exists: true, scanned: false, anchorFound: false, anchorHits: 0 },
  ]);
  const byFile = Object.fromEntries(stale.map((s) => [s.file, s.reason]));
  assert.equal(byFile['gone.ts'], STALE_REASON.FILE_MISSING);
  assert.equal(byFile['moved.ts'], STALE_REASON.NOT_SCANNED);
});

test('R349-C guard-stale: detectStaleAnchors —— 空输入不抛错；缺省字段按「anchorFound 缺失即失配」判定', () => {
  assert.deepEqual(detectStaleAnchors(null), { stale: [], active: [] });
  assert.deepEqual(detectStaleAnchors(undefined), { stale: [], active: [] });
  // anchorFound 显式缺省（undefined）→ 不等于 false → 不判 anchor-missing；
  // 但 anchorHits 缺省为 0 → 判 anchor-unused
  const r = detectStaleAnchors([{ file: 'x.ts', anchor: 'y' }]);
  assert.equal(r.stale.length, 1);
  assert.equal(r.stale[0].reason, STALE_REASON.ANCHOR_UNUSED);
});

// ===================== 报告渲染 =====================

test('guard-stale: formatStaleLines —— 空清单输出计数 0', () => {
  const lines = formatStaleLines([], { title: 'X' });
  assert.deepEqual(lines, ['X: 0']);
});

test('guard-stale: formatStaleLines —— 每条含 file、reason、中文说明；锚点型额外含 anchor 原文', () => {
  const lines = formatStaleLines(
    [
      { file: 'a.ts', reason: STALE_REASON.NO_HITS, hits: 0 },
      { file: 'b.ts', anchor: 'parseInt(raw, 10)', reason: STALE_REASON.ANCHOR_MISSING, anchorHits: 0 },
    ],
    { title: '腐化清单' },
  );
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '腐化清单: 2');
  assert.ok(lines[1].includes('a.ts'));
  assert.ok(lines[1].includes('[no-hits]'));
  assert.ok(lines[1].includes(STALE_REASON_TEXT[STALE_REASON.NO_HITS]));
  // 锚点型条目必须把锚点原文打出来 —— 否则人工无法定位要改哪一处
  assert.ok(lines[2].includes('b.ts'));
  assert.ok(lines[2].includes('parseInt(raw, 10)'));
  assert.ok(lines[2].includes('[anchor-missing]'));
});

test('guard-stale: formatDriftLines —— 双向漂移都出现在报告里，且标注「仅信息」', () => {
  const lines = formatDriftLines({ declaredMissing: ['a.ts'], discoveredUndeclared: ['b.ts'] });
  const body = lines.join('\n');
  assert.ok(body.includes('a.ts'));
  assert.ok(body.includes('b.ts'));
  assert.ok(body.includes('仅信息'));
  // 空漂移也要给出 0 计数，不能只输出标题
  const empty = formatDriftLines({ declaredMissing: [], discoveredUndeclared: [] });
  assert.ok(empty.join('\n').includes('0'));
});

// ===================== R350-C：登记项（env-catalog）腐化检测 =====================

test('R350-C guard-stale: STALE_REASON 新增 no-consumer 与 misfiled-legacy，且都有中文说明', () => {
  assert.equal(STALE_REASON.NO_CONSUMER, 'no-consumer');
  assert.equal(STALE_REASON.MISFILED_LEGACY, 'misfiled-legacy');
  for (const key of Object.keys(STALE_REASON)) {
    assert.equal(typeof STALE_REASON_TEXT[STALE_REASON[key]], 'string',
      `原因 ${key} 缺少中文说明`);
  }
});

test('R350-C guard-stale: detectStaleCatalogEntries —— 无任何消费点 → no-consumer（孤儿登记项）', () => {
  const { stale, active } = detectStaleCatalogEntries([
    {
      name: 'DEAD_VAR',
      source: 'LEGACY_ONLY',
      sourceFiles: [],
      deployFiles: [],
      toolingFiles: [],
    },
    {
      name: 'LIVE_VAR',
      source: 'LEGACY_ONLY',
      sourceFiles: [],
      deployFiles: ['deploy/docker/docker-compose.prod.yml'],
      toolingFiles: [],
    },
  ]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].name, 'DEAD_VAR');
  assert.equal(stale[0].reason, STALE_REASON.NO_CONSUMER);
  assert.deepEqual(active.map((a) => a.name), ['LIVE_VAR']);
});

test('R350-C guard-stale: detectStaleCatalogEntries —— LEGACY_ONLY 被源码直接消费 → misfiled-legacy（归类失真）', () => {
  const { stale, active } = detectStaleCatalogEntries([
    {
      name: 'EMAIL_ALERTING_ENABLED',
      source: 'LEGACY_ONLY',
      sourceFiles: ['src/config/email.ts'],
      deployFiles: [],
      toolingFiles: [],
    },
  ]);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].reason, STALE_REASON.MISFILED_LEGACY);
  assert.deepEqual(stale[0].consumers, ['src/config/email.ts']);
  assert.deepEqual(active, []);
});

test('R350-C guard-stale: detectStaleCatalogEntries —— GROUPS 项被源码消费 → 活跃（不算腐化）', () => {
  const { stale, active } = detectStaleCatalogEntries([
    {
      name: 'DATABASE_URL',
      source: 'GROUPS',
      group: 'T1',
      sourceFiles: ['src/lib/db.ts'],
      deployFiles: [],
      toolingFiles: [],
    },
  ]);
  assert.deepEqual(stale, []);
  assert.equal(active.length, 1);
  assert.equal(active[0].group, 'T1');
});

test('R350-C guard-stale: detectStaleCatalogEntries —— 工具链脚本消费也算消费点', () => {
  const { stale, active } = detectStaleCatalogEntries([
    {
      name: 'NEXT_PUBLIC_REACT_COMPILER_ENABLED',
      source: 'LEGACY_ONLY',
      sourceFiles: [],
      deployFiles: [],
      toolingFiles: ['scripts/quick-perf-test.sh'],
    },
  ]);
  assert.deepEqual(stale, []);
  assert.equal(active.length, 1);
});

test('R350-C guard-stale: detectStaleCatalogEntries —— 空输入不抛错；缺省字段按「无消费点」判定', () => {
  assert.deepEqual(detectStaleCatalogEntries(null), { stale: [], active: [] });
  assert.deepEqual(detectStaleCatalogEntries(undefined), { stale: [], active: [] });
  const r = detectStaleCatalogEntries([{ name: 'X', source: 'GROUPS' }]);
  assert.equal(r.stale.length, 1);
  assert.equal(r.stale[0].reason, STALE_REASON.NO_CONSUMER);
});

test('R350-C guard-stale: formatStaleLines —— 登记项行含变量名、来源、原因与消费点', () => {
  const lines = formatStaleLines(
    [
      {
        name: 'DEAD_VAR',
        source: 'LEGACY_ONLY',
        reason: STALE_REASON.NO_CONSUMER,
        consumers: [],
      },
      {
        name: 'EMAIL_ALERTING_ENABLED',
        source: 'LEGACY_ONLY',
        group: '邮件',
        reason: STALE_REASON.MISFILED_LEGACY,
        consumers: ['src/config/email.ts'],
      },
    ],
    { title: '腐化登记项' },
  );
  assert.equal(lines[0], '腐化登记项: 2');
  assert.ok(lines[1].includes('DEAD_VAR'));
  assert.ok(lines[1].includes('[no-consumer]'));
  assert.ok(lines[2].includes('EMAIL_ALERTING_ENABLED'));
  assert.ok(lines[2].includes('[misfiled-legacy]'));
  assert.ok(lines[2].includes('src/config/email.ts'), '必须打出消费点文件，人工才知道该改哪');
});
