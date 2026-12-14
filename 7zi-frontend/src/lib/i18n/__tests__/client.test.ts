/**
 * 客户端 i18n 测试
 */

import { describe, it, expect, vi, afterAll } from 'vitest'

// Mock modules before importing client
const mockInit = vi.fn().mockResolvedValue(undefined)
const mockUse = vi.fn().mockReturnThis()
const mockChangeLanguage = vi.fn().mockResolvedValue(undefined)
const mockOn = vi.fn()
const mockAddResourceBundle = vi.fn()

vi.mock('i18next', () => ({
  default: {
    use: mockUse,
    init: mockInit,
    isInitialized: true,
    language: 'zh',
    changeLanguage: mockChangeLanguage,
    on: mockOn,
    addResourceBundle: mockAddResourceBundle,
  },
}))

const mockInitReactI18next = vi.fn()
vi.mock('react-i18next', () => ({
  initReactI18next: mockInitReactI18next,
}))

vi.mock('i18next-browser-languagedetector', () => ({
  default: vi.fn(),
}))

// Import after mocks are set up
let i18n: any

describe('Client i18n', () => {
  afterAll(() => {
    vi.resetModules()
  })

  it('should call initReactI18next.use() during initialization', async () => {
    // 为什么把 import 放在用例体内：
    // vitest v5 默认 `clearMocks: true`，会在每个用例开始前清空 mock 的调用历史。
    // 如果在 beforeAll 里动态 import '../client'（模块初始化时才调用 i18n.use(...)），
    // 那次调用会被下一个用例开始时的 clear 抹掉，断言必然失败。
    // 放进用例体内 import，可保证「import → 断言」之间没有 clear 插入。
    const module = await import('../client')
    i18n = module.default

    expect(mockUse).toHaveBeenCalledWith(mockInitReactI18next)
  })

  it('should export i18n instance', async () => {
    // 同上：模块导入放在用例体内，避免被 vitest 的 clearMocks 清掉调用历史
    const module = await import('../client')
    i18n = module.default

    expect(i18n).toBeDefined()
    expect(typeof i18n.changeLanguage).toBe('function')
  })
})
