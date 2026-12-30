/**
 * ToolExecutor 单元测试 (R353-A)
 *
 * 覆盖：
 * - getInstance() 单例语义
 * - execute() 返回结构（success / content[0].type / text 内容）
 * - 空参数对象 {}
 */

import { describe, it, expect } from 'vitest'

import { ToolExecutor } from '@/lib/tools/executor'

describe('ToolExecutor', () => {
  describe('getInstance', () => {
    it('多次调用返回同一实例（单例）', () => {
      const a = ToolExecutor.getInstance()
      const b = ToolExecutor.getInstance()

      expect(a).toBeDefined()
      expect(b).toBeDefined()
      expect(a).toBe(b)
      expect(a).toBeInstanceOf(ToolExecutor)
    })
  })

  describe('execute', () => {
    it('返回 content[0].type === "text" 且 text 包含工具名', async () => {
      const result = await ToolExecutor.execute('my_tool', { foo: 'bar' })

      expect(result).toBeDefined()
      expect(Array.isArray(result.content)).toBe(true)
      expect(result.content.length).toBeGreaterThan(0)

      const first = result.content[0]
      expect(first.type).toBe('text')
      expect(typeof first.text).toBe('string')
      expect(first.text).toContain('my_tool')
      expect(first.text).toContain('executed successfully')
    })

    it('支持空参数对象 {}', async () => {
      const result = await ToolExecutor.execute('empty_tool', {})

      expect(result.content[0].type).toBe('text')
      expect(result.content[0].text).toContain('empty_tool')
    })

    it('返回的 result 上 isError 未被置为 true', async () => {
      const result = await ToolExecutor.execute('another_tool', { a: 1 })

      expect(result.isError).not.toBe(true)
    })

    it('不同工具名产出不同的 text', async () => {
      const r1 = await ToolExecutor.execute('tool_a', {})
      const r2 = await ToolExecutor.execute('tool_b', {})

      expect(r1.content[0].text).toContain('tool_a')
      expect(r1.content[0].text).not.toContain('tool_b')
      expect(r2.content[0].text).toContain('tool_b')
      expect(r2.content[0].text).not.toContain('tool_a')
    })
  })
})
