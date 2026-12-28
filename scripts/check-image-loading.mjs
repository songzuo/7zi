#!/usr/bin/env node
/**
 * R189-A 轻量直测：列表/预览中 map 渲染的 next/image 必须显式声明
 * loading="lazy"、decoding="async"、sizes（与 width 对齐，防止优化器按
 * 默认 100vw srcset 过量下载）、width/height（防 CLS）、alt。
 * priority 图片（首屏关键图）豁免 lazy 要求。
 *
 * R333-B：抽出纯函数导出（analyzeImageTag / checkFileContent / runImageCheck /
 * formatCheckReport）供单测使用；**CLI 行为与输出格式完全不变**
 * （逐文件逐标签、按文件内出现顺序打印 OK/FAIL，最后一行 checked=/failures=）。
 *
 * R343-C：**覆盖面从「硬编码 10 个文件」升级为「自动发现全仓 next/image 用点」**。
 *   - 新增 discoverImageFiles(root)：遍历 src/** 与 7zi-frontend/src/**（.tsx/.jsx），
 *     找出「真正 import 了 next/image」或「用了 <Image> 标签」的文件；
 *     扫描时跳过 node_modules/.next/dist/build/coverage/.git 等目录。
 *   - FILES 常量保留但**降级为「附加清单」**（与自动发现结果合并去重）；
 *     新增 `--files=a,b` 显式覆盖入口（只跑指定文件，不做自动发现）。
 *   - 规则侧修正了「误判」而不是「放宽」：动态表达式尺寸（width={w || 640}）、
 *     动态 loading/decoding（loading={priority ? 'eager' : 'lazy'}）、
 *     流体布局下 sizes="100vw" + className 含 w-full（sizes 与 width 不一致但合法）。
 *     **没有**删检查项、**没有**加隐式白名单、**没有**扩大 priority 豁免。
 *   - CLI 现有输出格式（逐文件逐标签 OK/FAIL + 末行 checked=/failures=）保持不变。
 *
 * R348-A：**附加清单 vs 自动发现的漂移检测**。
 *   问题根因：FILES（手工声明的 9 条）与 discoverImageFiles()（自动发现的 26 文件）
 *   两套口径并存且无一致性检测 —— 清单腐化（文件已删/已不用图）与
 *   覆盖面遗漏都只能靠人记得比对才看得见。
 *   处置：新增 detectFilesDrift(root) 与 CLI 末尾的漂移报告：
 *     - declaredMissing（附加清单里已不在自动发现结果中）→ **仅报告**，不判红；
 *     - discoveredUndeclared（自动发现但未登记）→ **仅信息**，不判红。
 *   退出码语义**不变**（仍只看 failures），保持既有门禁绿灯。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { detectListDrift, formatDriftLines } from './lib/guard-stale.mjs'

/** 附加清单（历史检查点文件）：与自动发现结果合并，不再是唯一覆盖面。 */
export const FILES = ['src/components/rating/ReviewItem.tsx','src/components/EnhancedFeedbackModal.tsx','src/components/dashboard/RecentActivity.tsx','src/components/ActivityLog.tsx','src/app/[locale]/portfolio/components/ProjectCard.tsx','src/app/[locale]/portfolio/[slug]/page.tsx','src/app/[locale]/tasks/page.tsx','src/components/TeamActivityTracker.tsx','src/components/collaboration/ConnectionStatus.tsx']

/** 自动发现的扫描根（相对仓库根）。 */
export const SCAN_ROOTS = ['src', '7zi-frontend/src']

/** 扫描时跳过的目录名。 */
const SKIP_DIRS = new Set(['node_modules', '.next', 'dist', 'build', 'coverage', '.git', 'out', '.turbo', '.cache'])

/** 真正的 next/image 导入语句（不匹配 vi.mock('next/image') 这类调用）。 */
const NEXT_IMAGE_IMPORT_RE = /(?:^|\n)\s*(?:import\s+[^;]*?\bfrom\s*['"]next\/image['"]|import\s*['"]next\/image['"]|const\s+\{[^}]*\}\s*=\s*require\(\s*['"]next\/image['"]\s*\)|require\(\s*['"]next\/image['"]\s*\))/m

/** 动态属性表达式里出现 lazy / async 的判定（loading={p ? 'eager' : 'lazy'}）。 */
const LAZY_EXPR_RE = /\bloading\s*=\s*\{[^}]*['"`]lazy['"`]/
const ASYNC_EXPR_RE = /\bdecoding\s*=\s*\{[^}]*['"`]async['"`]/

/** 流体布局判定：sizes 用 vw/% 表达，且 className 里出现响应式宽度工具类。 */
const FLUID_SIZES_RE = /\bsizes\s*=\s*["'{][^"'>]*\b\d*\.?\d*(vw|vh|%)\b/
const FLUID_CLASS_RE = /\bclassName\s*=\s*["'{][^"'`]*\b(?:w-full|w-screen|w-min|w-max|max-w-|w-\[|w-1\/|w-\d+\/\d+)/

/** unoptimized 图片：next/image 不走优化器、不生成 srcset 变体 → sizes 无实际意义。 */
const UNOPTIMIZED_RE = /\bunoptimized\b/

/**
 * 屏蔽「文档里的代码示例」：模板字符串（template literal）内部若出现 <Image
 * 或 next/image，说明那是给人看的示例代码（如设计规范页里的 ``<Image ... />``），
 * 不是真实 JSX 用点 —— 不应计入守卫。
 *
 * 实现：找到模板字符串区间，若其内容含 <Image / next/image，则把该区间的
 * 非换行字符替换为空格（保留长度与行号），其余内容不动。
 * @param {string} src
 * @returns {string}
 */
export function maskDocTemplates(src) {
  let out = src;
  let idx = 0;
  for (;;) {
    const start = out.indexOf('`', idx);
    if (start === -1) break;
    const end = out.indexOf('`', start + 1);
    if (end === -1) break;
    const region = out.slice(start, end + 1);
    if (/<Image\b|next\/image/.test(region)) {
      const masked = region.replace(/[^\n]/g, ' ');
      out = out.slice(0, start) + masked + out.slice(end + 1);
      idx = start + masked.length;
    } else {
      idx = end + 1;
    }
  }
  return out;
}

/**
 * 去掉注释（保留字符串字面量内容），避免注释里的 <Image> 被当成 JSX 用点。
 * @param {string} src
 * @returns {string}
 */
export function stripComments(src) {
  let out = ''
  let i = 0
  const n = src.length
  let quote = null
  while (i < n) {
    const ch = src[i]
    const next = src[i + 1]
    if (quote) {
      out += ch
      if (ch === '\\') { out += next ?? ''; i += 2; continue }
      if (ch === quote) quote = null
      i++
      continue
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; out += ch; i++; continue }
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') i++
      continue
    }
    if (ch === '/' && next === '*') {
      i += 2
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++
      i += 2
      continue
    }
    out += ch
    i++
  }
  return out
}

/**
 * 提取源码里真正�� <Image ...> JSX 标签（按出现顺序）。
 * 用扫描器代替正则，避免属性值里的箭头函数（=>）把标签截断。
 * @param {string} src
 * @returns {string[]}
 */
export function extractImageTags(src) {
  const tags = []
  const re = /<Image\b/g
  let m
  while ((m = re.exec(src)) !== null) {
    let i = m.index + m[0].length
    let depth = 0
    let quote = null
    while (i < src.length) {
      const ch = src[i]
      if (quote) {
        if (ch === '\\') { i += 2; continue }
        if (ch === quote) quote = null
        i++
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; i++; continue }
      if (ch === '{') { depth++; i++; continue }
      if (ch === '}') { depth--; i++; continue }
      if (depth === 0) {
        if (ch === '/' && src[i + 1] === '>') { tags.push(src.slice(m.index, i + 2)); i += 2; break }
        if (ch === '>') { tags.push(src.slice(m.index, i + 1)); i++; break }
      }
      i++
    }
    re.lastIndex = i
  }
  return tags
}

/**
 * 分析单个 <Image ...> 标签，返回问题列表（空数组 = 合规）。
 * @param {string} tag
 * @returns {string[]}
 */
export function analyzeImageTag(tag) {
  const issues = []
  if (!/\balt\s*=/.test(tag)) issues.push('missing alt')
  if (!/\bfill\b/.test(tag) && (!hasDimension(tag, 'width') || !hasDimension(tag, 'height'))) issues.push('missing width/height (CLS risk)')
  if (!hasPriority(tag)) {
    if (!/loading\s*=\s*["']lazy["']/.test(tag) && !LAZY_EXPR_RE.test(tag)) issues.push('missing loading="lazy" (below-fold/list image eager by default assertion)')
    if (!/decoding\s*=\s*["']async["']/.test(tag) && !ASYNC_EXPR_RE.test(tag)) issues.push('missing decoding="async"')
    // sizes 只对「走优化器」的图片有意义：unoptimized 不生成 srcset 变体。
    const w = tag.match(/\bwidth\s*=\s*\{?\s*(\d+)\s*\}?/)?.[1]
    if (w && !UNOPTIMIZED_RE.test(tag) && !hasAlignedSizes(tag, w)) {
      issues.push(`missing sizes="${w}px" (optimizer may serve oversized srcset variants)`)
    }
  }
  return issues
}

/**
 * 是否声明了 width / height。
 *
 * 判定口径：**属性存在即算已声明**。数字字面量（width={640}）、字符串（width="640"）
 * 与动态表达式（width={pixelSize} / width={w || 640}）都提供尺寸信息。
 * 静态守卫无法求值动态表达式，是否为「有效数字」由 TS 类型与运行时保证，
 * 不属于本守卫可判定的范围（历史口径要求字面量数字，会把合法的动态尺寸误报为缺陷）。
 * @param {string} tag
 * @param {'width'|'height'} name
 * @returns {boolean}
 */
export function hasDimension(tag, name) {
  return new RegExp(`\\b${name}\\s*=\\s*(\\{[^}]*\\}|["'][^"']*["'])`).test(tag);
}

/**
 * 是否带 priority（首屏关键图）：豁免 lazy / decoding / sizes 三项。
 * 支持布尔简写 priority 与 priority={expr} 两种写法。
 * @param {string} tag
 * @returns {boolean}
 */
export function hasPriority(tag) {
  if (/\bpriority\s*=/.test(tag)) return true
  return /\bpriority(?=\s|\/?>)/.test(tag)
}

/**
 * sizes 是否与 width 对齐（合法即含 "{width}px"）。
 * 流体布局例外：sizes 用 vw/% 表达且 className 含响应式宽度类 → sizes 与 width
 * 不一致但合法（此时 width/height 只用于占位比例）。
 * @param {string} tag
 * @param {string} width 数字宽
 * @returns {boolean}
 */
export function hasAlignedSizes(tag, width) {
  if (new RegExp(`\\bsizes\\s*=\\s*["'{][^"'>]*${width}px`).test(tag)) return true
  return FLUID_SIZES_RE.test(tag) && FLUID_CLASS_RE.test(tag)
}

/**
 * 检查单个文件内容里的所有 <Image> 标签（按出现顺序）。
 * @param {string} file 相对路径（仅用于报告）
 * @param {string} src 文件内容
 * @returns {{file:string, checked:number, entries:{tag:string, issues:string[]}[]}}
 */
export function checkFileContent(file, src) {
  const entries = []
  let checked = 0
  for (const tag of extractImageTags(maskDocTemplates(stripComments(src)))) {
    checked++
    entries.push({ tag, issues: analyzeImageTag(tag) })
  }
  return { file, checked, entries }
}

/**
 * 扫描给定文件列表，汇总检查结果（entries 保留文件顺序与文件内出现顺序）。
 * @param {string[]} files
 * @param {(f:string)=>string} [readFile]
 * @returns {{checked:number, fail:number, entries:{file:string, tag:string, issues:string[]}[]}}
 */
export function runImageCheck(files = FILES, readFile = (f) => fs.readFileSync(f, 'utf8')) {
  const entries = []
  let checked = 0
  for (const f of files) {
    const r = checkFileContent(f, readFile(f))
    checked += r.checked
    for (const e of r.entries) entries.push({ file: f, tag: e.tag, issues: e.issues })
  }
  return { checked, fail: entries.filter((e) => e.issues.length > 0).length, entries }
}

/**
 * 把检查结果渲染成报告行（与历史 CLI 输出逐字一致：OK 行 + FAIL 行）。
 * @param {{checked:number, fail:number, entries:{file:string, tag:string, issues:string[]}[]}} result
 * @returns {string[]}
 */
export function formatCheckReport(result) {
  const lines = []
  for (const e of result.entries) {
    if (e.issues.length) {
      lines.push(`FAIL ${e.file}: ${e.issues.join('; ')}\n  ${e.tag.replace(/\s+/g,' ').slice(0,200)}`)
    } else {
      lines.push(`OK   ${e.file}: <Image ${e.tag.replace(/\s+/g,' ').slice(0,120)}...>`)
    }
  }
  return lines
}

/**
 * 自动发现所有 next/image 用点文件（相对 root 的 posix 路径）。
 * 判定：文件里「真正 import 了 next/image」或「存在 <Image> 标签」。
 * 跳过 node_modules / .next / dist 等目录。
 * @param {string} root 仓库根
 * @param {string[]} [scanRoots] 相对 root 的扫描根
 * @returns {string[]}
 */
export function discoverImageFiles(root = process.cwd(), scanRoots = SCAN_ROOTS) {
  const found = new Set()
  for (const rel of scanRoots) {
    const abs = path.join(root, rel)
    walkImageFiles(abs, root, found)
  }
  return [...found].sort()
}

/**
 * 递归遍历目录，收集 next/image 用点文件。
 * @param {string} dir
 * @param {string} root
 * @param {Set<string>} found
 */
function walkImageFiles(dir, root, found) {
  let ents
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of ents) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue
      walkImageFiles(p, root, found)
      continue
    }
    if (!/\.(tsx|jsx)$/.test(e.name)) continue
    let src
    try {
      src = fs.readFileSync(p, 'utf8')
    } catch {
      continue
    }
    const cleaned = stripComments(src)
    const hasImport = NEXT_IMAGE_IMPORT_RE.test(src)
    const hasTag = /<Image\b/.test(cleaned)
    if (hasImport || hasTag) found.add(path.relative(root, p).split(path.sep).join('/'))
  }
}

/**
 * 解析 CLI 参数：--files=a,b 显式覆盖（只跑这些文件，不做自动发现）。
 * @param {string[]} argv
 * @returns {{explicit:string[]|null}}
 */
export function parseArgs(argv) {
  const explicit = []
  let hasExplicit = false
  for (const a of argv) {
    if (a.startsWith('--files=')) {
      hasExplicit = true
      for (const item of a.slice('--files='.length).split(',')) {
        const t = item.trim()
        if (t) explicit.push(t)
      }
    }
  }
  return { explicit: hasExplicit ? explicit : null }
}

/**
 * R348-A：附加清单（FILES）与自动发现结果之间的**漂移检测**。
 *
 * 问题根因：两套口径并存（手工声明的 FILES + 自动发现的 discoverImageFiles）
 * 且无任何一致性检测 —— 清单条目腐化（文件已删/已不用图）与
 * 覆盖面遗漏（自动发现但没登记）都只能靠人记得比对才看得见。
 *
 * 口径：
 *   - declaredMissing    : 附加清单里的条目在自动发现结果中已不存在
 *                           （可能是文件已删，或该文件已不再使用 next/image）
 *                           —— **腐化候选**，但默认仅报告、不影响退出码；
 *   - discoveredUndeclared: 自动发现但不在附加清单里的文件 —— **仅信息**，不判红
 *                           （自动发现本就是覆盖面主口径，附加清单本就是"附加"）。
 *
 * @param {string} root 仓库根
 * @param {{declared?:string[], discovered?:string[]}} [opts]
 * @returns {{declaredMissing:string[], discoveredUndeclared:string[]}}
 */
export function detectFilesDrift(root = process.cwd(), opts = {}) {
  const declared = opts.declared ?? FILES
  const discovered = opts.discovered ?? discoverImageFiles(root)
  return detectListDrift(declared, discovered)
}

function main() {
  const { explicit } = parseArgs(process.argv.slice(2))
  const root = process.cwd()
  let files
  let drift = null
  if (explicit) {
    files = explicit
  } else {
    const discovered = discoverImageFiles(root)
    files = [...new Set([...discovered, ...FILES])].sort()
    // R348-A：报告附加清单与自动发现结果的漂移（仅报告，不影响退出码）。
    drift = detectListDrift(FILES, discovered)
  }
  const result = runImageCheck(files)
  for (const line of formatCheckReport(result)) console.log(line)
  console.log(`\nchecked=${result.checked} failures=${result.fail}`)
  if (drift) {
    console.log('')
    for (const line of formatDriftLines(drift)) console.log(line)
    console.log(
      '注：漂移为**信息性报告**，不影响退出码（清除附加清单属破坏性操作，须人工裁定）。'
    )
  }
  process.exit(result.fail ? 1 : 0)
}

// R333-B：仅当本文件被直接执行时跑 CLI（此前是无条件执行，会在被 import 时
// 直接 process.exit 掐掉单测进程；CLI 用法与输出格式不变）。
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
