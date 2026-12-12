/**
 * PWA Manifest 生成器
 * Next.js 15+ Metadata API
 */

import { MetadataRoute } from 'next'

export default function manifest(): MetadataRoute.Manifest {
  const _baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://7zi.com'

  return {
    name: '7zi Frontend',
    short_name: '7zi',
    description: 'Next.js 最佳实践演示项目',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    // 与 public/manifest.json、src/app/layout.tsx viewport theme-color 一致
    theme_color: '#06b6d4',
    orientation: 'portrait-primary',
    scope: '/',
    // R188-A: 原 src 指向不存在的 /icons/icon-192x192.png 等（无 icons/ 目录，线上 404），
    // 且 purpose 缺 'any'。真实文件在 public/ 根部，maskable_icon 单列。
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/maskable-icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
    categories: ['developer', 'productivity'],
  }
}
