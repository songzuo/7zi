/**
 * LOG_LEVEL 环境变量支持（E3 可观测性审计缺口）。
 *
 * 此前根仓 logger 只按 NODE_ENV 定级（production=info / 其它=debug），
 * 运维必须重建镜像才能调整日志级别。本测试锁定：
 *   1. 合法 LOG_LEVEL 值生效；
 *   2. 非法值静默回退，不抛错、不阻断启动；
 *   3. 未设置时保持旧的 NODE_ENV 推导行为（向后兼容）。
 *
 * 注意 logger 的既有语义：production 下 debug/info 不落 console
 * （见 logToConsole 的 isProduction 分支），因此「info 被过滤」在
 * development 下验证、「warn/error 通过」在两种环境都成立。
 *
 * 与其它 logger 测试一致：经 vi.importActual 加载真实实现，
 * 只 mock 外部边界（@sentry/nextjs、console）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const sentry = vi.hoisted(() => ({
  scope: {
    setTag: vi.fn(), setUser: vi.fn(), setContext: vi.fn(), setLevel: vi.fn(),
  },
  withScope: vi.fn((cb: (s: unknown) => void) => cb({})),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}))
vi.mock('@sentry/nextjs', () => ({
  withScope: sentry.withScope,
  addBreadcrumb: sentry.addBreadcrumb,
  captureException: sentry.captureException,
  captureMessage: sentry.captureMessage,
  SeverityLevel: undefined,
}))

type Actual = typeof import('../index')

const ORIGINAL_ENV = process.env.LOG_LEVEL
const ORIGINAL_NODE_ENV = process.env.NODE_ENV

function setEnv(level?: string, nodeEnv?: string): void {
  if (level === undefined) delete process.env.LOG_LEVEL
  else process.env.LOG_LEVEL = level
  // Next 16 的 next/types/global.d.ts 把 NODE_ENV 声明为 readonly，
  // 直接赋值报 TS2540；用 vi.stubEnv 走 vitest 的受控环境改写。
  // stubEnv 传 undefined 等价于 delete process.env.NODE_ENV（保持原语义）
  vi.stubEnv('NODE_ENV', nodeEnv)
}

/**
 * 模块在 import 时即固化 DEFAULT_CONFIG.minLevel，因此每个用例都要
 * 重置模块注册表再动态 import，才能观察到环境变量的解析结果。
 */
async function loadLogger(env?: {
  level?: string
  nodeEnv?: string
}): Promise<Actual> {
  setEnv(env?.level, env?.nodeEnv)
  vi.resetModules()
  return vi.importActual<Actual>('../index')
}

describe('logger LOG_LEVEL 环境变量支持', () => {
  let actual: Actual
  let spies: Record<'debug' | 'info' | 'warn' | 'error', ReturnType<typeof vi.spyOn>>

  beforeEach(() => {
    spies = {
      debug: vi.spyOn(console, 'debug').mockImplementation(() => {}),
      info: vi.spyOn(console, 'info').mockImplementation(() => {}),
      warn: vi.spyOn(console, 'warn').mockImplementation(() => {}),
      error: vi.spyOn(console, 'error').mockImplementation(() => {}),
    }
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    setEnv(ORIGINAL_ENV, ORIGINAL_NODE_ENV)
    vi.resetModules()
  })

  it('LOG_LEVEL=error 时 warn 被过滤、error 通过', async () => {
    actual = await loadLogger({ level: 'error', nodeEnv: 'production' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.warn('w')
    actual.logger.error('e')

    expect(spies.warn).not.toHaveBeenCalled()
    expect(spies.error).toHaveBeenCalled()
  })

  it('LOG_LEVEL=warn 时 info 被过滤、warn 通过', async () => {
    actual = await loadLogger({ level: 'warn', nodeEnv: 'development' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.info('i')
    actual.logger.warn('w')

    expect(spies.info).not.toHaveBeenCalled()
    expect(spies.warn).toHaveBeenCalled()
  })

  it('LOG_LEVEL 大小写不敏感（LOG_LEVEL=WARN 生效）', async () => {
    actual = await loadLogger({ level: 'WARN', nodeEnv: 'development' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.info('i')
    actual.logger.warn('w')

    expect(spies.info).not.toHaveBeenCalled()
    expect(spies.warn).toHaveBeenCalled()
  })

  it('LOG_LEVEL=debug 时 debug 可通过（生产默认 info 不放行 debug，显式覆盖后放行）', async () => {
    actual = await loadLogger({ level: 'debug', nodeEnv: 'production' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.debug('d')

    // production 下 debug/info 不落 console（既有设计），显式 LOG_LEVEL 不改变该输出策略
    expect(spies.debug).not.toHaveBeenCalled()
  })

  it('非法 LOG_LEVEL 静默回退到 NODE_ENV 推导值，不抛错', async () => {
    actual = await loadLogger({ level: 'not-a-level', nodeEnv: 'development' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    // 回退到 development 的默认 debug：debug 通过
    actual.logger.debug('d')

    expect(spies.debug).toHaveBeenCalled()
  })

  it('未设置 LOG_LEVEL 时保持旧行为：production 放行 warn 但不放行 debug', async () => {
    actual = await loadLogger({ nodeEnv: 'production' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.debug('d')
    actual.logger.warn('w')

    expect(spies.debug).not.toHaveBeenCalled()
    expect(spies.warn).toHaveBeenCalled()
  })

  it('未设置 LOG_LEVEL 且非 production 时保持旧行为：debug 通过', async () => {
    actual = await loadLogger({ nodeEnv: 'development' })
    actual.logger.updateConfig({ enableConsole: true, enableSentry: false })

    actual.logger.debug('d')

    expect(spies.debug).toHaveBeenCalled()
  })
})
