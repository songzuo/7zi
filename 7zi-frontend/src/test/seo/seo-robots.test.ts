/**
 * Robots.txt 测试套件
 * 测试 robots.txt 生成和配置
 *
 * 以子项目实现 `src/app/robots.ts` 当前行为为准（与根仓实现已漂移）：
 * - rules: 单条 userAgent '*', allow '/', disallow 14 项（见下）
 * - sitemap: `${baseUrl}/sitemap.xml`（未对尾斜杠做归一化）
 * - 无 host、无 crawlDelay、无 Googlebot 专属规则
 */

import { describe, it, expect, beforeAll } from 'vitest'
import { MetadataRoute } from 'next'

describe('SEO - Robots.txt 验证', () => {
  let robots: MetadataRoute.Robots

  beforeAll(async () => {
    const robotsModule = await import('@/app/robots')
    robots = robotsModule.default()
  })

  const EXPECTED_DISALLOW = [
    '/api/',
    '/api/v1/',
    '/api/v2/',
    '/admin/',
    '/dashboard/',
    '/settings/',
    '/_next/',
    '/_test-',
    '/_demo-',
    '/node_modules/',
    '/.git/',
    '/performance/',
    '/analytics/',
    '/health-dashboard/',
  ]

  describe('基本配置', () => {
    it('应包含 user-agent 规则', () => {
      expect(robots).toBeDefined()
      expect(robots.rules).toBeDefined()
      expect(Array.isArray(robots.rules)).toBe(true)
      // rules 类型为单条 | 数组 的联合，取长度前先收窄为数组（R262-D 复核修正：原写法 tsc 报 TS2339）
      expect((robots.rules as unknown[]).length).toBeGreaterThan(0)
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      expect(defaultRule.userAgent).toBe('*')
    })

    it('应允许所有搜索引擎爬取主要区域', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      expect(defaultRule.allow).toContain('/')
      expect(defaultRule.allow).toBe('/')
    })

    it('应禁止爬取 API 路由', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      expect(defaultRule.disallow).toContain('/api/')
      expect(defaultRule.disallow).toContain('/api/v1/')
      expect(defaultRule.disallow).toContain('/api/v2/')
    })

    it('应禁止爬取管理后台', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      expect(defaultRule.disallow).toContain('/admin/')
      expect(defaultRule.disallow).toContain('/dashboard/')
      expect(defaultRule.disallow).toContain('/settings/')
    })
  })

  describe('disallow 清单完整性', () => {
    it('disallow 应与实现逐项一致', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule.disallow).toEqual(EXPECTED_DISALLOW)
    })
  })

  describe('Sitemap 引用', () => {
    it('应包含 sitemap URL', () => {
      expect(robots).toBeDefined()
      expect(robots.sitemap).toBeDefined()
      expect(robots.sitemap!).toContain('sitemap.xml')
      expect(robots.sitemap!).toMatch(/^https?:\/\//)
    })

    it('sitemap URL 应使用正确的域名', () => {
      expect(robots).toBeDefined()
      // 子项目实现未做尾斜杠归一化，逐字与实现一致
      const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://7zi.com'
      expect(robots.sitemap).toBe(`${baseUrl}/sitemap.xml`)
    })
  })

  describe('自定义规则', () => {
    it('应支持特定搜索引擎的自定义规则（如有）', () => {
      expect(robots).toBeDefined()
      // 检查是否有 Googlebot 特定规则；当前实现仅一条 '*' 规则
      const googleBotRule = (robots.rules as any[]).find((rule: any) =>
        String(rule.userAgent).toLowerCase().includes('googlebot')
      )
      expect(googleBotRule).toBeUndefined()
      expect((robots.rules as any[]).length).toBe(1)
    })

    it('Crawl-delay 应合理配置（如有）', () => {
      expect(robots).toBeDefined()
      // 当前实现不设置 crawlDelay，应明确为 undefined 而非静默跳过
      expect((robots as any).crawlDelay).toBeUndefined()
    })
  })

  describe('安全性检查', () => {
    it('不应允许敏感目录', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      const sensitivePaths = ['/api/', '/admin/', '/.git/', '/node_modules/']
      sensitivePaths.forEach(path => {
        expect(defaultRule.allow).not.toContain(path)
      })
      expect(defaultRule.allow).toBe('/')
    })

    it('应禁止爬取隐藏文件和目录', () => {
      expect(robots).toBeDefined()
      const defaultRule = (robots.rules as any[]).find((rule: any) => rule.userAgent === '*')
      expect(defaultRule).toBeDefined()
      expect(defaultRule.disallow).toContain('/.git/')
      expect(defaultRule.disallow).toContain('/node_modules/')
      expect(defaultRule.disallow).toContain('/_next/')
    })
  })
})
