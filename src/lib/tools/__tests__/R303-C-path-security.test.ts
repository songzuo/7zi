/**
 * R303-C — 工具执行器路径校验加固
 *
 * 覆盖 4 项真实缺陷：
 * 1. `PathSecurity.validatePath` 的前缀校验可被绕过（`/tmpfoo/x.txt` 曾被放行）
 * 2. 非字符串入参（`path.normalize(undefined)` 抛 TypeError）不得抛异常
 * 3. `ToolExecutor.execute` 的 `args.path as string` 强制断言无运行时校验，
 *    非法参数必须返回结构化 `{ isError: true }` 而不是抛异常
 * 4. `BLOCKED_PATTERNS` 中 `/\.\./` 会拦掉含 `..` 的合法文件名（语义保持不变，锁定现状）
 *
 * 注意：临时目录一律用 `os.tmpdir()` 取真实路径，不硬编码 `/tmp` 字符串。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { promises as fs } from 'fs'
import path from 'path'
import os from 'os'
import { FileTools, PathSecurity, ToolExecutor } from '../executor'

/** 临时目录的真实路径（不硬编码 `/tmp`） */
const TMP_ROOT = path.resolve(os.tmpdir())

describe('R303-C-1 · validatePath 前缀绕过加固', () => {
  it('应放行 baseDir 自身', () => {
    expect(PathSecurity.validatePath(TMP_ROOT).valid).toBe(true)
  })

  it('应放行 baseDir 之内的一级子路径', () => {
    const result = PathSecurity.validatePath(path.join(TMP_ROOT, 'x.txt'))
    expect(result.valid).toBe(true)
  })

  it('应放行 baseDir 之内��深子路径', () => {
    const result = PathSecurity.validatePath(path.join(TMP_ROOT, 'a', 'b', 'c', 'x.txt'))
    expect(result.valid).toBe(true)
  })

  it('应拦截「前缀相同但不在其内」的兄弟目录（如 tmpfoo）', () => {
    // 旧实现：path.resolve(baseDir, p).startsWith(baseDir) → true（放行）
    // 新实现：必须是 baseDir 之内 → false
    const sibling = `${TMP_ROOT}foo/x.txt`
    const result = PathSecurity.validatePath(sibling)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('outside allowed directories')
  })

  it('应拦截 cwd 的同前缀兄弟目录', () => {
    const sibling = `${process.cwd()}-evil/x.txt`
    const result = PathSecurity.validatePath(sibling)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('outside allowed directories')
  })

  it('应拦截完全无关的绝对路径', () => {
    const result = PathSecurity.validatePath('/some/other/path/test.txt')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('outside allowed directories')
  })

  it('应放行 cwd 之内的工作区路径', () => {
    const result = PathSecurity.validatePath(path.join(process.cwd(), 'src', 'index.ts'))
    expect(result.valid).toBe(true)
  })

  it('相对路径应基于允许目录解析并放行', () => {
    const result = PathSecurity.validatePath('relative-file.txt')
    expect(result.valid).toBe(true)
  })
})

describe('R303-C-2 · 非字符串入参不得抛异常', () => {
  it('validatePath(undefined) 返回 valid:false 且带 error', () => {
    const result = PathSecurity.validatePath(undefined)
    expect(result.valid).toBe(false)
    expect(result.error).toBeTruthy()
    expect(result.error).toContain('must be a string')
  })

  it('validatePath(null) 返回 valid:false 且带 error', () => {
    const result = PathSecurity.validatePath(null)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('null')
  })

  it('validatePath(number) 返回 valid:false 且带 error', () => {
    const result = PathSecurity.validatePath(123)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('number')
  })

  it('validatePath(object) 返回 valid:false 且不抛异常', () => {
    expect(() => PathSecurity.validatePath({ path: '/tmp/x' })).not.toThrow()
    const result = PathSecurity.validatePath({ path: '/tmp/x' })
    expect(result.valid).toBe(false)
  })

  it('validatePath(数组) 返回 valid:false 且不抛异常', () => {
    expect(() => PathSecurity.validatePath(['/tmp/x'])).not.toThrow()
    expect(PathSecurity.validatePath(['/tmp/x']).valid).toBe(false)
  })

  it('readFile 非字符串 path 返回 isError 结果而非抛出', async () => {
    const result = await FileTools.readFile(123)
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('must be a string')
  })

  it('writeFile 非字符串 path 返回 isError 结果而非抛出', async () => {
    const result = await FileTools.writeFile(undefined, 'content')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('must be a string')
  })

  it('writeFile 非字符串 content 返回 isError 结果而非写出文件', async () => {
    const target = path.join(TMP_ROOT, `r303c-nonstring-${Date.now()}.txt`)
    const result = await FileTools.writeFile(target, 42 as unknown as string)
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Content must be a string')
    await expect(fs.access(target)).rejects.toThrow()
  })

  it('listFiles 非字符串 path 返回 isError 结果而非抛出', async () => {
    const result = await FileTools.listFiles(null)
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('must be a string')
  })
})

describe('R303-C-3 · ToolExecutor.execute 参数运行时校验', () => {
  let testDir: string

  beforeEach(async () => {
    testDir = path.join(TMP_ROOT, `r303c-exec-${Date.now()}-${Math.random().toString(36).slice(2)}`)
    await fs.mkdir(testDir, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(testDir, { recursive: true, force: true })
  })

  it('read_file 传数字 path 返回结构化错误且不抛异常', async () => {
    let result
    await expect(async () => {
      result = await ToolExecutor.execute('read_file', { path: 123 })
    }).not.toThrow()
    expect(result?.isError).toBe(true)
    expect(result?.content[0].type).toBe('text')
    expect(result?.content[0].text).toContain('Invalid arguments')
  })

  it('read_file 缺 path 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('read_file', {})
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`path` must be a string')
  })

  it('read_file 传 null path 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('read_file', { path: null })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('null')
  })

  it('read_file 传非法 offset 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('read_file', {
      path: path.join(testDir, 'a.txt'),
      offset: 'two',
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`offset` must be a number')
  })

  it('read_file 传非法 limit 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('read_file', {
      path: path.join(testDir, 'a.txt'),
      limit: {},
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`limit` must be a number')
  })

  it('write_file 缺 content 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('write_file', { path: path.join(testDir, 'b.txt') })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`content` must be a string')
  })

  it('write_file 传数字 path 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('write_file', { path: 123, content: 'x' })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Invalid arguments')
  })

  it('list_files 传数字 path 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('list_files', { path: 42 })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`path` must be a string')
  })

  it('exec_command 传数字 command 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('exec_command', { command: 123 })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`command` must be a string')
  })

  it('exec_command 传非法 timeout 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('exec_command', {
      command: 'echo hi',
      timeout: 'soon',
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`timeout` must be a number')
  })

  it('web_search 缺 query 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('web_search', {})
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`query` must be a string')
  })

  it('web_fetch 非法 extractMode 返回结构化错误', async () => {
    const result = await ToolExecutor.execute('web_fetch', {
      url: 'https://example.com',
      extractMode: 'html',
    })
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('`extractMode` must be')
  })

  it('合法参数仍然正常工作（回归）', async () => {
    const target = path.join(testDir, 'ok.txt')
    const writeResult = await ToolExecutor.execute('write_file', { path: target, content: 'hello' })
    expect(writeResult.isError).toBeUndefined()

    const readResult = await ToolExecutor.execute('read_file', { path: target })
    expect(readResult.isError).toBeUndefined()
    expect(readResult.content[0].text).toBe('hello')

    const listResult = await ToolExecutor.execute('list_files', { path: testDir })
    expect(listResult.isError).toBeUndefined()
  })

  it('未知工具仍返回 Unknown tool（回归）', async () => {
    const result = await ToolExecutor.execute('unknown_tool', {})
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Unknown tool')
  })
})

describe('R303-C-4 · BLOCKED_PATTERNS 现状锁定（语义保持不变）', () => {
  it('含 `..` 的文件名被拦掉（`a..b.txt`）', () => {
    const result = PathSecurity.validatePath(path.join(TMP_ROOT, 'a..b.txt'))
    expect(result.valid).toBe(false)
    expect(result.error).toContain('blocked pattern')
  })

  it('含 `~` 的路径被拦掉', () => {
    const result = PathSecurity.validatePath('~/notes.txt')
    expect(result.valid).toBe(false)
    expect(result.error).toContain('blocked pattern')
  })

  it('`/etc/passwd` 被拦掉', () => {
    const result = PathSecurity.validatePath('/etc/passwd')
    expect(result.valid).toBe(false)
  })

  it('`.ssh/` 被拦掉', () => {
    const result = PathSecurity.validatePath(path.join(TMP_ROOT, '.ssh', 'id_rsa'))
    expect(result.valid).toBe(false)
    expect(result.error).toContain('blocked pattern')
  })

  it('`.aws/` 被拦掉', () => {
    const result = PathSecurity.validatePath(path.join(TMP_ROOT, '.aws', 'credentials'))
    expect(result.valid).toBe(false)
    expect(result.error).toContain('blocked pattern')
  })

  it('`..` 形式的父目录穿越被拦掉', () => {
    // 注意：BLOCKED_PATTERNS 匹配的是**原始入参字符串**，
    // 因此这里必须保留字面量 `..`（path.join 会把它规范化掉）。
    const result = PathSecurity.validatePath(`${TMP_ROOT}/../evil.txt`)
    expect(result.valid).toBe(false)
    expect(result.error).toContain('blocked pattern')
  })

  it('含 `..` 的文件即使写在允许目录内也无法写入（现状锁定）', async () => {
    const target = path.join(TMP_ROOT, `a..b-${Date.now()}.txt`)
    const result = await FileTools.writeFile(target, 'x')
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toContain('Security error')
    await expect(fs.access(target)).rejects.toThrow()
  })

  it('不含特殊模式的普通文件名仍可读写（回归）', async () => {
    const target = path.join(TMP_ROOT, `r303c-plain-${Date.now()}.txt`)
    const writeResult = await FileTools.writeFile(target, 'plain content')
    expect(writeResult.isError).toBeUndefined()

    const readResult = await FileTools.readFile(target)
    expect(readResult.isError).toBeUndefined()
    expect(readResult.content[0].text).toBe('plain content')

    await fs.rm(target, { force: true })
  })
})
