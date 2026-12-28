/**
 * R333-B 自测：scripts/check-image-loading.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs：仅 node:test + node:assert/strict。
 *
 * 隔离方案：
 *   被测脚本用**相对路径**读取 FILES（相对 process.cwd()），没有仓库根常量，
 *   因此只需把脚本原样复制到 <tmp>/scripts/ 下，并在 <tmp> 下按 FILES 的相对
 *   路径造 fixture 文件，用 cwd=<tmp> 跑 CLI 即可完全隔离真实仓库。
 *
 * 覆盖：
 *   - 正向：合规 <Image>（alt + width/height + sizes + loading/decoding）→ exit 0
 *   - 负向：缺 alt / 缺 width-height / 缺 loading / 缺 decoding / 缺 sizes → exit 1
 *   - 负向：报告能定位到具体文件与具体问题文案
 *   - 分支：priority 图片豁免 lazy/decoding/sizes 要求
 *   - 分支：fill 图片豁免 width/height 要求
 *   - 纯函数层：analyzeImageTag / checkFileContent / runImageCheck / formatCheckReport
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  FILES,
  SCAN_ROOTS,
  analyzeImageTag,
  checkFileContent,
  runImageCheck,
  formatCheckReport,
  discoverImageFiles,
  detectFilesDrift,
  parseArgs,
  hasDimension,
  hasPriority,
  hasAlignedSizes,
  stripComments,
  maskDocTemplates,
  extractImageTags,
} from './check-image-loading.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'check-image-loading.mjs');
const SOURCE_LIB = path.join(HERE, 'lib', 'guard-stale.mjs');

/**
 * 造 fixture 仓库：复制脚本 + 按 files 映射写入目标文件。
 * files: { [相对路径]: 内容 }；未列出的 FILES 条目写成空文件（0 个 <Image> 标签）。
 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r333b-image-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-image-loading.mjs'));
  // R348-A：脚本依赖共享库 scripts/lib/guard-stale.mjs —— 一并复制到 fixture 仓库。
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SOURCE_LIB, path.join(dir, 'scripts', 'lib', 'guard-stale.mjs'));
  for (const rel of FILES) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, files[rel] ?? '', 'utf8');
  }
  return dir;
}

function runCli(cwd) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'check-image-loading.mjs')], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const GOOD_IMAGE = `      <Image
        src={item.url}
        alt={item.title}
        width={120}
        height={90}
        sizes="120px"
        loading="lazy"
        decoding="async"
      />
`;

// ---------- 正向：合规 → exit 0 ----------
test('CLI: 正向 —— 合规 <Image>（alt/width/height/sizes/loading/decoding 齐备）→ exit 0', () => {
  const root = makeRepo({ 'src/components/ActivityLog.tsx': GOOD_IMAGE });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /failures=0/);
    assert.match(r.stdout, /checked=1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：缺 alt / 缺 width-height → exit 1 且定位 ----------
test('CLI: 负向 —— <Image> 缺 alt 与 width/height → exit 1，报告定位到文件与问题', () => {
  const root = makeRepo({
    'src/components/rating/ReviewItem.tsx': `      <Image src={r.url} sizes="120px" loading="lazy" decoding="async" />\n`,
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}`);
    assert.match(r.stdout, /FAIL src\/components\/rating\/ReviewItem\.tsx/);
    assert.match(r.stdout, /missing alt/);
    assert.match(r.stdout, /missing width\/height/);
    assert.match(r.stdout, /failures=1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：缺 loading/decoding/sizes → exit 1 ----------
test('CLI: 负向 —— <Image> 缺 loading="lazy" / decoding="async" / sizes → exit 1 并逐项点名', () => {
  const root = makeRepo({
    'src/components/ActivityLog.tsx': `      <Image src={a.url} alt={a.title} width={120} height={90} />\n`,
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}`);
    assert.match(r.stdout, /missing loading="lazy"/);
    assert.match(r.stdout, /missing decoding="async"/);
    assert.match(r.stdout, /missing sizes="120px"/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：priority 豁免 lazy/decoding/sizes ----------
test('CLI: 分支 —— priority 图片豁免 loading/decoding/sizes 要求（仍要求 alt 与尺寸）', () => {
  const root = makeRepo({
    'src/components/dashboard/RecentActivity.tsx': `      <Image src={h.url} alt={h.title} width={64} height={64} priority />\n`,
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `priority 应豁免 lazy 类要求，实际 ${r.code}\n${r.stdout}`);
    assert.match(r.stdout, /failures=0/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：fill 豁免 width/height ----------
test('CLI: 分支 —— fill 图片豁免 width/height（防 CLS）要求', () => {
  const root = makeRepo({
    'src/components/EnhancedFeedbackModal.tsx': `      <Image src={t.src} alt={t.title} fill sizes="100vw" loading="lazy" decoding="async" />\n`,
  });
  try {
    const r = runCli(root);
    assert.equal(r.code, 0, `fill 应豁免 width/height，实际 ${r.code}\n${r.stdout}`);
    assert.match(r.stdout, /failures=0/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 纯函数层 ----------
test('纯函数: analyzeImageTag 逐项返回问题文案，合规标签返回空数组', () => {
  assert.deepEqual(
    analyzeImageTag('<Image src={a} alt={b} width={10} height={20} sizes="10px" loading="lazy" decoding="async" />'),
    [],
  );
  const issues = analyzeImageTag('<Image src={a} />');
  assert.ok(issues.includes('missing alt'));
  assert.ok(issues.includes('missing width/height (CLS risk)'));
  assert.ok(issues.includes('missing loading="lazy" (below-fold/list image eager by default assertion)'));
  assert.ok(issues.includes('missing decoding="async"'));
});

test('纯函数: checkFileContent 统计标签数并按出现顺序返回 entries', () => {
  const src = `${GOOD_IMAGE}\n${GOOD_IMAGE}\n`;
  const r = checkFileContent('src/components/x.tsx', src);
  assert.equal(r.checked, 2);
  assert.equal(r.entries.length, 2);
  assert.deepEqual(r.entries[0].issues, []);
});

test('纯函数: runImageCheck 汇总 checked/fail，formatCheckReport 输出 OK/FAIL 两类行', () => {
  const files = {
    'a.tsx': GOOD_IMAGE,
    'b.tsx': '<Image src={a} />\n',
  };
  const result = runImageCheck(Object.keys(files), (f) => files[f]);
  assert.equal(result.checked, 2);
  assert.equal(result.fail, 1);
  const lines = formatCheckReport(result);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^OK   a\.tsx: <Image /);
  assert.match(lines[1], /^FAIL b\.tsx: /);
});


// ===================== R343-C：自动发现覆盖面 =====================

/**
 * R343-C fixture：造一个带 src/ 与 7zi-frontend/src/ 两侧的最小仓库。
 * @param {Record<string,string>} files 相对路径 → 内容
 */
function makeRepoWithDiscovery(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r343c-image-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-image-loading.mjs'));
  // R348-A：脚本依赖共享库 scripts/lib/guard-stale.mjs —— 一并复制到 fixture 仓库。
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(SOURCE_LIB, path.join(dir, 'scripts', 'lib', 'guard-stale.mjs'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

const REAL_IMPORT = `import Image from 'next/image';
`;
const ONLY_TAG_NO_IMPORT = `export const X = () => <Image src="/a.png" alt="a" width={10} height={10} />;
`;

test('R343-C: discoverImageFiles 能同时命中 src/** 与 7zi-frontend/src/** 两侧的 next/image 用点', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.tsx': REAL_IMPORT + 'export const A = () => <Image src="/a.png" alt="a" width={1} height={1} />;',
    '7zi-frontend/src/components/B.tsx': REAL_IMPORT + 'export const B = () => <Image src="/b.png" alt="b" width={1} height={1} />;',
    'src/components/NoImage.tsx': 'export const C = () => <div>no image here</div>;',
  });
  try {
    const found = discoverImageFiles(root);
    assert.ok(found.includes('src/components/A.tsx'), '必须命中 src/** 侧');
    assert.ok(found.includes('7zi-frontend/src/components/B.tsx'), '必须命中 7zi-frontend/src/** 侧');
    assert.ok(!found.includes('src/components/NoImage.tsx'), '不含图片用点的文件不得被命中');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R343-C: discoverImageFiles 不把 node_modules / .next 里的用点算进来', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.tsx': REAL_IMPORT,
    'src/node_modules/pkg/C.tsx': REAL_IMPORT,
    'src/.next/server/D.tsx': REAL_IMPORT,
    'src/dist/E.tsx': REAL_IMPORT,
  });
  try {
    const found = discoverImageFiles(root);
    assert.deepEqual(found, ['src/components/A.tsx']);
    assert.ok(!found.some((f) => f.includes('node_modules')));
    assert.ok(!found.some((f) => f.includes('.next')));
    assert.ok(!found.some((f) => f.includes('/dist/')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R343-C: discoverImageFiles 命中「只有 <Image> 标签但没 import」的用法，也命中真实 import', () => {
  const root = makeRepoWithDiscovery({
    'src/components/TagOnly.tsx': ONLY_TAG_NO_IMPORT,
    'src/components/ImportOnly.tsx': REAL_IMPORT,
  });
  try {
    const found = discoverImageFiles(root);
    assert.ok(found.includes('src/components/TagOnly.tsx'));
    assert.ok(found.includes('src/components/ImportOnly.tsx'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R343-C: vi.mock(\'next/image\') 的测试文件不算真实用点（不误伤测试夹具）', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.test.tsx': `vi.mock('next/image', () => ({ default: (p) => <img {...p} /> }));`,
  });
  try {
    const found = discoverImageFiles(root);
    assert.deepEqual(found, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R343-C: 显式 --files 覆盖仍生效（parseArgs 解析出清单，且不做自动发现）', () => {
  assert.deepEqual(parseArgs([]).explicit, null, '无参数时应为 null（走自动发现）');
  const parsed = parseArgs(['--files=a.tsx,b.tsx']);
  assert.deepEqual(parsed.explicit, ['a.tsx', 'b.tsx']);
});

test('R343-C: 自动发现出的不合规用点被如实报为 failure（不得靠放宽规则刷绿）', () => {
  const root = makeRepoWithDiscovery({
    'src/components/Bad.tsx': REAL_IMPORT + 'export const B = () => <Image src="/a.png" width={10} height={10} />;',
  });
  try {
    // 用显式 --files 跑同一个文件，验证守卫对该文件的判定
    const r = (() => {
      try {
        const stdout = execFileSync(process.execPath, [path.join(root, 'scripts', 'check-image-loading.mjs'), '--files=src/components/Bad.tsx'], {
          cwd: root,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        return { code: 0, stdout, stderr: '' };
      } catch (e) {
        return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
      }
    })();
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}`);
    assert.match(r.stdout, /missing alt/);
    assert.match(r.stdout, /failures=1/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R343-C: 模板字符串里的 <Image> 示例代码不算真实用点（文档代码块豁免）', () => {
  const src = [
    'const demo = `',
    'import Image from "next/image";',
    '<Image src="/x.png" alt="x" width={800} height={600} loading="lazy" />',
    '`;',
  ].join('\n');
  assert.equal(extractImageTags(stripComments(src)).length, 1, '未屏蔽时应能看到示例标签');
  assert.equal(extractImageTags(maskDocTemplates(stripComments(src))).length, 0, '屏蔽后不应看到示例标签');
  // 保留行数，便于错误定位
  assert.equal(maskDocTemplates(src).split('\n').length, src.split('\n').length);
});

test('R343-C: 注释里的 <Image> 不算用点', () => {
  const src = '// <Image src="/x.png" alt="x" />\n/* <Image src="/y.png" alt="y" /> */\n';
  assert.equal(extractImageTags(stripComments(src)).length, 0);
});

test('R343-C: 规则口径 —— 动态表达式尺寸算已声明、unoptimized 不要求 sizes、priority 豁免 lazy', () => {
  // 动态尺寸：属性存在即算已声明（静态守卫无法求值）
  assert.equal(hasDimension('<Image width={pixelSize} height={pixelSize} />', 'width'), true);
  assert.equal(hasDimension('<Image width={pixelSize} height={pixelSize} />', 'height'), true);
  assert.equal(hasDimension('<Image />', 'width'), false);
  // priority 豁免
  assert.equal(hasPriority('<Image priority />'), true);
  assert.equal(hasPriority('<Image priority={p} />'), true);
  assert.equal(hasPriority('<Image />'), false);
  // sizes 对齐
  assert.equal(hasAlignedSizes('<Image width={40} sizes="40px" />', '40'), true);
  assert.equal(hasAlignedSizes('<Image width={40} />', '40'), false);
});

test('R343-C: SCAN_ROOTS 覆盖仓库两侧源码目录', () => {
  assert.ok(SCAN_ROOTS.includes('src'));
  assert.ok(SCAN_ROOTS.includes('7zi-frontend/src'));
});

// ===================== R348-A：附加清单 vs 自动发现 —— 漂移检测 =====================

test('R348-A: detectFilesDrift —— 报告「附加清单条目已不在自动发现结果里」', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.tsx': REAL_IMPORT + 'export const A = () => <Image src="/a.png" alt="a" width={1} height={1} />;',
    // 附加清单里的条目：文件存在但已不再使用 next/image -> 自动发现不到
    'src/components/ActivityLog.tsx': 'export const X = () => <div>no image anymore</div>;',
  });
  try {
    const drift = detectFilesDrift(root);
    assert.ok(
      drift.declaredMissing.includes('src/components/ActivityLog.tsx'),
      `应报告该条目漂移: ${JSON.stringify(drift)}`
    );
    // 其余附加清单条目若本就不含 next/image 也会被判为 declaredMissing —— 语义正确
    assert.ok(drift.declaredMissing.length >= 1);
    // 自动发现但未登记 -> 仅信息
    assert.ok(drift.discoveredUndeclared.includes('src/components/A.tsx'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R348-A: detectFilesDrift —— 全部登记一致时 declaredMissing 为空（无漂移不误报）', () => {
  const drift = detectFilesDrift(process.cwd(), { discovered: [...FILES] });
  assert.deepEqual(drift.declaredMissing, []);
  assert.deepEqual(drift.discoveredUndeclared, []);
});

test('R348-A: detectFilesDrift —— 注入声明/发现结果时纯函数行为正确', () => {
  const drift = detectFilesDrift(process.cwd(), {
    declared: ['x.ts', 'y.ts'],
    discovered: ['y.ts', 'z.ts'],
  });
  assert.deepEqual(drift.declaredMissing, ['x.ts']);
  assert.deepEqual(drift.discoveredUndeclared, ['z.ts']);
});

test('R348-A: CLI —— 漂移信息出现在报告里，且不影响退出码（默认 exit 0）', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.tsx': REAL_IMPORT + 'export const A = () => <Image src="/a.png" alt="a" width={1} height={1} sizes="1px" loading="lazy" decoding="async" />;',
  });
  try {
    // 附加清单里的文件必须真实存在（CLI 会逐个读取），否则是 ENOENT 而非漂移语义。
    for (const rel of FILES) {
      const abs = path.join(root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      if (!fs.existsSync(abs)) fs.writeFileSync(abs, '', 'utf8');
    }
    const r = runCli(root);
    assert.equal(r.code, 0, `漂移不得影响退出码，实际 ${r.code}\n${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /附加清单 vs 自动发现 —— 漂移/);
    assert.match(r.stdout, /附加清单中已不在自动发现结果里的条目/);
    assert.match(r.stdout, /自动发现但不在附加清单里的文件/);
    assert.match(r.stdout, /仅信息/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R348-A: CLI —— 显式 --files 时不做漂移报告（覆盖面由调用方指定）', () => {
  const root = makeRepoWithDiscovery({
    'src/components/A.tsx': REAL_IMPORT + 'export const A = () => <Image src="/a.png" alt="a" width={1} height={1} sizes="1px" loading="lazy" decoding="async" />;',
  });
  try {
    const stdout = execFileSync(
      process.execPath,
      [path.join(root, 'scripts', 'check-image-loading.mjs'), '--files=src/components/A.tsx'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
    assert.ok(!/漂移/.test(stdout), `--files 模式不应输出漂移报告:\n${stdout}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R348-A 真实仓库: 自动发现覆盖面不小于附加清单（FILES 不含自动发现不到的死条目）', () => {
  const root = path.join(HERE, '..');
  const drift = detectFilesDrift(root);
  assert.deepEqual(
    drift.declaredMissing,
    [],
    `附加清单存在腐化条目（自动发现不到），需人工裁定: ${JSON.stringify(drift.declaredMissing)}`
  );
});
