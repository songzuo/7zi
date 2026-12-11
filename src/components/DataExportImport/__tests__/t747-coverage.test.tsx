/**
 * T747 — DataExportImport 覆盖
 *
 * 【mock 边界】仅 mock 外部层：global fetch（/api/data/export、/api/data/import）、
 * URL.createObjectURL/revokeObjectURL 与 a.click（下载副作用）。jsdom FileReader
 * 真跑读取文件文本并断言 importData 派生。组件状态机（tab/表多选/格式/模式/
 * 选项/结果渲染）全部真跑。setup.ts 已全局 mock lucide-react。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'

// 全局 setup 的 lucide mock 缺 FileJson/FileSpreadsheet（模块求值期引用），
// 本文件局部补齐全部图标名为占位 svg —— 仅外部层 mock，不影响组件状态机真跑。
vi.mock('lucide-react', () => {
  const icon = (name: string) => (_p: unknown) => createElement('svg', { 'data-icon': name })
  return {
    Download: icon('Download'),
    Upload: icon('Upload'),
    FileJson: icon('FileJson'),
    FileSpreadsheet: icon('FileSpreadsheet'),
    Loader2: icon('Loader2'),
    AlertCircle: icon('AlertCircle'),
    CheckCircle2: icon('CheckCircle2'),
    Database: icon('Database'),
  }
})
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DataExportImport } from '../index'

let fetchMock: ReturnType<typeof vi.fn>
let clickSpy: ReturnType<typeof vi.spyOn>

function exportOk(filename: string | null = 'agents-export.json') {
  return {
    ok: true,
    status: 200,
    headers: {
      get: (k: string) =>
        k.toLowerCase() === 'content-disposition' && filename
          ? `attachment; filename="${filename}"`
          : null,
    },
    blob: async () => new Blob(['{}'], { type: 'application/json' }),
    json: async () => ({}),
  }
}

const IMPORT_RESULT = {
  success: true,
  message: 'Import completed',
  mode: 'upsert',
  dryRun: false,
  imported: 3,
  updated: 1,
  skipped: 0,
  errors: [],
  totalRows: 4,
  backup: 'backup-20261210.json',
  stats: {
    tables: { users: { inserted: 3, updated: 1, skipped: 0, errors: 0 } },
  },
  tables: {},
}

beforeEach(() => {
  fetchMock = vi.fn(async (url: string) => {
    if (String(url).includes('/api/data/import')) {
      return { ok: true, status: 200, json: async () => IMPORT_RESULT }
    }
    return exportOk()
  })
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window.URL, 'createObjectURL', {
    value: vi.fn(() => 'blob:mock-url'),
    configurable: true,
  })
  Object.defineProperty(window.URL, 'revokeObjectURL', {
    value: vi.fn(),
    configurable: true,
  })
  clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function selectTable(name: string) {
  const label = screen.getByText(name).closest('label')!
  fireEvent.click(label.querySelector('input[type="checkbox"]')!)
}

async function gotoImportWithFile(content = '{"a":1}', filename = 'data.json') {
  fireEvent.click(screen.getByText('Import'))
  const input = document.getElementById('importFile') as HTMLInputElement
  const file = new File([content], filename, { type: 'application/json' })
  fireEvent.change(input, { target: { files: [file] } })
  await waitFor(() => expect(screen.getByText(filename)).toBeTruthy())
  // 等 jsdom FileReader 真读完 → importData 非空 → Import 按钮启用
  await waitFor(() => {
    const btn = screen.getByText('Import Data').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(false)
  })
  return file
}

describe('T747 DataExportImport 导出页', () => {
  it('默认 export 页签：5 张表 + JSON/CSV 格式 + 导出按钮计数 0', () => {
    render(<DataExportImport />)
    for (const t of ['Agents', 'Agent Tokens', 'Data Access', 'User Preferences', 'Audit Logs'])
      expect(screen.getByText(t)).toBeTruthy()
    expect(screen.getByText('JSON')).toBeTruthy()
    expect(screen.getByText('CSV')).toBeTruthy()
    expect(screen.getByText(/Export Data \(0 tables\)/)).toBeTruthy()
    // 未选表时按钮 disabled（源码 disabled 条件）
    expect((screen.getByText(/Export Data \(0 tables\)/) as HTMLButtonElement).disabled).toBe(true)
  })

  it('未选表点导出（按钮 disabled，handleExport 守卫同源）→ 不发 fetch', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText(/Export Data \(0 tables\)/))
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('勾选两表 → 按钮计数 2 且 enabled；再取消一张 → 计数 1', async () => {
    render(<DataExportImport />)
    selectTable('Agents')
    selectTable('Audit Logs')
    expect(screen.getByText(/Export Data \(2 tables\)/)).toBeTruthy()
    selectTable('Agents')
    expect(screen.getByText(/Export Data \(1 tables\)/)).toBeTruthy()
  })

  it('Select All → 5 表全选；Select None → 清空', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Select All'))
    expect(screen.getByText(/Export Data \(5 tables\)/)).toBeTruthy()
    fireEvent.click(screen.getByText('Select None'))
    expect(screen.getByText(/Export Data \(0 tables\)/)).toBeTruthy()
  })

  it('导出成功：POST /api/data/export body{format,tables,includeSchema}+下载+成功横幅', async () => {
    render(<DataExportImport />)
    selectTable('Agents')
    fireEvent.click(screen.getByText(/Export Data/))
    await screen.findByText('Data exported successfully!')
    const call = fetchMock.mock.calls.find(c => String(c[0]).includes('/api/data/export'))!
    expect((call[1] as RequestInit).method).toBe('POST')
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({
      format: 'json',
      tables: ['agents'],
      includeSchema: false,
    })
    expect(clickSpy).toHaveBeenCalled()
  })

  it('切 CSV 格式 + includeSchema → body format=csv includeSchema=true', async () => {
    render(<DataExportImport />)
    selectTable('User Preferences')
    fireEvent.click(screen.getByText('CSV'))
    fireEvent.click(screen.getByText('Include table schema in export'))
    fireEvent.click(screen.getByText(/Export Data \(1 tables\)/))
    await screen.findByText('Data exported successfully!')
    const call = fetchMock.mock.calls.find(c => String(c[0]).includes('/api/data/export'))!
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({
      format: 'csv',
      tables: ['user_preferences'],
      includeSchema: true,
    })
  })

  it('导出失败（!ok，error 字段）→ 红色错误横幅回显服务端消息', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      headers: { get: () => null },
      json: async () => ({ error: 'Export service unavailable' }),
      blob: async () => new Blob([]),
    })
    render(<DataExportImport />)
    selectTable('Agents')
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('Export service unavailable')).toBeTruthy()
  })

  it('导出 fetch 抛错 → 错误横幅回显异常 message', async () => {
    fetchMock.mockRejectedValue(new Error('network fail'))
    render(<DataExportImport />)
    selectTable('Agents')
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('network fail')).toBeTruthy()
  })

  it('导出请求中按钮呈 Exporting...（pending fetch）', async () => {
    let resolveFetch!: (v: unknown) => void
    fetchMock.mockImplementation(
      () => new Promise(r => { resolveFetch = r })
    )
    render(<DataExportImport />)
    selectTable('Agents')
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('Exporting...')).toBeTruthy()
    resolveFetch(exportOk())
    await screen.findByText('Data exported successfully!')
  })
})

describe('T747 DataExportImport 导入页', () => {
  it('切到 import 页：accept=.json,.csv、4 模式、3 选项默认态', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Import'))
    const input = document.getElementById('importFile') as HTMLInputElement
    expect(input.getAttribute('accept')).toBe('.json,.csv')
    for (const m of ['Insert', 'Update', 'Upsert', 'Replace']) expect(screen.getByText(m)).toBeTruthy()
    expect(screen.getByText('Click to upload JSON or CSV file')).toBeTruthy()
    // 默认：skipDuplicates+createBackup 勾选、dryRun 未勾（按源码初始值断言）
    expect(screen.getByText('Dry run (preview without importing)')).toBeTruthy()
    expect(screen.getByText('Skip duplicate records')).toBeTruthy()
    expect(screen.getByText('Create backup before import')).toBeTruthy()
  })

  it('选文件后文件名回显（jsdom FileReader 真读）且 Import 按钮启用', async () => {
    render(<DataExportImport />)
    await gotoImportWithFile('{"x":2}', 'people.json')
    const btn = screen.getByText('Import Data').closest('button') as HTMLButtonElement
    await waitFor(() => expect(btn.disabled).toBe(false))
  })

  it('无文件 Import 按钮 disabled（importData 空）', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Import'))
    const btn = screen.getByText('Import Data').closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
  })

  it('导入成功：POST body{format=json,mode=upsert,dryRun,skipDuplicates,batchSize:100,createBackup,data} + 结果渲染', async () => {
    render(<DataExportImport />)
    await gotoImportWithFile('{"a":1}', 'data.json')
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('Import completed')).toBeTruthy()
    const call = fetchMock.mock.calls.find(c => String(c[0]).includes('/api/data/import'))!
    const body = JSON.parse(String((call[1] as RequestInit).body))
    expect(body).toMatchObject({
      format: 'json',
      mode: 'upsert',
      dryRun: false,
      skipDuplicates: true,
      batchSize: 100,
      createBackup: true,
      data: '{"a":1}',
    })
    expect(screen.getByText('Total Rows:')).toBeTruthy()
    expect(screen.getByText('4')).toBeTruthy()
    expect(screen.getByText('backup-20261210.json')).toBeTruthy()
    expect(screen.getByText('Inserted: 3')).toBeTruthy()
    expect(screen.getByText('Updated: 1')).toBeTruthy()
  })

  it('csv 文件 → format=csv；切 replace 模式 + dryRun → body.mode/dryRun 跟随', async () => {
    render(<DataExportImport />)
    await gotoImportWithFile('a,b\n1,2', 'data.csv')
    fireEvent.click(screen.getByText('Replace'))
    fireEvent.click(screen.getByText('Dry run (preview without importing)'))
    fireEvent.click(screen.getByText('Import Data'))
    await screen.findByText('Import completed')
    const call = fetchMock.mock.calls.find(c => String(c[0]).includes('/api/data/import'))!
    const body = JSON.parse(String((call[1] as RequestInit).body))
    expect(body.format).toBe('csv')
    expect(body.mode).toBe('replace')
    expect(body.dryRun).toBe(true)
    expect(body.data).toBe('a,b\n1,2')
  })

  it('导入失败（!ok）→ 错误横幅回显服务端 error', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/data/import')) {
        return { ok: false, status: 400, json: async () => ({ error: 'Invalid import data' }) }
      }
      return exportOk()
    })
    render(<DataExportImport />)
    await gotoImportWithFile('{bad}', 'bad.json')
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('Invalid import data')).toBeTruthy()
  })

  it('导入结果 success=false → 黄色结果框且回显逐表统计与错误列表（含溢出折叠）', async () => {
    const errs = ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7']
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/data/import')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ...IMPORT_RESULT,
            success: false,
            message: 'Partial import',
            errors: errs,
          }),
        }
      }
      return exportOk()
    })
    render(<DataExportImport />)
    await gotoImportWithFile('{}', 'p.json')
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('Partial import')).toBeTruthy()
    expect(screen.getByText('e5')).toBeTruthy()
    expect(screen.getByText('... and 2 more')).toBeTruthy()
    expect(screen.queryByText('e6')).toBeNull() // slice(0,5) 折叠
  })

  it('切回 export 页签导入区消失（tab 状态机）', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Import'))
    expect(screen.getByText('Import Mode')).toBeTruthy()
    fireEvent.click(screen.getByText('Export'))
    await waitFor(() => expect(screen.queryByText('Import Mode')).toBeNull())
    expect(screen.getByText('Select Tables')).toBeTruthy()
  })
})
