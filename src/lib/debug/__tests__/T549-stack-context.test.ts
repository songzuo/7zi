/**
 * T549 R101 — StackAnalyzer / ContextAnalyzer 覆盖补齐与回归
 *
 * 真实 bug 回归（修复前探针实测）：
 * - parseStackTrace 把栈首行 "Error: <msg>" 误解析成 frame-0
 *   （fileName='Error: Hello world'），导致 rootFrame 永远是虚假帧，
 *   ContextAnalyzer 按错误 fileName 查源代码 → relatedCode/patterns 恒空。
 * - `node:` 前缀被 regex 吞掉，node:internal/* 帧 isNative 恒 false。
 * - getSourceContext 对越界行号不拦截（line>lines.length 时 after 错位）。
 */
import { describe, it, expect } from 'vitest'
import { StackAnalyzer, stackAnalyzer, parseStackTrace, getSourceContext } from '../StackAnalyzer'
import { ContextAnalyzer, contextAnalyzer } from '../ContextAnalyzer'

function mkError(message: string, stackLines: string[]): Error {
  const e = new Error(message)
  e.stack = [stackLines[0], ...stackLines.slice(1)].join('\n')
  return e
}

const SYNTH_STACK = [
  "Error: Cannot read property 'x' of null",
  '    at foo (/proj/app.ts:5:5)',
  '    at main (/proj/app.ts:9:1)',
  '    at node:internal/modules/run_main:10:5',
]

describe('parseStackTrace（T549）', () => {
  it('首行 "Error: msg" 不生成虚假帧', () => {
    const frames = parseStackTrace(mkError('x', SYNTH_STACK))
    expect(frames.length).toBe(3)
    expect(frames[0].functionName).toBe('foo')
    expect(frames[0].fileName).toBe('/proj/app.ts')
  })

  it('真实规范栈：第一帧就是抛错点而非消息行', () => {
    const frames = parseStackTrace(new Error('Hello world'))
    expect(frames.length).toBeGreaterThan(0)
    expect(frames[0].fileName).not.toContain('Hello world')
    expect(frames[0].fileName).toContain('T549-stack-context.test.ts')
  })

  it('空栈 / 无栈 → []', () => {
    expect(parseStackTrace('')).toEqual([])
    expect(parseStackTrace(new Error('e'))).toBeInstanceOf(Array)
    const noStack = new Error('e')
    delete (noStack as { stack?: string }).stack
    expect(parseStackTrace(noStack)).toEqual([])
  })

  it('node: 前缀保留且 isNative=true', () => {
    const frames = parseStackTrace(
      'Error: x\n    at foo (node:internal/modules/run_main:10:5)'
    )
    expect(frames).toHaveLength(1)
    expect(frames[0].fileName).toBe('node:internal/modules/run_main')
    expect(frames[0].isNative).toBe(true)
  })

  it('<anonymous> 位置标记 native', () => {
    const frames = parseStackTrace('Error: x\n    at bar (<anonymous>:1:2)')
    expect(frames).toHaveLength(1)
    expect(frames[0].isNative).toBe(true)
  })

  it('Windows 路径保留盘符与行列号', () => {
    const frames = parseStackTrace(
      'Error: boom\n    at foo (C:\\work\\app\\foo.ts:10:5)'
    )
    expect(frames).toHaveLength(1)
    expect(frames[0].fileName).toBe('C:\\work\\app\\foo.ts')
    expect(frames[0].lineNumber).toBe(10)
    expect(frames[0].columnNumber).toBe(5)
  })

  it('构造函数帧 new X 标记 isConstructor', () => {
    const frames = parseStackTrace('Error: x\n    at new Foo (/proj/foo.ts:3:3)')
    expect(frames[0].isConstructor).toBe(true)
    expect(frames[0].functionName).toBe('new Foo')
  })

  it('Firefox 风格 func@file:line:col 可解析', () => {
    const frames = parseStackTrace('Error: x\nfoo@/proj/app.ts:5:5')
    expect(frames).toHaveLength(1)
    expect(frames[0].functionName).toBe('foo')
    expect(frames[0].lineNumber).toBe(5)
  })

  it('无位置行（纯路径）可解析', () => {
    const frames = parseStackTrace('Error: x\n    at /proj/app.ts:7:3')
    expect(frames).toHaveLength(1)
    expect(frames[0].lineNumber).toBe(7)
  })
})

describe('StackAnalyzer（T549）', () => {
  it('rootFrame = 首个非 native 真实帧', () => {
    const a = stackAnalyzer.analyze(mkError('x', SYNTH_STACK))
    expect(a.rootFrame?.functionName).toBe('foo')
    expect(a.frames[0].id).toBe('frame-0')
  })

  it('全 native 时 rootFrame 回退首帧', () => {
    const e = new Error('x')
    e.stack = 'Error: x\n    at a (node:internal/x:1:1)\n    at b (node:internal/y:2:2)'
    const a = stackAnalyzer.analyze(e)
    expect(a.rootFrame?.functionName).toBe('a')
  })

  it('空栈 → rootFrame=null 且 suggestions 含无法解析', () => {
    const e = new Error('x')
    delete (e as { stack?: string }).stack
    const a = stackAnalyzer.analyze(e)
    expect(a.rootFrame).toBeNull()
    expect(a.entryPoint).toBeNull()
    expect(a.suggestions.join('')).toContain('无法解析')
    expect(a.isRecoverable).toBe(true)
  })

  it('不可恢复：out of memory 消息', () => {
    const e = new Error('JavaScript heap out of memory')
    e.stack = SYNTH_STACK.join('\n')
    expect(stackAnalyzer.analyze(e).isRecoverable).toBe(false)
  })

  it('不可恢复：Cannot find module', () => {
    const e = new Error("Cannot find module 'foo'")
    e.stack = SYNTH_STACK.join('\n')
    expect(stackAnalyzer.analyze(e).isRecoverable).toBe(false)
  })

  it('短栈无 handler → 不可恢复', () => {
    const e = new Error('plain failure')
    e.stack = 'Error: plain failure\n    at foo (/p/a.ts:1:1)'
    expect(stackAnalyzer.analyze(e).isRecoverable).toBe(false)
  })

  it('长链（>3 帧）→ 可恢复', () => {
    const e = new Error('plain failure')
    e.stack = [
      'Error: plain failure',
      '    at a (/p/a.ts:1:1)',
      '    at b (/p/a.ts:2:1)',
      '    at c (/p/a.ts:3:1)',
      '    at d (/p/a.ts:4:1)',
    ].join('\n')
    expect(stackAnalyzer.analyze(e).isRecoverable).toBe(true)
  })

  it('errorChain 首帧为 cause', () => {
    const a = stackAnalyzer.analyze(mkError('x', SYNTH_STACK))
    expect(a.errorChain[0].type).toBe('cause')
    expect(a.errorChain[0].description).toContain('foo')
  })

  it('函数名含 catch/error → handler 类型', () => {
    const e = new Error('x')
    e.stack = [
      'Error: x',
      '    at foo (/p/a.ts:1:1)',
      '    at handleError (/p/a.ts:2:1)',
      '    at catchAll (/p/a.ts:3:1)',
    ].join('\n')
    const types = stackAnalyzer.analyze(e).errorChain.map(c => c.type)
    expect(types).toContain('handler')
  })

  it('entryPoint 命中入口模式（main/App 等）', () => {
    const e = new Error('x')
    e.stack = [
      'Error: x',
      '    at worker (/srv/worker.ts:1:1)',
      '    at main (/srv/main.ts:2:1)',
    ].join('\n')
    const a = stackAnalyzer.analyze(e)
    expect(a.entryPoint?.functionName).toBe('main')
  })

  it('suggestions：is not a function / not defined / async 分支', () => {
    const e1 = new Error('obj.method is not a function')
    e1.stack = SYNTH_STACK.join('\n')
    expect(stackAnalyzer.analyze(e1).suggestions.join('')).toContain('检查对象类型')

    const e2 = new Error('myVar is not defined')
    e2.stack = SYNTH_STACK.join('\n')
    expect(stackAnalyzer.analyze(e2).suggestions.join('')).toContain('检查变量')

    const e3 = new Error('async operation failed')
    e3.stack = SYNTH_STACK.join('\n')
    expect(stackAnalyzer.analyze(e3).suggestions.join('')).toContain('await')
  })

  it('深栈（>10 帧）追加长链建议', () => {
    const lines = ['Error: deep']
    for (let i = 0; i < 12; i++) lines.push(`    at f${i} (/p/a.ts:${i + 1}:1)`)
    const e = new Error('deep')
    e.stack = lines.join('\n')
    expect(stackAnalyzer.analyze(e).suggestions.join('')).toContain('错误传播链较长')
  })

  it('未知错误回退默认建议', () => {
    const e = new Error('something odd happened')
    e.stack = SYNTH_STACK.join('\n')
    const s = stackAnalyzer.analyze(e).suggestions.join('')
    expect(s).toContain('第一个非 Node.js 模块')
  })

  it('实例与单例等价行为', () => {
    const inst = new StackAnalyzer()
    const e = mkError('x', SYNTH_STACK)
    expect(inst.analyze(e).frames.length).toBe(stackAnalyzer.analyze(e).frames.length)
  })
})

describe('getSourceContext（T549）', () => {
  it('正常行：before/line/after 与 highlightLine', async () => {
    const ctx = await getSourceContext(__filename, 2, 1, 1)
    expect(ctx).not.toBeNull()
    expect(ctx!.line).toContain('T549')
    expect(ctx!.highlightLine).toBe(2)
  })

  it('行号 0 / 负数 / 超大 → null', async () => {
    expect(await getSourceContext(__filename, 0)).toBeNull()
    expect(await getSourceContext(__filename, -3)).toBeNull()
    expect(await getSourceContext(__filename, 999999)).toBeNull()
  })

  it('文件不存在 → null', async () => {
    expect(await getSourceContext('/no/such/file.ts', 1)).toBeNull()
  })

  it('beforeLines=0 时 before 为空', async () => {
    const ctx = await getSourceContext(__filename, 3, 0, 0)
    expect(ctx).not.toBeNull()
    expect(ctx!.before).toHaveLength(0)
    expect(ctx!.after).toHaveLength(0)
  })
})

describe('ContextAnalyzer（T549）', () => {
  const SRC = (() => {
    const lines = Array.from({ length: 20 }, (_, i) => `const line${i + 1} = ${i + 1}`)
    lines[2] = "import React from 'react'"
    lines[3] = "const fs = require('fs')"
    lines[4] = 'items.forEach(async item => { await process(item) })'
    lines[5] = 'promise.then(res => handle(res))'
    lines[6] = 'if (!ready) { start() }'
    return new Map([['/proj/app.ts', lines.join('\n')]])
  })()

  const synthErr = () => {
    const e = new Error("Cannot read property 'x' of null")
    e.stack = SYNTH_STACK.join('\n')
    return e
  }

  it('relatedCode 命中源文件且 error line 标记正确', async () => {
    const ctx = await contextAnalyzer.analyze(synthErr(), SRC)
    expect(ctx.relatedCode.length).toBeGreaterThan(0)
    expect(ctx.relatedCode.some(r => r.reason === 'error line')).toBe(true)
    const errorLine = ctx.relatedCode.find(r => r.reason === 'error line')!
    expect(errorLine.startLine).toBe(5)
  })

  it('dependencies 提取 import 与 require', async () => {
    const ctx = await contextAnalyzer.analyze(synthErr(), SRC)
    const names = ctx.dependencies.map(d => d.name)
    expect(names).toContain('react')
    expect(names).toContain('fs')
    expect(ctx.dependencies.find(d => d.name === 'react')!.type).toBe('import')
  })

  it('suspiciousPatterns 命中 forEach / unhandled-promise 且按风险排序', async () => {
    const ctx = await contextAnalyzer.analyze(synthErr(), SRC)
    const names = ctx.suspiciousPatterns.map(p => p.pattern)
    expect(names).toContain('forEach-with-async')
    expect(names).toContain('unhandled-promise')
    const risks = ctx.suspiciousPatterns.map(p => p.risk)
    const order = { high: 0, medium: 1, low: 2 } as const
    const sorted = [...risks].sort((a, b) => order[a] - order[b])
    expect(risks).toEqual(sorted)
  })

  it('无源代码映射 → relatedCode 空但不崩溃', async () => {
    const ctx = await contextAnalyzer.analyze(synthErr())
    expect(ctx.relatedCode).toEqual([])
    expect(ctx.variables.length).toBeGreaterThan(0)
    expect(ctx.stateSnapshot.errorMessage).toContain('null')
  })

  it('stateSnapshot 含 errorLocation 与 environment', async () => {
    const ctx = await contextAnalyzer.analyze(synthErr(), SRC)
    const loc = ctx.stateSnapshot.errorLocation as { file: string; line: number }
    expect(loc.file).toBe('/proj/app.ts')
    expect(loc.line).toBe(5)
    expect(ctx.stateSnapshot.environment).toBeDefined()
  })

  it('variables 上限 10 且关键词标记 global', async () => {
    const e = new Error('process window document alpha beta gamma delta epsilon zeta eta theta')
    e.stack = SYNTH_STACK.join('\n')
    const ctx = await contextAnalyzer.analyze(e)
    expect(ctx.variables.length).toBeLessThanOrEqual(10)
    const proc = ctx.variables.find(v => v.name === 'process')
    if (proc) expect(proc.scope).toBe('global')
  })

  it('新实例与单例行为一致', async () => {
    const inst = new ContextAnalyzer()
    const a = await inst.analyze(synthErr(), SRC)
    const b = await contextAnalyzer.analyze(synthErr(), SRC)
    expect(a.relatedCode.length).toBe(b.relatedCode.length)
  })
})
