#!/usr/bin/env node
/**
 * Performance Audit Script
 * Runs Lighthouse CI audit against the built application
 * 
 * Usage: node scripts/performance-audit.mjs [--url=<url>] [--ci] [--threshold=<score>]
 * 
 * @example
 *   node scripts/performance-audit.mjs --url=http://localhost:3000 --ci
 *   node scripts/performance-audit.mjs --url=https://7zi.com --threshold=80
 */

import { readFile } from 'fs/promises';
import { join, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ============================================
// Configuration
// ============================================

const DEFAULT_THRESHOLDS = {
  performance: 0.80,
  accessibility: 0.85,
  'best-practices': 0.85,
  seo: 0.85,
  pwa: 0.50,
  // Core Web Vitals
  'first-contentful-paint': 2000,
  'largest-contentful-paint': 2500,
  'cumulative-layout-shift': 0.1,
  'total-blocking-time': 300,
  'interactive': 4000,
};

/**
 * Core Web Vitals 缩写 → Lighthouse audit id 映射。
 *
 * 唯一事实来源：processResults() 与 printResults() 都必须查这张表。
 * 历史缺陷：printResults() 之前用 `name.toLowerCase().replace(' ', '-')`
 * 去 DEFAULT_THRESHOLDS 查表，得到的永远是 'fcp'/'lcp'/'cls' 这种缩写，
 * 而 DEFAULT_THRESHOLDS 的键是 'first-contentful-paint' 这类 audit id，
 * → 阈值恒查不到 → 所有 Web Vitals 恒判通过（门禁形同虚设）。
 */
const VITAL_AUDIT_KEYS = {
  FCP: 'first-contentful-paint',
  LCP: 'largest-contentful-paint',
  CLS: 'cumulative-layout-shift',
  TBT: 'total-blocking-time',
  TTI: 'interactive',
  SI: 'speed-index',
  TTFB: 'server-response-time',
};

/** audit id → 缩写（VITAL_AUDIT_KEYS 的反向索引） */
const AUDIT_KEY_TO_VITAL = Object.fromEntries(
  Object.entries(VITAL_AUDIT_KEYS).map(([vital, auditKey]) => [auditKey, vital])
);

/**
 * 取某个 Core Web Vital 的阈值。
 * @param {string} vitalName 缩写，如 'FCP' / 'CLS'
 * @returns {number|undefined} 阈值；该 vital 没有登记阈值时返回 undefined
 */
function getVitalThreshold(vitalName) {
  const auditKey = VITAL_AUDIT_KEYS[vitalName];
  if (!auditKey) return undefined;
  return DEFAULT_THRESHOLDS[auditKey];
}

const DEFAULT_URL = process.env.PERF_AUDIT_URL || 'http://localhost:3000';
const DEFAULT_BUDGET_PATH = join(__dirname, '..', 'lighthouserc.json');

// ============================================
// CLI Arguments
// ============================================

/**
 * 解析命令行参数。
 * @param {string[]} [argv] 默认为 process.argv.slice(2)；显式传入便于单测。
 */
function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    url: DEFAULT_URL,
    ci: false,
    threshold: null,
    budgetPath: DEFAULT_BUDGET_PATH,
    onlyCategories: null,
    skipCategories: null,
  };

  for (const arg of argv) {
    if (arg.startsWith('--url=')) {
      args.url = arg.slice(6);
    } else if (arg === '--ci') {
      args.ci = true;
    } else if (arg.startsWith('--threshold=')) {
      args.threshold = parseFloat(arg.slice(12));
    } else if (arg.startsWith('--budget=')) {
      args.budgetPath = arg.slice(9);
    } else if (arg.startsWith('--only=')) {
      args.onlyCategories = arg.slice(7).split(',');
    } else if (arg.startsWith('--skip=')) {
      args.skipCategories = arg.slice(7).split(',');
    } else if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }
  }

  return args;
}

function printHelp() {
  console.log(`
Performance Audit Script

Usage:
  node scripts/performance-audit.mjs [options]

Options:
  --url=<url>         Target URL to audit (default: http://localhost:3000)
  --ci                Run in CI mode (exit with proper codes)
  --threshold=<0-1>   Minimum score threshold for all categories
  --budget=<path>     Path to Lighthouse budget config
  --only=<cats>       Only run specific categories (comma-separated)
  --skip=<cats>       Skip specific categories (comma-separated)
  --help, -h          Show this help message

Environment Variables:
  PERF_AUDIT_URL      Default URL to audit

Examples:
  # Audit local dev server
  node scripts/performance-audit.mjs --url=http://localhost:3000

  # CI mode with 80% threshold
  node scripts/performance-audit.mjs --url=https://staging.7zi.com --ci --threshold=0.80

  # Run with custom budget
  node scripts/performance-audit.mjs --url=https://7zi.com --budget=./custom-budget.json

Exit Codes:
  0 - All audits passed
  1 - One or more audits failed
  2 - Error occurred
`);
}

// ============================================
// Lighthouse Testing
// ============================================

async function runLighthouse(url, options = {}) {
  try {
    // Dynamic import lighthouse
    const { chromium } = await import('playwright');
    
    // Check if Lighthouse is available
    let lighthouse;
    try {
      lighthouse = await import('lighthouse');
    } catch (e) {
      // Lighthouse not installed, use alternative method
      console.log('Lighthouse not installed, using basic performance checks...');
      return await runBasicPerformanceCheck(url, options);
    }

    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();

    // Navigate to warm up
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
    await page.close();

    // Run Lighthouse
    const port = page.browser()?.wsEndpoint()?.split(':')[2]?.replace('/', '') || 9222;
    
    const lighthouseConfig = {
      onlyCategories: options.onlyCategories || ['performance', 'accessibility', 'best-practices', 'seo'],
      onlyAudits: options.onlyAudits || [],
      skipAudits: options.skipAudits || [],
      extends: 'lighthouse:default',
    };

    const result = await lighthouse(url, {
      port,
      output: 'json',
      logLevel: options.ci ? 'error' : 'info',
      quiet: options.ci,
      ...lighthouseConfig,
    }, lighthouseConfig);

    await browser.close();

    return result;
  } catch (error) {
    console.error('Lighthouse error:', error.message);
    throw error;
  }
}

async function runBasicPerformanceCheck(url, options = {}) {
  // Fallback basic performance check using Playwright + basic metrics
  const { chromium } = await import('playwright');
  
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  
  const metrics = {
    timestamps: {},
    navigation: null,
  };

  // Listen for navigation
  page.on('domcontentloaded', () => {
    metrics.timestamps.domContentLoaded = Date.now();
  });

  page.on('load', () => {
    metrics.timestamps.load = Date.now();
  });

  try {
    // Navigate with full timing
    const startTime = Date.now();
    const response = await page.goto(url, { 
      waitUntil: 'domcontentloaded',
      timeout: 30000 
    });
    metrics.timestamps.response = Date.now();
    
    if (!response) {
      throw new Error('No response received');
    }

    // Get basic metrics
    const perfMetrics = await page.evaluate(() => {
      const timing = performance.timing;
      const nav = performance.getEntriesByType('navigation')[0];
      
      return {
        // Basic timing
        domContentLoaded: timing.domContentLoadedEventEnd - timing.navigationStart,
        load: timing.loadEventEnd - timing.navigationStart,
        firstPaint: performance.getEntriesByType('paint')[0]?.startTime || 0,
        
        // Navigation timing
        ttfb: timing.responseStart - timing.requestStart,
        fcp: 0, // Will be set by onload
        
        // Resource counts
        resourceCount: performance.getEntriesByType('resource').length,
        
        // Memory (if available)
        memory: performance.memory ? {
          usedJSHeapSize: performance.memory.usedJSHeapSize,
          totalJSHeapSize: performance.memory.totalJSHeapSize,
        } : null,
      };
    });

    await page.waitForLoadState('load');
    metrics.timestamps.loadComplete = Date.now();

    // Get Core Web Vitals approximations
    const coreWebVitals = await page.evaluate(() => {
      const entries = performance.getEntriesByType('largest-contentful-paint') || [];
      const layoutShifts = performance.getEntriesByType('layout-shift') || [];
      
      // Calculate CLS (only count shifts without recent input)
      let cls = 0;
      layoutShifts.forEach(entry => {
        if (!entry.hadRecentInput) {
          cls += entry.value;
        }
      });

      return {
        lcp: entries.length > 0 ? entries[entries.length - 1].startTime : null,
        cls: cls,
        fid: null, // FID needs interaction
        inp: null, // INP needs interaction
      };
    });

    await browser.close();

    // Build result similar to Lighthouse
    return {
      lhr: {
        categories: {
          performance: {
            score: calculatePerformanceScore(perfMetrics, coreWebVitals),
          },
        },
        audits: {
          'first-contentful-paint': { numericValue: perfMetrics.firstPaint || 0 },
          'largest-contentful-paint': { numericValue: coreWebVitals.lcp || perfMetrics.load },
          'cumulative-layout-shift': { numericValue: coreWebVitals.cls || 0 },
          'total-blocking-time': { numericValue: 0 }, // Not available in basic check
          'interactive': { numericValue: perfMetrics.load },
          'speed-index': { numericValue: perfMetrics.load },
        },
        runWarnings: ['Basic performance check - install Lighthouse for full audit'],
      },
      report: null,
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

function calculatePerformanceScore(metrics, vitals) {
  // Simplified performance score calculation
  let score = 1.0;

  // FCP penalty (good: <1800ms, needs-improvement: <3000ms, poor: >3000ms)
  const fcp = metrics.firstPaint || metrics.load;
  if (fcp > 3000) score -= 0.3;
  else if (fcp > 1800) score -= 0.15;

  // LCP penalty (good: <2500ms, needs-improvement: <4000ms, poor: >4000ms)
  const lcp = vitals.lcp || fcp;
  if (lcp > 4000) score -= 0.25;
  else if (lcp > 2500) score -= 0.15;

  // CLS penalty
  const cls = vitals.cls || 0;
  if (cls > 0.25) score -= 0.25;
  else if (cls > 0.1) score -= 0.15;

  // TTFB penalty (good: <800ms, needs-improvement: <1800ms, poor: >1800ms)
  const ttfb = metrics.ttfb || 0;
  if (ttfb > 1800) score -= 0.2;
  else if (ttfb > 800) score -= 0.1;

  return Math.max(0, Math.min(1, score));
}

// ============================================
// Budget Loading
// ============================================

async function loadBudget(budgetPath) {
  try {
    const content = await readFile(budgetPath, 'utf-8');
    return JSON.parse(content);
  } catch (error) {
    console.log('No budget file found, using default thresholds');
    return { thresholds: DEFAULT_THRESHOLDS };
  }
}

// ============================================
// Result Processing
// ============================================

function processResults(result, options = {}) {
  const { lhr } = result;
  const categories = lhr.categories || {};
  const audits = lhr.audits || {};

  // Lighthouse 的告警可能挂在 lhr.runWarnings（LHR 本体），
  // 也可能挂在 result.report.runWarnings（部分调用形态）。
  // 两个来源都收，交给 printResults 统一打印。
  const rawWarnings = [
    ...(Array.isArray(lhr.runWarnings) ? lhr.runWarnings : []),
    ...(Array.isArray(result?.report?.runWarnings) ? result.report.runWarnings : []),
  ];

  const output = {
    timestamp: new Date().toISOString(),
    url: options.url,
    categories: {},
    webVitals: {},
    passed: true,
    failures: [],
    runWarnings: rawWarnings.map((w) => (typeof w === 'string' ? w : String(w))),
  };

  // Process categories
  for (const [name, category] of Object.entries(categories)) {
    const score = category.score || 0;
    const threshold = options.threshold || DEFAULT_THRESHOLDS[name] || 0.5;
    
    output.categories[name] = {
      score: Math.round(score * 100),
      rating: score >= 0.9 ? 'good' : score >= 0.5 ? 'needs-improvement' : 'poor',
      threshold,
      passed: score >= threshold,
    };

    if (score < threshold) {
      output.passed = false;
      output.failures.push({
        type: 'category',
        name,
        score: Math.round(score * 100),
        threshold: Math.round(threshold * 100),
      });
    }
  }

  // Process Core Web Vitals（audit id ↔ 缩写映射统一走 VITAL_AUDIT_KEYS）
  for (const [auditKey, vitalName] of Object.entries(AUDIT_KEY_TO_VITAL)) {
    const audit = audits[auditKey];
    if (audit && audit.numericValue !== undefined) {
      const threshold = getVitalThreshold(vitalName);
      const unit = vitalName === 'CLS' ? 'score' : 'ms';
      // CLS 是无量纲小数，取整会把它抹成 0（0.11 → 0），量级信息全丢，
      // 打印出来是 "CLS: 0" —— 看着像完美通过。分数型保留 3 位小数。
      const value =
        unit === 'score'
          ? Number(audit.numericValue.toFixed(3))
          : Math.round(audit.numericValue);

      output.webVitals[vitalName] = {
        value,
        unit,
        threshold,
        passed: threshold === undefined ? true : audit.numericValue <= threshold,
      };

      // Check against thresholds
      if (threshold !== undefined && audit.numericValue > threshold) {
        output.passed = false;
        output.failures.push({
          type: 'webvital',
          name: vitalName,
          value,
          unit,
          threshold,
        });
      }
    }
  }

  return output;
}

// ============================================
// Output
// ============================================

function printResults(results, options = {}) {
  const { categories, webVitals, passed, failures, url } = results;

  console.log('\n📊 Performance Audit Results');
  console.log('='.repeat(60));
  console.log(`Target: ${url}`);
  console.log(`Time: ${results.timestamp}`);
  console.log('');

  // Categories
  console.log('📈 Category Scores:');
  for (const [name, cat] of Object.entries(categories)) {
    const emoji = cat.passed ? '✅' : '❌';
    const rating = cat.rating === 'good' ? '🟢' : cat.rating === 'needs-improvement' ? '🟡' : '🔴';
    console.log(`  ${emoji} ${name}: ${cat.score}% (threshold: ${cat.threshold}%) ${rating}`);
  }

  console.log('');

  // Web Vitals
  // 阈值查表必须走「缩写 → audit id」映射（VITAL_AUDIT_KEYS），
  // 不能用 name.toLowerCase()：webVitals 的键是 FCP/LCP/CLS 这类缩写，
  // 而 DEFAULT_THRESHOLDS 的键是 'first-contentful-paint' 这类 audit id。
  // （历史上这里用 name.toLowerCase().replace(' ','-') 查表 → 恒查不到
  //   → 所有 Web Vitals 恒判通过，阈值门禁形同虚设。）
  console.log('⚡ Core Web Vitals:');
  for (const [name, vital] of Object.entries(webVitals)) {
    const unit = vital.unit === 'score' ? '' : 'ms';
    const threshold = getVitalThreshold(name);
    const passed =
      typeof vital.passed === 'boolean'
        ? vital.passed
        : threshold === undefined
          ? true
          : vital.value <= threshold;
    const emoji = passed ? '✅' : '❌';
    const thresholdText = threshold === undefined ? '' : ` (threshold: ${threshold}${unit})`;
    console.log(`  ${emoji} ${name}: ${vital.value}${unit}${thresholdText}`);
  }

  console.log('');

  // Summary
  if (passed) {
    console.log('✅ All performance checks passed!');
  } else {
    console.log(`❌ ${failures.length} performance check(s) failed:`);
    for (const failure of failures) {
      if (failure.type === 'category') {
        console.log(`  - Category "${failure.name}": ${failure.score}% (threshold: ${failure.threshold}%)`);
      } else {
        const unit = failure.unit === 'score' ? '' : 'ms';
        console.log(`  - ${failure.name}: ${failure.value}${unit} (threshold: ${failure.threshold}${unit})`);
      }
    }
  }

  // Warnings
  // 旧实现这里引用了本函数作用域内根本不存在的 `result` 变量
  // （`result.report?.runWarnings`），非 CI 模式跑到打印阶段必定抛
  // ReferenceError: result is not defined。
  // 告警随 processResults() 的产物一起传进来（results.runWarnings）。
  const warnings = Array.isArray(results.runWarnings) ? results.runWarnings : [];
  if (warnings.length) {
    console.log('\n⚠️  Warnings:');
    for (const warning of warnings) {
      console.log(`  - ${warning}`);
    }
  }

  console.log('');
}

function printJSON(results) {
  console.log(JSON.stringify(results, null, 2));
}

// ============================================
// Main
// ============================================

async function main() {
  const args = parseArgs();
  const url = args.url;

  console.log(`🔍 Starting performance audit...`);
  console.log(`   Target: ${url}`);
  console.log(`   CI Mode: ${args.ci}`);
  if (args.threshold) {
    console.log(`   Threshold: ${args.threshold}`);
  }
  console.log('');

  try {
    // Start server if localhost
    let serverProcess = null;
    if (url.includes('localhost') && !url.includes(':')) {
      url = 'http://localhost:3000';
    }

    // Run Lighthouse
    console.log('Running Lighthouse audit...');
    const result = await runLighthouse(url, {
      ci: args.ci,
      onlyCategories: args.onlyCategories,
      skipCategories: args.skipCategories,
    });

    // Process results
    const results = processResults(result, {
      url,
      threshold: args.threshold,
    });

    // Output
    if (args.ci) {
      printJSON(results);
    } else {
      printResults(results, { url });
    }

    // Exit code
    if (!results.passed) {
      if (args.ci) {
        console.error('\n❌ Performance audit FAILED');
        process.exit(1);
      }
    } else {
      console.log('\n✅ Performance audit PASSED');
      process.exit(0);
    }

  } catch (error) {
    console.error('\n❌ Performance audit error:', error.message);
    if (args.ci) {
      process.exit(2);
    }
    process.exit(1);
  }
}

// Export for testing
export {
  runLighthouse,
  processResults,
  parseArgs,
  printResults,
  printJSON,
  loadBudget,
  getVitalThreshold,
  DEFAULT_THRESHOLDS,
  VITAL_AUDIT_KEYS,
  AUDIT_KEY_TO_VITAL,
};

/**
 * 仅当本文件被直接作为入口执行时才跑 main()。
 *
 * 历史缺陷：模块末尾无条件 `main();`，被 import 时就会真跑
 * Lighthouse / Playwright（还要拉起浏览器）→ 无法单测，也会在
 * 任何 import 场景产生副作用。
 *
 * 写法与仓库既有约定一致（见 scripts/gen-env-doc-table.mjs）。
 */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
