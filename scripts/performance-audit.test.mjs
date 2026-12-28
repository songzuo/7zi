/**
 * scripts/performance-audit.test.mjs — R337-A
 *
 * 覆盖 R337-A 实证的三个真实缺陷：
 *  1. printResults() 引用未定义变量 `result` → 非 CI 模式打印阶段抛 ReferenceError。
 *  2. printResults() 用缩写名查 DEFAULT_THRESHOLDS → Web Vitals 阈值恒查不到 → 恒判通过。
 *  3. 模块末尾无条件 main() → 被 import 时真跑 Lighthouse/Playwright，无法单测。
 *
 * 零新增依赖：node:test + node:assert/strict。
 * 运行：node --test scripts/performance-audit.test.mjs
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(__dirname, 'performance-audit.mjs');

const {
  parseArgs,
  processResults,
  printResults,
  printJSON,
  getVitalThreshold,
  DEFAULT_THRESHOLDS,
  VITAL_AUDIT_KEYS,
  AUDIT_KEY_TO_VITAL,
} = await import('./performance-audit.mjs');

/**
 * 捕获 console.log 输出。
 * @param {() => void} fn
 * @returns {string}
 */
function captureLog(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => {
    lines.push(args.map((a) => String(a)).join(' '));
  };
  try {
    fn();
  } finally {
    console.log = original;
  }
  return lines.join('\n');
}

/** 构造一份最小可用的 Lighthouse LHR */
function makeLhr(overrides = {}) {
  return {
    lhr: {
      categories: {
        performance: { score: 0.95 },
        accessibility: { score: 0.9 },
        'best-practices': { score: 0.9 },
        seo: { score: 0.92 },
      },
      audits: {
        'first-contentful-paint': { numericValue: 1200 },
        'largest-contentful-paint': { numericValue: 2000 },
        'cumulative-layout-shift': { numericValue: 0.02 },
        'total-blocking-time': { numericValue: 150 },
        interactive: { numericValue: 3000 },
        'speed-index': { numericValue: 2500 },
      },
      runWarnings: [],
      ...overrides,
    },
    report: null,
  };
}

// ============================================
// parseArgs
// ============================================

describe('parseArgs：CLI 参数解析', () => {
  test('无参数时返回默认值', () => {
    const args = parseArgs([]);
    assert.equal(args.url, process.env.PERF_AUDIT_URL || 'http://localhost:3000');
    assert.equal(args.ci, false);
    assert.equal(args.threshold, null);
    assert.equal(args.onlyCategories, null);
    assert.equal(args.skipCategories, null);
    assert.ok(args.budgetPath.endsWith('lighthouserc.json'));
  });

  test('--url=<url>', () => {
    const args = parseArgs(['--url=https://7zi.com']);
    assert.equal(args.url, 'https://7zi.com');
  });

  test('--ci 置位 ci=true', () => {
    const args = parseArgs(['--ci']);
    assert.equal(args.ci, true);
  });

  test('--threshold=<score> 解析为数字', () => {
    const args = parseArgs(['--threshold=0.8']);
    assert.equal(args.threshold, 0.8);
    assert.equal(typeof args.threshold, 'number');
  });

  test('--budget=<path>', () => {
    const args = parseArgs(['--budget=./custom-budget.json']);
    assert.equal(args.budgetPath, './custom-budget.json');
  });

  test('--only=<cats> 按逗号切分为数组', () => {
    const args = parseArgs(['--only=performance,seo']);
    assert.deepEqual(args.onlyCategories, ['performance', 'seo']);
  });

  test('--skip=<cats> 按逗号切分为数组', () => {
    const args = parseArgs(['--skip=accessibility,best-practices']);
    assert.deepEqual(args.skipCategories, ['accessibility', 'best-practices']);
  });

  test('多个参数可组合', () => {
    const args = parseArgs([
      '--url=http://localhost:3000',
      '--ci',
      '--threshold=0.9',
      '--only=performance',
      '--skip=seo',
    ]);
    assert.equal(args.url, 'http://localhost:3000');
    assert.equal(args.ci, true);
    assert.equal(args.threshold, 0.9);
    assert.deepEqual(args.onlyCategories, ['performance']);
    assert.deepEqual(args.skipCategories, ['seo']);
  });

  test('未知参数被忽略，不破坏其它解析', () => {
    const args = parseArgs(['--unknown', '--url=https://x.test']);
    assert.equal(args.url, 'https://x.test');
  });
});

// ============================================
// processResults：分类评分 / 阈值判定 / failures
// ============================================

describe('processResults：分类评分与 failures 生成', () => {
  test('分类分数被转成百分比并带 rating', () => {
    const out = processResults(makeLhr(), { url: 'https://7zi.com' });
    assert.equal(out.url, 'https://7zi.com');
    assert.equal(out.categories.performance.score, 95);
    assert.equal(out.categories.performance.rating, 'good');
    assert.equal(out.categories.performance.passed, true);
    assert.equal(out.categories.accessibility.score, 90);
    assert.equal(out.categories.seo.score, 92);
  });

  test('rating 分档：>=0.9 good，>=0.5 needs-improvement，否则 poor', () => {
    const lhr = makeLhr({
      categories: {
        performance: { score: 0.95 },
        accessibility: { score: 0.6 },
        seo: { score: 0.2 },
      },
    });
    const out = processResults(lhr, {});
    assert.equal(out.categories.performance.rating, 'good');
    assert.equal(out.categories.accessibility.rating, 'needs-improvement');
    assert.equal(out.categories.seo.rating, 'poor');
  });

  test('分类低于默认阈值 → passed=false 且生成 category 型 failure', () => {
    const lhr = makeLhr({
      categories: {
        performance: { score: 0.5 },
        accessibility: { score: 0.9 },
      },
    });
    const out = processResults(lhr, {});
    assert.equal(out.passed, false);
    assert.equal(out.categories.performance.passed, false);
    const failure = out.failures.find((f) => f.type === 'category' && f.name === 'performance');
    assert.ok(failure, '应生成 performance 分类失败项');
    assert.equal(failure.score, 50);
    assert.equal(failure.threshold, 80); // DEFAULT_THRESHOLDS.performance = 0.80
  });

  test('options.threshold 覆盖分类默认阈值', () => {
    const lhr = makeLhr({ categories: { performance: { score: 0.85 } } });
    const out = processResults(lhr, { threshold: 0.9 });
    assert.equal(out.categories.performance.threshold, 0.9);
    assert.equal(out.categories.performance.passed, false);
    assert.equal(out.passed, false);
  });

  test('未登记的分类回退到 0.5 默认阈值', () => {
    const lhr = makeLhr({ categories: { pwa: { score: 0.7 } } });
    const out = processResults(lhr, {});
    assert.equal(out.categories.pwa.threshold, 0.5);
    assert.equal(out.categories.pwa.passed, true);
  });

  test('全部达标时 passed=true 且 failures 为空', () => {
    const out = processResults(makeLhr(), {});
    assert.equal(out.passed, true);
    assert.deepEqual(out.failures, []);
  });

  test('空 categories / audits 不抛异常', () => {
    const out = processResults({ lhr: {}, report: null }, {});
    assert.equal(out.passed, true);
    assert.deepEqual(out.categories, {});
    assert.deepEqual(out.webVitals, {});
  });

  test('runWarnings 被收集到输出（来自 lhr 与 result.report 两个来源）', () => {
    const result = makeLhr({ runWarnings: ['warn-from-lhr'] });
    result.report = { runWarnings: ['warn-from-report'] };
    const out = processResults(result, {});
    assert.deepEqual(out.runWarnings, ['warn-from-lhr', 'warn-from-report']);
  });
});

// ============================================
// Web Vitals 阈值映射（回归核心）
// ============================================

describe('Web Vitals：缩写 ↔ audit id 阈值映射', () => {
  test('VITAL_AUDIT_KEYS 覆盖全部已登记 Core Web Vitals 缩写', () => {
    assert.equal(VITAL_AUDIT_KEYS.FCP, 'first-contentful-paint');
    assert.equal(VITAL_AUDIT_KEYS.LCP, 'largest-contentful-paint');
    assert.equal(VITAL_AUDIT_KEYS.CLS, 'cumulative-layout-shift');
    assert.equal(VITAL_AUDIT_KEYS.TBT, 'total-blocking-time');
    assert.equal(VITAL_AUDIT_KEYS.TTI, 'interactive');
    assert.equal(VITAL_AUDIT_KEYS.SI, 'speed-index');
    assert.equal(VITAL_AUDIT_KEYS.TTFB, 'server-response-time');
  });

  test('反向索引与正向映射一致', () => {
    for (const [vital, auditKey] of Object.entries(VITAL_AUDIT_KEYS)) {
      assert.equal(AUDIT_KEY_TO_VITAL[auditKey], vital);
    }
  });

  test('getVitalThreshold 用缩写能查到真实阈值（回归：缩写查表恒为 undefined）', () => {
    assert.equal(getVitalThreshold('FCP'), DEFAULT_THRESHOLDS['first-contentful-paint']);
    assert.equal(getVitalThreshold('LCP'), 2500);
    assert.equal(getVitalThreshold('CLS'), 0.1);
    assert.equal(getVitalThreshold('TBT'), 300);
    assert.equal(getVitalThreshold('TTI'), 4000);
    assert.equal(getVitalThreshold('TTFB'), undefined);
    assert.equal(getVitalThreshold('UNKNOWN'), undefined);
  });

  test('webVitals 的键是缩写，且每项都带上正确阈值', () => {
    const out = processResults(makeLhr(), {});
    assert.deepEqual(Object.keys(out.webVitals).sort(), ['CLS', 'FCP', 'LCP', 'SI', 'TBT', 'TTI']);
    assert.equal(out.webVitals.FCP.threshold, 2000);
    assert.equal(out.webVitals.LCP.threshold, 2500);
    assert.equal(out.webVitals.CLS.threshold, 0.1);
    assert.equal(out.webVitals.CLS.unit, 'score');
    assert.equal(out.webVitals.FCP.unit, 'ms');
  });

  test('【阈值漏判回归】超出阈值的 Web Vital 必须被判定为失败', () => {
    const lhr = makeLhr({
      audits: {
        'first-contentful-paint': { numericValue: 5000 }, // > 2000
        'largest-contentful-paint': { numericValue: 9000 }, // > 2500
        'cumulative-layout-shift': { numericValue: 0.5 }, // > 0.1
        'total-blocking-time': { numericValue: 900 }, // > 300
      },
    });
    const out = processResults(lhr, {});
    assert.equal(out.passed, false, '超阈值 Web Vitals 必须让整体 passed=false');
    assert.equal(out.webVitals.FCP.passed, false);
    assert.equal(out.webVitals.LCP.passed, false);
    assert.equal(out.webVitals.CLS.passed, false);
    assert.equal(out.webVitals.TBT.passed, false);

    const names = out.failures.filter((f) => f.type === 'webvital').map((f) => f.name);
    assert.deepEqual(names.sort(), ['CLS', 'FCP', 'LCP', 'TBT']);

    const lcpFailure = out.failures.find((f) => f.name === 'LCP');
    assert.equal(lcpFailure.value, 9000);
    assert.equal(lcpFailure.threshold, 2500);
  });

  test('【阈值漏判回归】恰好等于阈值算通过，超过即失败', () => {
    const lhr = makeLhr({
      audits: {
        'largest-contentful-paint': { numericValue: 2500 },
      },
    });
    const out = processResults(lhr, {});
    assert.equal(out.webVitals.LCP.passed, true);
    assert.equal(out.passed, true);

    const over = processResults(
      makeLhr({ audits: { 'largest-contentful-paint': { numericValue: 2500.1 } } }),
      {}
    );
    assert.equal(over.webVitals.LCP.passed, false);
    assert.equal(over.passed, false);
  });

  test('CLS 是无量纲小数，取整会把它抹成 0（0.11 → 0 看着像满分）', () => {
    const lhr = makeLhr({
      audits: { 'cumulative-layout-shift': { numericValue: 0.11 } },
    });
    const out = processResults(lhr, {});
    assert.equal(out.webVitals.CLS.value, 0.11);
    assert.equal(out.webVitals.CLS.passed, false);
    assert.equal(out.passed, false);

    const printed = captureLog(() => printResults(out, {}));
    assert.match(printed, /❌ CLS: 0\.11/);
  });
});

// ============================================
// printResults：不再抛 ReferenceError
// ============================================

describe('printResults：打印阶段无 ReferenceError', () => {
  test('打印通过结果不抛异常，且输出分类与 Web Vitals', () => {
    const results = processResults(makeLhr(), { url: 'https://7zi.com' });
    let out = '';
    assert.doesNotThrow(() => {
      out = captureLog(() => printResults(results, { url: 'https://7zi.com' }));
    });
    assert.match(out, /Performance Audit Results/);
    assert.match(out, /performance: 95%/);
    assert.match(out, /Core Web Vitals/);
    assert.match(out, /FCP: 1200ms/);
  });

  test('【回归】旧实现引用未定义变量 `result`，此处必须不抛', () => {
    const results = processResults(makeLhr(), {});
    assert.doesNotThrow(() => captureLog(() => printResults(results, {})));
  });

  test('警告行能被打印出来', () => {
    const result = makeLhr({ runWarnings: ['Basic performance check - install Lighthouse for full audit'] });
    const results = processResults(result, {});
    const out = captureLog(() => printResults(results, {}));
    assert.match(out, /Warnings:/);
    assert.match(out, /Basic performance check - install Lighthouse for full audit/);
  });

  test('没有警告时不打印警告块', () => {
    const results = processResults(makeLhr(), {});
    const out = captureLog(() => printResults(results, {}));
    assert.doesNotMatch(out, /Warnings:/);
  });

  test('失败时打印失败清单（category + webvital）', () => {
    const lhr = makeLhr({
      categories: { performance: { score: 0.4 } },
      audits: { 'largest-contentful-paint': { numericValue: 9999 } },
    });
    const results = processResults(lhr, {});
    const out = captureLog(() => printResults(results, {}));
    assert.match(out, /performance check\(s\) failed/);
    assert.match(out, /Category "performance"/);
    assert.match(out, /LCP: 9999ms/);
    assert.match(out, /threshold: 2500ms/);
  });

  test('【阈值漏判回归】打印时超阈值 Web Vital 必须显示为不通过', () => {
    const lhr = makeLhr({
      audits: { 'largest-contentful-paint': { numericValue: 9999 } },
    });
    const results = processResults(lhr, {});
    const out = captureLog(() => printResults(results, {}));
    assert.match(out, /❌ LCP: 9999ms/);
  });

  test('【阈值漏判回归】打印时必须显示真实阈值（缩写查表会渲染不出阈值）', () => {
    const results = processResults(makeLhr(), {});
    const out = captureLog(() => printResults(results, {}));
    // FCP/LCP/CLS/TBT/TTI 的阈值必须出现在打印结果里。
    // 旧实现用 name.toLowerCase() 查 DEFAULT_THRESHOLDS → 查不到 → 阈值不显示。
    assert.match(out, /FCP: 1200ms \(threshold: 2000ms\)/);
    assert.match(out, /LCP: 2000ms \(threshold: 2500ms\)/);
    assert.match(out, /TBT: 150ms \(threshold: 300ms\)/);
    assert.match(out, /TTI: 3000ms \(threshold: 4000ms\)/);
  });

  test('printJSON 输出可被 JSON.parse 的合法 JSON', () => {
    const results = processResults(makeLhr(), { url: 'https://7zi.com' });
    const out = captureLog(() => printJSON(results));
    const parsed = JSON.parse(out);
    assert.equal(parsed.url, 'https://7zi.com');
    assert.equal(parsed.categories.performance.score, 95);
  });
});

// ============================================
// 模块被 import 时不得执行 main()
// ============================================

describe('模块导入副作用', () => {
  test('import 模块不会触发 main()（不启动 Lighthouse/Playwright）', async () => {
    // 用一个独立子进程 import 本模块：
    // 若模块末尾仍有无条件 main()，子进程会打印 "Starting performance audit..."
    // 并尝试拉起浏览器 → 断言失败。
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [
        '-e',
        `import(${JSON.stringify(SCRIPT)}).then(() => { console.log('IMPORTED_OK'); });`,
      ],
      { cwd: join(__dirname, '..'), timeout: 30000 }
    );
    const combined = stdout + stderr;
    assert.match(combined, /IMPORTED_OK/);
    assert.doesNotMatch(combined, /Starting performance audit/);
    assert.doesNotMatch(combined, /Running Lighthouse audit/);
  });

  test('直接以入口执行时 main() 会被触发（CLI 契约仍在）', async () => {
    // --help 走 printHelp + process.exit(0)，是 main() 被调用的可观测证据，
    // 且不会真的去跑 Lighthouse。
    const { stdout } = await execFileAsync(
      process.execPath,
      [SCRIPT, '--help'],
      { cwd: join(__dirname, '..'), timeout: 30000 }
    );
    assert.match(stdout, /Performance Audit Script/);
    assert.match(stdout, /--threshold=<0-1>/);
  });
});
