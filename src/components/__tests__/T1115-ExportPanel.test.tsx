/**
 * T1115 — ExportPanel / QuickExportButton 直测
 * 被测对象：src/components/ExportPanel.tsx（418 行）
 * 桩边界：仅桩外部边界 @/lib/export 的 DataExporter.export 与 downloadExport，
 * 组件内部状态/渲染逻辑全真跑，断言锁定当前真实行为（含怪癖）。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import type { ExportResult, ExportField } from '@/lib/export'

// ── mock 外部边界（vi.mock 提升，hoisted 计数器）──
const hoisted = vi.hoisted(() => ({
  exportCalls: [] as Array<{ data: unknown[]; config: Record<string, unknown> }>,
  exportImpl: null as null | ((data: unknown[], config: Record<string, unknown>) => Promise<ExportResult>),
  downloadCalls: [] as ExportResult[],
}))

vi.mock('@/lib/export', () => {
  class DataExporter {
    async export(
      data: Record<string, unknown>[],
      config: Record<string, unknown>,
    ): Promise<ExportResult> {
      hoisted.exportCalls.push({ data, config })
      if (hoisted.exportImpl) return hoisted.exportImpl(data, config)
      return {
        success: true,
        blob: new Blob(['x']),
        filename: String(config.filename ?? 'export'),
        rowCount: data.length,
      }
    }
  }
  const downloadExport = vi.fn((result: ExportResult) => {
    hoisted.downloadCalls.push(result)
  })
  return { DataExporter, downloadExport }
})

import { ExportPanel, QuickExportButton } from '../ExportPanel'

type Row = Record<string, unknown>

const fields: ExportField<Row>[] = [
  { key: 'name', label: '姓名' },
  { key: 'age', label: '年龄' },
  { key: 'city', label: '城市' },
]

const data: Row[] = [
  { name: '张三', age: 30, city: '北京' },
  { name: '李四', age: 25, city: '上海' },
  { name: '王五', age: 40, city: '广州' },
  { name: '赵六', age: 22, city: '深圳' },
  { name: '钱七', age: 35, city: '杭州' },
  { name: '孙八', age: 28, city: '成都' },
  { name: '周九', age: 33, city: '武汉' },
]

const fieldCb = (label: string) => {
  // 字段名同时出现在预览表头，须从含 checkbox 的 <label> 中定位（避免 getByText 多命中）
  const labels = [...document.querySelectorAll('label')].filter(
    (l) => l.querySelector('input[type="checkbox"]') && l.textContent?.includes(label),
  )
  const cb = labels[0]?.querySelector('input[type="checkbox"]') as HTMLInputElement
  return cb
}

beforeEach(() => {
  hoisted.exportCalls.length = 0
  hoisted.downloadCalls.length = 0
  hoisted.exportImpl = null
})
afterEach(() => cleanup())

describe('渲染与默认值', () => {
  // 锁定：默认标题“数据导出”带 📥 前缀，默认描述可见
  it('默认标题与描述', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByRole('heading').textContent).toContain('数据导出')
    expect(screen.getByText('选择要导出的字段和格式')).toBeTruthy()
  })

  // 锁定：自定义 title 覆盖且仍拼 📥 前缀（组件写死 📥 + title）
  it('自定义标题', () => {
    render(<ExportPanel data={data} fields={fields} title="导出成员" />)
    expect(screen.getByRole('heading').textContent).toContain('导出成员')
    expect(screen.getByRole('heading').textContent).toContain('📥')
  })

  // 锁定：自定义 description 覆盖默认文案
  it('自定义描述', () => {
    render(<ExportPanel data={data} fields={fields} description="仅导出已选字段" />)
    expect(screen.getByText('仅导出已选字段')).toBeTruthy()
    expect(screen.queryByText('选择要导出的字段和格式')).toBeNull()
  })

  // 怪癖：description='' 时 `{description && (...)}` 整段不渲染（falsy 短路）
  it('空描述不渲染', () => {
    const { container } = render(<ExportPanel data={data} fields={fields} description="" />)
    expect(screen.queryByText('选择要导出的字段和格式')).toBeNull()
    expect(container.querySelectorAll('p').length).toBeGreaterThanOrEqual(0)
    expect(screen.queryByText('仅导出已选字段')).toBeNull()
  })

  // 锁定：className 直接拼到最外层容器末尾
  it('自定义 className', () => {
    const { container } = render(<ExportPanel data={data} fields={fields} className="my-panel" />)
    expect((container.firstChild as HTMLElement).className).toContain('my-panel')
  })

  // 锁定：默认文件名 'export'，输入框 value 即该值
  it('默认文件名', () => {
    render(<ExportPanel data={data} fields={fields} />)
    const input = screen.getByPlaceholderText('输入文件名') as HTMLInputElement
    expect(input.value).toBe('export')
  })

  // 锁定：defaultFilename prop 初始化文件名状态
  it('自定义默认文件名', () => {
    render(<ExportPanel data={data} fields={fields} defaultFilename="members" />)
    expect((screen.getByPlaceholderText('输入文件名') as HTMLInputElement).value).toBe('members')
  })
})

describe('格式选择', () => {
  // 锁定：默认 formats=['xlsx','csv','json'] 三个按钮，xlsx 显示 📊 Excel
  it('默认三种格式按钮', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('📊 Excel')).toBeTruthy()
    expect(screen.getByText('📄 CSV')).toBeTruthy()
    expect(screen.getByText('📋 JSON')).toBeTruthy()
  })

  // 锁定：默认导出格式 = formats[0] = 'xlsx'，扩展名后缀 .xlsx
  it('默认扩展名 xlsx', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('.xlsx')).toBeTruthy()
  })

  // 锁定：点击 CSV 按钮切换 format，后缀变为 .csv
  it('切换到 CSV', () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText('📄 CSV'))
    expect(screen.getByText('.csv')).toBeTruthy()
  })

  // 锁定：点击 JSON 按钮切换 format，后缀变为 .json
  it('切换到 JSON', () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText('📋 JSON'))
    expect(screen.getByText('.json')).toBeTruthy()
  })

  // 锁定：'excel' 与 'xlsx' 同归一 —— 按钮显示 📊 Excel，后缀显示 .xlsx（两个判断条件均含 'excel'）
  it("excel 格式归一为 Excel 文案与 .xlsx 后缀", () => {
    render(<ExportPanel data={data} fields={fields} formats={['excel']} />)
    expect(screen.getByText('📊 Excel')).toBeTruthy()
    expect(screen.getByText('.xlsx')).toBeTruthy()
  })

  // 锁定：自定义 formats 只渲染传入的按钮，默认选中 formats[0]
  it('自定义 formats 只渲染传入项', () => {
    render(<ExportPanel data={data} fields={fields} formats={['csv']} />)
    expect(screen.queryByText('📊 Excel')).toBeNull()
    expect(screen.getByText('📄 CSV')).toBeTruthy()
    expect(screen.getByText('.csv')).toBeTruthy()
  })

  // 锁定：选中格式按钮为 cyan 实底（bg-cyan-600），未选中为 zinc 浅底
  it('选中格式按钮高亮样式', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('📊 Excel').className).toContain('bg-cyan-600')
    expect(screen.getByText('📄 CSV').className).toContain('bg-zinc-100')
  })
})

describe('字段选择器', () => {
  // 锁定：showFieldSelector 默认 true，渲染字段标签与 checkbox
  it('默认显示字段选择器', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getAllByText('姓名').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('年龄').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('选择字段 (3/3)')).toBeTruthy()
  })

  // 锁定：showFieldSelector=false 隐藏字段区（但内部选中状态仍按默认全选初始化）
  it('隐藏字段选择器', () => {
    render(<ExportPanel data={data} fields={fields} showFieldSelector={false} />)
    expect(screen.queryAllByRole('checkbox').length).toBe(0)
    // 怪癖：预览表仍存在且仍按全选字段渲染列（隐藏选择器 ≠ 字段为空）
    expect(screen.getByRole('columnheader', { name: '姓名' })).toBeTruthy()
  })

  // 锁定：defaultSelected=false 的字段初始未选，计数为 (2/3)
  it('defaultSelected=false 初始不选', () => {
    const f: ExportField<Row>[] = [
      { key: 'name', label: '姓名' },
      { key: 'age', label: '年龄', defaultSelected: false },
      { key: 'city', label: '城市' },
    ]
    render(<ExportPanel data={data} fields={f} />)
    expect(screen.getByText('选择字段 (2/3)')).toBeTruthy()
    expect(fieldCb('年龄').checked).toBe(false)
    expect(fieldCb('姓名').checked).toBe(true)
  })

  // 锁定：点击 checkbox 切换选中，计数实时增减
  it('切换单个字段', () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(fieldCb('年龄'))
    expect(screen.getByText('选择字段 (2/3)')).toBeTruthy()
    fireEvent.click(fieldCb('年龄'))
    expect(screen.getByText('选择字段 (3/3)')).toBeTruthy()
  })

  // 锁定：全选按钮在未全选时显示“全选”，点击全选
  it('点击全选', () => {
    const f: ExportField<Row>[] = [
      { key: 'name', label: '姓名', defaultSelected: false },
      { key: 'age', label: '年龄' },
      { key: 'city', label: '城市', defaultSelected: false },
    ]
    render(<ExportPanel data={data} fields={f} />)
    fireEvent.click(screen.getByText('全选'))
    expect(screen.getByText('选择字段 (3/3)')).toBeTruthy()
    expect(screen.queryByText('全选')).toBeNull()
  })

  // 锁定：全选状态下按钮文案为“取消全选”，点击清空全部选择
  it('点击取消全选清空', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('取消全选')).toBeTruthy()
    fireEvent.click(screen.getByText('取消全选'))
    expect(screen.getByText('选择字段 (0/3)')).toBeTruthy()
    expect(screen.getByText('全选')).toBeTruthy()
  })
})

describe('预览区', () => {
  // 锁定：showPreview 默认 true，渲染“数据预览 (前 5 条)”且按 previewRows=5 截断（默认）
  it('默认预览显示前 5 条', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('数据预览 (前 5 条)')).toBeTruthy()
    expect(screen.getAllByRole('row').length).toBe(6) // 表头 + 5 行
  })

  // 锁定：showPreview=false 不渲染预览表
  it('关闭预览', () => {
    render(<ExportPanel data={data} fields={fields} showPreview={false} />)
    expect(screen.queryByText(/数据预览/)).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  // 锁定：空数据时 previewData 为空，预览区整体不渲染（怪癖：不显示空表提示）
  it('空数据无预览', () => {
    render(<ExportPanel data={[]} fields={fields} />)
    expect(screen.queryByText(/数据预览/)).toBeNull()
    expect(screen.queryByRole('table')).toBeNull()
  })

  // 锁定：自定义 previewRows 影响标签文案与截断行数
  it('自定义 previewRows', () => {
    render(<ExportPanel data={data} fields={fields} previewRows={2} />)
    expect(screen.getByText('数据预览 (前 2 条)')).toBeTruthy()
    expect(screen.getAllByRole('row').length).toBe(3)
  })

  // 锁定：数据超过 previewRows 时显示“还有 N 条数据未显示...”
  it('超出显示剩余条数', () => {
    render(<ExportPanel data={data} fields={fields} previewRows={5} />)
    expect(screen.getByText('还有 2 条数据未显示...')).toBeTruthy()
  })

  // 锁定：数据未超过 previewRows 时不显示剩余提示
  it('未超出不显示剩余提示', () => {
    render(<ExportPanel data={data.slice(0, 3)} fields={fields} />)
    expect(screen.queryByText(/条数据未显示/)).toBeNull()
  })

  // 锁定：预览列只渲染已选字段（取消选中后表头/单元格同步消失）
  it('预览列随字段选择变化', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByRole('columnheader', { name: '城市' })).toBeTruthy()
    fireEvent.click(fieldCb('城市'))
    expect(screen.queryByRole('columnheader', { name: '城市' })).toBeNull()
    expect(screen.getByRole('columnheader', { name: '姓名' })).toBeTruthy()
  })

  // 锁定 formatCellValue：字符串原样、数字转字符串、null/undefined → '-'、boolean → 是/否、对象 → JSON
  it('单元格格式化：字符串/数字/null/布尔', () => {
    const rows: Row[] = [
      { name: '张三', age: 30, city: '北京', flag: null, active: true },
      { name: '李四', age: 25, city: '上海', flag: undefined, active: false },
    ]
    const f: ExportField<Row>[] = [
      { key: 'name', label: '姓名' },
      { key: 'age', label: '年龄' },
      { key: 'flag', label: '标志' },
      { key: 'active', label: '启用' },
    ]
    render(<ExportPanel data={rows} fields={f} />)
    expect(screen.getByText('张三')).toBeTruthy()
    expect(screen.getByText('30')).toBeTruthy()
    expect(screen.getAllByText('-').length).toBe(2)
    expect(screen.getByText('是')).toBeTruthy()
    expect(screen.getByText('否')).toBeTruthy()
  })

  // 锁定 formatCellValue：对象走 JSON.stringify（怪癖：数组同样被当对象 JSON 化）
  it('单元格格式化：对象 JSON 化', () => {
    const rows: Row[] = [{ name: '张三', meta: { a: 1 }, tags: ['x', 'y'] }]
    const f: ExportField<Row>[] = [
      { key: 'name', label: '姓名' },
      { key: 'meta', label: '元信息' },
      { key: 'tags', label: '标签' },
    ]
    render(<ExportPanel data={rows} fields={f} />)
    expect(screen.getByText('{"a":1}')).toBeTruthy()
    expect(screen.getByText('["x","y"]')).toBeTruthy()
  })

  // 怪癖：previewRows > data.length 时标签仍显示请求的 previewRows（文案与实际不一致，锁定）
  it('previewRows 大于数据量时文案仍按请求值', () => {
    render(<ExportPanel data={data.slice(0, 2)} fields={fields} previewRows={10} />)
    expect(screen.getByText('数据预览 (前 10 条)')).toBeTruthy()
    expect(screen.queryByText(/条数据未显示/)).toBeNull()
  })

  // 锁定：全部字段取消后预览表头为空（selectedFieldsList 为空数组），但预览区仍渲染（怪癖）
  it('全部取消后预览表头为空但预览区仍在', () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText('取消全选'))
    expect(screen.getByText('数据预览 (前 5 条)')).toBeTruthy()
    expect(screen.queryAllByRole('columnheader').length).toBe(0)
  })
})

describe('统计与导出按钮', () => {
  // 锁定：统计区显示总数与已选字段数，取消字段后已选数减少
  it('统计文案随选择变化', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('📊 共 7 条数据')).toBeTruthy()
    expect(screen.getByText('📋 已选 3 个字段')).toBeTruthy()
    fireEvent.click(fieldCb('城市'))
    expect(screen.getByText('📋 已选 2 个字段')).toBeTruthy()
  })

  // 锁定：导出按钮文案为“📥 导出 N 条数据”
  it('导出按钮文案带条数', () => {
    render(<ExportPanel data={data} fields={fields} />)
    expect(screen.getByText('📥 导出 7 条数据')).toBeTruthy()
  })

  // 锁定：空数据时按钮文案为“导出 0 条数据”
  it('空数据按钮文案为 0 条', () => {
    render(<ExportPanel data={[]} fields={fields} />)
    expect(screen.getByText('📥 导出 0 条数据')).toBeTruthy()
  })

  // 怪癖：未选任何字段时按钮 disabled 且点击不触发 exporter.export
  // （handleExport 虽有“请至少选择一个字段”的 error，但按钮 disabled 使该错误串不可达 —— 锁定）
  it('零字段选择时导出按钮禁用且不触发导出', async () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText('取消全选'))
    const btn = screen.getByText(/导出 7 条数据/).closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(0))
    // 怪癖：校验错误文案从未在 UI 出现（disabled 短路，dead error path）
    expect(screen.queryByText(/请至少选择一个字段/)).toBeNull()
  })

  // 锁定：有选中字段时按钮可用
  it('有选中字段时按钮可用', () => {
    render(<ExportPanel data={data} fields={fields} />)
    const btn = screen.getByText(/导出 7 条数据/).closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(false)
  })
})

describe('导出执行', () => {
  // 锁定：点击导出以 {filename, format, fields, selectedFields} 调用 exporter.export(data, config)
  it('导出调用参数正确', async () => {
    render(<ExportPanel data={data} fields={fields} defaultFilename="out" />)
    fireEvent.click(screen.getByText('📄 CSV'))
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    const call = hoisted.exportCalls[0]
    expect(call.data).toBe(data)
    expect(call.config.filename).toBe('out')
    expect(call.config.format).toBe('csv')
    expect(call.config.fields).toBe(fields)
    expect(call.config.selectedFields).toEqual(['name', 'age', 'city'])
  })

  // 锁定：selectedFields 按 Set 插入顺序，取消再勾选会把该字段移到末尾（怪癖）
  it('selectedFields 顺序为 Set 插入顺序', async () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(fieldCb('姓名')) // 删除 name
    fireEvent.click(fieldCb('姓名')) // 再添加 → 移到末尾
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.exportCalls[0].config.selectedFields).toEqual(['age', 'city', 'name'])
  })

  // 锁定：修改文件名输入后 config.filename 为输入值
  it('文件名输入后透传', async () => {
    render(<ExportPanel data={data} fields={fields} />)
    const input = screen.getByPlaceholderText('输入文件名')
    fireEvent.change(input, { target: { value: 'report-2026' } })
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.exportCalls[0].config.filename).toBe('report-2026')
  })

  // 锁定：导出成功后调用 downloadExport(result) 且触发 onExport(result)
  it('成功后下载并回调 onExport', async () => {
    const result: ExportResult = { success: true, filename: 'export.xlsx', rowCount: 7 }
    hoisted.exportImpl = async () => result
    const onExport = vi.fn()
    render(<ExportPanel data={data} fields={fields} onExport={onExport} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(onExport).toHaveBeenCalledTimes(1))
    expect(hoisted.downloadCalls).toEqual([result])
    expect(onExport).toHaveBeenCalledWith(result)
  })

  // 怪癖：导出失败（success=false 且无 error）显示兜底文案“导出失败”，且不下载、不回调
  it('失败无 error 显示兜底文案且不回调', async () => {
    hoisted.exportImpl = async () => ({ success: false })
    const onExport = vi.fn()
    render(<ExportPanel data={data} fields={fields} onExport={onExport} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText(/❌ 导出失败/)).toBeTruthy())
    expect(hoisted.downloadCalls.length).toBe(0)
    expect(onExport).not.toHaveBeenCalled()
    // 失败后 isExporting 恢复，按钮重新可用（finally 复位）
    const btn = screen.getByText(/导出 7 条数据/).closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(false)
  })

  // 锁定：导出失败带 error 时显示该 error 文案
  it('失败显示 result.error', async () => {
    hoisted.exportImpl = async () => ({ success: false, error: '磁盘空间不足' })
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText(/磁盘空间不足/)).toBeTruthy())
  })

  // 锁定：exporter 抛 Error 时显示 err.message
  it('抛 Error 显示 message', async () => {
    hoisted.exportImpl = async () => {
      throw new Error('网络中断')
    }
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText(/网络中断/)).toBeTruthy())
  })

  // 锁定：exporter 抛非 Error 时 catch 兜底为“导出失败”
  it('抛非 Error 兜底导出失败', async () => {
    hoisted.exportImpl = async () => {
      throw 'oops'
    }
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText(/❌ 导出失败/)).toBeTruthy())
  })

  // 锁定：导出进行中按钮禁用并显示“导出中...”，完成后恢复
  it('导出中禁用态与文案', async () => {
    let resolveExport!: (r: ExportResult) => void
    hoisted.exportImpl = () =>
      new Promise<ExportResult>((res) => {
        resolveExport = res
      })
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText('导出中...')).toBeTruthy())
    const btn = screen.getByText('导出中...').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    // 导出中再次点击不重复触发（disabled）
    fireEvent.click(btn)
    expect(hoisted.exportCalls.length).toBe(1)
    resolveExport({ success: true, filename: 'x.xlsx' })
    await waitFor(() => expect(screen.getByText(/导出 7 条数据/)).toBeTruthy())
    expect((screen.getByText(/导出 7 条数据/).closest('button') as HTMLButtonElement).disabled).toBe(false)
  })

  // 锁定：开始新一次导出时清掉旧 error（handleExport 先 setError(null)）
  it('再次导出清除旧错误', async () => {
    let n = 0
    hoisted.exportImpl = async () => {
      n += 1
      return n === 1 ? { success: false, error: '首次失败' } : { success: true, filename: 'x.xlsx' }
    }
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.getByText(/首次失败/)).toBeTruthy())
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(screen.queryByText(/首次失败/)).toBeNull())
  })

  // 锁定：无 onExport 回调时成功导出不抛错、仍下载
  it('无 onExport 时成功仍下载', async () => {
    render(<ExportPanel data={data} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 7 条数据/))
    await waitFor(() => expect(hoisted.downloadCalls.length).toBe(1))
  })

  // 锁定：空数据仍可点导出并透传空数组（组件不做空数据拦截）
  it('空数据可导出且 data 为空数组', async () => {
    render(<ExportPanel data={[]} fields={fields} />)
    fireEvent.click(screen.getByText(/导出 0 条数据/))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.exportCalls[0].data).toEqual([])
  })
})

describe('QuickExportButton', () => {
  // 锁定：渲染“📥 导出”文案按钮
  it('渲染导出按钮', () => {
    render(<QuickExportButton data={data} fields={fields} />)
    expect(screen.getByText('导出')).toBeTruthy()
    expect(screen.getAllByText(/📥/).length).toBeGreaterThanOrEqual(1)
  })

  // 锁定：点击后以 {filename, format, fields} 调用（无 selectedFields —— 与 ExportPanel 的关键差异）
  it('调用参数不含 selectedFields', async () => {
    render(<QuickExportButton data={data} fields={fields} filename="q" format="csv" />)
    fireEvent.click(screen.getByText('导出'))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    const cfg = hoisted.exportCalls[0].config
    expect(cfg.filename).toBe('q')
    expect(cfg.format).toBe('csv')
    expect(cfg.fields).toBe(fields)
    expect('selectedFields' in cfg).toBe(false)
  })

  // 锁定：默认 filename='export'、format='xlsx'
  it('默认参数', async () => {
    render(<QuickExportButton data={data} fields={fields} />)
    fireEvent.click(screen.getByText('导出'))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.exportCalls[0].config.filename).toBe('export')
    expect(hoisted.exportCalls[0].config.format).toBe('xlsx')
  })

  // 锁定：成功后 downloadExport + onExport 回调
  it('成功下载并回调', async () => {
    const result: ExportResult = { success: true, filename: 'export.xlsx' }
    hoisted.exportImpl = async () => result
    const onExport = vi.fn()
    render(<QuickExportButton data={data} fields={fields} onExport={onExport} />)
    fireEvent.click(screen.getByText('导出'))
    await waitFor(() => expect(onExport).toHaveBeenCalledWith(result))
    expect(hoisted.downloadCalls).toEqual([result])
  })

  // 怪癖：失败时静默吞掉（无 error 展示、无下载、无回调），按钮恢复可用
  it('失败静默无回调', async () => {
    hoisted.exportImpl = async () => ({ success: false, error: 'bad' })
    const onExport = vi.fn()
    render(<QuickExportButton data={data} fields={fields} onExport={onExport} />)
    fireEvent.click(screen.getByText('导出'))
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.downloadCalls.length).toBe(0)
    expect(onExport).not.toHaveBeenCalled()
    expect(screen.queryByText(/bad/)).toBeNull()
  })

  // 锁定：导出中显示“导出中...”且 disabled，完成后恢复
  it('导出中禁用态', async () => {
    let resolveExport!: (r: ExportResult) => void
    hoisted.exportImpl = () =>
      new Promise<ExportResult>((res) => {
        resolveExport = res
      })
    render(<QuickExportButton data={data} fields={fields} />)
    fireEvent.click(screen.getByText('导出'))
    await waitFor(() => expect(screen.getByText('导出中...')).toBeTruthy())
    const btn = screen.getByText('导出中...').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    resolveExport({ success: true })
    await waitFor(() => expect(screen.getByText('导出')).toBeTruthy())
  })

  // 锁定：className 拼到按钮上；空数据仍可点击导出（无 disabled 拦截）
  it('自定义 className 与空数据导出', async () => {
    render(<QuickExportButton data={[]} fields={fields} className="qbtn" />)
    const btn = screen.getByText('导出').closest('button') as HTMLButtonElement
    expect(btn.className).toContain('qbtn')
    expect(btn.disabled).toBe(false)
    fireEvent.click(btn)
    await waitFor(() => expect(hoisted.exportCalls.length).toBe(1))
    expect(hoisted.exportCalls[0].data).toEqual([])
  })
})
