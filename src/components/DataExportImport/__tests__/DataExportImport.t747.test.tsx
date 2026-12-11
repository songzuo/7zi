/**
 * T747 — DataExportImport coverage (<domain src/components/DataExportImport/**>)
 *
 * Mock boundary: global fetch + URL.createObjectURL/revokeObjectURL (jsdom
 * lacks blob-URL plumbing). FileReader itself is REAL jsdom implementation.
 * Actual source behaviour locked here:
 *  - Export disabled until ≥1 table selected; no tables → 'Please select at
 *    least one table to export' (button disabled, so handler guard is
 *    unreachable via UI — error branch locked via disabled state claim).
 *  - Import button disabled until a file's text has loaded into importData.
 *  - Import format derived from file name (.csv suffix), mode/options/dryRun
 *    defaults: upsert / skipDuplicates=true / createBackup=true / dryRun=false.
 *  - Import result renders per-table stats, errors capped at 5 (+overflow line),
 *    backup line only when present; success=false+message → yellow branch.
 *  - No drag-and-drop handlers exist in source (click-to-upload label only).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { DataExportImport } from '../index'

// 7zi-project tree's global tests/setup.ts lucide-react mock lacks
// FileJson/FileSpreadsheet/Database exports (域外文件,不可改)。
// Local partial mock: keep real icons (SVG renders fine in jsdom) so the
// suite runs identically on both trees.
vi.mock('lucide-react', async (importOriginal) => {
  const actual = await importOriginal<any>()
  const stub = (name: string) => (p: any) => { void name; void p; return null }
  return {
    ...actual,
    Download: actual.Download ?? stub('Download'),
    Upload: actual.Upload ?? stub('Upload'),
    FileJson: actual.FileJson ?? stub('FileJson'),
    FileSpreadsheet: actual.FileSpreadsheet ?? stub('FileSpreadsheet'),
    Loader2: actual.Loader2 ?? stub('Loader2'),
    AlertCircle: actual.AlertCircle ?? stub('AlertCircle'),
    CheckCircle2: actual.CheckCircle2 ?? stub('CheckCircle2'),
    Database: actual.Database ?? stub('Database'),
  }
})

let fetchMock: ReturnType<typeof vi.fn>
const exportOk = (cd?: string) => ({
  ok: true,
  headers: { get: (n: string) => (n === 'Content-Disposition' ? cd ?? null : null) },
  blob: async () => new Blob(['{}'], { type: 'application/json' }),
  json: async () => ({}),
})
const importOk = (result: unknown) => ({ ok: true, json: async () => result })

const importResult = {
  success: true, message: 'Import completed', mode: 'upsert', imported: 3, updated: 1, skipped: 0,
  errors: ['row 9 bad'], totalRows: 12, backup: 'backup-1.json',
  stats: { tables: { agents: { inserted: 3, updated: 1, skipped: 0, errors: 1 } } },
  tables: {},
}

function installFetch(handler: (url: string, opts?: any) => any) {
  fetchMock = vi.fn(async (url: string, opts?: any) => handler(String(url), opts))
  global.fetch = fetchMock as never
}
function selectFile(name: string, content: string) {
  const input = document.getElementById('importFile') as HTMLInputElement
  const file = new File([content], name, { type: 'application/json' })
  fireEvent.change(input, { target: { files: [file] } })
  return file
}
async function gotoImportWithFile(name = 'data.json', content = '{"a":1}') {
  render(<DataExportImport />)
  fireEvent.click(screen.getByText('Import'))
  selectFile(name, content)
  await screen.findByText(name)
  await waitFor(() => expect((screen.getByText('Import Data').closest('button') as HTMLButtonElement).disabled).toBe(false))
}
let createObjURL: ReturnType<typeof vi.fn>, revokeObjURL: ReturnType<typeof vi.fn>

beforeEach(() => {
  installFetch(() => exportOk())
  createObjURL = vi.fn(() => 'blob:fake-url'); revokeObjURL = vi.fn()
  ;(window.URL as any).createObjectURL = createObjURL
  ;(window.URL as any).revokeObjectURL = revokeObjURL
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe('T747 DataExportImport export tab', () => {
  it('renders header, 5 supported tables, formats, export disabled with 0 tables', () => {
    render(<DataExportImport />)
    expect(screen.getByText('Data Export & Import')).toBeTruthy()
    for (const n of ['Agents', 'Agent Tokens', 'Data Access', 'User Preferences', 'Audit Logs'])
      expect(screen.getByText(n)).toBeTruthy()
    expect(screen.getByText('JSON')).toBeTruthy(); expect(screen.getByText('CSV')).toBeTruthy()
    const btn = screen.getByText(/Export Data \(0 tables\)/).closest('button') as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(screen.queryByText('Please select at least one table to export')).toBeNull()
  })

  it('toggling table checkboxes updates count and enables export; toggle off again', async () => {
    render(<DataExportImport />)
    const boxes = document.querySelectorAll('input[type="checkbox"]')
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1])
    await screen.findByText('Export Data (2 tables)')
    expect((screen.getByText(/Export Data/).closest('button') as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(boxes[0])
    await screen.findByText('Export Data (1 tables)')
  })

  it('Select All selects 5 tables; Select None clears and disables', async () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Select All'))
    await screen.findByText('Export Data (5 tables)')
    fireEvent.click(screen.getByText('Select None'))
    await screen.findByText('Export Data (0 tables)')
    expect((screen.getByText(/Export Data/).closest('button') as HTMLButtonElement).disabled).toBe(true)
  })

  it('format buttons json/csv switch selection; includeSchema checkbox toggles', async () => {
    render(<DataExportImport />)
    fireEvent.click(document.querySelectorAll('input[type="checkbox"]')[0])
    fireEvent.click(screen.getByText('CSV'))
    const schema = document.getElementById('includeSchema') as HTMLInputElement
    expect(schema.checked).toBe(false)
    fireEvent.click(schema); expect(schema.checked).toBe(true)
    // export payload must carry chosen format + includeSchema
    installFetch(() => exportOk())
    fireEvent.click(screen.getByText(/Export Data/))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const body = JSON.parse(fetchMock.mock.calls.at(-1)![1].body)
    expect(body).toMatchObject({ format: 'csv', tables: ['agents'], includeSchema: true })
    expect(String(fetchMock.mock.calls.at(-1)![0])).toContain('/api/data/export')
  })

  it('successful export downloads blob: filename from Content-Disposition, revoke called, success banner, auto-hide after 3s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    installFetch(() => exportOk('attachment; filename="my-export.json"'))
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const appendSpy = vi.spyOn(document.body, 'appendChild')
    const removeSpy = vi.spyOn(document.body, 'removeChild')
    render(<DataExportImport />)
    fireEvent.click(document.querySelectorAll('input[type="checkbox"]')[0])
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('Data exported successfully!')).toBeTruthy()
    expect(createObjURL).toHaveBeenCalled(); expect(revokeObjURL).toHaveBeenCalled()
    expect(clickSpy).toHaveBeenCalled()
    const anchor = appendSpy.mock.calls.map(c => c[0]).find((n: any) => n?.tagName === 'A') as HTMLAnchorElement
    expect(anchor.download).toBe('my-export.json')
    expect(removeSpy).toHaveBeenCalledWith(anchor)
    vi.advanceTimersByTime(3000)
    await waitFor(() => expect(screen.queryByText('Data exported successfully!')).toBeNull())
    vi.useRealTimers()
  })

  it('export without Content-Disposition falls back to export.<format> filename', async () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    const appendSpy = vi.spyOn(document.body, 'appendChild')
    render(<DataExportImport />)
    fireEvent.click(document.querySelectorAll('input[type="checkbox"]')[0])
    fireEvent.click(screen.getByText(/Export Data/))
    await screen.findByText('Data exported successfully!')
    const anchor = appendSpy.mock.calls.map(c => c[0]).find((n: any) => n?.tagName === 'A') as HTMLAnchorElement
    expect(anchor.download).toBe('export.json')
    expect(clickSpy).toHaveBeenCalled()
  })

  it('export HTTP error shows server error message; network throw shows Error message', async () => {
    installFetch(() => ({ ok: false, json: async () => ({ error: 'table locked' }) }))
    render(<DataExportImport />)
    fireEvent.click(document.querySelectorAll('input[type="checkbox"]')[0])
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('table locked')).toBeTruthy()
    installFetch(() => Promise.reject(new Error('offline')))
    fireEvent.click(screen.getByText(/Export Data/))
    expect(await screen.findByText('offline')).toBeTruthy()
  })
})

describe('T747 DataExportImport import tab', () => {
  it('tab switch shows import UI: file hint, 4 modes, options; import disabled before file', () => {
    render(<DataExportImport />)
    fireEvent.click(screen.getByText('Import'))
    expect(screen.getByText('Click to upload JSON or CSV file')).toBeTruthy()
    expect(screen.getByText('Supports .json and .csv files')).toBeTruthy()
    for (const m of ['Insert', 'Update', 'Upsert', 'Replace']) expect(screen.getByText(m)).toBeTruthy()
    expect(screen.getByText('Dry run (preview without importing)')).toBeTruthy()
    expect(screen.getByText('Skip duplicate records')).toBeTruthy()
    expect(screen.getByText('Create backup before import')).toBeTruthy()
    expect((screen.getByText('Import Data').closest('button') as HTMLButtonElement).disabled).toBe(true)
    const accept = (document.getElementById('importFile') as HTMLInputElement).getAttribute('accept')
    expect(accept).toBe('.json,.csv')
  })

  it('file selection (real FileReader) shows filename and enables import; payload defaults upsert/dryRun=false/skipDup=true/backup=true/batchSize=100', async () => {
    installFetch(() => importOk(importResult))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Import Data'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    const [url, opts] = fetchMock.mock.calls.at(-1)!
    expect(String(url)).toContain('/api/data/import')
    expect(JSON.parse(opts.body)).toMatchObject({
      format: 'json', mode: 'upsert', dryRun: false, skipDuplicates: true, createBackup: true, batchSize: 100, data: '{"a":1}',
    })
  })

  it('.csv file name derives format=csv in payload', async () => {
    installFetch(() => importOk(importResult))
    await gotoImportWithFile('rows.csv', 'a,b\n1,2')
    fireEvent.click(screen.getByText('Import Data'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body).format).toBe('csv')
  })

  it('mode buttons + option checkboxes flow into payload', async () => {
    installFetch(() => importOk(importResult))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Replace'))
    const boxes = document.querySelectorAll('input[type="checkbox"]') // dryRun, skipDup, backup
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1]); fireEvent.click(boxes[2])
    fireEvent.click(screen.getByText('Import Data'))
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(JSON.parse(fetchMock.mock.calls.at(-1)![1].body)).toMatchObject({
      mode: 'replace', dryRun: true, skipDuplicates: false, createBackup: false,
    })
  })

  it('successful import renders result: message, total rows, backup, per-table stats, errors', async () => {
    installFetch(() => importOk(importResult))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('Import completed')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    expect(screen.getByText('backup-1.json')).toBeTruthy()
    expect(screen.getByText('Inserted: 3')).toBeTruthy()
    expect(screen.getByText('Updated: 1')).toBeTruthy()
    expect(screen.getByText('Skipped: 0')).toBeTruthy()
    expect(screen.getByText('Errors: 1')).toBeTruthy() // stats-line; error list below also contains text
    expect(screen.getByText('row 9 bad')).toBeTruthy()
  })

  it('result with success=false renders yellow branch with message; no backup line when absent', async () => {
    installFetch(() => importOk({ ...importResult, success: false, message: 'Partial import', backup: undefined, totalRows: undefined, errors: [] }))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('Partial import')).toBeTruthy()
    expect(screen.queryByText('Backup:')).toBeNull()
    expect(screen.getByText('0')).toBeTruthy() // totalRows ?? 0
  })

  it('more than 5 errors capped: first 5 shown + "... and N more"', async () => {
    installFetch(() => importOk({ ...importResult, errors: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7'] }))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('e5')).toBeTruthy()
    expect(screen.getByText('... and 2 more')).toBeTruthy()
    expect(screen.queryByText('e6')).toBeNull()
  })

  it('import HTTP error shows server error; network throw shows message', async () => {
    installFetch(() => ({ ok: false, json: async () => ({ error: 'schema mismatch' }) }))
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('schema mismatch')).toBeTruthy()
    installFetch(() => Promise.reject(new Error('conn reset')))
    fireEvent.click(screen.getByText('Import Data'))
    expect(await screen.findByText('conn reset')).toBeTruthy()
  })

  it('switching back to Export tab hides import UI (tabs are exclusive)', async () => {
    await gotoImportWithFile()
    fireEvent.click(screen.getByText('Export'))
    expect(screen.queryByText('Import Mode')).toBeNull()
    expect(screen.getByText('Select Tables')).toBeTruthy()
  })
})
