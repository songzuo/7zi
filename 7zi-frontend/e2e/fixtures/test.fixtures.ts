import { test as base, expect } from '@playwright/test'
import { User, PageObjectModel } from './types'

/**
 * Extended test fixture with custom helpers
 */
type TestFixtures = {
  authenticatedPage: PageObjectModel
  user: User
  mockAPI: (endpoint: string, response: Record<string, unknown>) => Promise<void>
}

export const test = base.extend<TestFixtures>({
  // 预先写入 Cookie 同意（仅必要），避免模态横幅拦截登录表单交互
  // （Playwright 每次自动提交 fixture 前先于 goto 执行页面脚本）
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      try {
        localStorage.setItem(
          'cookie-consent-preference',
          JSON.stringify({ necessary: true, analytics: false, marketing: false })
        )
      } catch {
        // 写入失败不阻断用例（如浏览器禁用本地存储），继续后续流程
      }
    })
    await use(page)
  },

  // Create authenticated page
  authenticatedPage: async ({ page }, use) => {
    // Perform login
    await page.goto('/zh/login')
    await page.getByLabel(/用户名|邮箱/).fill('test@example.com')
    await page.getByLabel('密码', { exact: true }).fill('Test123456!')
    await page.getByRole('button', { name: /登录|Login/ }).click()
    await expect(page).toHaveURL(/dashboard|home/)
    await use(page)
  },

  // Mock user data
  user: async (_fixtures, use) => {
    const user: User = {
      id: 'test-user-1',
      username: 'testuser',
      email: 'test@example.com',
      password: 'Test123456!',
      role: 'user',
    }
    await use(user)
  },

  // API mock helper
  mockAPI: async ({ page }, use) => {
    const mockAPI = async (endpoint: string, response: Record<string, unknown>) => {
      await page.route(endpoint, async route => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(response),
        })
      })
    }
    await use(mockAPI)
  },
})

export { expect }
