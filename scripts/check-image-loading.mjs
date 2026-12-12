#!/usr/bin/env node
/**
 * R189-A 轻量直测：列表/预览中 map 渲染的 next/image 必须显式声明
 * loading="lazy"、decoding="async"、sizes（与 width 对齐，防止优化器按
 * 默认 100vw srcset 过量下载）、width/height（防 CLS）、alt。
 * 覆盖文件为真实缺陷点 ReviewItem / EnhancedFeedbackModal 的图片标签；
 * priority 图片（首屏关键图）豁免 lazy 要求。
 */
import fs from 'node:fs'
const FILES = ['src/components/rating/ReviewItem.tsx','src/components/EnhancedFeedbackModal.tsx','src/components/dashboard/RecentActivity.tsx','src/components/ActivityLog.tsx','src/app/[locale]/portfolio/components/ProjectCard.tsx','src/app/[locale]/portfolio/[slug]/page.tsx','src/app/[locale]/tasks/page.tsx','src/components/TeamActivityTracker.tsx','src/components/collaboration/ConnectionStatus.tsx']
let fail = 0, checked = 0
for (const f of FILES) {
  const src = fs.readFileSync(f, 'utf8')
  for (const m of src.matchAll(/<Image\b[^>]*?(?:\/>|>)/gs)) {
    const tag = m[0]; checked++
    const issues = []
    if (!/\balt\s*=/.test(tag)) issues.push('missing alt')
    if (!/\bfill\b/.test(tag) && (!/\bwidth\s*=\s*\{?\d/.test(tag) || !/\bheight\s*=\s*\{?\d/.test(tag))) issues.push('missing width/height (CLS risk)')
    if (!tag.includes('priority')) {
      if (!/loading\s*=\s*"lazy"/.test(tag)) issues.push('missing loading="lazy" (below-fold/list image eager by default assertion)')
      if (!/decoding\s*=\s*"async"/.test(tag)) issues.push('missing decoding="async"')
      const w = tag.match(/\bwidth\s*=\s*\{?(\d+)\}?/)?.[1]
      if (w && !new RegExp(`sizes\\s*=\\s*"(?:[^"]*${w}px[^"]*)"`).test(tag)) issues.push(`missing sizes="${w}px" (optimizer may serve oversized srcset variants)`)
    }
    if (issues.length) { fail++; console.log(`FAIL ${f}: ${issues.join('; ')}\n  ${tag.replace(/\s+/g,' ').slice(0,200)}`) }
    else console.log(`OK   ${f}: <Image ${tag.replace(/\s+/g,' ').slice(0,120)}...>`)
  }
}
console.log(`\nchecked=${checked} failures=${fail}`)
process.exit(fail ? 1 : 0)
