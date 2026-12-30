#!/usr/bin/env node
/**
 * T997 — 全仓裸数值解析守卫（只读扫描器，无副作用）。
 *
 * 扫描两棵树（R347-A 起）：
 *   - src/app/api/**\/route.ts 与 src/lib/**\/route*.ts
 *   - 7zi-frontend/src/app/api/**\/route.ts 与 7zi-frontend/src/lib/**\/route*.ts
 * （排除 __tests__、*.test.*、*.spec.*）
 * 检测未经过 pagination.ts helper 的裸 parseInt(/parseFloat(
 * （含 Number.parseInt(/Number.parseFloat( 形式）。
 *
 * 路径一律相对仓库根，故两棵树天然可区分（'src/...' vs '7zi-frontend/src/...'），
 * 豁免清单按整条相对路径精确匹配 —— 不会出现「同名文件跨树误豁免」。
 *
 * 豁免：
 * 1. pagination.ts 本体（两棵树各一份，见 PAGINATION_LIBS）；
 * 2. T988（8 路由）+ T993（3 路由）已迁移文件（AUTO_EXEMPT_FILES）；
 * 3. ALLOWLIST 逐项锚点豁免（每项含文件、锚点、具体理由）。
 *
 * R348-A：**豁免自愈（self-healing）—— 死豁免检测**。
 *   问题根因：豁免清单（AUTO_EXEMPT_FILES）一旦积压就没人清理。
 *   条目对应的代码早已迁移干净、条目却还留在清单里 → 守卫的约束力被
 *   「空白豁免」悄悄稀释，而「清单是否还与现实一致」此前没有任何机器检测。
 *   本次实现：把「腐化豁免」变成机器可检测、可收敛的机制：
 *     - 死豁免检测：某条豁免路径下的文件已无任何真实命中（排除注释）→
 *       判定为腐化（stale）。文件不存在 / 已不在扫描范围内同样判腐化。
 *     - 默认行为**保持向后兼容**：腐化豁免**仅报告**（JSON 里体现 stale 列表），
 *       **不影响退出码** —— 现有门禁不会突然变红。
 *     - `--check-stale`：存在腐化豁免 → 退出码非 0（让 CI 能把腐化当门禁）。
 *     - `--prune-stale`：**只打印**建议删除的清单（绝不落盘、绝不自动删除）——
 *       删除豁免是破坏性操作（会让守卫突然对历史文件变红），须人工裁定。
 *
 * R349-C：**锚点豁免腐化检测（ALLOWLIST）**。
 *   问题根因：ALLOWLIST 是「(file, anchor) 双键」的逐项豁免，锚点文本一改，
 *   豁免就会**静默失效**（约束力被稀释，无人察觉）或**失配误伤**
 *   （本该豁免的命中变成未豁免命中 → 守卫突然变红且原因不明）。
 *   本次实现：
 *     - 锚点失配检测：锚点文本在目标文件里找不到 → 豁免失效 → 判腐化；
 *       锚点还在但已无任何命中行使用它 → 豁免名存实亡 → 判腐化。
 *     - 复用 scripts/lib/guard-stale.mjs 的 detectStaleAnchors()（不另起炉灶）。
 *     - 默认行为**向后兼容**：腐化锚点豁免**仅报告**，不影响退出码；
 *     - `--check-anchor-stale`：存在腐化锚点豁免 → 退出码非 0（供 CI 使用）。
 *     - **绝不自动删除任何白名单条目**（破坏性，须人工裁定）。
 *
 * 用法：
 *   node scripts/check-numeric-parse.mjs            # 人类可读分组输出
 *   node scripts/check-numeric-parse.mjs --json     # JSON 输出
 *   node scripts/check-numeric-parse.mjs --check    # --json 的别名（CI 卡口用）
 *   node scripts/check-numeric-parse.mjs --check-stale  # 腐化豁免判红（退出码非 0）
 *   node scripts/check-numeric-parse.mjs --check-anchor-stale  # 锚点豁免腐化判红
 *   node scripts/check-numeric-parse.mjs --prune-stale  # 只打印建议删除的腐化清单
 *
 * 退出码：无未豁免命中 -> 0；有未豁免命中 -> 1；参数错误/根目录不存在 -> 2；
 *         `--check-stale` 下额外叠加：存在腐化豁免 -> 1。
 *
 * 局限（简单词法过滤，不是完整 AST）：
 * - 模板字符串内的 ${…} 插值代码被保留扫描（字面量部分置空），
 *   嵌套花括号/嵌套模板字符串按深度计数处理，极深嵌套可能误判；
 * - 正则字面量中含 "//" 或 "/*" 时可能误判（全仓 route 文件未见此类用法）；
 * - helper 名（parseBoundedIntParam 等）靠词边界过滤，不带裸词边界不误报；
 * - 仅识别字面量 `parseInt(`/`parseFloat(` 调用，动态别名
 *   （const p = parseInt; p(x)）不在检测范围。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  detectStaleExemptions,
  detectStaleAnchors,
  formatStaleLines,
  STALE_REASON,
} from './lib/guard-stale.mjs';

export const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', '.next', 'coverage']);

/**
 * 扫描树定义（R347-A）：根树 + 前端树。
 *
 * 每棵树给出「树前缀」（相对仓库根的路径片段）与该树下的扫描子目录。
 * 命中的文件路径一律拼成相对**仓库根**的 posix 路径，
 * 因此两棵树的文件天然可区分（'src/...' vs '7zi-frontend/src/...'），
 * 豁免清单按整条路径精确匹配 —— 不会出现跨树同名文件误豁免。
 */
export const SCAN_TREES = [
  { prefix: '', dirs: ['src/app/api', 'src/lib'] },
  { prefix: '7zi-frontend/', dirs: ['src/app/api', 'src/lib'] },
];

/** pagination.ts 本体（根树）：helper 实现，自动豁免。 */
export const PAGINATION_LIB = 'src/lib/api/pagination.ts';

/** pagination.ts 本体（两棵树各一份）：helper 实现，自动豁免。 */
export const PAGINATION_LIBS = [
  'src/lib/api/pagination.ts',
  '7zi-frontend/src/lib/api/pagination.ts',
];

/**
 * T988（8 路由）+ T993（3 路由）已迁移文件，自动豁免。
 * 迁移后这些文件中不应再出现针对客户端入参的裸解析；
 * 仍扫描但命中只列为已豁免（exempt）不计入退出码。
 *
 * R349-C：**本清单已清空（11 → 0 条）**。
 *   逐条人工裁定结论：11 条**全部**已腐化（`no-hits`）——
 *   每个文件都存在、都在扫描范围内，但真实代码行里的裸 parseInt/parseFloat
 *   命中数**一律为 0**，且都已改走 `src/lib/api/pagination.ts` 的 helper
 *   （parseBoundedIntParam / parseIntParamStrict / parseFloatParamStrict）。
 *   逐条「删一条 → 重跑 → violations 仍为 0」的验证结果见
 *   docs/reports/2026-12-29-R349-C-anchor-exemption-staleness.md。
 *
 *   保留机制：整条路径型豁免（文件级）与逐项锚点型豁免（ALLOWLIST）两套机制
 *   **都保留**。今后若某文件再次出现真实的客户端入参裸解析，
 *   正确做法是**先修代码**（走 pagination helper），实在无法迁移才登记进本清单。
 */
export const AUTO_EXEMPT_FILES = [];

/**
 * 逐项白名单：每项含 file（相对路径）、anchor（行内锚点字面量）、
 * reason（具体理由，不写泛泛的 legacy）。
 */
export const ALLOWLIST = [
  {
    file: 'src/app/api/health/route.ts',
    anchor: 'Number.parseInt(trimmed, 10)',
    reason:
      'T997 实测：解析的是运维环境变量 HEALTH_MEMORY_LIMIT_MB（env 非客户端入参），' +
      '且调用前已用 /^\\d+$/ 对整串做锚定校验 + isSafeInteger 兜底回退 512，' +
      '不属于 searchParams/params/body 客户端数值解析，不适用 pagination helper（该 helper ' +
      '以客户端缺失/非法回退默认值的语义定义，env 校验更严）。',
  },
  {
    file: 'src/app/api/github/issues/route.ts',
    anchor: 'parseInt(rateLimitReset)',
    reason:
      'T997 实测：解析的是上游 GitHub API 响应头 x-ratelimit-reset（上游系统返回的时间戳字符串，' +
      '非本服务 searchParams/params/body 入参），仅用于错误文案中展示重置时间，' +
      '且已被三元判空守卫（rateLimitReset ? … : 通用文案）包裹；NaN 风险面为上游协议异常而非客户端可控输入。',
  },
  {
    file: 'src/app/api/github/commits/route.ts',
    anchor: 'parseInt(rateLimitReset)',
    reason:
      '与 github/issues/route.ts 同型：解析上游 GitHub API 响应头 x-ratelimit-reset（Unix 秒），' +
      '非客户端入参，仅用于错误文案展示，已有三元判空守卫包裹。',
  },
  // ---- R347-A：前端树（7zi-frontend）逐项锚点豁免 ----
  {
    file: '7zi-frontend/src/app/api/email/route.ts',
    anchor: 'Number.parseInt(portRaw, 10)',
    reason:
      'R347-A 实测：解析的是运维环境变量 SMTP_PORT / EMAIL_SMTP_PORT（env，非客户端入参），' +
      '属于「环境变量语义」而非分页/范围参数语义 —— pagination helper 定义的是' +
      '「客户端缺失/非法 -> 回退默认值」口径，而此处 env 端口需要「非法 -> 回落 587」且 ' +
      'secure 判定依赖 port === 465（Number() 全串语义会把 "465 " 之类直接判非法）。' +
      '强行塞进 helper 会改变 SMTP 连通行为，故按逐项锚点豁免并在此说明理由。',
  },
  {
    file: '7zi-frontend/src/app/api/workflows/[workflowId]/rollback/route.ts',
    anchor: 'parseInt(parts[parts.length - 1], 10)',
    reason:
      'R347-A 实测：解析的是工作流版本号字符串的 patch 段（形如 "1.2.3" 的最后一段），' +
      '属于「语义化版本号语义」而非客户端数值入参 —— pagination helper 的钳制/回退语义' +
      '（min/max/默认值）与「版本段自增 +1」语义完全不相干（NaN+1 会得到 NaN 版本号，' +
      '而 parseInt 前缀语义在此处恰好是想要的宽松行为）。故按逐项锚点豁免。',
  },
];

const BARE_PARSE_RE = /(?<![\w$.])(?:Number\.)?(parseInt|parseFloat)\s*\(/g;

/** 归一化为 POSIX 相对路径。 */
function toPosix(p) {
  return p.split(path.sep).join('/');
}

/**
 * 剥离一行中的字面量与注释，返回可安全做词法匹配的文本。
 * opts.inBlockComment：上一行未闭合的块注释状态（会被原地更新）。
 * 处理：单引号/双引号字符串、模板字符串（简单处理，不解析 ${} 插值）、
 * 行内 // 注释、块注释起止。
 */
export function stripLine(line, state = { inBlockComment: false }) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (state.inBlockComment) {
      const end = line.indexOf('*/', i);
      if (end === -1) {
        out += ' '.repeat(line.length - i);
        i = line.length;
        break;
      }
      out += ' '.repeat(end + 2 - i);
      i = end + 2;
      state.inBlockComment = false;
      continue;
    }
    const ch = line[i];
    const next = line[i + 1] ?? '';
    if (ch === '/' && next === '/') {
      out += ' '.repeat(line.length - i);
      break;
    }
    if (ch === '/' && next === '*') {
      state.inBlockComment = true;
      out += '  ';
      i += 2;
      continue;
    }
    if (ch === '`') {
      // 模板字符串：字面量部分置空，但 ${…} 插值内的代码保留（真实命中如
      // `…${new Date(parseInt(x) * 1000)}…` 不可漏报；嵌套按花括号深度计数）
      out += ' ';
      i += 1;
      while (i < line.length) {
        const c = line[i];
        if (c === '\\') { out += '  '; i += 2; continue; }
        if (c === '`') { out += ' '; i += 1; break; }
        if (c === '$' && line[i + 1] === '{') {
          out += '${';
          i += 2;
          let depth = 1;
          while (i < line.length && depth > 0) {
            const d = line[i];
            if (d === '{') depth += 1;
            else if (d === '}') depth -= 1;
            else if (d === "'" || d === '"' || d === '`') {
              const q = d;
              out += ' ';
              i += 1;
              while (i < line.length) {
                if (line[i] === '\\') { out += '  '; i += 2; continue; }
                const e = line[i];
                out += ' ';
                i += 1;
                if (e === q) break;
              }
              continue;
            }
            out += d;
            i += 1;
          }
          continue;
        }
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      // 普通字符串字面量整体置空（保留长度以便列定位）
      out += ' ';
      i += 1;
      while (i < line.length) {
        const c = line[i];
        out += ' ';
        i += 1;
        if (c === '\\') { if (i < line.length) { out += ' '; i += 1; } continue; }
        if (c === ch) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 收集待扫描文件：每棵树下的 src/app/api/**\/route.ts 与 src/lib/**\/route*.ts，
 * 排除 __tests__/测试文件。
 *
 * 返回绝对路径数组（去重 + 排序）。
 */
export function collectRouteFiles(root, trees = SCAN_TREES) {
  const files = [];
  const seen = new Set();
  for (const tree of trees) {
    const targets = [
      { dir: path.join(root, tree.prefix, 'src/app/api'), test: (n) => n === 'route.ts' },
      { dir: path.join(root, tree.prefix, 'src/lib'), test: (n) => /^route.*\.ts$/.test(n) },
    ];
    for (const { dir, test } of targets) {
      if (!fs.existsSync(dir)) continue;
      const stack = [dir];
      while (stack.length > 0) {
        const cur = stack.pop();
        let entries;
        try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
        for (const e of entries) {
          const full = path.join(cur, e.name);
          if (e.isDirectory()) {
            if (EXCLUDED_DIRS.has(e.name) || e.name === '__tests__') continue;
            stack.push(full);
          } else if (e.isFile()) {
            if (/\.test\.|\.spec\./.test(e.name)) continue;
            if (!test(e.name)) continue;
            const key = toPosix(full);
            if (seen.has(key)) continue;
            seen.add(key);
            files.push(full);
          }
        }
      }
    }
  }
  return files.sort();
}

/**
 * 扫描单个文件内容，返回命中数组（每项含 line、column、kind、excerpt）。
 * fileExempt / allowlist 由调用方处理；此处只做裸词法命中。
 */
export function scanContent(content) {
  const hits = [];
  const lines = content.split(/\r?\n/);
  const state = { inBlockComment: false };
  lines.forEach((line, idx) => {
    const stripped = stripLine(line, state);
    let m;
    BARE_PARSE_RE.lastIndex = 0;
    while ((m = BARE_PARSE_RE.exec(stripped)) !== null) {
      hits.push({
        line: idx + 1,
        column: m.index + 1,
        kind: m[1],
        excerpt: line.trim().slice(0, 160),
      });
    }
  });
  return hits;
}

function isAllowed(file, hit, allowlist) {
  return allowlist.find((a) => a.file === file && hit.excerpt.includes(a.anchor));
}

/**
 * R348-A：检测 AUTO_EXEMPT_FILES 里的**死豁免（腐化条目）**。
 *
 * 判定口径（逐条独立判定，先到先得）：
 *   1. file-missing : 条目指向的文件在仓库里已不存在；
 *   2. not-scanned  : 文件还在，但已不在守卫的扫描范围内（搬家/改名/不再匹配 route 规则）；
 *   3. no-hits      : 文件仍在扫描范围内，但**真实代码行**里已无任何命中
 *                     （注释/字符串里的字面量不算命中 —— scanContent 已剥离）。
 *
 * 「已无任何命中」的含义：这条豁免当初存在的唯一理由就是「该文件里有裸解析」，
 * 现在裸解析清零 → 豁免已不再承担任何作用 → 腐化。
 *
 * **绝不自动删除条目**：删豁免是破坏性操作（会让守卫突然对历史文件变红），
 * 本函数只做检测 + 报告，删除与否由人工裁定。
 *
 * @param {string} root 仓库根目录
 * @param {{autoExemptFiles?:string[], trees?:object[]}} [overrides] 单测可注入临时清单
 * @returns {{stale:Array<{file:string,reason:string,hits:number}>, active:Array<{file:string,hits:number}>}}
 */
export function detectStaleAutoExemptions(root, overrides = {}) {
  const autoExempt = overrides.autoExemptFiles ?? AUTO_EXEMPT_FILES;
  const trees = overrides.trees ?? SCAN_TREES;
  const scanned = new Set(
    collectRouteFiles(root, trees).map((abs) => toPosix(path.relative(root, abs)))
  );
  const entries = autoExempt.map((file) => {
    const abs = path.join(root, file);
    let exists = false;
    let hits = 0;
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile()) {
        exists = true;
        const content = fs.readFileSync(abs, 'utf8');
        hits = scanContent(content).length;
      }
    } catch {
      exists = false;
    }
    return { file, exists, scanned: scanned.has(file), hits };
  });
  return detectStaleExemptions(entries);
}

/**
 * 环境变量名：允许在**不修改源码**的前提下追加「整条路径型自动豁免」。
 * 用途：新增豁免时不必改本文件（改源码仍是最正式的做法；此开关主要是给
 * 「临时豁免 + 一次性 CI 验证」以及**自动化测试**一条可操作的路径）。
 * 格式：换行 / 逗号分隔的、相对仓库根的路径。
 */
export const AUTO_EXEMPT_ENV = 'NUMERIC_PARSE_AUTO_EXEMPT_FILES';

/**
 * 从环境变量解析追加的自动豁免路径（无则返回 null → 用源码里的 AUTO_EXEMPT_FILES）。
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]|null}
 */
export function autoExemptFromEnv(env = process.env) {
  const raw = env?.[AUTO_EXEMPT_ENV];
  if (!raw) return null;
  const list = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : null;
}

/**
 * R349-C：检测 ALLOWLIST（逐项锚点豁免）里的**腐化条目**。
 *
 * 背景（为什么锚点型白名单最容易腐化）：
 *   整文件路径型豁免（AUTO_EXEMPT_FILES）腐化后是「约束力被稀释」——
 *   条目还在，但文件里已经没违规了，守卫的判红能力被悄悄削弱。
 *   锚点型豁免（ALLOWLIST）多一个**失配**维度：
 *     - 锚点文本在文件里找不到 → 豁免**静默失效**（没人知道白名单已经不生效了）；
 *     - 代码写法改了、锚点没同步 → 本该豁免的命中变成未豁免命中 → **误伤**
 *       （守卫突然变红，且红得莫名其妙，没人知道该改代码还是改白名单）。
 *   这两种后果都必须是**机器可见**的，否则白名单腐化永远是静默的。
 *
 * 判定口径（逐条独立判定，先到先得）：
 *   1. file-missing    : 目标文件在仓库里已不存在；
 *   2. not-scanned    : 文件还在，但已不在守卫的扫描范围内；
 *   3. anchor-missing : 文件还在，但**锚点文本在整份文件里找不到**；
 *   4. anchor-unused  : 锚点文本还在（可能只残留在注释/字符串里），
 *                       但**没有任何真实命中行**包含它 → 豁免名存实亡。
 *
 * 「anchorHits」的口径与 `isAllowed()` 完全一致（命中行 excerpt 是否包含锚点），
 * 保证「检测到的失配」与「实际豁免是否生效」是同一事实，不会两套口径打架。
 *
 * **绝不自动删除条目**：删白名单条目是破坏性操作（会让守卫突然对历史文件变红），
 * 本函数只做检测 + 报告，删除与否由人工裁定。
 *
 * @param {string} root 仓库根目录
 * @param {{allowlist?:Array<{file:string,anchor:string}>, trees?:object[]}} [overrides]
 * @returns {{stale:Array<{file:string,anchor:string,reason:string,anchorHits:number}>,
 *            active:Array<{file:string,anchor:string,anchorHits:number}>}}
 */
export function detectStaleAllowlistAnchors(root, overrides = {}) {
  const allowlist = overrides.allowlist ?? ALLOWLIST;
  const trees = overrides.trees ?? SCAN_TREES;
  const scanned = new Set(
    collectRouteFiles(root, trees).map((abs) => toPosix(path.relative(root, abs)))
  );
  const entries = allowlist.map((a) => {
    const file = a.file;
    const anchor = a.anchor;
    const abs = path.join(root, file);
    let exists = false;
    let anchorFound = false;
    let anchorHits = 0;
    try {
      const stat = fs.statSync(abs);
      if (stat.isFile()) {
        exists = true;
        const content = fs.readFileSync(abs, 'utf8');
        anchorFound = typeof anchor === 'string' && anchor.length > 0 && content.includes(anchor);
        // 与 isAllowed() 同一口径：命中行的 excerpt 包含锚点即视为「该豁免在起作用」。
        anchorHits = scanContent(content).filter((h) => h.excerpt.includes(anchor)).length;
      }
    } catch {
      exists = false;
    }
    return { file, anchor, exists, scanned: scanned.has(file), anchorFound, anchorHits };
  });
  return detectStaleAnchors(entries);
}

/**
 * R348-A / R349-C：退出码计算（抽成纯函数，便于单测断言「默认向后兼容 / 显式判红」两种口径）。
 *
 * @param {{violations:Array<any>, staleExemptions?:Array<any>, staleAnchors?:Array<any>}} result
 * @param {{checkStale?:boolean, checkAnchorStale?:boolean}} [opts]
 *        checkStale      —— 整文件路径型豁免（AUTO_EXEMPT_FILES）腐化是否判红；
 *        checkAnchorStale—— 逐项锚点豁免（ALLOWLIST）腐化是否判红。
 *        两者**默认都不判红**（向后兼容），只有显式开关才叠加。
 * @returns {number} 0 = 绿；1 = 有未豁免命中，或（显式开关下）有腐化豁免
 */
export function computeExitCode(result, opts = {}) {
  if ((result.violations ?? []).length > 0) return 1;
  if (opts.checkStale && (result.staleExemptions ?? []).length > 0) return 1;
  if (opts.checkAnchorStale && (result.staleAnchors ?? []).length > 0) return 1;
  return 0;
}

export function parseArgs(argv) {
  let json = false;
  let checkStale = false;
  let checkAnchorStale = false;
  let pruneStale = false;
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json' || a === '--check') json = true;
    else if (a === '--check-stale') { checkStale = true; json = true; }
    else if (a === '--check-anchor-stale') { checkAnchorStale = true; json = true; }
    else if (a === '--prune-stale') { pruneStale = true; json = true; }
    else if (a === '--root') {
      if (i + 1 >= argv.length) return { error: '--root 缺少路径参数' };
      root = path.resolve(argv[++i]);
    } else if (a.startsWith('--root=')) root = path.resolve(a.slice('--root='.length));
    else if (a === '--help' || a === '-h') return { help: true };
    else return { error: `未知参数: ${a}` };
  }
  return { json, checkStale, checkAnchorStale, pruneStale, root };
}

export function runCheck(root, overrides = {}) {
  const allowlist = overrides.allowlist ?? ALLOWLIST;
  const envAutoExempt = overrides.autoExemptFromEnv ?? autoExemptFromEnv();
  const autoExempt = new Set([
    ...(overrides.autoExemptFiles ?? AUTO_EXEMPT_FILES),
    ...(envAutoExempt ?? []),
  ]);
  // pagination.ts 本体豁免集合：默认覆盖两棵树各一份。
  // overrides.paginationLib 可定向为单个路径（单测用）；overrides.paginationLibs 可整体替换。
  const paginationLibs = new Set(
    overrides.paginationLibs ?? (overrides.paginationLib ? [overrides.paginationLib] : PAGINATION_LIBS)
  );
  const trees = overrides.trees ?? SCAN_TREES;
  const violations = [];
  const exempt = [];
  let scannedFiles = 0;
  for (const abs of collectRouteFiles(root, trees)) {
    const rel = toPosix(path.relative(root, abs));
    scannedFiles += 1;
    let content;
    try { content = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    const hits = scanContent(content);
    for (const hit of hits) {
      const entry = { file: rel, ...hit };
      if (paginationLibs.has(rel)) {
        exempt.push({ ...entry, exemptReason: 'pagination.ts 本体（helper 实现）' });
      } else if (autoExempt.has(rel)) {
        exempt.push({ ...entry, exemptReason: 'T988/T993 已处理文件（自动豁免）' });
      } else {
        const allowed = isAllowed(rel, hit, allowlist);
        if (allowed) {
          exempt.push({ ...entry, exemptReason: `白名单：${allowed.reason}` });
        } else {
          violations.push(entry);
        }
      }
    }
  }
  // R348-A：腐化（死）豁免检测。**仅报告**，不影响 ok / 退出码 —— 默认行为向后兼容。
  const staleInfo = detectStaleAutoExemptions(root, {
    trees,
    autoExemptFiles: [...autoExempt],
  });
  // R349-C：锚点型豁免（ALLOWLIST）腐化检测。**仅报告**，不影响 ok / 退出码。
  const anchorInfo = detectStaleAllowlistAnchors(root, { trees, allowlist });
  return {
    root,
    scannedFiles,
    violations,
    exempt,
    ok: violations.length === 0,
    staleExemptions: staleInfo.stale,
    activeExemptions: staleInfo.active,
    staleAnchors: anchorInfo.stale,
    activeAnchors: anchorInfo.active,
  };
}

export function formatHuman(result) {
  const lines = [];
  lines.push(`numeric-parse guard: scanned ${result.scannedFiles} route file(s) under ${result.root}`);
  if (result.violations.length === 0) {
    lines.push('OK: no unexempted bare parseInt(/parseFloat( hits.');
  } else {
    lines.push(`FAIL: ${result.violations.length} unexempted hit(s):`);
    const byFile = new Map();
    for (const v of result.violations) {
      if (!byFile.has(v.file)) byFile.set(v.file, []);
      byFile.get(v.file).push(v);
    }
    for (const [file, list] of byFile) {
      lines.push(`  ${file}:`);
      for (const v of list) lines.push(`    :${v.line}:${v.column} ${v.kind}( … ${v.excerpt}`);
    }
  }
  if (result.exempt.length > 0) {
    lines.push(`Exempted hits (${result.exempt.length}):`);
    for (const e of result.exempt) {
      lines.push(`  ${e.file}:${e.line} ${e.kind}( … [${e.exemptReason}] ${e.excerpt}`);
    }
  }
  // R348-A：腐化豁免报告（默认仅报告，不影响退出码）。
  const stale = result.staleExemptions ?? [];
  lines.push(...formatStaleLines(stale, { title: 'Stale exemptions (腐化豁免，仅报告不判红)' }));
  if (stale.length > 0) {
    lines.push('  → 建议：人工裁定后用 `node scripts/check-numeric-parse.mjs --prune-stale` 打印待删清单（本命令不落盘、不自动删除）。');
  }
  // R349-C：锚点型豁免腐化报告（默认仅报告，不影响退出码）。
  const anchors = result.staleAnchors ?? [];
  lines.push(...formatStaleLines(anchors, { title: 'Stale anchor exemptions (锚点豁免腐化，仅报告不判红)' }));
  if (anchors.length > 0) {
    lines.push('  → 建议：人工核对锚点文本与真实代码；删/改白名单条目是破坏性操作，须人工裁定（本脚本不自动删除）。');
  }
  return lines.join('\n');
}

export function formatJson(result) {
  return JSON.stringify(
    {
      ok: result.ok,
      exitCode: result.ok ? 0 : 1,
      root: result.root,
      scannedFiles: result.scannedFiles,
      violations: result.violations,
      exempt: result.exempt,
      // R348-A：腐化豁免（仅报告；默认不影响 ok / exitCode，保持向后兼容）
      staleExemptions: result.staleExemptions ?? [],
      activeExemptions: result.activeExemptions ?? [],
      staleExemptionCount: (result.staleExemptions ?? []).length,
      // R349-C：锚点型豁免腐化（仅报告；默认不影响 ok / exitCode）
      staleAnchors: result.staleAnchors ?? [],
      activeAnchors: result.activeAnchors ?? [],
      staleAnchorCount: (result.staleAnchors ?? []).length,
    },
    null,
    2
  );
}

/**
 * R348-A：渲染「建议删除的腐化豁免清单」。
 *
 * **只打印，绝不落盘、绝不自动删除** —— 删除豁免条目是破坏性操作
 * （会让守卫突然对历史文件变红），须由人工裁定后手动改源码。
 *
 * @param {{stale:Array<{file:string,reason:string,hits:number}>}} info
 * @returns {string[]}
 */
export function formatPruneSuggestion(info) {
  const stale = info?.stale ?? [];
  const lines = [
    '# R348-A：建议删除的腐化豁免清单（本命令只打印，不写任何文件）',
    `# 腐化条目数：${stale.length}`,
    '',
  ];
  if (stale.length === 0) {
    lines.push('# （无腐化条目 —— 无需清理）');
    return lines;
  }
  lines.push('# 建议从 scripts/check-numeric-parse.mjs 的 AUTO_EXEMPT_FILES 中删除下列条目：');
  for (const s of stale) {
    lines.push(`#   ${s.file}  [${s.reason}]`);
  }
  lines.push('');
  lines.push('# 人工确认后再手动编辑 AUTO_EXEMPT_FILES；本脚本不会替你改文件。');
  return lines;
}

const USAGE = `用法: node scripts/check-numeric-parse.mjs [--json|--check] [--check-stale] [--check-anchor-stale] [--prune-stale] [--root <dir>]

  （默认）           人类可读分组输出
  --json             JSON 输出
  --check            --json 别名（CI 卡口）
  --check-stale      JSON 输出 + 腐化豁免（AUTO_EXEMPT_FILES）判红（存在则退出码非 0）
  --check-anchor-stale  JSON 输出 + 锚点豁免（ALLOWLIST）腐化判红（存在则退出码非 0）
  --prune-stale      只打印「建议删除的腐化豁免清单」（不落盘、不自动删除）
  --root             仓库根目录（默认当前工作目录）
退出码：无未豁免命中 0，有未豁免命中 1，参数错误 2；
        --check-stale / --check-anchor-stale 下额外叠加：存在对应腐化豁免 1。
`;

function main(argv) {
  const parsed = parseArgs(argv);
  if (parsed.help) { console.log(USAGE); return 0; }
  if (parsed.error) { console.error(`error: ${parsed.error}\n${USAGE}`); return 2; }
  if (!fs.existsSync(parsed.root)) {
    console.error(`error: root not found: ${parsed.root}`);
    return 2;
  }
  const result = runCheck(parsed.root);

  if (parsed.pruneStale) {
    // 只打印建议清单 —— 不写任何文件。
    console.log(formatPruneSuggestion({ stale: result.staleExemptions }).join('\n'));
    return result.ok ? 0 : 1;
  }

  console.log(parsed.json ? formatJson(result) : formatHuman(result));

  const exitCode = computeExitCode(result, {
    checkStale: parsed.checkStale,
    checkAnchorStale: parsed.checkAnchorStale,
  });
  if (parsed.checkStale && result.staleExemptions.length > 0) {
    console.error(
      `FAIL: ${result.staleExemptions.length} 条腐化豁免（stale）—— 清单已与现实脱节，` +
        `请人工裁定后清理（可用 --prune-stale 打印建议清单）。`
    );
  }
  if (parsed.checkAnchorStale && result.staleAnchors.length > 0) {
    console.error(
      `FAIL: ${result.staleAnchors.length} 条腐化锚点豁免（anchor stale）—— 锚点文本已与真实代码脱节，` +
        `豁免可能静默失效或误伤，请人工核对 ALLOWLIST（脚本绝不自动删除条目）。`
    );
  }
  return exitCode;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
