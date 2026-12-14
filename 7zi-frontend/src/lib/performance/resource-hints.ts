/**
 * Resource Hints & Lazy Image Loading
 * 资源提示与图片懒加载
 *
 * 对应关系：本文件是**子项目内**的最小本地实现，等价于根仓
 * `/src/lib/performance-optimization.ts` 中的三个公开函数：
 *
 * | 本文件导出              | 根仓 `src/lib/performance-optimization.ts` 对应 |
 * | ----------------------- | ------------------------------------------- |
 * | `preloadCriticalResources` | `preloadCriticalResources`                |
 * | `preconnectToDomains`      | `preconnectToDomains`                     |
 * | `initLazyImages`            | `lazyLoadImages`（本文件按调用语义命名为 init*） |
 *
 * 背景：`src/lib/performance/optimizer.ts` 原先以
 * `../../src/lib/performance-optimization` 跨仓引用根仓文件，属于路径穿仓错误
 * （子项目 `7zi-frontend/` 内不存在该路径），故把等价实现下沉到子项目内。
 *
 * 行为保持与根仓一致：
 * - 预加载：注入 `<link rel="preload">`，同 href 已存在则跳过（避免重复 DOM 分配）
 * - 预连接：注入 `<link rel="dns-prefetch">` + `<link rel="preconnect">`
 * - 懒加载：用 IntersectionObserver 观察 `img[data-src]`，进入视口时才设置 `src`
 */

/** 需要预加载的关键资源集合 */
export interface CriticalResources {
  images?: string[]
  fonts?: string[]
  stylesheets?: string[]
  scripts?: string[]
}

/**
 * 预加载关键资源以优化 LCP
 *
 * 传入的 URL 会被转换为 `<link rel="preload">` 注入到 document.head。
 * 同一 href 重复调用时直接跳过。
 */
export function preloadCriticalResources(resources: CriticalResources): void {
  if (typeof document === 'undefined') return

  const preloadLink = (href: string, as: string, type?: string) => {
    // 先判重再建节点：已预加载的资源直接跳过，避免无谓的 DOM 分配。
    // href 中的引号/反斜杠需转义，否则会破坏选择器语法。
    const escapedHref = href.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    const existing = document.querySelector(`link[href="${escapedHref}"][rel="preload"]`)
    if (existing) return

    const link = document.createElement('link')
    link.rel = 'preload'
    link.href = href
    link.as = as
    if (type) link.type = type

    document.head.appendChild(link)
  }

  resources.images?.forEach(src => preloadLink(src, 'image'))
  resources.fonts?.forEach(href => preloadLink(href, 'font', 'font/woff2'))
  resources.stylesheets?.forEach(href => preloadLink(href, 'style'))
  resources.scripts?.forEach(src => preloadLink(src, 'script'))
}

/**
 * 预连接到第三方域名，减少首次请求的 DNS + TLS 握手开销
 */
export function preconnectToDomains(domains: string[]): void {
  if (typeof document === 'undefined') return

  domains.forEach(domain => {
    // DNS 预解析
    const dnsLink = document.createElement('link')
    dnsLink.rel = 'dns-prefetch'
    dnsLink.href = domain
    document.head.appendChild(dnsLink)

    // 预连接
    const connectLink = document.createElement('link')
    connectLink.rel = 'preconnect'
    connectLink.href = domain
    connectLink.crossOrigin = 'anonymous'
    document.head.appendChild(connectLink)
  })
}

/**
 * 初始化图片懒加载
 *
 * 使用 IntersectionObserver API：图片进入视口时才把 `data-src` 赋给 `src`，
 * 并移除 `lazy` class。要求图片元素带有 `data-src` 属性。
 * 不支持 IntersectionObserver 的环境（如部分测试环境）下安全降级为不处理。
 */
export function initLazyImages(): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  if (!('IntersectionObserver' in window)) return

  const imageObserver = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        const img = entry.target as HTMLImageElement
        const src = img.dataset.src

        if (src) {
          img.src = src
          img.classList.remove('lazy')
          observer.unobserve(img)
        }
      }
    })
  })

  document.querySelectorAll('img[data-src]').forEach(img => {
    imageObserver.observe(img)
  })
}
