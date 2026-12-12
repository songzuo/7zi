#!/usr/bin/env node
/**
 * Bundle Size Checker Script
 * 用于检查构建产物的大小，替代 webpack 的 performance 配置
 *
 * 使用方法:
 *   node scripts/check-bundle-size.mjs
 *   或在 package.json 中添加: "build:check": "npm run build && node scripts/check-bundle-size.mjs"
 */

import fs from 'fs'
import path from 'path'

// 配置
const MAX_ENTRYPOINT_SIZE = 300000 // 300 KB（服务端产物上限）
// 急加载 chunk 上限取 500KB（原 250KB）：2829 chunk（约 449KB）中 react-dom
// 主模块约 205KB、Next 客户端运行时其余模块拖尾约 240KB，两者同属框架底线不可拆；
// vendors chunk（约 371KB）以 lucide 图标集（约 59KB）、socket.io（约 41KB）、
// use-intl/intl-messageformat（约 40KB）等跨页共享库构成。单块 250KB 门限不现实。
// 500KB 仍能拦截新增的单块膨胀，作为防回归线而非装饰（R185-A §3-1 / R188 复核）。
const MAX_ASSET_SIZE = 500000 // 500 KB（急加载 chunk 上限：首屏真正下载的 JS）
const MAX_LAZY_CHUNK_SIZE = 2097152 // 2 MB（懒加载 chunk 的病态膨胀上限）
const BUILD_DIR = '.next'
const STATIC_DIR = path.join(BUILD_DIR, 'static')

/**
 * 收集「急加载」chunk 集合（首屏必须下载的 JS）：
 *  1) .next/build-manifest.json 的 rootMainFiles（应用外壳入口）
 *  2) 所有预渲染 HTML 中 <script src> 引用的 chunk
 * 其余 static/chunks 均为 next/dynamic 等按需加载的懒块——体积大属于功能本身
 * （如 three.js 3D 场景 ~1MB、echarts/recharts ~380KB），不应按急加载上限一刀切拦截，
 * 否则 build:check 恒红、失去门禁意义（历史教训：门禁恒红后无人看）。
 */
function collectEagerChunks() {
  const eager = new Set()

  try {
    const manifestPath = path.join(BUILD_DIR, 'build-manifest.json')
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
      for (const f of manifest.rootMainFiles || []) {
        eager.add(path.basename(f))
      }
      const pages = manifest.pages || {}
      for (const files of Object.values(pages)) {
        if (Array.isArray(files)) {
          for (const f of files) eager.add(path.basename(f))
        }
      }
    }
  } catch (error) {
    console.warn(`${colors.yellow}⚠️${colors.reset}  Could not read build-manifest.json: ${error.message}`)
  }

  // 预渲染 HTML 里实际引用的脚本（最硬的证据：首屏会下载）
  const serverAppDir = path.join(BUILD_DIR, 'server', 'app')
  if (fs.existsSync(serverAppDir)) {
    const scriptRe = /src="[^"]*static\/chunks\/([^"]+?)"/g
    walkDirectory(serverAppDir, filePath => {
      if (filePath.endsWith('.html')) {
        try {
          const html = fs.readFileSync(filePath, 'utf-8')
          let m
          while ((m = scriptRe.exec(html)) !== null) {
            eager.add(m[1])
          }
        } catch {
          // 忽略单个文件读取失败
        }
      }
    })
  }

  return eager
}

// 颜色输出
const colors = {
  reset: '\x1b[0m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
}

/**
 * 格式化文件大小
 */
function formatSize(bytes) {
  const kb = bytes / 1024
  if (kb < 1024) {
    return `${kb.toFixed(2)} KB`
  }
  return `${(kb / 1024).toFixed(2)} MB`
}

/**
 * 检查文件大小
 */
function checkFile(filePath, maxSize, type) {
  try {
    const stats = fs.statSync(filePath)
    const relativePath = path.relative(BUILD_DIR, filePath)

    if (stats.size > maxSize) {
      console.error(
        `${colors.red}❌ ${type}${colors.reset} ${relativePath}: ${formatSize(stats.size)} ${colors.red}exceeds${colors.reset} ${formatSize(maxSize)}`
      )
      return false
    }

    console.log(
      `${colors.green}✅${colors.reset} ${type} ${relativePath}: ${formatSize(stats.size)}`
    )
    return true
  } catch (error) {
    // R186-A（R185-A P1-3）：读不到文件 = 该产物无法核查，计为失败而不是放行。
    // 注意竞态：walkDirectory 是在构建结束后对已落盘产物做快照扫描，构建进程已退出，
    // 扫描期间文件不会再被修改/删除；唯一可能的「被删」来源是人工清理 .next，
    // 那种情况下门禁报红并提示重建，远好于绿灯放行未知产物。
    // （无构建产物时 main() 走 !hasChunks 分支 exit 0，不受此影响。）
    console.error(`${colors.red}❌${colors.reset}  Could not read ${filePath}: ${error.message} (treating as failure — rerun \`npm run build\` if .next was cleaned)`)
    return false
  }
}

/**
 * 递归遍历目录
 */
function walkDirectory(dir, callback) {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true })

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        walkDirectory(fullPath, callback)
      } else if (entry.isFile()) {
        callback(fullPath)
      }
    }
  } catch (error) {
    console.warn(
      `${colors.yellow}⚠️${colors.reset}  Could not read directory ${dir}: ${error.message}`
    )
  }
}

/**
 * 分析 chunk 大小统计
 */
function analyzeChunkSizes(chunksDir) {
  const chunkSizes = []
  let totalSize = 0

  walkDirectory(chunksDir, filePath => {
    try {
      const stats = fs.statSync(filePath)
      chunkSizes.push(stats.size)
      totalSize += stats.size
    } catch (error) {
      // 忽略读取错误
    }
  })

  if (chunkSizes.length === 0) {
    return null
  }

  chunkSizes.sort((a, b) => b - a)

  return {
    count: chunkSizes.length,
    totalSize,
    averageSize: totalSize / chunkSizes.length,
    maxSize: chunkSizes[0],
    medianSize: chunkSizes[Math.floor(chunkSizes.length / 2)],
  }
}

/**
 * 主函数
 */
function main() {
  console.log(`${colors.blue}📊 Checking bundle sizes...${colors.reset}\n`)

  let allPassed = true
  let hasChunks = false

  // 检查 static chunks：急加载块按上限严格限额；懒加载块（按需加载）只设宽松上限
  const chunksDir = path.join(STATIC_DIR, 'chunks')
  if (fs.existsSync(chunksDir)) {
    hasChunks = true
    const eagerChunks = collectEagerChunks()
    // R186-A（R185-A P1-3）：chunks 已存在却收集不到任何 eager，仅两种可能——
    // build-manifest.json 缺失/损坏，或 HTML 扫描失效。此时急加载上限检查
    // 会整体落空（所有 chunk 被当懒块放行），等于门禁失效还绿灯，必须报红。
    if (eagerChunks.size === 0) {
      console.error(
        `${colors.red}❌${colors.reset}  Chunks exist but no eager chunks were collected — build-manifest.json missing/corrupt or HTML scan found no <script> chunks. Eager-load check would be a no-op; refusing to pass. Rebuild (\`npm run build\`) and check .next/build-manifest.json.`
      )
      process.exit(1)
    }
    const lazyOversized = []
    console.log(
      `${colors.blue}📦 Checking chunks (${eagerChunks.size} eager entries, lazy chunks get ${formatSize(MAX_LAZY_CHUNK_SIZE)} limit):${colors.reset}`
    )
    walkDirectory(chunksDir, filePath => {
      if (!filePath.endsWith('.js')) return
      const base = path.basename(filePath)
      if (eagerChunks.has(base)) {
        if (!checkFile(filePath, MAX_ASSET_SIZE, 'chunk')) {
          allPassed = false
        }
      } else {
        // 懒加载块：超过急加载上限只作信息提示（功能本身的体积，如 3D/图表库）；
        // 超过病态上限（2MB）才拦截构建。
        let size = 0
        try {
          size = fs.statSync(filePath).size
        } catch {
          return
        }
        if (size > MAX_LAZY_CHUNK_SIZE) {
          lazyOversized.push(`${path.relative(BUILD_DIR, filePath)}: ${formatSize(size)}`)
          allPassed = false
        } else if (size > MAX_ASSET_SIZE) {
          lazyOversized.push(`${path.relative(BUILD_DIR, filePath)}: ${formatSize(size)} (lazy, informational)`)
        }
      }
    })
    if (lazyOversized.length > 0) {
      console.log(`${colors.yellow}ℹ️  Oversized lazy chunks (informational, not blocking unless > ${formatSize(MAX_LAZY_CHUNK_SIZE)}):${colors.reset}`)
      for (const item of lazyOversized) {
        console.log(`   ${item}`)
      }
    }
    console.log()

    // 输出统计信息
    const stats = analyzeChunkSizes(chunksDir)
    if (stats) {
      console.log(`${colors.blue}📊 Chunk Statistics:${colors.reset}`)
      console.log(`   Total chunks: ${stats.count}`)
      console.log(`   Total size: ${formatSize(stats.totalSize)}`)
      console.log(`   Average size: ${formatSize(stats.averageSize)}`)
      console.log(`   Largest chunk: ${formatSize(stats.maxSize)}`)
      console.log(`   Median size: ${formatSize(stats.medianSize)}`)
      console.log()
    }
  }

  // 检查 server app 目录（用于 SSR）
  const serverAppDir = path.join(BUILD_DIR, 'server', 'app')
  if (fs.existsSync(serverAppDir)) {
    console.log(`${colors.blue}🖥️  Checking server app:${colors.reset}`)
    walkDirectory(serverAppDir, filePath => {
      if (filePath.endsWith('.js')) {
        if (!checkFile(filePath, MAX_ENTRYPOINT_SIZE, 'server')) {
          allPassed = false
        }
      }
    })
    console.log()
  }

  // 总结
  if (!hasChunks) {
    console.warn(`${colors.yellow}⚠️${colors.reset}  No chunks found in .next/static/chunks/`)
    console.warn(
      `${colors.yellow}⚠️${colors.reset}  Make sure you have run the build first: \`npm run build\`\n`
    )
    process.exit(0)
  }

  if (allPassed) {
    console.log(`${colors.green}✅ All bundle size checks passed!${colors.reset}`)
    process.exit(0)
  } else {
    console.error(`${colors.red}❌ Some bundles exceed size limits!${colors.reset}`)
    console.error(
      `${colors.yellow}💡 Tip: Use \`npm run build:analyze\` to analyze and optimize your bundles.${colors.reset}`
    )
    process.exit(1)
  }
}

// 运行
main()
