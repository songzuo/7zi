/**
 * T928-D agent-cli coverage tests
 * Target: src/tools/agent-cli.ts (commander CLI; program.parse runs at import time)
 * The scheduler module is replaced (vi.doMock) by a shared real instance so that
 * state persists across successive CLI invocations within a test, exactly like
 * the module-level `scheduler` singleton in the real CLI.
 * External world mocked: process.exit (captured, throws), console.*, process.argv,
 * process.stdout/stderr writes, fs.writeFileSync (export --output). No child_process
 * is used by agent-cli; nothing real is written and no process is spawned.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs'

vi.doMock('@/lib/agents/scheduler/core/scheduler', async () => {
  const actual: any = await vi.importActual('@/lib/agents/scheduler/core/scheduler')
  const holder: { current: any } = ((globalThis as any).__t928SchedulerHolder ??= { current: null })
  return {
    ...actual,
    AgentScheduler: class extends actual.AgentScheduler {
      constructor(...args: any[]) {
        super(...(args as []))
        if (!holder.current) holder.current = this
        return holder.current
      }
      initialize(): void {
        if (!(this as any).__t928Ready) {
          ;(this as any).__t928Ready = true
          try { super.initialize() } catch { /* already initialised */ }
        }
      }
    },
  }
})

type CliResult = { logs: string[]; errors: string[]; stdout: string; stderr: string; exitCode?: number; thrown?: string }

let sharedHolder: () => void = () => undefined

async function runCli(args: string[]): Promise<CliResult> {
  const logs: string[] = []
  const errors: string[] = []
  let stdout = ''
  let stderr = ''
  let exitCode: number | undefined
  let thrown: string | undefined

  const origLog = console.log
  const origErr = console.error
  const origWarn = console.warn
  const origArgv = process.argv
  const origExit = process.exit
  const origOutWrite = process.stdout.write.bind(process.stdout)
  const origErrWrite = process.stderr.write.bind(process.stderr)

  console.log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  console.error = (...a: unknown[]) => { errors.push(a.map(String).join(' ')) }
  console.warn = (...a: unknown[]) => { errors.push('WARN ' + a.map(String).join(' ')) }
  process.argv = ['node', 'agent-cli', ...args]
  process.stdout.write = ((chunk: any, ...rest: any[]) => { stdout += String(chunk); const cb = rest.find((x: any) => typeof x === 'function'); if (cb) cb(); return true }) as any
  process.stderr.write = ((chunk: any, ...rest: any[]) => { stderr += String(chunk); const cb = rest.find((x: any) => typeof x === 'function'); if (cb) cb(); return true }) as any
  process.exit = ((code?: number) => { exitCode = code ?? 0; throw Object.assign(new Error('__T928_EXIT__' + exitCode), { __t928Exit: true }) }) as any

  const onUnhandled = (reason: any) => {
    if (reason?.__t928Exit) exitCode = Number(String(reason.message).split('__T928_EXIT__')[1])
    else thrown = String(reason?.message ?? reason)
  }
  process.on('unhandledRejection', onUnhandled)
  try {
    vi.resetModules()
    await import('@/tools/agent-cli')
    // let any async action handlers settle; async actions that call process.exit
    // surface as a rejected promise in commander (never awaited by parse)
    await new Promise(r => setTimeout(r, 10))
    await new Promise(r => setTimeout(r, 10))
  } catch (e: any) {
    if (e && e.__t928Exit) exitCode = Number(String(e.message).split('__T928_EXIT__')[1])
    else thrown = String(e?.message ?? e)
  } finally {
    process.removeListener('unhandledRejection', onUnhandled)
    console.log = origLog; console.error = origErr; console.warn = origWarn
    process.argv = origArgv; process.exit = origExit
    process.stdout.write = origOutWrite; process.stderr.write = origErrWrite
  }
  // Strip module noise from real scheduler init: "[AdaptiveLearner] Ready to load from disk"
  const cleanLogs = logs.filter(l => !l.startsWith('[AdaptiveLearner]'))
  return { logs: cleanLogs, errors, stdout, stderr, exitCode, thrown }
}

function body(r: CliResult): string { return r.logs.join('\n') }

beforeEach(() => {
  vi.resetModules()
  const holder = (globalThis as any).__t928SchedulerHolder
  if (holder) holder.current = null
  // ensure a fresh shared scheduler per test
  sharedHolder = () => { const h = (globalThis as any).__t928SchedulerHolder; if (h) h.current = null }
})
afterEach(() => { sharedHolder(); vi.restoreAllMocks() })

describe('commander envelope (help / version / errors → exit codes)', () => {
  it('--version prints 1.0.0 and exits 0', async () => {
    const r = await runCli(['--version'])
    expect(r.stdout.trim()).toBe('1.0.0'); expect(r.exitCode).toBe(0)
  })
  it('-V prints 1.0.0 and exits 0', async () => {
    const r = await runCli(['-V']); expect(r.stdout.trim()).toBe('1.0.0'); expect(r.exitCode).toBe(0)
  })
  it('--help prints usage to stdout, exit 0', async () => {
    const r = await runCli(['--help'])
    expect(r.stdout).toContain('Usage: agent-cli'); expect(r.stdout).toContain('Manage tasks and agents'); expect(r.exitCode).toBe(0)
  })
  it('no args -> help to STDERR, exit 1 (commander short-circuit; trailing outputHelp never runs)', async () => {
    const r = await runCli([])
    expect(r.stderr).toContain('Usage: agent-cli'); expect(r.exitCode).toBe(1); expect(r.stdout).toBe('')
  })
  it('help subcommand prints usage to stdout', async () => {
    const r = await runCli(['help']); expect(r.stdout).toContain('Usage: agent-cli')
  })
  it('unknown command -> stderr error, exit 1', async () => {
    const r = await runCli(['nope'])
    expect(r.stderr).toContain("unknown command 'nope'"); expect(r.exitCode).toBe(1)
  })
  it('missing required <title> for task add -> commander error, exit 1', async () => {
    const r = await runCli(['task', 'add'])
    expect((r.stderr + r.thrown)).toContain('title'); expect(r.exitCode).toBe(1)
  })
  it('missing required <taskId> for task show -> exit 1', async () => {
    const r = await runCli(['task', 'show']); expect(r.exitCode).toBe(1)
  })
  it('unknown option -> stderr error, exit 1', async () => {
    const r = await runCli(['--bogus'])
    expect(r.stderr).toContain("unknown option '--bogus'"); expect(r.exitCode).toBe(1)
  })
  it('unknown option on subcommand -> exit 1', async () => {
    const r = await runCli(['task', 'add', 'T', '--bogus'])
    expect(r.exitCode).toBe(1)
  })
})

describe('task add / list / show', () => {
  it('task add defaults: type general, priority medium, 30 min, pending', async () => {
    const r = await runCli(['task', 'add', 'Write docs'])
    const b = body(r)
    expect(b).toContain('Task added successfully'); expect(b).toContain('title: Write docs')
    expect(b).toContain('type: general'); expect(b).toContain('priority:'); expect(b).toContain('medium')
    expect(b).toContain('30 min'); expect(b).toContain('pending'); expect(r.exitCode).toBeUndefined()
  })
  it('task add honours --type/--priority/--duration/--description', async () => {
    const r = await runCli(['task', 'add', 'Fix bug', '--type', 'development', '--priority', 'high', '--duration', '45', '--description', 'details here'])
    const b = body(r)
    expect(b).toContain('title: Fix bug'); expect(b).toContain('type: development'); expect(b).toContain('high'); expect(b).toContain('45 min'); expect(b).toContain('details here')
  })
  it("QUIRK bogus --priority renders 'undefined bogus' (no validation)", async () => {
    const r = await runCli(['task', 'add', 'X', '--priority', 'bogus'])
    expect(body(r)).toContain('undefined bogus')
  })
  it("QUIRK --duration abc -> NaN -> createTask falls back to 30 min", async () => {
    const r = await runCli(['task', 'add', 'X', '--duration', 'abc'])
    expect(body(r)).toContain('30 min')
  })
  it('task add --deadline numeric epoch is displayed', async () => {
    const r = await runCli(['task', 'add', 'X', '--deadline', '1893456000000'])
    expect(body(r)).not.toContain('deadline: —')
  })
  it("QUIRK --deadline invalid string -> NaN -> deadline field shows '—'", async () => {
    const r = await runCli(['task', 'add', 'X', '--deadline', 'notadate'])
    expect(body(r)).toContain('deadline: —')
  })
  it('task add --dependencies splits on comma and trims', async () => {
    const r = await runCli(['task', 'add', 'X', '--dependencies', ' dep1 , dep2 '])
    const b = body(r); expect(b).toContain('dep1'); expect(b).toContain('dep2')
  })
  it('task list on empty scheduler -> total: 0', async () => {
    const r = await runCli(['task', 'list']); expect(body(r)).toContain('total: 0')
  })
  it('add then list (shared scheduler) shows the task; --limit applies', async () => {
    await runCli(['task', 'add', 'Alpha']); await runCli(['task', 'add', 'Beta'])
    const r = await runCli(['task', 'list']); const b = body(r)
    expect(b).toContain('total: 2'); expect(b).toContain('Alpha'); expect(b).toContain('Beta')
    const r1 = await runCli(['task', 'list', '--limit', '1']); expect(body(r1)).toContain('total: 1')
  })
  it('QUIRK --limit 0 and --limit abc both yield total: 0 (slice(0,0)/NaN)', async () => {
    await runCli(['task', 'add', 'Alpha'])
    expect(body(await runCli(['task', 'list', '--limit', '0']))).toContain('total: 0')
    expect(body(await runCli(['task', 'list', '--limit', 'abc']))).toContain('total: 0')
  })
  it('task list --status/--type/--pending filters', async () => {
    await runCli(['task', 'add', 'DevTask', '--type', 'development']); await runCli(['task', 'add', 'GenTask'])
    expect(body(await runCli(['task', 'list', '--status', 'pending']))).toContain('total: 2')
    expect(body(await runCli(['task', 'list', '--type', 'development']))).toContain('total: 1')
    expect(body(await runCli(['task', 'list', '--pending']))).toContain('total: 2')
    expect(body(await runCli(['task', 'list', '--status', 'completed']))).toContain('total: 0')
  })
  it('task show existing task prints its fields; missing id -> error + exit 1', async () => {
    await runCli(['task', 'add', 'ShowMe'])
    const listed = body(await runCli(['task', 'list']))
    const idMatch = listed.match(/id:\s*([0-9a-f-]{36})/)
    expect(idMatch).toBeTruthy()
    const shown = body(await runCli(['task', 'show', idMatch![1]]))
    expect(shown).toContain('title: ShowMe')
    const miss = await runCli(['task', 'show', 'no-such-id'])
    expect(miss.errors.join('\n')).toContain('Task not found: no-such-id'); expect(miss.exitCode).toBe(1)
  })
})

describe('task lifecycle: start / complete / fail / reassign', () => {
  async function addAndGetId(title = 'Life'): Promise<string> {
    await runCli(['task', 'add', title])
    const listed = body(await runCli(['task', 'list']))
    return listed.match(/id:\s*([0-9a-f-]{36})/)![1]
  }
  it('start existing -> Task started successfully', async () => {
    const id = await addAndGetId()
    const r = await runCli(['task', 'start', id]); expect(body(r)).toContain('Task started successfully')
  })
  it('complete existing -> Task completed successfully', async () => {
    const id = await addAndGetId(); await runCli(['task', 'start', id])
    const r = await runCli(['task', 'complete', id]); expect(body(r)).toContain('Task completed successfully')
  })
  it('fail existing -> Task marked as failed', async () => {
    const id = await addAndGetId()
    const r = await runCli(['task', 'fail', id, 'boom']); expect(body(r)).toContain('Task marked as failed')
  })
  it('start/complete/fail on missing id -> Task not found + exit 1', async () => {
    for (const cmd of [['start'], ['complete']] as const) {
      const r = await runCli(['task', cmd[0], 'nope'])
      expect(r.errors.join('\n')).toContain('Task not found: nope'); expect(r.exitCode).toBe(1)
    }
    const f = await runCli(['task', 'fail', 'nope', 'err'])
    expect(f.errors.join('\n')).toContain('Task not found: nope'); expect(f.exitCode).toBe(1)
  })
  it('reassign missing -> Task not found + exit 1', async () => {
    const r = await runCli(['task', 'reassign', 'nope'])
    expect(r.errors.join('\n')).toContain('Task not found: nope'); expect(r.exitCode).toBe(1)
  })
  it('reassign existing pending task -> success w/ decision (or graceful failure msg)', async () => {
    const id = await addAndGetId('ReassignMe')
    const r = await runCli(['task', 'reassign', id])
    const b = body(r)
    expect(b).toMatch(/Task reassigned successfully|No suitable agent available/)
    if (b.includes('Task reassigned successfully')) { expect(b).toContain('assignedAgent:'); expect(b).toContain('decision:') }
  })
})

describe('agent commands', () => {
  it('agent list -> total 11 seeded agents', async () => {
    const r = await runCli(['agent', 'list']); expect(body(r)).toContain('total: 11')
  })
  it('agent list --type testing filters to capable agents', async () => {
    const r = await runCli(['agent', 'list', '--type', 'testing']); const b = body(r)
    expect(b).toContain('total: 2'); expect(b).not.toContain('total: 11')
  })
  it('agent list --available only lists available agents', async () => {
    const r = await runCli(['agent', 'list', '--available']); expect(body(r)).toMatch(/total: \d+/)
  })
  it('agent show executor prints details; missing -> error + exit 1', async () => {
    const ok = await runCli(['agent', 'show', 'executor']); expect(body(ok)).toContain('id: executor')
    const miss = await runCli(['agent', 'show', 'zzz'])
    expect(miss.errors.join('\n')).toContain('Agent not found: zzz'); expect(miss.exitCode).toBe(1)
  })
  it("agent available true/false toggles; QUIRK any non-'true' value means unavailable", async () => {
    const t = await runCli(['agent', 'available', 'executor', 'true']); expect(body(t)).toContain('availability set to true')
    const f = await runCli(['agent', 'available', 'executor', 'false']); expect(body(f)).toContain('availability set to false'); expect(body(f)).toContain('🔴')
    const y = await runCli(['agent', 'available', 'executor', 'yes']); expect(body(y)).toContain('availability set to false')
    const miss = await runCli(['agent', 'available', 'zzz', 'true']); expect(miss.exitCode).toBe(1)
  })
  it('agent tasks executor -> taskCount field; missing agent -> exit 1', async () => {
    const r = await runCli(['agent', 'tasks', 'executor']); expect(body(r)).toContain('taskCount:')
    const miss = await runCli(['agent', 'tasks', 'zzz']); expect(miss.errors.join('\n')).toContain('Agent not found: zzz'); expect(miss.exitCode).toBe(1)
  })
})

describe('schedule / dashboard / system commands', () => {
  it('schedule trigger with a schedulable pending task -> Scheduling Result, no exit', async () => {
    await runCli(['task', 'add', 'Schedulable', '--type', 'testing'])
    const r = await runCli(['schedule', 'trigger'])
    const b = body(r); expect(b).toContain('Scheduling Result'); expect(r.exitCode).toBeUndefined()
  })
  it('schedule trigger with unschedulable type -> Failed Tasks + exit 1', async () => {
    await runCli(['task', 'add', 'Impossible', '--type', 'nonexistent-type-xyz'])
    const r = await runCli(['schedule', 'trigger'])
    const b = body(r); expect(b).toContain('Failed Tasks'); expect(r.exitCode).toBe(1)
  })
  it('schedule stats prints taskStatistics/metrics sections', async () => {
    const r = await runCli(['schedule', 'stats']); const b = body(r)
    expect(b).toContain('taskStatistics'); expect(b).toContain('schedulingMetrics')
  })
  it('schedule history (empty) -> total: 0', async () => {
    const r = await runCli(['schedule', 'history']); expect(body(r)).toContain('total: 0')
  })
  it('schedule history --agent executor -> total: 0 on fresh scheduler', async () => {
    const r = await runCli(['schedule', 'history', '--agent', 'executor']); expect(body(r)).toContain('total: 0')
  })
  it('dashboard default URL and --url override', async () => {
    const d = await runCli(['dashboard']); expect(body(d)).toContain('http://localhost:3000/dashboard')
    const c = await runCli(['dashboard', '--url', 'http://example.com/dash']); expect(body(c)).toContain('http://example.com/dash')
  })
  it('clear without --confirm -> warning + exit 1; with --confirm -> success', async () => {
    const no = await runCli(['clear']); expect(no.errors.join('\n')).toContain('Use --confirm'); expect(no.exitCode).toBe(1)
    const yes = await runCli(['clear', '--confirm']); expect(body(yes)).toContain('All tasks cleared successfully')
  })
  it('reset without --confirm -> warning + exit 1; with --confirm -> success', async () => {
    const no = await runCli(['reset']); expect(no.errors.join('\n')).toContain('Use --confirm'); expect(no.exitCode).toBe(1)
    const yes = await runCli(['reset', '--confirm']); expect(body(yes)).toContain('Scheduler reset successfully')
  })
  it('config shows scheduler version 1.0.0', async () => {
    const r = await runCli(['config']); const b = body(r); expect(b).toContain('version: 1.0.0'); expect(b).toContain('scheduler:')
  })
  it('export to stdout prints JSON state (parseable after noise strip)', async () => {
    const r = await runCli(['export']); const raw = body(r)
    const state = JSON.parse(raw)
    expect(state).toHaveProperty('tasks'); expect(state).toHaveProperty('agents')
  })
  it('export --output writes via fs.writeFileSync (mocked; nothing real written)', async () => {
    const spy = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => undefined as any)
    const r = await runCli(['export', '--output', '/tmp/t928-should-not-exist.json'])
    expect(spy).toHaveBeenCalledTimes(1)
    const [p] = spy.mock.calls[0] as unknown as [string]
    expect(String(p)).toBe('/tmp/t928-should-not-exist.json')
    expect(body(r)).toContain('State exported to: /tmp/t928-should-not-exist.json')
    expect(fs.existsSync('/tmp/t928-should-not-exist.json')).toBe(false)
    spy.mockRestore()
  })
})

describe('--json output mode', () => {
  it('--json before subcommand -> machine JSON for task list', async () => {
    const r = await runCli(['--json', 'task', 'list'])
    const parsed = JSON.parse(body(r)); expect(parsed).toEqual({ total: 0, tasks: [] })
  })
  it('QUIRK --json after subcommand also works (commander global option propagation via preAction thisCommand)', async () => {
    const r = await runCli(['task', 'list', '--json'])
    const parsed = JSON.parse(body(r)); expect(parsed.total).toBe(0)
  })
  it('--json task add returns raw task object (priority without emoji)', async () => {
    const r = await runCli(['--json', 'task', 'add', 'JsonTask'])
    const parsed = JSON.parse(body(r))
    expect(parsed.success).toBe(true); expect(parsed.task.title).toBe('JsonTask'); expect(parsed.task.priority).toBe('medium')
  })
  it('--json agent list returns raw agents array', async () => {
    const r = await runCli(['--json', 'agent', 'list'])
    const parsed = JSON.parse(body(r)); expect(parsed.total).toBe(11); expect(Array.isArray(parsed.agents)).toBe(true)
  })
})
