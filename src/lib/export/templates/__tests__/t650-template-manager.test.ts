/**
 * @fileoverview T650 导出模板管理器聚焦测试
 * @description 覆盖 TemplateManager 的公开导出面：
 *              - 预设模板装载 / 按类型查询 / 默认模板查找
 *              - 自定义模板 CRUD（创建、更新、复制、删除）
 *              - Handlebars 渲染（缺省变量、缺失占位符、空数据）
 *              - 校验（必填字段缺失、语法错误）
 *              - 预览与导出（mock PDF/HTML 导出器作为边界）
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'

// 边界 mock：把 PDF/HTML 导出器替换成可控的假实现，避免在 jsdom 里跑真实
// jsPDF / Blob 渲染；模板管理自身的分支逻辑保持真实。
const pdfExportMock = vi.fn()
const htmlExportMock = vi.fn()

vi.mock('../../formats/pdf-exporter', () => ({
  PDFExporter: class {
    export = pdfExportMock
  },
}))

vi.mock('../../formats/html-exporter', () => ({
  HTMLExporter: class {
    export = htmlExportMock
  },
}))

import { TemplateManager } from '../template-manager'
import type { TemplateConfig } from '../template-manager'

describe('T650 TemplateManager', () => {
  let manager: TemplateManager

  beforeEach(() => {
    pdfExportMock.mockReset()
    htmlExportMock.mockReset()
    manager = new TemplateManager()
  })

  describe('预设模板装载', () => {
    it('初始化后应装载 6 个预设模板（3 PDF + 3 HTML）', () => {
      const templates = manager.getTemplates()
      expect(templates).toHaveLength(6)
      expect(templates.filter(t => t.type === 'pdf')).toHaveLength(3)
      expect(templates.filter(t => t.type === 'html')).toHaveLength(3)
      expect(templates.every(t => t.isDefault === true)).toBe(true)
      expect(templates.every(t => typeof t.createdAt === 'string')).toBe(true)
    })

    it('getTemplatesByType 应只返回该类型的模板', () => {
      const htmlTemplates = manager.getTemplatesByType('html')
      expect(htmlTemplates.length).toBeGreaterThan(0)
      expect(htmlTemplates.every(t => t.type === 'html')).toBe(true)
      expect(manager.getTemplatesByType('csv')).toHaveLength(0)
    })

    it('getDefaultTemplate 应返回该类型的默认模板，未知类型返回 undefined', () => {
      const def = manager.getDefaultTemplate('pdf')
      expect(def?.id).toBe('pdf-simple')
      expect(manager.getDefaultTemplate('xlsx')).toBeUndefined()
    })

    it('getTemplate 应按 id 取到模板，未知 id 返回 undefined', () => {
      expect(manager.getTemplate('pdf-simple')?.name).toBe('PDF - Simple Table')
      expect(manager.getTemplate('nope')).toBeUndefined()
    })
  })

  describe('自定义模板 CRUD', () => {
    it('createTemplate 应生成 custom_ 前缀 id 并落盘', () => {
      const created = manager.createTemplate({
        name: '我的模板',
        type: 'html',
        content: '<h1>{{title}}</h1>',
      })
      expect(created.id).toMatch(/^custom_/)
      expect(manager.getTemplate(created.id)?.name).toBe('我的模板')
      expect(manager.getTemplates()).toHaveLength(7)
    })

    it('updateTemplate 应更新字段但保留 id 与 createdAt', () => {
      const created = manager.createTemplate({
        name: '原名',
        type: 'html',
        content: 'x',
      })
      const updated = manager.updateTemplate(created.id, { name: '新名', content: 'y' })
      expect(updated?.name).toBe('新名')
      expect(updated?.id).toBe(created.id)
      expect(updated?.createdAt).toBe(created.createdAt)
      // updatedAt 是 ISO 时间戳（毫秒精度），只断言它不早于 createdAt
      expect(
        new Date(updated!.updatedAt!).getTime()
      ).toBeGreaterThanOrEqual(new Date(created.createdAt!).getTime())
    })

    it('updateTemplate 对不存在的 id 应返回 null', () => {
      expect(manager.updateTemplate('missing', { name: 'x' })).toBeNull()
    })

    it('deleteTemplate 对默认模板应抛错，对自定义模板应删除成功', () => {
      expect(() => manager.deleteTemplate('pdf-simple')).toThrow('Cannot delete default templates')
      const created = manager.createTemplate({ name: 'x', type: 'csv', content: 'x' })
      expect(manager.deleteTemplate(created.id)).toBe(true)
      expect(manager.getTemplate(created.id)).toBeUndefined()
      expect(manager.deleteTemplate('missing')).toBe(false)
    })

    it('duplicateTemplate 应复制内容并生成新 id、名称加 (Copy) 后缀', () => {
      const dup = manager.duplicateTemplate('html-light')
      expect(dup).not.toBeNull()
      expect(dup?.id).toMatch(/^custom_/)
      expect(dup?.name).toBe('HTML - Light Theme (Copy)')
      expect(dup?.isDefault).toBe(false)
      expect(dup?.content).toBe('{{{content}}}')
      expect(manager.getTemplate(dup!.id)).toBeDefined()
    })

    it('duplicateTemplate 传 newName 应使用新名称；未知 id 返回 null', () => {
      expect(manager.duplicateTemplate('html-light', '副本')?.name).toBe('副本')
      expect(manager.duplicateTemplate('missing')).toBeNull()
    })
  })

  describe('renderTemplate（Handlebars 渲染）', () => {
    it('应渲染模板内的占位符', () => {
      const created = manager.createTemplate({
        name: 't',
        type: 'html',
        content: '<h1>{{title}}</h1><span>{{totalCount}}</span>',
      })
      const out = manager.renderTemplate(created.id, {
        data: [{ a: 1 }],
        title: '报表',
      })
      expect(out).toContain('<h1>报表</h1>')
      expect(out).toContain('<span>1</span>')
    })

    it('缺失的占位符应渲染为空字符串而不是抛错', () => {
      const created = manager.createTemplate({
        name: 't',
        type: 'html',
        content: 'A{{missingVar}}B',
      })
      expect(manager.renderTemplate(created.id, { data: [] })).toBe('AB')
    })

    it('totalCount 缺省时应由 data 长度推导；data 为空时为 0', () => {
      const created = manager.createTemplate({
        name: 't',
        type: 'html',
        content: '{{totalCount}}',
      })
      expect(manager.renderTemplate(created.id, { data: [{}, {}] })).toBe('2')
      expect(manager.renderTemplate(created.id, { data: [] })).toBe('0')
    })

    it('显式传入的 variables 应覆盖默认推导值', () => {
      const created = manager.createTemplate({
        name: 't',
        type: 'html',
        content: '{{totalCount}}|{{custom}}',
      })
      const out = manager.renderTemplate(created.id, {
        data: [{}, {}],
        totalCount: 99,
        custom: 'X',
      })
      expect(out).toBe('99|X')
    })

    it('对不存在的模板 id 应抛出 Template not found', () => {
      expect(() => manager.renderTemplate('missing', { data: [] })).toThrow(
        'Template not found: missing'
      )
    })
  })

  describe('validateTemplate', () => {
    it('合法模板应返回 valid 且无 errors', () => {
      const result = manager.validateTemplate({
        id: 'x',
        name: 'ok',
        type: 'html',
        content: '<p>{{a}}</p>',
      })
      expect(result.valid).toBe(true)
      expect(result.errors).toEqual([])
    })

    it('缺 name/type/content 应各自报错', () => {
      const result = manager.validateTemplate({ id: 'x' } as TemplateConfig)
      expect(result.valid).toBe(false)
      expect(result.errors).toContain('Template name is required')
      expect(result.errors).toContain('Template type is required')
      expect(result.errors).toContain('Template content is required')
    })

    it('内容语法错误应被捕获并记入 errors', () => {
      const result = manager.validateTemplate({
        id: 'x',
        name: 'bad',
        type: 'html',
        content: '{{#if unclosed}}',
      })
      expect(result.valid).toBe(false)
      expect(result.errors.some(e => e.startsWith('Template syntax error:'))).toBe(true)
    })
  })

  describe('previewTemplate', () => {
    it('HTML 模板应返回 html 预览', async () => {
      htmlExportMock.mockResolvedValue({ success: true, html: '<table></table>' })
      const result = await manager.previewTemplate('html-light', [{ id: 1 }])
      expect(result.success).toBe(true)
      expect(result.preview).toBe('<table></table>')
      expect(htmlExportMock).toHaveBeenCalledTimes(1)
    })

    it('PDF 模板不支持预览，应返回 success=false 与错误信息', async () => {
      const result = await manager.previewTemplate('pdf-simple', [])
      expect(result.success).toBe(false)
      expect(result.error).toContain('Preview not supported for template type: pdf')
    })

    it('未知模板 id 应返回 success=false', async () => {
      const result = await manager.previewTemplate('missing', [])
      expect(result.success).toBe(false)
      expect(result.error).toBe('Template not found: missing')
    })
  })

  describe('exportWithTemplate', () => {
    it('HTML 模板导出成功时应返回 blob 与 filename', async () => {
      const blob = new Blob(['<html></html>'], { type: 'text/html' })
      htmlExportMock.mockResolvedValue({ success: true, blob, html: '<html></html>' })
      const result = await manager.exportWithTemplate('html-light', [{ id: 1 }], {
        filename: 'out.html',
      })
      expect(result.success).toBe(true)
      expect(result.filename).toBe('out.html')
      expect(result.blob).toBe(blob)
    })

    it('导出器返回失败时应透传 error 且 success=false', async () => {
      htmlExportMock.mockResolvedValue({ success: false, error: 'boom' })
      const result = await manager.exportWithTemplate('html-light', [], { filename: 'x.html' })
      expect(result.success).toBe(false)
      expect(result.error).toBe('boom')
    })

    it('PDF 模板应走 PDF 导出器', async () => {
      const blob = new Blob(['%PDF'], { type: 'application/pdf' })
      pdfExportMock.mockResolvedValue({ success: true, blob, filename: 'x.pdf' })
      const result = await manager.exportWithTemplate('pdf-simple', [{ id: 1 }], {
        filename: 'x.pdf',
      })
      expect(result.success).toBe(true)
      expect(pdfExportMock).toHaveBeenCalledTimes(1)
      expect(htmlExportMock).not.toHaveBeenCalled()
    })

    it('不支持的模板类型（csv）应返回 success=false 与明确错误', async () => {
      const created = manager.createTemplate({ name: 'c', type: 'csv', content: 'x' })
      const result = await manager.exportWithTemplate(created.id, [], { filename: 'x.csv' })
      expect(result.success).toBe(false)
      expect(result.error).toBe('Unsupported template type: csv')
    })

    it('未知模板 id 应返回 success=false 且不触发导出器', async () => {
      const result = await manager.exportWithTemplate('missing', [], { filename: 'x' })
      expect(result.success).toBe(false)
      expect(result.error).toBe('Template not found: missing')
      expect(htmlExportMock).not.toHaveBeenCalled()
      expect(pdfExportMock).not.toHaveBeenCalled()
    })

    it('导出器抛异常时应被捕获为 success=false', async () => {
      htmlExportMock.mockRejectedValue(new Error('explode'))
      const result = await manager.exportWithTemplate('html-light', [], { filename: 'x.html' })
      expect(result.success).toBe(false)
      expect(result.error).toBe('explode')
    })
  })

  describe('compileTemplate', () => {
    it('应返回可调用的 Handlebars 委托函数', () => {
      const fn = manager.compileTemplate('Hello {{name}}')
      expect(typeof fn).toBe('function')
      expect(fn({ name: 'World' })).toBe('Hello World')
    })
  })
})
