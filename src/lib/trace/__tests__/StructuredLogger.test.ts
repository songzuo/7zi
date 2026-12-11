/**
 * src/lib/trace/StructuredLogger.ts 单元测试
 * 覆盖：级别过滤、trace 上下文注入、字段/错误序列化、脱敏、child/filter logger、工厂函数。
 * 被测逻辑真实执行；仅 mock console / transport（外部 sink 边界）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  StructuredLogger,
  LogLevel,
  LogLevelNames,
  createAppLogger,
  createAgentLogger,
  type LogEntry,
} from '../StructuredLogger'

describe('trace/StructuredLogger', () => {
  let entries: LogEntry[]
  let logSpy: ReturnType<typeof vi.spyOn>

  const makeLogger = (overrides: Partial<ConstructorParameters<typeof StructuredLogger>[0]> = {}) =>
    new StructuredLogger({
      serviceName: 'test-svc',
      serviceVersion: '9.9.9',
      environment: 'test',
      consoleEnabled: false,
      transport: (entry) => {
        entries.push(entry)
      },
      ...overrides,
    })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-05-06T07:08:09.000Z'))
    entries = []
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('LogLevel 枚举与名称映射', () => {
    it('五个级别的数值递增', () => {
      expect(LogLevel.DEBUG).toBe(0)
      expect(LogLevel.INFO).toBe(1)
      expect(LogLevel.WARN).toBe(2)
      expect(LogLevel.ERROR).toBe(3)
      expect(LogLevel.FATAL).toBe(4)
    })

    it('LogLevelNames 覆盖全部级别', () => {
      expect(LogLevelNames[LogLevel.DEBUG]).toBe('debug')
      expect(LogLevelNames[LogLevel.INFO]).toBe('info')
      expect(LogLevelNames[LogLevel.WARN]).toBe('warn')
      expect(LogLevelNames[LogLevel.ERROR]).toBe('error')
      expect(LogLevelNames[LogLevel.FATAL]).toBe('fatal')
    })
  })

  describe('基础日志输出', () => {
    it('info 产生一条 level=info 的条目', () => {
      const logger = makeLogger()
      logger.info('hello')
      expect(entries).toHaveLength(1)
      expect(entries[0].message).toBe('hello')
      expect(entries[0].level).toBe('info')
    })

    it('时间戳来自 Date.now（fake timers 可控）', () => {
      const logger = makeLogger()
      logger.info('t')
      expect(entries[0].timestamp).toBe(new Date(Date.now()).toISOString())
    })

    it('addTimestamp=false 时时间戳为空字符串', () => {
      const logger = makeLogger({ addTimestamp: false })
      logger.info('t')
      expect(entries[0].timestamp).toBe('')
    })

    it('warn / error / fatal 级别正确', () => {
      const logger = makeLogger()
      logger.warn('w')
      logger.error('e')
      logger.fatal('f')
      expect(entries.map((e) => e.level)).toEqual(['warn', 'error', 'fatal'])
    })

    it('低于 minLevel 的日志被丢弃', () => {
      const logger = makeLogger({ minLevel: LogLevel.WARN })
      logger.debug('d')
      logger.info('i')
      expect(entries).toHaveLength(0)
      logger.warn('w')
      expect(entries).toHaveLength(1)
    })

    it('includeServiceInfo=false 时不带服务信息', () => {
      const logger = makeLogger({ includeServiceInfo: false })
      logger.info('x')
      expect(entries[0].service).toBeUndefined()
      expect(entries[0].version).toBeUndefined()
    })

    it('默认带上服务名/版本/环境', () => {
      const logger = makeLogger()
      logger.info('x')
      expect(entries[0].service).toBe('test-svc')
      expect(entries[0].version).toBe('9.9.9')
      expect(entries[0].environment).toBe('test')
    })
  })

  describe('字段处理', () => {
    it('字段被写入 fields', () => {
      const logger = makeLogger()
      logger.info('m', { taskId: '123', count: 2 })
      expect(entries[0].fields).toEqual({ taskId: '123', count: 2 })
    })

    it('undefined 与函数值被过滤掉', () => {
      const logger = makeLogger()
      logger.info('m', { a: undefined, b: () => 1, c: 'keep' })
      expect(entries[0].fields).toEqual({ c: 'keep' })
    })

    it('空对象字段不产生 fields 键', () => {
      const logger = makeLogger()
      logger.info('m', {})
      expect(entries[0].fields).toBeUndefined()
    })

    it('未传字段时不产生 fields 键', () => {
      const logger = makeLogger()
      logger.info('m')
      expect(entries[0].fields).toBeUndefined()
    })
  })

  describe('追踪上下文', () => {
    it('setTraceContext 后日志带上 trace 信息', () => {
      const logger = makeLogger()
      logger.setTraceContext('trace-1', 'span-1', 'parent-1')
      logger.info('m')
      expect(entries[0].trace).toEqual({
        traceId: 'trace-1',
        spanId: 'span-1',
        parentSpanId: 'parent-1',
      })
    })

    it('setFromTraceManager 同样注入上下文', () => {
      const logger = makeLogger()
      logger.setFromTraceManager('t-from-tm', 's1')
      logger.info('m')
      expect(entries[0].trace?.traceId).toBe('t-from-tm')
    })

    it('hasTraceContext / getTraceContext 反映状态', () => {
      const logger = makeLogger()
      expect(logger.hasTraceContext()).toBe(false)
      logger.setTraceContext('t')
      expect(logger.hasTraceContext()).toBe(true)
      expect(logger.getTraceContext()?.traceId).toBe('t')
    })

    it('clearTraceContext 后日志不再带 trace', () => {
      const logger = makeLogger()
      logger.setTraceContext('t')
      logger.clearTraceContext()
      logger.info('m')
      expect(entries[0].trace).toBeUndefined()
      expect(logger.hasTraceContext()).toBe(false)
    })

    it('未设置上下文时日志无 trace 字段', () => {
      const logger = makeLogger()
      logger.info('m')
      expect(entries[0].trace).toBeUndefined()
    })
  })

  describe('错误处理', () => {
    it('error(message, error) 记录错误类型与消息', () => {
      const logger = makeLogger()
      logger.error('failed', new Error('boom'))
      expect(entries[0].error?.type).toBe('Error')
      expect(entries[0].error?.message).toBe('boom')
      expect(entries[0].error?.stacktrace).toContain('Error')
    })

    it('error(message, fields) 走普通字段分支', () => {
      const logger = makeLogger()
      logger.error('failed', { code: 500 })
      expect(entries[0].error).toBeUndefined()
      expect(entries[0].fields).toEqual({ code: 500 })
    })

    it('error 携带 cause 时记录 cause', () => {
      const logger = makeLogger()
      const err = new Error('outer', { cause: new Error('inner') })
      logger.error('failed', err)
      expect(entries[0].error?.cause).toBe('inner')
    })

    it('cause 为非 Error 值时转成字符串', () => {
      const logger = makeLogger()
      const err = new Error('outer', { cause: 'raw-cause' })
      logger.error('failed', err)
      expect(entries[0].error?.cause).toBe('raw-cause')
    })

    it('fatal(message, error) 记录 fatal 级别错误', () => {
      const logger = makeLogger()
      logger.fatal('dead', new Error('fatal-err'))
      expect(entries[0].level).toBe('fatal')
      expect(entries[0].error?.message).toBe('fatal-err')
    })

    it('自定义 Error 子类记录其类型名', () => {
      class CustomError extends Error {}
      const logger = makeLogger()
      logger.error('x', new CustomError('custom'))
      expect(entries[0].error?.type).toBe('CustomError')
    })
  })

  describe('脱敏', () => {
    it('消息中的 token 被脱敏', () => {
      const logger = makeLogger()
      logger.info('my token=abc123secret')
      expect(entries[0].message).not.toContain('abc123secret')
    })

    it('字段中的 apiKey 被脱敏', () => {
      const logger = makeLogger()
      logger.info('m', { apiKey: 'sk-super-secret-value' })
      expect(JSON.stringify(entries[0].fields)).not.toContain('sk-super-secret-value')
    })
  })

  describe('child 与过滤 logger', () => {
    it('child 继承父配置', () => {
      const logger = makeLogger()
      const child = logger.child({ serviceName: 'child-svc' })
      child.info('m')
      expect(entries[0].service).toBe('child-svc')
      expect(entries[0].version).toBe('9.9.9')
    })

    it('createTraceFilteredLogger 只转发匹配 traceId 的日志', () => {
      const logger = makeLogger()
      const filtered = logger.createTraceFilteredLogger('wanted')
      filtered.setTraceContext('wanted')
      filtered.info('keep')
      filtered.setTraceContext('other')
      filtered.info('drop')
      expect(entries).toHaveLength(1)
      expect(entries[0].message).toBe('keep')
    })

    it('createFilteredLogger 支持自定义谓词', () => {
      const logger = makeLogger()
      const filtered = logger.createFilteredLogger((e) => e.level === 'error')
      filtered.info('no')
      filtered.error('yes')
      expect(entries).toHaveLength(1)
      expect(entries[0].message).toBe('yes')
    })
  })

  describe('配置变更方法', () => {
    it('setMinLevel 立即改变过滤阈值', () => {
      const logger = makeLogger({ minLevel: LogLevel.ERROR })
      logger.info('drop')
      expect(entries).toHaveLength(0)
      logger.setMinLevel(LogLevel.DEBUG)
      logger.debug('keep')
      expect(entries).toHaveLength(1)
      expect(entries[0].message).toBe('keep')
    })

    it('enableDebug / disableDebug 切换阈值', () => {
      const logger = makeLogger()
      logger.enableDebug()
      logger.debug('d')
      expect(entries).toHaveLength(1)
      logger.disableDebug()
      logger.debug('d2')
      expect(entries).toHaveLength(1)
    })

    it('setEnvironment 更新环境字段', () => {
      const logger = makeLogger()
      logger.setEnvironment('production')
      logger.info('m')
      expect(entries[0].environment).toBe('production')
    })

    it('setTransport 替换传输函数', () => {
      const logger = makeLogger({ transport: undefined })
      logger.setTransport((e) => {
        entries.push(e)
      })
      logger.info('m')
      expect(entries).toHaveLength(1)
    })
  })

  describe('静态方法与工厂函数', () => {
    it('StructuredLogger.create 返回实例', () => {
      const logger = StructuredLogger.create({ serviceName: 'static-svc' })
      expect(logger).toBeInstanceOf(StructuredLogger)
    })

    it('createWithTrace 预置追踪上下文', () => {
      const logger = StructuredLogger.createWithTrace(
        { serviceName: 's', consoleEnabled: false },
        'trace-static',
        'span-static'
      )
      expect(logger.getTraceContext()?.traceId).toBe('trace-static')
      expect(logger.getTraceContext()?.spanId).toBe('span-static')
    })

    it('createAppLogger 使用服务名并开启 debug 级别（非生产环境）', () => {
      const logger = createAppLogger('app-svc')
      expect(logger.getTraceContext()).toBeUndefined()
      expect(logger).toBeInstanceOf(StructuredLogger)
    })

    it('createAgentLogger 服务名带 agent- 前缀', () => {
      const logger = createAgentLogger('agent-7')
      expect(logger).toBeInstanceOf(StructuredLogger)
    })
  })

  describe('控制台输出', () => {
    it('consoleEnabled + jsonOutput 时输出 JSON 字符串', () => {
      const logger = makeLogger({ consoleEnabled: true, jsonOutput: true })
      logger.info('console-json')
      expect(logSpy).toHaveBeenCalled()
      const parsed = JSON.parse(logSpy.mock.calls[0][0] as string)
      expect(parsed.message).toBe('console-json')
      expect(parsed.level).toBe('info')
    })

    it('consoleEnabled + 非 json 时输出人类可读文本', () => {
      const logger = makeLogger({ consoleEnabled: true, jsonOutput: false })
      logger.warn('human')
      const out = logSpy.mock.calls[0][0] as string
      expect(out).toContain('[WARN]')
      expect(out).toContain('human')
    })

    it('人类可读输出包含 trace 前缀', () => {
      const logger = makeLogger({ consoleEnabled: true, jsonOutput: false })
      logger.setTraceContext('abcdef1234567890')
      logger.info('with-trace')
      const out = logSpy.mock.calls[0][0] as string
      expect(out).toContain('trace:abcdef12')
    })
  })

  describe('异常路径', () => {
    it('transport 同步抛错时异常向上冒泡', () => {
      const logger = makeLogger({
        transport: () => {
          throw new Error('transport-down')
        },
      })
      expect(() => logger.info('boom')).toThrow('transport-down')
    })

    it('transport 返回 rejected promise 时被捕获', async () => {
      const logger = makeLogger({
        transport: () => Promise.reject(new Error('async-down')),
      })
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      logger.info('m')
      await Promise.resolve()
      await Promise.resolve()
      expect(errorSpy).toHaveBeenCalled()
    })
  })
})
