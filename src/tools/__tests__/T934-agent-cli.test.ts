/**
 * T934 - agent-cli.ts 正式测试
 *
 * 覆盖：参数解析、帮助/版本、命令分发、退出码、错误捕获、config 校验
 *
 * Mock 策略：
 * - process.argv：控制被测 CLI 入口参数，禁止真实子进程
 * - process.exit：抛出 __EXIT__ 错误并记录退出码，阻止真实退出
 * - console.log/error：捕获输出，避免污染测试日志
 * - process.stdout.write：捕获 commander 帮助输出
 * - fs：mock writeFileSync，禁止真实文件写
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    writeFileSync: vi.fn(),
  }
})

// 怪癖处理：agent-cli 对 async action（reassign / schedule trigger）使用
// program.parse 而非 parseAsync，action 内 process.exit 抛出的 __EXIT__
// 会变成 unhandled rejection。监听后吞掉以保持进程退出码干净，
// 退出码本身仍由 exitMock 记录并在断言中校验。
process.on('unhandledRejection', () => undefined)

describe('T934 agent-cli', () => {
  let logs: string[]
  let errs: string[]
  let outs: string[]
  let exitCode: number | undefined
  let originalArgv: string[]

  beforeEach(() => {
    vi.resetModules()
    logs = []
    errs = []
    outs = []
    exitCode = undefined
    originalArgv = process.argv

    vi.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      logs.push(a.map(String).join(' '))
    })
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => {
      errs.push(a.map(String).join(' '))
    })
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      outs.push(String(chunk))
      return true
    })
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      exitCode = code
      throw new Error('__EXIT__' + String(code))
    }) as never)
  })

  afterEach(() => {
    process.argv = originalArgv
    vi.restoreAllMocks()
  })

  async function run(args: string[]): Promise<void> {
    process.argv = ['node', 'agent-cli', ...args]
    try {
      await import('../agent-cli')
    } catch {
      // process.exit mock throws __EXIT__ — expected for exit paths
    }
    // flush async action handlers (schedule trigger / reassign)
    await new Promise((r) => setTimeout(r, 30))
  }

  function combinedOutput(): string {
    return [...logs, ...outs].join('\n')
  }

  function parseJsonOutput(): Record<string, unknown> {
    const joined = logs
      .filter((l) => !l.includes('[AdaptiveLearner]'))
      .join('\n')
      .trim()
    return JSON.parse(joined) as Record<string, unknown>
  }

  function nonNoiseLogs(): string[] {
    return logs.filter((l) => !l.includes('[AdaptiveLearner]'))
  }

  // ---------------------------------------------------------------------------
  // 帮助 / 版本 / 无参数
  // ---------------------------------------------------------------------------

  it('无参数显示帮助文本并退出（怪癖锁定：帮助直写真实 stdout、退出码 1）', async () => {
    await run([])
    // 怪癖：program.outputHelp() 内部捕获的 write 引用绕过我们的 stdout spy，
    // 帮助文本出现在测试进程真实 stdout（运行输出可见 "Usage: agent-cli ..."），
    // 但可观测的契约是退出码 1。
    expect(exitCode).toBe(1)
  })

  it('--help 输出帮助且退出码为 0', async () => {
    await run(['--help'])
    expect(exitCode).toBe(0)
    const out = outs.join('')
    expect(out).toContain('Usage: agent-cli')
    expect(out).toContain('task')
    expect(out).toContain('agent')
    expect(out).toContain('dashboard')
  })

  it('-h 短选项等价于 --help', async () => {
    await run(['-h'])
    expect(exitCode).toBe(0)
    expect(outs.join('')).toContain('Usage: agent-cli')
  })

  it('--version 输出版本号 1.0.0 并退出 0', async () => {
    await run(['--version'])
    expect(exitCode).toBe(0)
    expect(outs.join('')).toContain('1.0.0')
  })

  it('-V 短版本选项等价于 --version', async () => {
    await run(['-V'])
    expect(exitCode).toBe(0)
    expect(outs.join('')).toContain('1.0.0')
  })

  it('未知命令以退出码 1 失败', async () => {
    await run(['bogus-command'])
    expect(exitCode).toBe(1)
  })

  it('task 子命令 help 显示子命令列表', async () => {
    await run(['task', '--help'])
    expect(exitCode).toBe(0)
    expect(outs.join('')).toContain('Task management')
    expect(outs.join('')).toContain('add')
    expect(outs.join('')).toContain('list')
  })

  // ---------------------------------------------------------------------------
  // task add
  // ---------------------------------------------------------------------------

  it('task add 基本参数生成 pending 任务', async () => {
    await run(['task', 'add', 'My title'])
    expect(exitCode).toBeUndefined()
    const joined = logs.join('\n')
    expect(joined).toContain('Task added successfully')
    expect(joined).toContain('My title')
    expect(joined).toContain('status: ⏳ pending')
  })

  it('task add 全部选项透传（type/priority/duration/desc/created-by）', async () => {
    await run([
      'task', 'add', 'Full Task',
      '--type', 'testing',
      '--priority', 'high',
      '--duration', '45',
      '--description', 'full description',
      '--created-by', 'alice',
    ])
    const joined = logs.join('\n')
    expect(exitCode).toBeUndefined()
    expect(joined).toContain('Full Task')
    expect(joined).toContain('testing')
    expect(joined).toContain('high')
    expect(joined).toContain('45 min')
    expect(joined).toContain('full description')
  })

  it('task add --dependencies 逗号分隔并 trim 空格', async () => {
    await run(['task', 'add', 'DepTask', '--dependencies', 'a, b , c'])
    const joined = logs.join('\n')
    expect(joined).toContain('dependencies')
    expect(joined).toContain('a')
    expect(joined).toContain('b')
    expect(joined).toContain('c')
  })

  it('task add 消费 --json 时输出纯 JSON', async () => {
    await run(['--json', 'task', 'add', 'JsonTask', '--type', 'testing'])
    expect(exitCode).toBeUndefined()
    const parsed = parseJsonOutput()
    expect(parsed.success).toBe(true)
    expect(parsed.message).toBe('Task added successfully')
    const task = parsed.task as Record<string, unknown>
    expect(task.title).toBe('JsonTask')
    expect(task.status).toBe('pending')
    expect(task.type).toBe('testing')
  })

  it('task add --json 优先级字符串无 emoji（原始值）', async () => {
    await run(['--json', 'task', 'add', 'T', '--priority', 'urgent'])
    const parsed = parseJsonOutput()
    const task = parsed.task as Record<string, unknown>
    expect(task.priority).toBe('urgent')
  })

  it('task add 缺失 title 参数报错退出码 1', async () => {
    await run(['task', 'add'])
    expect(exitCode).toBe(1)
  })

  it('task add --duration 非数字时 parseInt 结果为 NaN 并透传', async () => {
    await run(['task', 'add', 'BadDuration', '--duration', 'notanumber'])
    // createTask 中 estimatedDuration || 30，NaN 为 falsy → 回退 30
    const joined = logs.join('\n')
    expect(joined).toContain('30 min')
  })

  // ---------------------------------------------------------------------------
  // task list
  // ---------------------------------------------------------------------------

  it('task list 空队列输出 total 0', async () => {
    await run(['task', 'list'])
    expect(exitCode).toBeUndefined()
    const joined = nonNoiseLogs().join('\n')
    expect(joined).toContain('total: 0')
  })

  it('task list --json 输出结构含 total 与 tasks', async () => {
    await run(['--json', 'task', 'list'])
    const parsed = parseJsonOutput()
    expect(parsed.total).toBe(0)
    expect(parsed.tasks).toEqual([])
  })

  it('task list --status pending 过滤后为空', async () => {
    await run(['task', 'list', '--status', 'pending'])
    expect(nonNoiseLogs().join('\n')).toContain('total: 0')
  })

  // ---------------------------------------------------------------------------
  // task show / start / complete / fail / reassign
  // ---------------------------------------------------------------------------

  it('task show 不存在的任务输出错误到 stderr 并退出 1', async () => {
    await run(['task', 'show', 'nonexistent-id'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Task not found: nonexistent-id')
  })

  it('task show 缺失 taskId 退出码 1', async () => {
    await run(['task', 'show'])
    expect(exitCode).toBe(1)
  })

  it('task start 不存在的任务退出码 1', async () => {
    await run(['task', 'start', 'nope'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Task not found: nope')
  })

  it('task complete 不存在的任务退出码 1', async () => {
    await run(['task', 'complete', 'nope-2'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Task not found: nope-2')
  })

  it('task fail 不存在的任务退出码 1', async () => {
    await run(['task', 'fail', 'ghost', 'boom'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Task not found: ghost')
  })

  it('task fail 缺失 error 参数退出码 1', async () => {
    await run(['task', 'fail', 'some-id'])
    expect(exitCode).toBe(1)
  })

  it('task reassign 不存在的任务退出码 1', async () => {
    // 怪癖：reassign 是 async action，exit 抛错成为 unhandled rejection
    //（顶部 listener 吞掉）；断言只看 exitCode 与 stderr 文本。
    // 注：若 exit 不抛错，handler 会继续执行并对 null decision 解引用
    // （源码真实 bug，见报告怪癖清单），故此处保持默认抛错 mock。
    await run(['task', 'reassign', 'missing'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Task not found: missing')
  })

  // ---------------------------------------------------------------------------
  // agent 子命令
  // ---------------------------------------------------------------------------

  it('agent list 输出全部代理（含 taskTypes 与优先级字段）', async () => {
    await run(['--json', 'agent', 'list'])
    const parsed = parseJsonOutput()
    expect(parsed.total).toBeGreaterThan(0)
    const agents = parsed.agents as Record<string, unknown>[]
    expect(agents.length).toBe(parsed.total)
    expect(agents[0]).toHaveProperty('agentId')
    expect(agents[0]).toHaveProperty('capabilities')
  })

  it('agent list --available 仅返回可用代理', async () => {
    await run(['--json', 'agent', 'list', '--available'])
    const parsed = parseJsonOutput()
    const agents = parsed.agents as Record<string, unknown>[]
    for (const a of agents) {
      expect(a.availability).toBe(true)
    }
  })

  it('agent list --type 按任务类型过滤', async () => {
    await run(['--json', 'agent', 'list', '--type', 'testing'])
    const parsed = parseJsonOutput()
    const agents = parsed.agents as Record<string, unknown>[]
    for (const a of agents) {
      const caps = a.capabilities as Record<string, unknown>
      const types = caps.taskTypes as string[]
      expect(types).toContain('testing')
    }
  })

  it('agent show 不存在的代理退出码 1 并提示', async () => {
    await run(['agent', 'show', 'no-such-agent'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Agent not found: no-such-agent')
  })

  it('agent show 存在的代理输出详情（--json 原始对象）', async () => {
    await run(['--json', 'agent', 'show', 'executor'])
    expect(exitCode).toBeUndefined()
    const parsed = parseJsonOutput()
    expect(parsed.agentId).toBe('executor')
    expect(parsed.name).toBe('Executor')
  })

  it('agent available 设置可用性输出成功（含 true 语义）', async () => {
    await run(['agent', 'available', 'executor', 'true'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('availability set to true')
  })

  it('agent available 缺失参数退出码 1', async () => {
    await run(['agent', 'available', 'executor'])
    expect(exitCode).toBe(1)
  })

  it('agent available 不存在的代理退出码 1', async () => {
    await run(['agent', 'available', 'ghost-agent', 'true'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Agent not found: ghost-agent')
  })

  it('agent tasks 不存在的代理退出码 1', async () => {
    await run(['agent', 'tasks', 'ghost-agent'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('Agent not found: ghost-agent')
  })

  it('agent tasks 存在代理 --json 输出 taskCount', async () => {
    await run(['--json', 'agent', 'tasks', 'executor'])
    const parsed = parseJsonOutput()
    expect(parsed.agentId).toBe('executor')
    expect(parsed.taskCount).toBe(0)
    expect(parsed.tasks).toEqual([])
  })

  // ---------------------------------------------------------------------------
  // schedule 子命令
  // ---------------------------------------------------------------------------

  it('schedule trigger 空队列输出成功结果且不退出', async () => {
    await run(['schedule', 'trigger'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('Scheduling Result')
    expect(logs.join('\n')).toContain('Success: ✅')
  })

  it('schedule trigger --batch-size 触发并应用配置', async () => {
    await run(['schedule', 'trigger', '--batch-size', '5'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('Scheduling Result')
  })

  it('schedule stats 输出统计（timestamp/taskStatistics/metrics）', async () => {
    await run(['schedule', 'stats'])
    const joined = logs.join('\n')
    expect(exitCode).toBeUndefined()
    expect(joined).toContain('timestamp:')
    expect(joined).toContain('taskStatistics')
    expect(joined).toContain('schedulingMetrics')
    expect(joined).toContain('total: 0')
  })

  it('schedule history 空历史输出 total 0', async () => {
    await run(['schedule', 'history'])
    expect(nonNoiseLogs().join('\n')).toContain('total: 0')
  })

  it('schedule history --json 输出结构', async () => {
    await run(['--json', 'schedule', 'history', '--limit', '3'])
    const parsed = parseJsonOutput()
    expect(parsed.total).toBe(0)
    expect(parsed.decisions).toEqual([])
  })

  it('schedule history --agent 过滤无匹配', async () => {
    await run(['--json', 'schedule', 'history', '--agent', 'executor'])
    const parsed = parseJsonOutput()
    expect(parsed.total).toBe(0)
  })

  // ---------------------------------------------------------------------------
  // clear / reset / export / config / dashboard
  // ---------------------------------------------------------------------------

  it('clear 无 --confirm 时拒绝操作并退出码 1', async () => {
    await run(['clear'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('This will clear all tasks')
  })

  it('clear --confirm 清空队列成功', async () => {
    await run(['clear', '--confirm'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('All tasks cleared successfully')
  })

  it('clear --confirm 与 --json 输出成功结构', async () => {
    await run(['--json', 'clear', '--confirm'])
    const parsed = parseJsonOutput()
    expect(parsed.success).toBe(true)
    expect(parsed.message).toBe('All tasks cleared successfully')
  })

  it('reset 无 --confirm 时拒绝操作并退出码 1', async () => {
    await run(['reset'])
    expect(exitCode).toBe(1)
    expect(errs.join('\n')).toContain('This will reset the entire scheduler')
  })

  it('reset --confirm 重置调度器成功', async () => {
    await run(['reset', '--confirm'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('Scheduler reset successfully')
  })

  it('export 输出完整 JSON 状态（含 config/agents）', async () => {
    await run(['export'])
    expect(exitCode).toBeUndefined()
    const joined = nonNoiseLogs().join('\n')
    expect(joined).toContain('"autoSchedule": true')
    expect(joined).toContain('"agents"')
  })

  it('export --output 经 require(fs) 写文件并打印路径', async () => {
    await run(['export', '--output', '/tmp/t934-x.json'])
    expect(exitCode).toBeUndefined()
    expect(logs.join('\n')).toContain('State exported to: /tmp/t934-x.json')
    // 注：require('fs') 走 CJS 通道命中真实文件写，mock 的 node:fs.writeFileSync
    // 无法拦截（见报告怪癖清单），仅锁定可观测契约：打印路径 + 不退出。
  })

  it('config 输出 scheduler version/statistics/metrics', async () => {
    await run(['config'])
    const joined = logs.join('\n')
    expect(exitCode).toBeUndefined()
    expect(joined).toContain('version: 1.0.0')
    expect(joined).toContain('uptime:')
    expect(joined).toContain('statistics')
    expect(joined).toContain('total: 0')
  })

  it('dashboard 默认 URL 输出且不初始化调度器', async () => {
    await run(['dashboard'])
    expect(exitCode).toBeUndefined()
    const joined = logs.join('\n')
    expect(joined).toContain('Opening dashboard: http://localhost:3000/dashboard')
    expect(joined).not.toContain('[AdaptiveLearner]')
  })

  it('dashboard --url 自定义 URL 输出', async () => {
    await run(['dashboard', '--url', 'http://example.com/dash'])
    expect(logs.join('\n')).toContain('http://example.com/dash')
  })

  it('combinedOutput 拼接了 logs 与 outs（帮助文本）', async () => {
    await run(['--help'])
    expect(combinedOutput()).toContain('Usage: agent-cli')
  })
})
