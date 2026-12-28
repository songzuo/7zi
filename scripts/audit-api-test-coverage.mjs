#!/usr/bin/env node
/**
 * audit-api-test-coverage.mjs — API 路由契约测试覆盖审计器（R317-C 新增，只读扫描器）。
 *
 * 扫描两处路由根：
 *   1. src/app/api/**               —— 后端根仓（主仓 App Router API）
 *   2. 7zi-frontend/src/app/api/**  —— 前端子应用
 *
 * 找出全部 route.ts（Next.js 路由入口约定），并对每个路由判定「是否具备契约测试」：
 *   A. 同级存在 __tests__/ 目录，且其中至少含一个 *.test.ts / *.spec.ts 文件（递归查找）；
 *   B. 同级存在 route*.test.ts / route*.spec.ts 文件（含 route.test.ts 标准命名，以及
 *      route.t746-coverage.test.ts / route.error-paths.test.ts / route.integration.test.ts /
 *      route.coverage.test.ts 等仓内实际存在的非标准命名）。
 *
 * 排除：node_modules / .git / .next / dist / coverage / __tests__ 目录内部（Next.js 里
 * __tests__ 内不会被当作路由入口）。
 *
 * 用法：
 *   node scripts/audit-api-test-coverage.mjs                 # 人类可读文本输出
 *   node scripts/audit-api-test-coverage.mjs --json          # 机器可读 JSON（stdout）
 *   node scripts/audit-api-test-coverage.mjs --markdown      # Markdown 报告（stdout）
 *   node scripts/audit-api-test-coverage.mjs --markdown --out <file>  # Markdown 写文件
 *   node scripts/audit-api-test-coverage.mjs --check          # CI 门禁：有零测试路由则 exit 1
 *   node scripts/audit-api-test-coverage.mjs --min-coverage 90   # 覆盖率阈值门禁（低于则 exit 1）
 *   node scripts/audit-api-test-coverage.mjs --check --min-coverage 90  # 两道门禁同时生效
 *   node scripts/audit-api-test-coverage.mjs --root <dir>     # 指定仓库根（自测用）
 *   node scripts/audit-api-test-coverage.mjs --list-baseline  # 生成基线文件内容（stdout）
 *   node scripts/audit-api-test-coverage.mjs --list-baseline --out <file>  # 生成基线文件
 *   node scripts/audit-api-test-coverage.mjs --check --baseline <file>     # 基线豁免门禁
 *
 * 退出码：
 *   0 —— 全部路由均有契约测试（--check 模式下即门禁通过）/ 正常完成（非 --check 模式）
 *       —— 或：覆盖率达标（--min-coverage 模式下阈值门禁通过）
 *   1 —— 存在零测试路由（**仅 --check 模式**）
 *       —— 或：覆盖率低于 --min-coverage 阈值（**仅 --min-coverage 模式**）
 *   2 —— 用法错误 / 运行错误（根目录不存在、输出文件不可写、阈值非法、基线文件
 *       缺失 / 基线文件格式非法等）
 *
 * 基线豁免（R320-C）：
 *   `--baseline <file>` —— 基线文件列出的**存量**零测试路由被豁免，不再计入
 *   零测试门禁失败；只对**基线之外的新增**零测试路由 exit 1。
 *   语义要点：
 *     - **默认 `--check` 严格性未被削弱**：不带 `--baseline` 时行为与 R319-C 完全一致；
 *     - 基线文件格式：每行一个路由标识 = `<root id> <路由相对路径>`，
 *       以 `#` 开头的行与空行视为注释/空行跳过；示例：
 *         # backend = src/app/api，frontend = 7zi-frontend/src/app/api
 *         backend c/route.ts
 *         frontend g/route.ts
 *     - 基线文件不存在 / 格式非法（root id 未知、缺路径、路径不合法等）→ **exit 2**；
 *     - 基线中指向「已覆盖 / 已不存在」路由的条目视为**过期条目（stale）**，
 *       仅提示、不报错（便于渐进清理）；
 *     - `--min-coverage` 阈值门禁**始终按全量覆盖率**计算，不受基线豁免影响
 *       （豁免只作用于「是否存在零测试路由」这一道门禁）；
 *       输出中会**额外**给出豁免后的覆盖率（仅供参考，不参与门禁判定）。
 *
 * 基线生成（R320-C）：
 *   `--list-baseline` —— 由当前审计结果生成基线文件内容（打印到 stdout，
 *   或用 `--out <file>` 落盘），便于维护基线。
 *
 * 局限（已知、刻意收窄，避免误报绿）：
 *   - 只认 route.ts（不认 route.js / route.tsx）——本仓两处路由根均为 TS 实现；
 *   - 只认「同级」测试目录/文件，父级共享 __tests__ 不算覆盖（口径保守，宁可误报红）；
 *   - 同级测试文件认 route*.test.ts / route*.spec.ts（含非标准命名，R318-C 口径变更）；
 *     同级不以 route 开头的测试文件（如 foo.test.ts）**不算**覆盖 —— 与路由入口无绑定关系；
 *   - 不解析测试内容，仅按文件名与目录约定判定存在性。
 *
 * 子树分组口径（R319-C）：
 *   - 「子树」= 路由相对**其所属路由根**的路径的第一段（动态段如 [id] 归入其所在段）。
 *     例：`src/app/api/v2/permissions/audit/route.ts` → 子树 `v2`；
 *   - 分组统计覆盖**全部**路由（不只是零测试路由），每个子树给出
 *     路由数 / 已覆盖 / 零测试 / 覆盖率；
 *   - 缺口排序：**子树零测试数降序 → 子树名升序**；子树内部按**路由相对路径升序**。
 *
 * ⚠️ 本文件的**唯一声明**约束（R323-A 自举检查）：
 *   本文件曾因「一整段代码被复制粘贴两次」而损坏，导致 `node --check` 直接报
 *     `SyntaxError: Identifier '...' has already been declared`，
 *   整文件无法加载 → 审计器与其自测同时崩溃。
 *
 *   现役约束（改动本文件时必须一并守住）：
 *     ① **顶层标识符唯一**：本文件内每个 `export const` / `export function` /
 *        `function` / `const` 顶层声明**只能出现一次**；
 *     ② **不得出现整段重复**：新增代码不得整块粘贴；如需扩展既有函数，
 *        在原函数内改，不要另起同名声明；
 *     ③ **自举检查（必做，交付前）**：
 *          node --check scripts/audit-api-test-coverage.mjs
 *          node --check scripts/audit-api-test-coverage.test.mjs
 *          node --test  scripts/audit-api-test-coverage.test.mjs
 *        三者必须全部通过（用例数 ≥ 87 全绿）；
 *     ④ **唯一声明回归自测**：`scripts/audit-api-test-coverage.test.mjs` 中的
 *        「R323-A：唯一声明自检」用例会静态扫描本文件的顶层声明，
 *        一旦出现重名声明即失败 —— 防止同类损坏再次进入仓库。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as nodeModule from 'node:module';

/** 扫描时跳过的目录名（生成物与依赖目录）。 */
export const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  '.next',
  'dist',
  'out',
  'coverage',
  'build',
]);

/** 路由入口文件名（Next.js 约定）。 */
export const ROUTE_FILE = 'route.ts';

/** 测试目录名（与路由同级）。 */
export const TEST_DIR = '__tests__';

/** 与路由同级的标准测试文件名（优先命中）。 */
export const SIBLING_TEST_FILE = 'route.test.ts';

/**
 * 与路由同级的测试文件名模式（放宽口径，R318-C）。
 *
 * 仓内实际存在的同级命名不止 route.test.ts 一种，还包括：
 *   route.t746-coverage.test.ts / route.error-paths.test.ts /
 *   route.integration.test.ts / route.coverage.test.ts / route.spec.ts …
 * 原口径只认 route.test.ts，导致这些路由被误判为零测试（假红）。
 *
 * 匹配规则：文件名以 `route` 开头、以 `.test.ts` / `.spec.ts`（含 tsx 变体）结尾。
 * 注意：仍然**不认**父级共享 __tests__ 目录，口径保守性保持不变。
 */
export const SIBLING_TEST_FILE_RE = /^route.*\.(test|spec)\.tsx?$/;

/** 视为契约测试的文件名模式。 */
export const TEST_FILE_RE = /\.(test|spec)\.tsx?$/;

/**
 * R321-B：测试文件**活性校验**（liveness validation）的原因码。
 *
 * 判定「已覆盖」时，除测试文件存在外，还须确认该文件**能被加载**：
 *   - `test-file-unloadable` —— 文件存在但**语法不合法**（TS/TSX 解析失败），
 *     运行时必然抛错，vitest 收集阶段即失败；
 *   - `import-unresolved`     —— 文件内**相对导入无法解析**（指向不存在的本地文件），
 *     模块加载阶段即失败。
 * 两者任一命中 → 该路由**计为未覆盖**（不再计入「已覆盖」）。
 */
export const LIVENESS_REASONS = {
  UNLOADABLE: 'test-file-unloadable',
  IMPORT_UNRESOLVED: 'import-unresolved',
};

/** 相对导入解析时依次尝试的候选扩展名（裸路径 → 补扩展名）。 */
export const RELATIVE_IMPORT_EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json'];

/** 相对导入解析时依次尝试的目录索引文件名。 */
export const RELATIVE_IMPORT_INDEX_FILES = ['index.ts', 'index.tsx', 'index.js', 'index.jsx'];

/**
 * 基线条目可选的「缺口成因」标注（R321-B）。
 *   - `no-test-file`        —— 该路由**根本没有**测试文件（真实存量缺口）
 *   - `test-file-unloadable` —— 有测试文件但语法非法（跑不起来）
 *   - `import-unresolved`   —— 有测试文件但相对导入无法解析
 * 该字段仅为**说明性注释**，不参与门禁判定（豁免仍按路由键匹配）。
 */
export const BASELINE_GAP_REASONS = new Set([
  'no-test-file',
  LIVENESS_REASONS.UNLOADABLE,
  LIVENESS_REASONS.IMPORT_UNRESOLVED,
]);

/** 两处路由根（相对仓库根）。 */
export const ROUTE_ROOTS = [
  { id: 'backend', label: '后端根仓', rel: 'src/app/api' },
  { id: 'frontend', label: '前端子应用', rel: '7zi-frontend/src/app/api' },
];

/** 归一化为 POSIX 相对路径。 */
function toPosix(p) {
  return p.split(path.sep).join('/');
}

/**
 * 递归收集目录下所有文件名（相对 base），用于判定 __tests__ 内是否有测试文件。
 */
function listFilesRecursive(dir, base = '') {
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = base ? `${base}/${e.name}` : e.name;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFilesRecursive(abs, rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

/* ================================================================
 * R321-B：测试文件活性校验（test file liveness validation）
 * ================================================================
 *
 * 背景：R320-C 之前的「已覆盖」判定**只看测试文件是否存在**，
 * 于是完全跑不起来的测试文件（TS 语法错误 / 相对导入指向不存在的文件）
 * 也被计为「已覆盖」，把覆盖率虚报成 100%，并在 --baseline 机制下被永久豁免
 * —— 典型的**假绿**。
 *
 * 本节引入「活性校验」：判定「已覆盖」时，除文件存在外，还须确认
 *   ① 该测试文件**能被解析**（TS/TSX 语法合法）；
 *   ② 其**相对导入可解析**（指向确实存在的本地文件）。
 * 任一不满足 → 该路由**计为未覆盖**，并标注原因码：
 *   - `test-file-unloadable` —— 语法不合法（加载即抛错）；
 *   - `import-unresolved`     —— 相对导入无法解析（模块加载阶段即失败）。
 *
 * 校验器实现优先级：
 *   1. TypeScript 编译器 API（仓库 devDependency，用 createRequire 解析）——
 *      只做 **语法解析**（createSourceFile + parseDiagnostics），
 *      **不做类型检查**（避免把类型问题混入「可加载性」口径）。
 *   2. 降级：Node 内置 `module.stripTypeScriptTypes`（零依赖路径，
 *      仅覆盖 .ts；.tsx 因 JSX 无法剥离而**跳过语法校验**并记为 unverified）。
 *
 * ⚠️ 口径边界（刻意保守，不夸大能力）：
 *   - 只校验**相对导入**（'./x' / '../x'）；裸模块名（'vitest' / 'next/server'）
 *     与别名（'@/lib/...'）**不校验**（别名需 tsconfig 路径映射，跨仓不一致）。
 *   - 只做**语法**层校验，不做类型/语义层 —— 例如「引用了未定义的标识符」
 *     属于运行时错误，不在本校验器能力范围内（登记为已知局限）。
 */

/** 活性校验结果缓存（键：文件绝对路径 + mtime + size，避免重复解析）。 */
const LIVENESS_CACHE = new Map();

/** TypeScript 编译器解析结果缓存（按锚点路径缓存，值可为 null）。 */
const TS_RESOLVE_CACHE = new Map();

/**
 * 解析 TypeScript 编译器（不抛错，失败返回 null）。
 * 锚点优先级：被审计仓根 → 脚本自身所在目录（脚本在仓库 scripts/ 下，
 * 可命中仓根 node_modules）。
 * @param {string} [root] 被审计的仓库根绝对路径
 * @returns {object|null}
 */
export function loadTypeScript(root) {
  const anchors = [];
  if (root) anchors.push(path.join(root, 'package.json'));
  anchors.push(path.join(path.dirname(fileURLToPath(import.meta.url)), 'package.json'));
  for (const anchor of anchors) {
    if (TS_RESOLVE_CACHE.has(anchor)) {
      const cached = TS_RESOLVE_CACHE.get(anchor);
      if (cached) return cached;
      continue;
    }
    let ts = null;
    try {
      const req = createRequire(anchor);
      const mod = req('typescript');
      if (mod && typeof mod.createSourceFile === 'function') ts = mod;
    } catch {
      ts = null;
    }
    TS_RESOLVE_CACHE.set(anchor, ts);
    if (ts) return ts;
  }
  return null;
}

/** 清空活性校验缓存（自测用：同一路径多次改写内容时避免读到旧结果）。 */
export function clearLivenessCache() {
  LIVENESS_CACHE.clear();
  TS_RESOLVE_CACHE.clear();
}

/**
 * 解析一个相对导入说明符是否指向存在的本地文件。
 * 候选顺序：原样 → 补扩展名 → 目录索引文件；另支持 .js → .ts/.tsx 的
 * ESM 风格映射（tsc/vite 的常规做法）。
 * @param {string} fromDir 发起导入的文件所在目录（绝对路径）
 * @param {string} spec 相对导入说明符（以 '.' 开头）
 * @returns {string|null} 命中的绝对路径；未命中返回 null
 */
export function resolveRelativeImport(fromDir, spec) {
  const clean = String(spec).split('?')[0].split('#')[0];
  if (!clean) return null;
  const base = path.resolve(fromDir, clean);
  const candidates = [base];
  const ext = path.extname(base);
  if (ext === '.js') {
    candidates.push(base.slice(0, -3) + '.ts', base.slice(0, -3) + '.tsx');
  } else if (ext === '.jsx') {
    candidates.push(base.slice(0, -4) + '.tsx');
  }
  for (const e of RELATIVE_IMPORT_EXTENSIONS) candidates.push(base + e);
  for (const f of RELATIVE_IMPORT_INDEX_FILES) candidates.push(path.join(base, f));
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** 零依赖降级路径：正则提取导入说明符。 */
const FALLBACK_IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)|(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g;

/**
 * 提取文件中的全部导入说明符。
 * @param {string} src 源码文本
 * @param {object|null} ts TypeScript 编译器（null → 走正则降级）
 * @returns {string[]}
 */
export function extractImportSpecifiers(src, ts) {
  if (ts && typeof ts.preProcessFile === 'function') {
    try {
      const pre = ts.preProcessFile(src, true, true);
      const out = [];
      for (const f of pre.importedFiles ?? []) {
        if (f && typeof f.fileName === 'string') out.push(f.fileName);
      }
      return out;
    } catch {
      /* fallthrough */
    }
  }
  const out = [];
  let m;
  FALLBACK_IMPORT_RE.lastIndex = 0;
  while ((m = FALLBACK_IMPORT_RE.exec(src)) !== null) {
    const spec = m[1] || m[2] || m[3];
    if (spec) out.push(spec);
  }
  return out;
}

/**
 * 创建活性校验器。
 * @param {string} [root] 被审计仓库根绝对路径（用于解析 typescript 依赖）
 * @returns {{ mode: string, ts: object|null, check: (absFile: string) => object }}
 */
export function createLivenessChecker(root) {
  const ts = loadTypeScript(root);
  const mode = ts ? 'typescript' : 'builtin';
  let stripFn = null;
  if (!ts) {
    try {
      // Node ≥ 22.6 内置；失败则该校验器退化为「仅校验相对导入」
      const mod = nodeModule;
      stripFn = typeof mod.stripTypeScriptTypes === 'function' ? mod.stripTypeScriptTypes : null;
    } catch {
      stripFn = null;
    }
  }

  /**
   * 校验单个测试文件。
   * @param {string} absFile 测试文件绝对路径
   * @returns {{ ok: boolean, verified: boolean, reason: string|null, detail: string|null }}
   */
  function check(absFile) {
    let stat = null;
    try {
      stat = fs.statSync(absFile);
    } catch {
      return { ok: false, verified: true, reason: LIVENESS_REASONS.UNLOADABLE, detail: '文件不可读' };
    }
    const cacheKey = `${absFile}|${stat.mtimeMs}|${stat.size}`;
    if (LIVENESS_CACHE.has(cacheKey)) return LIVENESS_CACHE.get(cacheKey);

    let src = '';
    try {
      src = fs.readFileSync(absFile, 'utf8');
    } catch (e) {
      const res = {
        ok: false,
        verified: true,
        reason: LIVENESS_REASONS.UNLOADABLE,
        detail: `文件读取失败: ${e instanceof Error ? e.message : String(e)}`,
      };
      LIVENESS_CACHE.set(cacheKey, res);
      return res;
    }

    let res = { ok: true, verified: true, reason: null, detail: null };

    // ① 语法合法性
    if (ts) {
      const kind = absFile.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      let sf = null;
      try {
        sf = ts.createSourceFile(absFile, src, ts.ScriptTarget.Latest, true, kind);
      } catch (e) {
        res = {
          ok: false,
          verified: true,
          reason: LIVENESS_REASONS.UNLOADABLE,
          detail: `语法解析异常: ${e instanceof Error ? e.message : String(e)}`,
        };
      }
      const diags = (sf && sf.parseDiagnostics) || [];
      if (res.ok && diags.length > 0) {
        const msg = diags
          .slice(0, 3)
          .map((d) => {
            const text = ts.flattenDiagnosticMessageText
              ? ts.flattenDiagnosticMessageText(d.messageText, ' ')
              : String(d.messageText);
            let loc = '';
            try {
              const pos = sf.getLineAndCharacterOfPosition(d.start);
              loc = ` (第 ${pos.line + 1} 行第 ${pos.character + 1} 列)`;
            } catch {
              /* ignore */
            }
            return `${text}${loc}`;
          })
          .join('; ');
        res = {
          ok: false,
          verified: true,
          reason: LIVENESS_REASONS.UNLOADABLE,
          detail: `语法错误: ${msg}`,
        };
      }
    } else if (stripFn) {
      if (absFile.endsWith('.tsx')) {
        // 内置剥离器不支持 JSX → 无法校验语法，跳过（记为 unverified）
        res = { ok: true, verified: false, reason: null, detail: '内置降级校验器不支持 .tsx，跳过语法校验' };
      } else {
        try {
          stripFn(src, { mode: 'transform' });
        } catch (e) {
          res = {
            ok: false,
            verified: true,
            reason: LIVENESS_REASONS.UNLOADABLE,
            detail: `语法错误: ${e instanceof Error ? e.message : String(e)}`,
          };
        }
      }
    } else {
      res = {
        ok: true,
        verified: false,
        reason: null,
        detail: '无可用语法校验器（typescript 与内置剥离器均不可用），跳过语法校验',
      };
    }

    // ② 相对导入可解析
    if (res.ok) {
      const specs = extractImportSpecifiers(src, ts);
      for (const spec of specs) {
        if (!spec.startsWith('.')) continue; // 裸模块名 / 别名不校验
        if (!resolveRelativeImport(path.dirname(absFile), spec)) {
          res = {
            ok: false,
            verified: true,
            reason: LIVENESS_REASONS.IMPORT_UNRESOLVED,
            detail: `相对导入 "${spec}" 无法解析到本地文件`,
          };
          break;
        }
      }
    }

    LIVENESS_CACHE.set(cacheKey, res);
    return res;
  }

  return { mode, ts, check };
}

/**
 * 推导「路由根（route root）」绝对路径 —— 失效测试文件路径口径的基准（R333-A）。
 *
 * 优先级：
 *   1. 显式传入 `options.routeRootAbs`；
 *   2. 由 `options.root` + ROUTE_ROOTS 逐个匹配（取包含 routeDirAbs 的那个）；
 *   3. 兜底：向上找到最近一层名为 `api` 的目录（Next.js App Router 约定）。
 *
 * @param {string} routeDirAbs 路由目录绝对路径
 * @param {{ root?: string, routeRootAbs?: string }} [options]
 * @returns {string|null} 路由根绝对路径；无法推导时返回 null
 */
function resolveRouteRootAbs(routeDirAbs, options = {}) {
  const opts = options || {};
  if (opts.routeRootAbs) return opts.routeRootAbs;
  if (opts.root) {
    for (const r of ROUTE_ROOTS) {
      const abs = path.join(opts.root, r.rel);
      const rel = path.relative(abs, routeDirAbs);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) return abs;
    }
  }
  // 兜底：向上找最近的 `api` 目录
  let cur = path.resolve(routeDirAbs);
  for (let i = 0; i < 12; i += 1) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    if (path.basename(parent) === 'api') return parent;
    cur = parent;
  }
  return null;
}

/**
 * 判定某个路由目录（route.ts 所在目录）是否具备契约测试。
 *
 * R321-B 起：除「文件存在」外，还须通过**活性校验**（语法合法 + 相对导入可解析）。
 * 活性校验失败 → 该路由**计为未覆盖**，并在 detail / reason 中标注原因码。
 *
 * 判定细则（避免误伤）：
 *   - 目录内存在**多个**测试文件时，只要**至少一个**通过活性校验 → 仍算已覆盖，
 *     但失效文件会在输出中单独列出（`broken` 字段），不掩盖问题；
 *   - 目录内**全部**测试文件都失效 → 计为未覆盖，原因码取第一个失效文件的原因。
 *
 * R333-A：`broken[].file` 的**路径口径统一**为「相对路由根（route root）」的路径。
 *   - 历史口径不一致：同级文件只记**文件名**（`route.test.ts`），
 *     `__tests__/` 内文件记 `__tests__/x.test.ts` → JSON 消费方无法定位失效文件；
 *   - 现口径：恒为 `broken/route.test.ts`（相对 `src/app/api` 路由根）这种形式；
 *   - JSON **字段名不变**（`brokenTests[].file`），仅取值口径由「文件名」改为
 *     「路由根相对路径」；`brokenTests[].route` 仍是相对仓库根的路由路径。
 *
 * @param {string} routeDirAbs 路由目录绝对路径
 * @param {{ liveness?: boolean, root?: string, checker?: object, routeRootAbs?: string }} [options]
 * @returns {{ covered: boolean, via: string|null, detail: string|null, reason: string|null, broken: Array<{file: string, reason: string, detail: string}> }}
 */
export function hasContractTest(routeDirAbs, options = {}) {
  const opts = options || {};
  const enableLiveness = opts.liveness !== false;
  const checker =
    opts.checker || (enableLiveness ? createLivenessChecker(opts.root) : null);
  // 路由根（用于把失效测试文件换算成「路由根相对路径」）
  const routeRootAbs = resolveRouteRootAbs(routeDirAbs, opts);

  // ---- 候选测试文件收集 ----
  const siblingFiles = [];
  // B. 同级 route*.test.ts / route*.spec.ts（标准命名 route.test.ts 优先命中）
  const sibling = path.join(routeDirAbs, SIBLING_TEST_FILE);
  const standardExists = fs.existsSync(sibling) && fs.statSync(sibling).isFile();
  if (standardExists) siblingFiles.push({ file: SIBLING_TEST_FILE, abs: sibling });
  let entries = [];
  try {
    entries = fs.readdirSync(routeDirAbs, { withFileTypes: true });
  } catch {
    entries = [];
  }
  const siblingHits = entries
    .filter((e) => e.isFile() && SIBLING_TEST_FILE_RE.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const name of siblingHits) {
    const abs = path.join(routeDirAbs, name);
    if (!siblingFiles.some((s) => s.abs === abs)) siblingFiles.push({ file: name, abs });
  }

  // A. 同级 __tests__/ 目录内含至少一个 *.test.ts / *.spec.ts
  const testDir = path.join(routeDirAbs, TEST_DIR);
  const testDirExists = fs.existsSync(testDir) && fs.statSync(testDir).isDirectory();
  const dirFiles = [];
  let dirHits = [];
  if (testDirExists) {
    const files = listFilesRecursive(testDir);
    dirHits = files.filter((f) => TEST_FILE_RE.test(path.basename(f)));
    for (const f of dirHits) {
      dirFiles.push({ file: `${TEST_DIR}/${f}`, abs: path.join(testDir, f) });
    }
  }

  // ---- 原始覆盖判定（存在性口径，与 R319-C/R320-C 一致）----
  let covered = false;
  let via = null;
  let detail = null;
  if (siblingFiles.length > 0) {
    covered = true;
    via = 'sibling-test-file';
    detail = standardExists
      ? SIBLING_TEST_FILE
      : siblingHits.slice(0, 3).join(', ') + (siblingHits.length > 3 ? ` 等 ${siblingHits.length} 个` : '');
  } else if (dirHits.length > 0) {
    covered = true;
    via = 'tests-dir';
    detail = dirHits.slice(0, 3).join(', ') + (dirHits.length > 3 ? ` 等 ${dirHits.length} 个` : '');
  } else if (testDirExists) {
    covered = false;
    via = null;
    detail = `${TEST_DIR}/ 存在但无 *.test.ts / *.spec.ts`;
  } else {
    covered = false;
    via = null;
    detail = null;
  }

  // ---- 活性校验（R321-B）----
  const broken = [];
  const candidates = [...siblingFiles, ...dirFiles];
  if (enableLiveness && checker && candidates.length > 0) {
    for (const c of candidates) {
      const r = checker.check(c.abs);
      if (!r.ok) {
        // R333-A：路径口径统一为「相对路由根」的路径（两种候选来源一致）
        const relToRouteRoot = routeRootAbs
          ? toPosix(path.relative(routeRootAbs, c.abs))
          : c.file;
        broken.push({ file: relToRouteRoot, reason: r.reason, detail: r.detail });
      }
    }
    if (broken.length > 0 && broken.length === candidates.length) {
      // 全部候选测试文件都失效 → 该路由计为未覆盖
      covered = false;
      via = null;
      const first = broken[0];
      detail = `[${first.reason}] ${first.file}：${first.detail}`;
      return {
        covered: false,
        via: null,
        detail,
        reason: first.reason,
        broken,
      };
    }
  }

  return {
    covered,
    via,
    detail,
    reason: covered ? null : broken.length > 0 ? broken[0].reason : null,
    broken,
  };
}

/**
 * 收集一个路由根下的全部 route.ts（绝对路径）。
 */
export function collectRouteFiles(rootAbs) {
  const out = [];
  if (!fs.existsSync(rootAbs)) return out;
  const stack = [rootAbs];
  while (stack.length > 0) {
    const cur = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        if (EXCLUDED_DIRS.has(e.name) || e.name === TEST_DIR) continue;
        stack.push(full);
      } else if (e.isFile() && e.name === ROUTE_FILE) {
        out.push(full);
      }
    }
  }
  return out.sort();
}

/**
 * 子树分组键：路由相对该路由根的路径的第一段（如 a2a/queue/route.ts → a2a）。
 */
export function groupKey(relToRoot) {
  const segs = relToRoot.split('/');
  return segs.length > 1 ? segs[0] : '(root)';
}

/* ================================================================
 * R325-B：裸 JSON 解析静态门禁（json guard）
 * ================================================================
 *
 * 背景：R323/R324/R325 这条线的目标是「API 路由收到非法 JSON 时返回 400
 * 而不是 500」，公共 helper `readJsonBody`（后端 `src/lib/api/read-json-body.ts`、
 * 前端 `7zi-frontend/src/app/api/_lib/read-json-body.ts`）就是为此而生。
 * 但 helper 收敛是**人工**完成的 —— 没有机制阻止后来者再写回裸解析。
 *
 * 本节提供一道**静态门禁**：扫描两处路由根下��� API 实现文件，
 * 检出「文件内存在裸 `await request.json()` / `await req.json()` 调用
 * 且文件内没有 `readJsonBody`」的残留实现。
 *
 * 判定口径（刻意保守，避免误报红）：
 *   - 命中：文件内（去掉注释后）出现 `await request.json()` / `await req.json()`
 *     （允许换行 / 多空格变体）**且** 同文件内**没有** `readJsonBody` 标识符；
 *   - 不命中：同文件内已出现 `readJsonBody`（导入 / 调用 / 定义任意一种）；
 *   - 不命中：文件仅在**注释**里提到 `request.json()`（注释在匹配前被剥离）；
 *   - 不命中：测试文件（`__tests__/**` 目录内、`*.test.ts` / `*.spec.ts`）—— 一律跳过；
 *   - 扫描范围与既有审计器一致：`src/app/api`（backend）与
 *     `7zi-frontend/src/app/api`（frontend）两处路由根下的 **API 实现文件**
 *     （.ts / .tsx，含非 route.ts 的实现文件如 `rate-limit-example.ts`）。
 *
 * ⚠️ 已知局限（登记在报告里，不夸大能力）：
 *   - 只做**文本级**匹配，不做 AST / 类型分析（`await request.json()` 写在
 *     模板字符串 / 正则字面量里属于理论误报，仓内不存在）；
 *   - 不判断该裸解析是否**已被 try/catch 兜住** —— 门禁口径是
 *     「是否走 readJsonBody」，语义兜底与 helper 收敛是两件事；
 *   - `readJsonBody` 例外按**标识符出现**判定（含注释），比「调用出现」更保守
 *     （宁可少报红，不可误伤）。
 */

/** 裸 JSON 解析调用形态：`await request.json()` / `await req.json()`。 */
export const BARE_JSON_CALL_RE = /\bawait\s+(?:request|req)\s*\.\s*json\s*\(/g;

/** 公共 helper 标识符（R324-A 后端 / R323-C 前端同名工具）。 */
export const JSON_GUARD_HELPER = 'readJsonBody';

/** helper 例外判定：文件内出现该标识符即视为已走兜底。 */
export const JSON_GUARD_HELPER_RE = new RegExp(`\\b${JSON_GUARD_HELPER}\\b`);

/**
 * 判定某路径是否为测试文件（一律跳过）。
 * 口径：路径任一段为 `__tests__`，或文件名形如 `*.test.ts` / `*.spec.ts`。
 * @param {string} relPath 相对仓库根的 POSIX 路径
 * @returns {boolean}
 */
export function isJsonGuardTestFile(relPath) {
  const p = String(relPath || '');
  const segs = p.split('/');
  if (segs.includes(TEST_DIR)) return true;
  const base = segs[segs.length - 1] ?? '';
  return TEST_FILE_RE.test(base);
}

/**
 * 剥离源码中的注释（**保留换行**，以便行号仍与原文对齐）。
 *
 * 处理：行注释 `//`、块注释 `/* ... *\/`；字符串字面量（单引号 / 双引号 /
 * 模板字符串）内容**原样保留**（模板字符串内可能存在真实代码）。
 * 不处理正则字面量（仓内不存在含目标模式的正则）。
 *
 * @param {string} src 源码文本
 * @returns {string} 剥离注释后的文本
 */
export function stripComments(src) {
  const s = String(src ?? '');
  const n = s.length;
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < n) {
    const c = s[i];
    const c2 = i + 1 < n ? s[i + 1] : '';
    if (state === 'code') {
      if (c === '/' && c2 === '/') {
        state = 'line';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === '/' && c2 === '*') {
        state = 'block';
        out += '  ';
        i += 2;
        continue;
      }
      if (c === "'" || c === '"' || c === '`') {
        state = c === "'" ? 'sq' : c === '"' ? 'dq' : 'tpl';
        out += c;
        i += 1;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    if (state === 'line') {
      if (c === '\n') {
        state = 'code';
        out += c;
      } else {
        out += ' ';
      }
      i += 1;
      continue;
    }
    if (state === 'block') {
      if (c === '*' && c2 === '/') {
        state = 'code';
        out += '  ';
        i += 2;
        continue;
      }
      out += c === '\n' ? '\n' : ' ';
      i += 1;
      continue;
    }
    // 字符串 / 模板字符串：内容原样保留（含换行）
    if (c === '\\') {
      out += c + (c2 ?? '');
      i += 2;
      continue;
    }
    if (
      (state === 'sq' && c === "'") ||
      (state === 'dq' && c === '"') ||
      (state === 'tpl' && c === '`')
    ) {
      state = 'code';
      out += c;
      i += 1;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * 在单份源码中检出裸 JSON 解析调用（R325-B）。
 *
 * @param {string} source 源码文本
 * @param {string} file 文件标识（相对路径，仅用于回填命中项）
 * @returns {Array<{ file: string, line: number, text: string }>}
 */
export function parseJsonGuardHits(source, file) {
  const src = String(source ?? '');
  const stripped = stripComments(src);
  const srcLines = src.split('\n');
  const out = [];
  const re = new RegExp(BARE_JSON_CALL_RE.source, 'g');
  let m;
  while ((m = re.exec(stripped)) !== null) {
    const line = stripped.slice(0, m.index).split('\n').length;
    out.push({
      file,
      line,
      text: (srcLines[line - 1] ?? '').trim().slice(0, 240),
    });
  }
  return out;
}

/**
 * 收集两处路由根下的 API 实现文件（R325-B 扫描候选）。
 *
 * 排除：`node_modules` / `.git` / `.next` / `dist` 等生成物目录、`__tests__` 目录
 * 内部的测试文件（测试文件仍会被计入 skipped 统计）、`*.d.ts`。
 *
 * @param {string} root 仓库根绝对路径
 * @param {string} [rootFilter] 'all'（默认）/ 'backend' / 'frontend'
 * @returns {{ files: Array<{ root: string, rel: string, abs: string }>, roots: Array<object>, error?: string }}
 */
export function collectJsonGuardFiles(root, rootFilter = 'all') {
  const filter = String(rootFilter || 'all');
  const known = new Set(ROUTE_ROOTS.map((r) => r.id));
  if (filter !== 'all' && !known.has(filter)) {
    return {
      files: [],
      roots: [],
      error: `未知 root id "${filter}"（可选：${[...known].join(' / ')} / all）`,
    };
  }
  const selected = ROUTE_ROOTS.filter((r) => filter === 'all' || r.id === filter);
  const files = [];
  const roots = [];
  let existingRoots = 0;
  for (const r of selected) {
    const absRoot = path.join(root, r.rel);
    const exists = fs.existsSync(absRoot) && fs.statSync(absRoot).isDirectory();
    if (exists) existingRoots += 1;
    roots.push({ id: r.id, label: r.label, relRoot: r.rel, exists });
    if (!exists) continue;
    const stack = [absRoot];
    while (stack.length > 0) {
      const cur = stack.pop();
      let entries = [];
      try {
        entries = fs.readdirSync(cur, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        const abs = path.join(cur, e.name);
        if (e.isDirectory()) {
          if (EXCLUDED_DIRS.has(e.name)) continue;
          stack.push(abs);
          continue;
        }
        if (!e.isFile()) continue;
        if (!/\.tsx?$/.test(e.name)) continue;
        if (e.name.endsWith('.d.ts')) continue;
        const rel = toPosix(path.relative(root, abs));
        files.push({ root: r.id, rel, abs });
      }
    }
  }
  if (existingRoots === 0) {
    return {
      files: [],
      roots,
      error: `找不到任何路由根（已选：${selected.map((r) => r.rel).join(' / ')}）`,
    };
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { files, roots };
}

/**
 * 扫描候选文件，检出裸 JSON 解析残留（R325-B）。
 *
 * @param {Array<{ root: string, rel: string, abs: string }|string>} files 候选文件
 * @returns {{ scanned: number, skipped: number, hits: Array<object>, count: number, passed: boolean }}
 */
export function scanJsonGuard(files) {
  const hits = [];
  let scanned = 0;
  let skipped = 0;
  for (const entry of Array.isArray(files) ? files : []) {
    const abs = typeof entry === 'string' ? entry : entry.abs;
    const rel = typeof entry === 'string' ? entry : entry.rel;
    const rootId = typeof entry === 'string' ? '' : entry.root ?? '';
    if (!abs) continue;
    if (isJsonGuardTestFile(rel)) {
      skipped += 1;
      continue;
    }
    let src = '';
    try {
      src = fs.readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    scanned += 1;
    // 例外：文件内已出现 readJsonBody（导入 / 调用 / 定义任意一种）→ 不命中
    if (JSON_GUARD_HELPER_RE.test(src)) continue;
    for (const h of parseJsonGuardHits(src, rel)) {
      hits.push({ root: rootId, file: h.file, line: h.line, text: h.text });
    }
  }
  hits.sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    return a.line - b.line;
  });
  return { scanned, skipped, hits, count: hits.length, passed: hits.length === 0 };
}


/**
 * 覆盖率阈值判定（R319-C）。
 *
 * 口径：阈值 n 为**百分比**（0 ≤ n ≤ 100，可带小数）；
 *   实测覆盖率 = totals.coverageRate × 100，coverageRate 已在 audit() 内按
 *   `Number((covered / total).toFixed(4))` 归一（与报告口径一致）；
 *   **恰好等于阈值 → 通过（>=）**，低于阈值 → 不通过。
 * 采用与报告同源的 coverageRate，避免「报告显示 90.0% 但门禁判不达标」的自相矛盾。
 *
 * @param {{ totals: { coverageRate: number } }} result audit() 结果
 * @param {number|null|undefined} minCoverage 阈值百分比；null/undefined 表示不启用阈值门禁
 * @returns {{ minCoverage: number|null, actualPercent: number, passed: boolean, failed: boolean }}
 */
export function evaluateThreshold(result, minCoverage) {
  const actualPercent = Number((result.totals.coverageRate * 100).toFixed(4));
  if (minCoverage === null || minCoverage === undefined) {
    return { minCoverage: null, actualPercent, passed: true, failed: false, exitCode: 0 };
  }
  const passed = actualPercent >= minCoverage;
  return { minCoverage, actualPercent, passed, failed: !passed, exitCode: passed ? 0 : 1 };
}

/**
 * 解析基线文件内容（R320-C）。
 *
 * 基线文件格式：每行一个路由标识 = `<root id> <路由相对路径>`；
 *   - 以 `#` 开头的行 → 注释，忽略；
 *   - 空行 / 仅空白 → 忽略；
 *   - 其余每行必须恰好是「两个空白分隔的字段」，否则格式非法；
 *   - 第 1 个字段必须是已知 root id（backend / frontend），否则格式非法；
 *   - 第 2 个字段是路由相对路径（相对该 root 的路由根，如 `c/route.ts`）；
 *     也接受带 root 前缀的写法（如 `src/app/api/c/route.ts`），会自动剥离前缀；
 *     必须是以 `route.ts` 结尾的相对 POSIX 路径，不含 `..`、非绝对路径。
 *
 * @param {string} content 基线文件原始文本
 * @returns {{ entries?: Array<{root: string, routeRelToRoot: string, key: string}>, error?: string }}
 */
export function parseBaseline(content) {
  const rootIds = new Set(ROUTE_ROOTS.map((r) => r.id));
  const rootRel = new Map(ROUTE_ROOTS.map((r) => [r.id, r.rel]));
  const entries = [];
  const seen = new Set();
  const lines = String(content).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const fields = line.split(/\s+/);
    if (fields.length !== 2) {
      return { error: `基线文件第 ${i + 1} 行格式非法: ${line}（应为 "<root id> <路由相对路径>"）` };
    }
    const [rootId, rawPath] = fields;
    if (!rootIds.has(rootId)) {
      return {
        error: `基线文件第 ${i + 1} 行格式非法: 未知 root id "${rootId}"（可选：${[...rootIds].join(' / ')}）`,
      };
    }
    if (rawPath.includes('\\')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须使用 POSIX 分隔符: ${rawPath}` };
    }
    if (rawPath.startsWith('/')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须为相对路径: ${rawPath}` };
    }
    if (rawPath.split('/').some((seg) => seg === '..')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径不得包含 "..": ${rawPath}` };
    }
    const prefix = rootRel.get(rootId);
    let rel = rawPath;
    if (rel === prefix) rel = 'route.ts';
    else if (rel.startsWith(`${prefix}/`)) rel = rel.slice(prefix.length + 1);
    if (!rel.endsWith(ROUTE_FILE)) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径须以 ${ROUTE_FILE} 结尾: ${rawPath}` };
    }
    if (rel.split('/').some((seg) => seg === '')) {
      return { error: `基线文件第 ${i + 1} 行格式非法: 路径存在空段: ${rawPath}` };
    }
    const key = baselineKey(rootId, rel);
    if (seen.has(key)) continue; // 重复条目忽略（不报错）
    seen.add(key);
    entries.push({ root: rootId, routeRelToRoot: rel, key });
  }
  return { entries };
}

/**
 * 基线条目的唯一键：`<root id>::<路由相对路径>`。
 * @param {string} root root id
 * @param {string} routeRelToRoot 路由相对路径
 * @returns {string}
 */
export function baselineKey(root, routeRelToRoot) {
  return `${root}::${routeRelToRoot}`;
}

/**
 * 读取基线文件（R320-C）。文件不存在 / 读取失败 → 格式非法错误（exit 2）。
 * @param {string} file 基线文件绝对路径
 * @returns {{ file: string, entries: Array<{root: string, routeRelToRoot: string, key: string}> }|{ error: string }}
 */
export function loadBaseline(file) {
  if (!fs.existsSync(file)) {
    return { error: `基线文件不存在: ${file}` };
  }
  let content;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { error: `基线文件读取失败: ${file}（${e instanceof Error ? e.message : String(e)}）` };
  }
  const parsed = parseBaseline(content);
  if (parsed.error) return { error: parsed.error };
  return { file, entries: parsed.entries };
}

/**
 * 应用基线豁免（R320-C）。
 *
 * 语义：**只豁免基线内列出的存量零测试路由**；基线之外的新增零测试路由
 * 仍然计入失败（→ exit 1）。
 * 豁免**不影响** `--min-coverage` 阈值门禁（阈值按全量覆盖率计算）。
 *
 * @param {object} result audit() 结果
 * @param {{ file?: string, entries: Array<{root: string, routeRelToRoot: string, key: string}> }|null} baseline
 * @returns {object} 豁免结果
 */
export function applyBaseline(result, baseline) {
  const total = result.totals.routes;
  if (!baseline) {
    return {
      applied: false,
      baselineFile: null,
      baselineSize: 0,
      exemptCount: 0,
      exemptNoTestFileCount: 0,
      exemptBrokenTestCount: 0,
      exemptBrokenTest: [],
      failureCount: result.totals.uncovered,
      exempt: [],
      failures: result.uncovered,
      stale: [],
      coverageRateAll: result.totals.coverageRate,
      coverageRateExempt: result.totals.coverageRate,
    };
  }
  const keys = new Set(baseline.entries.map((e) => e.key));
  const exempt = [];
  const failures = [];
  for (const u of result.uncovered) {
    if (keys.has(baselineKey(u.root, u.routeRelToRoot))) exempt.push(u);
    else failures.push(u);
  }
  // R321-B：豁免条目按成因拆分，让「本来就缺测试」与「测试文件存在但跑不起来」
  // 两种存量缺口在输出中可区分（后者更值得关注，但仍按存量豁免，不削弱门禁）。
  const reasonOf = (u) =>
    result.uncoveredReasons?.get(`${u.root}/${u.routeRelToRoot}`) ??
    result.uncoveredReasons?.get(u.route) ??
    null;
  const exemptNoTestFile = exempt.filter((u) => !reasonOf(u));
  const exemptBrokenTest = exempt.filter((u) => !!reasonOf(u));
  const matched = new Set(exempt.map((u) => baselineKey(u.root, u.routeRelToRoot)));
  // R321-B 增强：过期条目区分两种成因
  //   - now-covered  ：该路由已具备**有效**测试（活性校验通过）→ 基线条目可清理
  //   - route-missing：该路由已不存在（目录被删/改名）→ 基线条目可清理
  const coveredKeys = new Set(
    result.routes.filter((r) => r.covered).map((r) => baselineKey(r.root, r.routeRelToRoot)),
  );
  const stale = baseline.entries
    .filter((e) => !matched.has(e.key))
    .map((e) => ({
      root: e.root,
      routeRelToRoot: e.routeRelToRoot,
      reason: coveredKeys.has(e.key) ? 'now-covered' : 'route-missing',
    }));
  const coveredWithExempt = result.totals.covered + exempt.length;
  return {
    applied: true,
    baselineFile: baseline.file ?? null,
    baselineSize: baseline.entries.length,
    exemptCount: exempt.length,
    exemptNoTestFileCount: exemptNoTestFile.length,
    exemptBrokenTestCount: exemptBrokenTest.length,
    exemptBrokenTest: exemptBrokenTest.map((u) => ({
      root: u.root,
      routeRelToRoot: u.routeRelToRoot,
      reason: reasonOf(u),
    })),
    failureCount: failures.length,
    exempt,
    failures,
    stale,
    coverageRateAll: result.totals.coverageRate,
    coverageRateExempt: total === 0 ? 1 : Number((coveredWithExempt / total).toFixed(4)),
  };
}

/**
 * 生成基线文件内容（R320-C）。
 * 内容 = 当前全部零测试路由的 `<root id> <路由相对路径>` 清单（含注释头）。
 * @param {object} result audit() 结果
 * @returns {string}
 */
export function formatBaseline(result) {
  const L = [];
  L.push('# API 契约测试覆盖基线（R320-C 自动生成）');
  L.push('# 每行一个零测试路由标识：<root id> <路由相对路径>');
  L.push('# root id: backend = src/app/api，frontend = 7zi-frontend/src/app/api');
  L.push('# 用途：node scripts/audit-api-test-coverage.mjs --check --baseline <本文件>');
  L.push('#        → 基线内路由豁免，只对基线之外的新增零测试路由失败');
  L.push('#');
  L.push('# R321-B：基线条目语义 = 「存量缺口豁免」。引入测试文件活性校验后，');
  L.push('#       「存在但跑不起来的测试文件」（语法非法 / 相对导入无法解析）');
  L.push('#       不再被计为已覆盖，这类路由同样进入本基线。');
  for (const rt of ROUTE_ROOTS) {
    const items = result.uncovered.filter((u) => u.root === rt.id);
    if (items.length === 0) continue;
    L.push(`# --- ${rt.id}（${rt.rel}）---`);
    for (const u of items) L.push(`${rt.id} ${u.routeRelToRoot}`);
  }
  return L.join('\n') + '\n';
}

/**
 * 执行审计。
 * @param {string} root 仓库根绝对路径
 * @returns 审计结果对象
 */
export function audit(root) {
  const roots = [];
  const routes = [];
  let livenessMode = 'unknown';
  // R321-B：聚合「未覆盖原因码」与「失效测试文件」元数据。
  //   uncoveredReasons: Map<`<root id>/<路由相对路径>`, 原因码>
  //     值域：null / 'test-file-unloadable' / 'import-unresolved'
  //   brokenTests:     Array<{ route, file, reason, detail }>
  const uncoveredReasons = new Map();
  const brokenTests = [];
  for (const r of ROUTE_ROOTS) {
    const abs = path.join(root, r.rel);
    const files = collectRouteFiles(abs);
    const verdicts = new Map();
    // R321-B：判定「已覆盖」时做测试文件活性校验（语法合法 + 相对导入可解析）
    const checker = createLivenessChecker(root);
    livenessMode = checker.mode;
    for (const f of files) {
      verdicts.set(
        f,
        hasContractTest(path.dirname(f), {
          liveness: true,
          root,
          checker,
          // R333-A：显式给出路由根，失效测试文件路径以此为基准
          routeRootAbs: abs,
        }),
      );
    }
    const covered = [...verdicts.values()].filter((v) => v.covered).length;
    roots.push({
      id: r.id,
      label: r.label,
      relRoot: r.rel,
      exists: fs.existsSync(abs),
      total: files.length,
      covered,
      uncovered: files.length - covered,
    });
    for (const f of files) {
      const rel = toPosix(path.relative(root, f));
      const relToRoot = toPosix(path.relative(abs, f));
      const verdict = verdicts.get(f);
      routes.push({
        root: r.id,
        route: rel,
        routeRelToRoot: relToRoot,
        group: groupKey(relToRoot),
        covered: verdict.covered,
        via: verdict.via,
        detail: verdict.detail,
      });
      // R321-B：未覆盖原因码与失效测试文件明细单独聚合（不污染 routes 元素结构，
      // 保持 R319-C/R320-C 既有 JSON 契约不变）。
      const reasonKey = `${r.id}/${relToRoot}`;
      if (!verdict.covered) {
        uncoveredReasons.set(reasonKey, verdict.reason ?? null);
      }
      for (const b of verdict.broken ?? []) {
        brokenTests.push({
          // route：相对**仓库根**的路由路径（保持不变）
          route: rel,
          // file（R333-A）：相对**路由根**的失效测试文件路径（口径已统一）
          file: b.file,
          reason: b.reason,
          detail: b.detail,
        });
      }
    }
  }
  routes.sort((a, b) => (a.route < b.route ? -1 : a.route > b.route ? 1 : 0));

  const uncovered = routes.filter((r) => !r.covered);
  const uncoveredByRoot = {};
  for (const rt of roots) uncoveredByRoot[rt.id] = [];
  for (const u of uncovered) uncoveredByRoot[u.root].push(u);

  /**
   * 按子树分组的**全量**统计（R319-C）：覆盖全部路由，不只是零测试路由。
   * 每个子树给出 total / covered / uncovered / coverageRate。
   * 排序口径：零测试数降序 → 子树名升序（同名不可能重复，稳定）。
   */
  const statsByGroup = {};
  for (const rt of roots) {
    const buckets = new Map();
    for (const r of routes) {
      if (r.root !== rt.id) continue;
      if (!buckets.has(r.group)) {
        buckets.set(r.group, { group: r.group, root: rt.id, total: 0, covered: 0, uncovered: 0, uncoveredRoutes: [] });
      }
      const b = buckets.get(r.group);
      b.total += 1;
      if (r.covered) {
        b.covered += 1;
      } else {
        b.uncovered += 1;
        b.uncoveredRoutes.push(r.routeRelToRoot);
      }
    }
    const list = [...buckets.values()];
    for (const b of list) {
      b.coverageRate = b.total === 0 ? 1 : Number((b.covered / b.total).toFixed(4));
      // 子树内部零测试路由按相对路径升序（缺口明细排序）
      b.uncoveredRoutes.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
    }
    list.sort((a, b) => {
      if (a.uncovered !== b.uncovered) return b.uncovered - a.uncovered; // 零测试多的排前面
      return a.group < b.group ? -1 : a.group > b.group ? 1 : 0;
    });
    statsByGroup[rt.id] = list;
  }

  /**
   * 零测试路由按子树分组（R318-C 原有口径，键结构保持不变）。
   * 排序口径本轮升级为：**子树零测试数降序 → 子树名升序**；
   * 组内零测试路由按**相对路径升序**（原来依赖 routes 已排序，等价但显式化）。
   */
  const uncoveredByGroup = {};
  for (const rt of roots) {
    const groups = new Map();
    for (const u of uncoveredByRoot[rt.id]) {
      if (!groups.has(u.group)) groups.set(u.group, []);
      groups.get(u.group).push(u.routeRelToRoot);
    }
    const entries = [...groups.entries()].map(([g, items]) => [g, items.sort((x, y) => (x < y ? -1 : x > y ? 1 : 0))]);
    entries.sort((a, b) => {
      if (a[1].length !== b[1].length) return b[1].length - a[1].length; // 缺口多的排前面
      return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
    });
    uncoveredByGroup[rt.id] = Object.fromEntries(entries);
  }

  const total = routes.length;
  const coveredCount = total - uncovered.length;
  return {
    root,
    generatedAt: new Date().toISOString(),
    totals: {
      routes: total,
      covered: coveredCount,
      uncovered: uncovered.length,
      coverageRate: total === 0 ? 1 : Number((coveredCount / total).toFixed(4)),
    },
    roots,
    routes,
    uncovered,
    uncoveredByRoot,
    uncoveredByGroup,
    statsByGroup,
    // R321-B：测试文件活性校验元数据
    livenessMode: livenessMode,
    brokenTests,
    uncoveredReasons,
    ok: uncovered.length === 0,
  };
}

/** 人类可读文本输出。 */
export function formatHuman(result, threshold = null, exemption = null, jsonGuard = null) {
  const L = [];
  L.push(`API 路由契约测试覆盖审计：${result.root}`);
  L.push(
    `总计 ${result.totals.routes} 个路由｜已覆盖 ${result.totals.covered}｜零测试 ${result.totals.uncovered}（覆盖率 ${(result.totals.coverageRate * 100).toFixed(1)}%）`,
  );
  for (const rt of result.roots) {
    L.push(`  · ${rt.label}（${rt.relRoot}${rt.exists ? '' : ' —— 目录不存在'}）：${rt.total} 个路由，已覆盖 ${rt.covered}，零测试 ${rt.uncovered}`);
  }
  // 按子树分组统计（全量路由；子树零测试数降序 → 子树名升序）
  // 文本模式只列出**有缺口**的子树 + 零缺口子树汇总；完整表见 --markdown 输出。
  L.push('按子树分组统计（子树零测试数降序 → 子树名升序）：');
  for (const rt of result.roots) {
    const list = result.statsByGroup[rt.id] ?? [];
    if (list.length === 0) continue;
    const gapped = list.filter((b) => b.uncovered > 0);
    const clean = list.length - gapped.length;
    L.push(`  [${rt.label} ${rt.relRoot}]`);
    for (const b of gapped) {
      L.push(
        `    - ${b.group}/ （路由 ${b.total}｜已覆盖 ${b.covered}｜零测试 ${b.uncovered}｜覆盖率 ${(b.coverageRate * 100).toFixed(1)}%）`,
      );
    }
    if (clean > 0) {
      L.push(`    · 其余 ${clean} 个子树零测试 0（覆盖率 100%，明细见 --markdown 输出）`);
    }
  }
  if (threshold && threshold.minCoverage !== null) {
    const verdict = threshold.passed ? '通过' : '未通过';
    L.push(
      `覆盖率阈值门禁：实测 ${threshold.actualPercent.toFixed(1)}%｜阈值 ≥ ${threshold.minCoverage}% → ${verdict}`,
    );
  }
  if (jsonGuard) {
    L.push(
      `JSON 解析门禁（R325-B）：扫描 ${jsonGuard.scanned} 个文件（跳过测试文件 ${jsonGuard.skipped} 个）｜裸 json 解析命中 ${jsonGuard.count} 条 → ${jsonGuard.passed ? '通过' : '未通过'}`,
    );
    if (!jsonGuard.passed) {
      L.push(`裸 JSON 解析命中清单（应改用 readJsonBody，共 ${jsonGuard.count} 条）：`);
      for (const h of jsonGuard.hits) {
        L.push(`  · ${h.file}:${h.line}：${h.text}`);
      }
    }
  }
  if (exemption && exemption.applied) {
    L.push(
      `基线豁免（R320-C）：基线 ${exemption.baselineFile}（${exemption.baselineSize} 条）｜豁免 ${exemption.exemptCount} 条存量零测试路由｜基线外新增零测试 ${exemption.failureCount} 条`,
    );
    // R321-B：区分「本来就缺测试」与「测试文件存在但跑不起来」
    if ((exemption.exemptBrokenTestCount ?? 0) > 0) {
      L.push(
        `  豁免条目构成：无测试文件 ${exemption.exemptNoTestFileCount ?? 0} 条｜测试文件失效（活性校验不通过）${exemption.exemptBrokenTestCount} 条`,
      );
      for (const b of exemption.exemptBrokenTest ?? []) {
        L.push(`    · [失效测试] ${b.root} ${b.routeRelToRoot}：${b.reason}`);
      }
    }
    L.push(
      `  覆盖率口径：全量 ${(exemption.coverageRateAll * 100).toFixed(1)}%（阈值门禁按此判定）｜豁免后参考 ${(exemption.coverageRateExempt * 100).toFixed(1)}%（仅供参考，不参与门禁）`,
    );
    if (exemption.stale.length > 0) {
      const nowCovered = exemption.stale.filter((s) => s.reason === 'now-covered');
      L.push(`  过期基线条目 ${exemption.stale.length} 条（对应路由已覆盖或已不存在）：`);
      if (nowCovered.length > 0) {
        L.push(`    · 其中 ${nowCovered.length} 条已具备有效测试（now-covered，建议清理基线）：`);
        for (const s of nowCovered) L.push(`        · ${s.root} ${s.routeRelToRoot}`);
      }
      for (const s of exemption.stale.filter((x) => x.reason !== 'now-covered')) {
        L.push(`    · ${s.root} ${s.routeRelToRoot}（${s.reason}）`);
      }
    }
    if (exemption.failures.length > 0) {
      L.push(`  基线外新增零测试路由 ${exemption.failures.length} 条（门禁失败项）：`);
      for (const f of exemption.failures) L.push(`    · ${f.root} ${f.routeRelToRoot}`);
    }
  }
  if (result.uncovered.length === 0) {
    L.push('OK：所有 API 路由均具备契约测试。');
    return L.join('\n');
  }
  L.push(`零测试路由清单（按子树分组，缺口多的子树排前）：`);
  for (const rt of result.roots) {
    const groups = result.uncoveredByGroup[rt.id];
    const names = Object.keys(groups);
    if (names.length === 0) continue;
    L.push(`  [${rt.label} ${rt.relRoot}]`);
    for (const g of names) {
      L.push(`    - ${g}/ （${groups[g].length}）`);
      for (const item of groups[g]) {
        const reason = result.uncoveredReasons?.get(`${rt.id}/${item}`) ?? null;
        const tag = reason ? ` [${reason}]` : '';
        L.push(`        · ${item}${tag}`);
      }
    }
  }
  // R321-B：失效测试文件明细（存在但跑不起来的测试文件）
  const brokenAll = result.brokenTests ?? [];
  if (brokenAll.length > 0) {
    L.push('');
    L.push(`失效测试文件明细（R321-B 活性校验，共 ${brokenAll.length} 个文件；文件路径相对路由根）：`);
    for (const b of brokenAll) {
      L.push(`  · ${b.route} → ${b.file}：${b.reason} — ${b.detail}`);
    }
  }
  return L.join('\n');
}

/**
 * JSON 输出（机器可读）。
 * @param {object} result audit() 结果
 * @param {object|null} threshold evaluateThreshold() 结果
 * @param {number|null} gateExitCode 本次进程的实际退出码（门禁口径）；
 *        不传时退化为 R318-C 语义（是否存在零测试路由 ? 1 : 0）。
 */
export function formatJson(result, threshold = null, gateExitCode = null, exemption = null, jsonGuard = null) {
  const t = threshold ?? { minCoverage: null, actualPercent: Number((result.totals.coverageRate * 100).toFixed(4)), passed: true, failed: false, exitCode: 0 };
  const legacyExitCode = result.ok && !t.failed ? 0 : 1;
  const ex = exemption ?? {
    applied: false,
    baselineFile: null,
    baselineSize: 0,
    exemptCount: 0,
    failureCount: result.totals.uncovered,
    exempt: [],
    failures: result.uncovered,
    stale: [],
    coverageRateAll: result.totals.coverageRate,
    coverageRateExempt: result.totals.coverageRate,
  };
  const jg = jsonGuard ?? {
    applied: false,
    rootFilter: 'all',
    scanned: 0,
    skipped: 0,
    count: 0,
    passed: true,
    exitCode: 0,
    hits: [],
  };
  // R325-B：裸 JSON 门禁参与总门禁判定（未开启 --check-json-guard 时 passed 恒为 true → 不影响）
  const guardFailed = jg.applied && jg.passed === false;
  const baseExitCode = ex.applied
    ? (ex.failureCount === 0 && !t.failed ? 0 : 1)
    : legacyExitCode;
  const totalExitCode = guardFailed ? 1 : baseExitCode;
  // gateExitCode === null 时的退化口径严格保持改前语义（R318-C：legacyExitCode），
  // 仅在其上叠加裸 JSON 门禁（guardFailed → 1）。
  const fallbackGateExitCode = guardFailed ? 1 : legacyExitCode;
  return JSON.stringify(
    {
      ok: result.ok,
      // exitCode = 门禁判定（零测试门禁 AND 覆盖率阈值门禁 AND 裸 JSON 门禁）；
      // 与 R318-C 语义兼容：未启用阈值时等于「是否存在零测试路由 ? 1 : 0」；
      // 启用基线豁免（R320-C）时，零测试门禁只看「基线之外」的新增缺口。
      exitCode: totalExitCode,
      // gateExitCode = 本次进程的实际退出码（未启用 --check 时仅由阈值门禁决定）
      gateExitCode: gateExitCode === null ? fallbackGateExitCode : gateExitCode,
      root: result.root,
      generatedAt: result.generatedAt,
      totals: result.totals,
      roots: result.roots,
      uncovered: result.uncovered,
      uncoveredByGroup: result.uncoveredByGroup,
      statsByGroup: result.statsByGroup,
      // R321-B：测试文件活性校验元数据
      livenessMode: result.livenessMode ?? 'unknown',
      // R321-B：失效测试文件明细（存在但语法非法 / 相对导入无法解析）
      brokenTests: result.brokenTests ?? [],
      // R321-B：未覆盖原因码
      //   - 只列出**确有原因码**的路由（test-file-unloadable / import-unresolved）；
      //   - 「单纯没有测试文件」的路由**不出现在本对象里**（值为 undefined），
      //     避免消费方把「无原因码」误读成「有一个空原因码」。
      //     （R333-A：与 `brokenTests[].file` 的路径口径一并收口）
      uncoveredReasons: Object.fromEntries(
        [...(result.uncoveredReasons ?? new Map()).entries()].filter(
          ([, v]) => v !== null && v !== undefined,
        ),
      ),
      threshold: t,
      // R325-B：裸 JSON 解析静态门禁信息（未启用 --check-json-guard 时 applied=false）
      jsonGuard: {
        applied: jg.applied,
        rootFilter: jg.rootFilter ?? 'all',
        scanned: jg.scanned ?? 0,
        skipped: jg.skipped ?? 0,
        count: jg.count ?? 0,
        passed: jg.applied ? (jg.passed ?? true) : true,
        exitCode: jg.exitCode ?? 0,
        hits: (jg.hits ?? []).map((h) => ({
          root: h.root ?? '',
          file: h.file,
          line: h.line,
          text: h.text,
        })),
      },
      // 基线豁免信息（R320-C）
      baseline: {
        applied: ex.applied,
        file: ex.baselineFile,
        size: ex.baselineSize,
        exemptCount: ex.exemptCount,
        exemptNoTestFileCount: ex.exemptNoTestFileCount ?? 0,
        exemptBrokenTestCount: ex.exemptBrokenTestCount ?? 0,
        exemptBrokenTest: ex.exemptBrokenTest ?? [],
        failureCount: ex.failureCount,
        coverageRateAll: ex.coverageRateAll,
        coverageRateExempt: ex.coverageRateExempt,
        exempt: ex.exempt.map((u) => ({ root: u.root, routeRelToRoot: u.routeRelToRoot })),
        failures: ex.failures.map((u) => ({ root: u.root, routeRelToRoot: u.routeRelToRoot })),
        stale: ex.stale,
      },
    },
    null,
    2,
  );
}

/** Markdown 报告。 */
export function formatMarkdown(result, threshold = null, exemption = null, jsonGuard = null) {
  const L = [];
  L.push('# API 路由契约测试覆盖审计报告');
  L.push('');
  L.push(`- 仓库根：\`${result.root}\``);
  L.push(`- 生成时间：${result.generatedAt}`);
  L.push(
    `- 结论：**${result.ok ? '全部路由均具备契约测试' : `存在 ${result.totals.uncovered} 个零测试路由`}**`,
  );
  L.push('');
  L.push('## 总览');
  L.push('');
  L.push('| 指标 | 数值 |');
  L.push('| --- | --- |');
  L.push(`| 路由总数 | ${result.totals.routes} |`);
  L.push(`| 已覆盖 | ${result.totals.covered} |`);
  L.push(`| 零测试 | ${result.totals.uncovered} |`);
  L.push(`| 覆盖率 | ${(result.totals.coverageRate * 100).toFixed(1)}% |`);
  L.push('');
  L.push('## 分路由根');
  L.push('');
  L.push('| 路由根 | 说明 | 路由数 | 已覆盖 | 零测试 |');
  L.push('| --- | --- | --- | --- | --- |');
  for (const rt of result.roots) {
    L.push(`| \`${rt.relRoot}\` | ${rt.label}${rt.exists ? '' : '（目录不存在）'} | ${rt.total} | ${rt.covered} | ${rt.uncovered} |`);
  }
  L.push('');
  if (threshold && threshold.minCoverage !== null) {
    L.push('## 覆盖率阈值门禁');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('| --- | --- |');
    L.push(`| 阈值 | ≥ ${threshold.minCoverage}% |`);
    L.push(`| 实测覆盖率 | ${threshold.actualPercent.toFixed(1)}% |`);
    L.push(`| 结论 | **${threshold.passed ? '通过' : '未通过'}** |`);
    L.push('');
  }
  if (jsonGuard) {
    L.push('## JSON 解析门禁（R325-B）');
    L.push('');
    L.push('| 指标 | 数值 |');
    L.push('| --- | --- |');
    L.push(`| 扫描范围 | ${jsonGuard.rootFilter ?? 'all'} |`);
    L.push(`| 扫描文件数 | ${jsonGuard.scanned} |`);
    L.push(`| 跳过测试文件数 | ${jsonGuard.skipped} |`);
    L.push(`| 裸 JSON 解析命中数 | ${jsonGuard.count} |`);
    L.push(`| 结论 | **${jsonGuard.passed ? '通过' : '未通过'}** |`);
    L.push('');
    if (!jsonGuard.passed) {
      L.push('裸 JSON 解析命中明细（应改用 `readJsonBody`）：');
      L.push('');
      L.push('| 路由根 | 文件 | 行号 | 代码 |');
      L.push('| --- | --- | --- | --- |');
      for (const h of jsonGuard.hits) {
        L.push(`| ${h.root ?? ''} | \`${h.file}\` | ${h.line} | \`${h.text}\` |`);
      }
      L.push('');
    }
  }
  if (exemption && exemption.applied) {
    L.push('## 基线豁免（R320-C）');
    L.push('');
    L.push(`- 基线文件：\`${exemption.baselineFile}\``);
    L.push(`- 基线条目数：${exemption.baselineSize}`);
    L.push(`- 豁免的存量零测试路由：${exemption.exemptCount}`);
    if ((exemption.exemptBrokenTestCount ?? 0) > 0) {
      L.push(
        `- 其中测试文件失效（活性校验不通过）：${exemption.exemptBrokenTestCount} 条（无测试文件：${exemption.exemptNoTestFileCount ?? 0} 条）`,
      );
    }
    L.push(`- **基线之外的新增零测试路由（门禁失败项）：${exemption.failureCount}**`);
    L.push(
      `- 覆盖率口径：全量 ${(exemption.coverageRateAll * 100).toFixed(1)}%（**阈值门禁按此判定，不受豁免影响**）｜豁免后参考 ${(exemption.coverageRateExempt * 100).toFixed(1)}%（仅供参考，不参与门禁）`,
    );
    if (exemption.stale.length > 0) {
      const nowCovered = exemption.stale.filter((st) => st.reason === 'now-covered');
      L.push(`- 过期基线条目（对应路由已覆盖或已不存在）：${exemption.stale.length}`);
      L.push('');
      for (const st of exemption.stale) {
        const tag = st.reason === 'now-covered' ? ' **已具备有效测试，建议清理基线**' : '';
        L.push(`  - \`${st.root} ${st.routeRelToRoot}\`${tag}`);
      }
      if (nowCovered.length > 0) {
        L.push('');
        L.push(`  其中 ${nowCovered.length} 条属于「已具备有效测试」的过期条目（R321-B），由主管裁决是否清理。`);
      }
    }
    if (exemption.failures.length > 0) {
      L.push('');
      L.push('基线外新增零测试路由明细：');
      L.push('');
      for (const f of exemption.failures) L.push(`- \`${f.root} ${f.routeRelToRoot}\``);
    }
    L.push('');
  }
  L.push('## 按子树分组统计');
  L.push('');
  L.push('> 口径：子树 = 路由相对其所属路由根路径的第一段；排序 = 子树零测试数降序 → 子树名升序。');
  L.push('');
  for (const rt of result.roots) {
    const list = result.statsByGroup[rt.id] ?? [];
    if (list.length === 0) continue;
    L.push(`### ${rt.label} — \`${rt.relRoot}\``);
    L.push('');
    L.push('| 子树 | 路由数 | 已覆盖 | 零测试 | 覆盖率 |');
    L.push('| --- | --- | --- | --- | --- |');
    for (const b of list) {
      L.push(`| \`${b.group}/\` | ${b.total} | ${b.covered} | ${b.uncovered} | ${(b.coverageRate * 100).toFixed(1)}% |`);
    }
    L.push('');
  }
  L.push('## 零测试路由清单（按子树分组，缺口多的子树排前）');
  L.push('');
  if (result.uncovered.length === 0) {
    L.push('_无。所有 API 路由均有同级契约测试。_');
    L.push('');
    return L.join('\n');
  }
  for (const rt of result.roots) {
    const groups = result.uncoveredByGroup[rt.id];
    const names = Object.keys(groups);
    if (names.length === 0) continue;
    L.push(`### ${rt.label} — \`${rt.relRoot}\`（${result.uncoveredByRoot[rt.id].length} 个）`);
    L.push('');
    for (const g of names) {
      L.push(`- **\`${g}/\`**（${groups[g].length}）`);
      for (const item of groups[g]) L.push(`  - \`${item}\``);
    }
    L.push('');
  }
  return L.join('\n');
}

/**
 * 解析 --min-coverage 阈值（R319-C）。
 * 阈值口径：百分比，0 ≤ n ≤ 100，可带小数。
 * 非法输入（空串 / 非数字 / 负数 / > 100）一律视为用法错误（exit 2）。
 * @param {string} raw 原始字符串
 * @returns {{ value?: number, error?: string }}
 */
export function parseMinCoverage(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { error: '--min-coverage 缺少阈值参数' };
  }
  const s = String(raw).trim();
  // 仅接受十进制数字（允许 90 / 90.5 / 0 / 100），拒绝 90% / abc / 1e2 / Infinity
  if (!/^\d+(\.\d+)?$/.test(s)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  const n = Number(s);
  if (!Number.isFinite(n)) {
    return { error: `--min-coverage 阈值非法: ${raw}（应为 0–100 的数字百分比）` };
  }
  if (n < 0 || n > 100) {
    return { error: `--min-coverage 阈值超出范围: ${raw}（应为 0–100）` };
  }
  return { value: n };
}

/** 参数解析。 */
export function parseArgs(argv) {
  const out = {
    json: false,
    markdown: false,
    check: false,
    help: false,
    root: process.cwd(),
    out: null,
    minCoverage: null,
    baseline: null,
    listBaseline: false,
    checkJsonGuard: false,
    jsonGuardRoot: 'all',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--markdown' || a === '--md') out.markdown = true;
    else if (a === '--check') out.check = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--min-coverage') {
      if (i + 1 >= argv.length) return { error: '--min-coverage 缺少阈值参数' };
      const raw = argv[++i];
      const parsed = parseMinCoverage(raw);
      if (parsed.error) return { error: parsed.error };
      out.minCoverage = parsed.value;
    } else if (a.startsWith('--min-coverage=')) {
      const parsed = parseMinCoverage(a.slice('--min-coverage='.length));
      if (parsed.error) return { error: parsed.error };
      out.minCoverage = parsed.value;
    } else if (a === '--root') {
      if (i + 1 >= argv.length) return { error: '--root 缺少路径参数' };
      out.root = path.resolve(argv[++i]);
    } else if (a.startsWith('--root=')) out.root = path.resolve(a.slice('--root='.length));
    else if (a === '--out') {
      if (i + 1 >= argv.length) return { error: '--out 缺少路径参数' };
      out.out = path.resolve(argv[++i]);
    } else if (a.startsWith('--out=')) out.out = path.resolve(a.slice('--out='.length));
    else if (a === '--baseline') {
      if (i + 1 >= argv.length) return { error: '--baseline 缺少基线文件路径参数' };
      out.baseline = path.resolve(argv[++i]);
    } else if (a.startsWith('--baseline=')) out.baseline = path.resolve(a.slice('--baseline='.length));
    else if (a === '--list-baseline') out.listBaseline = true;
    else if (a === '--check-json-guard') out.checkJsonGuard = true;
    else if (a === '--json-guard-root') {
      if (i + 1 >= argv.length) return { error: '--json-guard-root 缺少 root id 参数' };
      const raw = String(argv[++i]);
      const known = new Set(ROUTE_ROOTS.map((r) => r.id));
      if (raw !== 'all' && !known.has(raw)) {
        return { error: `--json-guard-root 未知 root id "${raw}"（可选：${[...known].join(' / ')} / all）` };
      }
      out.jsonGuardRoot = raw;
    } else if (a.startsWith('--json-guard-root=')) {
      const raw = a.slice('--json-guard-root='.length);
      const known = new Set(ROUTE_ROOTS.map((r) => r.id));
      if (raw !== 'all' && !known.has(raw)) {
        return { error: `--json-guard-root 未知 root id "${raw}"（可选：${[...known].join(' / ')} / all）` };
      }
      out.jsonGuardRoot = raw;
    } else return { error: `未知参数: ${a}` };
  }
  // --out 隐含 Markdown 输出
  if (out.out) out.markdown = true;
  return out;
}

const USAGE = `用法: node scripts/audit-api-test-coverage.mjs [选项]

选项:
  (默认)      人类可读文本输出（总数 / 已覆盖 / 零测试清单，按子树分组）
  --json      机器可读 JSON 输出（stdout）
  --markdown  Markdown 报告输出（stdout）
  --out <f>   Markdown 报告写入文件 <f>（隐含 --markdown）
  --check     CI 门禁模式：存在零测试路由时打印清单并以 exit 1 结束
  --min-coverage <n>
              覆盖率阈值门禁：n 为百分比（0–100，可带小数）。
              实测覆盖率 **恰好等于阈值即通过**（>=）；低于阈值 → exit 1。
              可与 --check 同时使用，两道门禁任一不通过即 exit 1。
  --baseline <f>
              基线豁免（R320-C）：基线文件列出的**存量**零测试路由被豁免，
              只对**基线之外的新增**零测试路由 exit 1。
              基线文件每行一个路由标识 "<root id> <路由相对路径>"，
              以 # 开头的行与空行视为注释/空行。
              root id: backend = src/app/api，frontend = 7zi-frontend/src/app/api。
              基线文件不存在 / 格式非法 → exit 2。
              注：不带 --baseline 时 --check 严格性与之前完全一致。
  --list-baseline
              由当前审计结果生成基线文件内容（stdout）；
              配合 --out <f> 可直接落盘为基线文件。
  --check-json-guard
              裸 JSON 解析静态门禁（R325-B）：扫描两处路由根下的 API 实现文件，
              检出裸 await request.json() / await req.json()（未走 readJsonBody）。
              命中 → exit 1；无命中 → exit 0。
              可与 --check / --min-coverage / --baseline 组合，任一门禁不通过即 exit 1。
              口径：注释中出现不算命中；测试文件（__tests__/**、*.test.ts、*.spec.ts）跳过；
              文件内出现 readJsonBody 标识符即视为已走 helper，不命中。
  --json-guard-root <id>
              限定裸 JSON 门禁的扫描范围：backend / frontend / all（默认 all）。
  --root <d>  指定仓库根目录（默认：当前工作目录）
  -h, --help  显示本帮助

退出码:
  0  全部路由均具备契约测试（--check 门禁通过）/ 非 --check 模式正常完成
     覆盖率达标（--min-coverage 阈值门禁通过）
     裸 JSON 门禁无命中（--check-json-guard 模式）
  1  存在零测试路由（仅 --check 模式）
     覆盖率低于 --min-coverage 阈值（仅 --min-coverage 模式）
     存在裸 JSON 解析命中（--check-json-guard 模式）
  2  用法错误 / 运行错误（含 --min-coverage 阈值非法、
     基线文件不存在 / 格式非法、--json-guard-root 非法）

基线与阈值门禁的关系:
  - 零测试门禁：基线豁免只作用于这一道门禁（豁免基线内的存量缺口）。
  - 覆盖率阈值门禁：**始终按全量覆盖率计算，不受基线豁免影响**；
    输出中额外给出豁免后的覆盖率，仅供参考，不参与门禁判定。

本脚本的「唯一声明」自检约束（R323-A）:
  - 本脚本内每个顶层声明（export const / export function / function / const）
    **只能出现一次**，不得整段粘贴复制 —— 重复声明会让 node --check 直接失败，
    审计器与自测同时崩溃。
  - 改动本脚本后请执行自举检查：
      node --check scripts/audit-api-test-coverage.mjs
      node --check scripts/audit-api-test-coverage.test.mjs
      node --test  scripts/audit-api-test-coverage.test.mjs
`;

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (parsed.error) {
    console.error(`error: ${parsed.error}\n${USAGE}`);
    return 2;
  }
  if (!fs.existsSync(parsed.root)) {
    console.error(`error: root not found: ${parsed.root}`);
    return 2;
  }

  let result;
  try {
    result = audit(parsed.root);
  } catch (e) {
    console.error(`error: 审计失败: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  // 基线生成模式（R320-C）：由当前审计结果生成基线文件内容
  if (parsed.listBaseline) {
    const content = formatBaseline(result);
    if (parsed.out) {
      try {
        fs.writeFileSync(parsed.out, content, 'utf8');
        console.error(`✓ 已写入 ${parsed.out}`);
      } catch (e) {
        console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
      }
    } else {
      process.stdout.write(content);
    }
    return 0;
  }

  // 基线豁免（R320-C）：基线文件缺失 / 格式非法 → exit 2（用法错误）
  let baseline = null;
  if (parsed.baseline) {
    const loaded = loadBaseline(parsed.baseline);
    if (loaded.error) {
      console.error(`error: ${loaded.error}`);
      return 2;
    }
    baseline = { file: loaded.file, entries: loaded.entries };
  }

  // 覆盖率阈值门禁（R319-C）：与 --check 相互独立，两道门禁可叠加
  const threshold = evaluateThreshold(result, parsed.minCoverage);
  if (threshold.failed) {
    console.error(
      `error: 覆盖率 ${threshold.actualPercent.toFixed(1)}% 低于阈值 ${threshold.minCoverage}%`,
    );
  }

  // 基线豁免结果（R320-C）：只豁免基线内的存量零测试路由
  const exemption = applyBaseline(result, baseline);
  if (exemption.applied && exemption.stale.length > 0) {
    const nowCovered = exemption.stale.filter((st) => st.reason === 'now-covered');
    console.error(
      `warning: 基线中有 ${exemption.stale.length} 条过期条目（对应路由已被覆盖或已不存在），建议清理`,
    );
    if (nowCovered.length > 0) {
      console.error(
        `warning: 其中 ${nowCovered.length} 条已具备有效测试（now-covered），基线条目已过期，建议清理（R321-B）`,
      );
      for (const st of nowCovered) {
        console.error(`  · ${st.root} ${st.routeRelToRoot}`);
      }
    }
  }

  // 零测试门禁判定：有基线时只看「基线之外」的零测试路由
  const zeroTestFailed = exemption.failureCount > 0;

  // R325-B：裸 JSON 解析静态门禁（--check-json-guard）
  // 未开启该开关时完全不扫描、不输出、不影响退出码（默认行为零削弱）。
  let jsonGuard = null;
  if (parsed.checkJsonGuard) {
    const collected = collectJsonGuardFiles(parsed.root, parsed.jsonGuardRoot);
    if (collected.error) {
      console.error(`error: ${collected.error}`);
      return 2;
    }
    const scan = scanJsonGuard(collected.files);
    jsonGuard = {
      applied: true,
      rootFilter: parsed.jsonGuardRoot,
      scanned: scan.scanned,
      skipped: scan.skipped,
      count: scan.count,
      passed: scan.passed,
      exitCode: scan.passed ? 0 : 1,
      hits: scan.hits,
    };
    if (!jsonGuard.passed) {
      console.error(
        `error: 检出 ${jsonGuard.count} 处裸 JSON 解析（应改用 ${JSON_GUARD_HELPER}）`,
      );
    }
  }

  if (parsed.check) {
    // 门禁模式：始终打印清单（便于 CI 日志定位）
    const gateExitCode =
      !zeroTestFailed && !threshold.failed && (jsonGuard ? jsonGuard.passed : true) ? 0 : 1;
    if (parsed.json) {
      console.log(formatJson(result, threshold, gateExitCode, exemption, jsonGuard));
    } else if (parsed.markdown) {
      const md = formatMarkdown(result, threshold, exemption, jsonGuard);
      if (parsed.out) {
        try {
          fs.writeFileSync(parsed.out, md, 'utf8');
          console.error(`✓ 已写入 ${parsed.out}`);
        } catch (e) {
          console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
          return 2;
        }
      } else {
        console.log(md);
      }
    } else {
      console.log(formatHuman(result, threshold, exemption, jsonGuard));
    }
    return gateExitCode;
  }

  // 非 --check 模式：仅在开启 --check-json-guard 时叠加该门禁的退出码
  const guardExitCode = jsonGuard ? (jsonGuard.passed ? 0 : 1) : 0;
  const finalExitCode = threshold.failed ? 1 : guardExitCode;

  if (parsed.json) {
    console.log(formatJson(result, threshold, finalExitCode, exemption, jsonGuard));
    return finalExitCode;
  }
  if (parsed.markdown) {
    const md = formatMarkdown(result, threshold, exemption, jsonGuard);
    if (parsed.out) {
      try {
        fs.writeFileSync(parsed.out, md, 'utf8');
        console.error(`✓ 已写入 ${parsed.out}`);
      } catch (e) {
        console.error(`error: 写入失败: ${e instanceof Error ? e.message : String(e)}`);
        return 2;
      }
    } else {
      console.log(md);
    }
    return finalExitCode;
  }
  console.log(formatHuman(result, threshold, exemption, jsonGuard));
  return finalExitCode;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
