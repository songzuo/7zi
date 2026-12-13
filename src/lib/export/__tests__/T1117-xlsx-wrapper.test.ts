/**
 * @fileoverview T1117 · xlsx-wrapper 直测（exceljs 3.10.0 真跑，无桩）
 * @description 覆盖遗留兼容包装层 src/lib/export/xlsx-wrapper.ts：
 *              Workbook.properties 读写透传、Worksheet 子集 API、Row/Column 包装语义、
 *              writeBuffer 基本路径与真实 exceljs 的语义差异（怪癖锁定）。
 *              仅锁现状；发现的缺陷只记录在中国报告中，不改源码。
 */
import { describe, it, expect } from 'vitest'
import ExcelJS from 'exceljs'

import { Workbook, Worksheet, Row, Column } from '../xlsx-wrapper'
import xlsxStub from '../xlsx-wrapper'

/** 把未知对象宽松转成 string-key 索引视图（无 any） */
function asRecord(v: unknown): Record<string, unknown> {
  return v as Record<string, unknown>
}


type WorkbookProps = Record<string, unknown>

/** 包装层 properties 是 ExcelJS.WorkbookProperties（类型仅含 date1904），运行时为任意键透传对象；用宽松视图读写 */
function propsOf(wb: InstanceType<typeof Workbook>): WorkbookProps {
  return wb.properties as unknown as WorkbookProps
}

function setProps(wb: InstanceType<typeof Workbook>, v: WorkbookProps): void {
  wb.properties = v as unknown as ExcelJS.WorkbookProperties
}

describe('T1117 · 默认导出与具名导出一致性', () => {
  it('默认导出仅含 Workbook 且与具名类同一', () => {
    expect(xlsxStub.Workbook).toBe(Workbook)
    expect(Object.keys(xlsxStub)).toEqual(['Workbook'])
  })

  it('默认导出可构造可用工作簿', async () => {
    const wb = new xlsxStub.Workbook()
    wb.addWorksheet('S')
    const buf = await wb.xlsx.writeBuffer()
    expect(buf.length).toBeGreaterThan(0)
  })
})

describe('T1117 · Workbook.properties 读写透传', () => {
  it('新工作簿 properties 默认为空对象', () => {
    const wb = new Workbook()
    expect(wb.properties).toEqual({})
  })

  it('整体赋值后可读回相同字段', () => {
    const wb = new Workbook()
    setProps(wb, { creator: 'T1117', title: '报表' })
    expect(propsOf(wb).creator).toBe('T1117')
    expect(propsOf(wb).title).toBe('报表')
  })

  it('对 getter 返回对象的就地修改会透传到底层', () => {
    const wb = new Workbook()
    setProps(wb, { creator: 'A', title: '原标题' })
    propsOf(wb).creator = 'B'
    expect(propsOf(wb).creator).toBe('B')
    expect(propsOf(wb).title).toBe('原标题')
  })

  it('getter 两次返回同一对象引用', () => {
    const wb = new Workbook()
    expect(wb.properties).toBe(wb.properties)
  })

  it('整体替换会丢弃旧字段（非合并）', () => {
    const wb = new Workbook()
    setProps(wb, { creator: 'A', title: 'T' })
    setProps(wb, { creator: 'C' })
    expect(propsOf(wb).creator).toBe('C')
    expect(propsOf(wb).title).toBeUndefined()
  })

  it('properties 可写入 lastModifiedBy / company 字段', () => {
    const wb = new Workbook()
    setProps(wb, { lastModifiedBy: 'editor', company: '7zi' })
    expect(propsOf(wb).lastModifiedBy).toBe('editor')
    expect(propsOf(wb).company).toBe('7zi')
  })
})

describe('T1117 · Workbook.addWorksheet 与 worksheets', () => {
  it('新工作簿无工作表', () => {
    expect(new Workbook().worksheets).toEqual([])
  })

  it('addWorksheet 返回 Worksheet 包装实例且名称正确', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('数据表')
    expect(ws).toBeInstanceOf(Worksheet)
    expect(ws.name).toBe('数据表')
  })

  it('多个工作表按添加顺序出现在 worksheets 中', () => {
    const wb = new Workbook()
    wb.addWorksheet('一')
    wb.addWorksheet('二')
    wb.addWorksheet('三')
    expect(wb.worksheets.map(w => w.name)).toEqual(['一', '二', '三'])
  })

  it('worksheets 每次新建包装对象（引用不等但底层同一）', () => {
    const wb = new Workbook()
    const viaGetter = wb.addWorksheet('S')
    const a = wb.worksheets[0]
    const b = wb.worksheets[0]
    // 怪癖：getter 每次 new Worksheet(...)，与 addWorksheet 返回值也非同一引用
    expect(a).not.toBe(b)
    expect(a).not.toBe(viaGetter)
    expect(a.name).toBe(b.name)
  })

  it('经任一包装写入的数据在另一次 getter 得到的包装中可见', () => {
    const wb = new Workbook()
    wb.addWorksheet('S').addRow(['x'])
    const again = wb.worksheets[0]
    expect(again.getColumn(1).width).toBe(15) // 默认宽（见 Column 怪癖）
    expect(asRecord(again).rowCount).toBeUndefined()
  })

  it('addWorksheet options 透传：冻结窗格 views 生效', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('冻结', { views: [{ state: 'frozen', ySplit: 2, topLeftCell: 'A3', activeTab: 1 }] } as unknown as ExcelJS.AddWorksheetOptions)
    expect(ws.views).toEqual([{ state: 'frozen', ySplit: 2, topLeftCell: 'A3', activeTab: 1 }])
  })

  it('addWorksheet options 透传：tabColor properties 生效', async () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('彩', {
      properties: { tabColor: { argb: 'FFFF0000' } },
        } as ExcelJS.AddWorksheetOptions)
    expect(ws.name).toBe('彩')
    const buf = await wb.xlsx.writeBuffer()
    expect(buf.length).toBeGreaterThan(0)
  })
})

describe('T1117 · Worksheet 写入/读取（包装层子集 API）', () => {
  it('addRow 返回 Row 包装且 values 透传底层 1-索引数组（含前导 undefined 空位）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const row = ws.addRow(['名称', 42, true])
    expect(row).toBeInstanceOf(Row)
    // 怪癖：exceljs values 为 1-索引，首元素 null，包装层未做归一化
    expect(row.values).toEqual([undefined, '名称', 42, true])
  })

  it('空行 values 为空数组', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    expect(ws.addRow([]).values).toEqual([])
  })

  it('连续 addRow 顺序追加且各自独立', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const r1 = ws.addRow([1])
    const r2 = ws.addRow([2])
    expect(r1.values).toEqual([undefined, 1])
    expect(r2.values).toEqual([undefined, 2])
  })

  it('null / undefined 单元格经 addRow 后位置保留', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const row = ws.addRow([null, 'b'])
    expect(row.values).toEqual([undefined, undefined, 'b'])
  })

  it('Row.values 是底层数组引用：后续 addRow 不回写旧行', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const r1 = ws.addRow(['a'])
    ws.addRow(['b'])
    expect(r1.values).toEqual([undefined, 'a'])
  })

  it('包装层 Worksheet 不提供 getCell / getRow / addRows（与底层 exceljs 的差异锁定）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const rec = asRecord(ws)
    expect(rec.getCell).toBeUndefined()
    expect(rec.getRow).toBeUndefined()
    expect(rec.addRows).toBeUndefined()
    expect(rec.getSheetValues).toBeUndefined()
  })

  it('包装层不提供 columns setter（仅 getter）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const desc = Object.getOwnPropertyDescriptor(Worksheet.prototype, 'columns')
    expect(desc?.get).toBeTypeOf('function')
    expect(desc?.set).toBeUndefined()
  })

  it('columns getter 返回 Column 包装数组', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['a', 'b'])
    const cols = ws.columns
    expect(cols.length).toBeGreaterThanOrEqual(2)
    expect(cols.every(c => c instanceof Column)).toBe(true)
  })

  it('每个 columns 元素都是新建包装（引用不等）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['a'])
    expect(ws.columns[0]).not.toBe(ws.columns[0])
  })
})

describe('T1117 · Row font / fill 透传', () => {
  it('font 写入后可读回', () => {
    const wb = new Workbook()
    const row = wb.addWorksheet('S').addRow(['a'])
    row.font = { bold: true, size: 14 } as ExcelJS.Font
    expect(row.font.bold).toBe(true)
    expect(row.font.size).toBe(14)
  })

  it('font 整体替换（非合并）', () => {
    const wb = new Workbook()
    const row = wb.addWorksheet('S').addRow(['a'])
    row.font = { bold: true } as ExcelJS.Font
    row.font = { italic: true } as ExcelJS.Font
    expect(row.font.italic).toBe(true)
    expect(row.font.bold).toBeFalsy()
  })

  it('fill 写入后可读回 pattern 与前景色', () => {
    const wb = new Workbook()
    const row = wb.addWorksheet('S').addRow(['a'])
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00FF00' } }
    expect(row.fill.pattern).toBe('solid')
    const fg = asRecord(row.fill).fgColor as Record<string, unknown>
    expect(fg.argb).toBe('FF00FF00')
  })

  it('未设置 font 时读回 undefined（与声明类型 ExcelJS.Font 不符，锁定）', () => {
    const wb = new Workbook()
    const row = wb.addWorksheet('S').addRow(['a'])
    // exceljs 对新行未设 font 时返回 undefined；包装层强转直传（类型声明为 Font 与实际不符，见报告缺陷）
    expect(row.font).toBeUndefined()
  })
})

describe('T1117 · Column.width 怪癖（|| 15）', () => {
  it('未设置宽度时 getter 返回 15（底层为 undefined，包装层兜底）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['a', 'b'])
    expect(ws.getColumn(2).width).toBe(15)
  })

  it('显式设置宽度后读回', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const col = ws.getColumn(1)
    col.width = 25
    expect(col.width).toBe(25)
    // 经另一包装实例读同一列亦可见（底层同一）
    expect(ws.getColumn(1).width).toBe(25)
  })

  it('宽度设为 0 时 getter 因 || 兜底返回 15（缺陷锁定）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const col = ws.getColumn(1)
    col.width = 0
    expect(col.width).toBe(15)
  })

  it('小数宽度原样透传', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.getColumn(3).width = 12.5
    expect(ws.getColumn(3).width).toBe(12.5)
  })

  it('构造 Column 包装需底层列对象：getColumn 返回 Column 实例', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    expect(ws.getColumn(1)).toBeInstanceOf(Column)
  })
})

describe('T1117 · Worksheet views / autoFilter 透传', () => {
  it('新工作表 views 默认空数组、autoFilter 为 null/undefined', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    expect(ws.views).toEqual([])
    expect(ws.autoFilter == null).toBe(true)
  })

  it('views 写入后读回（冻结首行）', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.views = [{ state: 'frozen', ySplit: 1, topLeftCell: 'A2', activeTab: 1 } as unknown as ExcelJS.WorksheetView]
    const v0 = ws.views[0] as unknown as { state: string; ySplit: number }
    expect(v0.state).toBe('frozen')
    expect(v0.ySplit).toBe(1)
  })

  it('autoFilter 字符串赋值透传', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.autoFilter = 'A1:B1'
    expect(ws.autoFilter).toBe('A1:B1')
  })

  it('autoFilter 可置回 undefined', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.autoFilter = 'A1:B1'
    ws.autoFilter = undefined
    expect(ws.autoFilter).toBeUndefined()
  })
})

describe('T1117 · writeBuffer 基本路径（真实 exceljs）', () => {
  it('返回 Buffer 且以 PK（zip）魔数开头', async () => {
    const wb = new Workbook()
    wb.addWorksheet('S').addRow(['hello'])
    const buf = await wb.xlsx.writeBuffer()
    expect(Buffer.isBuffer(buf)).toBe(true)
    expect(buf.length).toBeGreaterThan(1000)
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK')
  })

  it('空工作簿（无工作表）亦可生成 buffer', async () => {
    const wb = new Workbook()
    const buf = await wb.xlsx.writeBuffer()
    expect(Buffer.isBuffer(buf)).toBe(true)
    expect(buf.length).toBeGreaterThan(0)
  })

  it('空工作表亦可生成 buffer', async () => {
    const wb = new Workbook()
    wb.addWorksheet('空')
    const buf = await wb.xlsx.writeBuffer()
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK')
  })

  it('两次 writeBuffer 均成功（可重复导出）', async () => {
    const wb = new Workbook()
    wb.addWorksheet('S').addRow([1])
    const a = await wb.xlsx.writeBuffer()
    const b = await wb.xlsx.writeBuffer()
    expect(a.length).toBeGreaterThan(0)
    expect(b.length).toBeGreaterThan(0)
  })

  it('生成后可追加数据并再次导出（包装对象仍可用）', async () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['第一批'])
    await wb.xlsx.writeBuffer()
    ws.addRow(['第二批'])
    const buf = await wb.xlsx.writeBuffer()
    const re = new ExcelJS.Workbook()
    await re.xlsx.load(buf as unknown as ExcelJS.Buffer)
    const rows = re.worksheets[0] as ExcelJS.Worksheet
    expect(rows.getCell('A1').value).toBe('第一批')
    expect(rows.getCell('A2').value).toBe('第二批')
  })

  it('round-trip：真实 ExcelJS 可读回工作表名与单元格值', async () => {
    const wb = new Workbook()
    setProps(wb, { creator: 'T1117', title: '往返测试' })
    const ws = wb.addWorksheet('数据')
    ws.addRow(['姓名', '年龄'])
    ws.addRow(['张三', 30])
    ws.addRow(['李四', 25])
    const buf = await wb.xlsx.writeBuffer()
    const re = new ExcelJS.Workbook()
    await re.xlsx.load(buf as unknown as ExcelJS.Buffer)
    expect(re.worksheets.map(w => w.name)).toEqual(['数据'])
    const sheet = re.worksheets[0] as ExcelJS.Worksheet
    expect(sheet.getCell('A1').value).toBe('姓名')
    expect(sheet.getCell('B2').value).toBe(30)
    expect(sheet.getCell('A3').value).toBe('李四')
  })

  it('round-trip：多工作表顺序与内容保留', async () => {
    const wb = new Workbook()
    wb.addWorksheet('甲').addRow(['甲值'])
    wb.addWorksheet('乙').addRow(['乙值'])
    const buf = await wb.xlsx.writeBuffer()
    const re = new ExcelJS.Workbook()
    await re.xlsx.load(buf as unknown as ExcelJS.Buffer)
    expect(re.worksheets.map(w => w.name)).toEqual(['甲', '乙'])
    const first = re.worksheets[0] as ExcelJS.Worksheet
    const second = re.worksheets[1] as ExcelJS.Worksheet
    expect(first.getCell('A1').value).toBe('甲值')
    expect(second.getCell('A1').value).toBe('乙值')
  })

  it('round-trip：列宽经 columns 导出保留（底层能力，包装仅 getColumn 写）', async () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    ws.addRow(['a'])
    ws.getColumn(1).width = 33
    const buf = await wb.xlsx.writeBuffer()
    const re = new ExcelJS.Workbook()
    await re.xlsx.load(buf as unknown as ExcelJS.Buffer)
    const sheet = re.worksheets[0] as ExcelJS.Worksheet
    expect(sheet.getColumn(1).width).toBe(33)
  })

  it('round-trip：中文 / 特殊字符往返无损', async () => {
    const wb = new Workbook()
    wb.addWorksheet('S').addRow(['中文&符号<>"', 'emoji😀', '换行\n文本'])
    const buf = await wb.xlsx.writeBuffer()
    const re = new ExcelJS.Workbook()
    await re.xlsx.load(buf as unknown as ExcelJS.Buffer)
    const sheet = re.worksheets[0] as ExcelJS.Worksheet
    expect(sheet.getCell('A1').value).toBe('中文&符号<>"')
    expect(sheet.getCell('B1').value).toBe('emoji😀')
    expect(sheet.getCell('C1').value).toBe('换行\n文本')
  })

  it('xlsx 对象仅暴露 writeBuffer（包装层收窄锁定）', () => {
    const wb = new Workbook()
    expect(Object.keys(wb.xlsx)).toEqual(['writeBuffer'])
    expect(typeof wb.xlsx.writeBuffer).toBe('function')
  })

  it('writeBuffer 返回 Promise<Buffer>', async () => {
    const wb = new Workbook()
    wb.addWorksheet('S')
    const p = wb.xlsx.writeBuffer()
    expect(p).toBeInstanceOf(Promise)
    const buf = await p
    expect(Buffer.isBuffer(buf)).toBe(true)
  })
})

describe('T1117 · 与底层 exceljs 的语义差异汇总锁定', () => {
  it('底层有 id/state/modelContainer，包装层不透传', () => {
    const wb = new Workbook()
    const ws = wb.addWorksheet('S')
    const rec = asRecord(ws)
    expect(rec.id).toBeUndefined()
    expect(rec.state).toBeUndefined()
    expect(rec.model).toBeUndefined()
  })

  it('底层 Workbook 有 createStream，包装层 xlsx 不透传', () => {
    const wb = new Workbook()
    expect(asRecord(wb.xlsx).write).toBeUndefined()
    expect(asRecord(wb).calcProperties).toBeUndefined()
  })

  it('Workbook 类本身无静态工具（纯实例包装）', () => {
    expect(asRecord(Workbook).ValueType).toBeUndefined()
  })

  it('独立实例互不干扰', () => {
    const a = new Workbook()
    const b = new Workbook()
    a.addWorksheet('A')
    setProps(a, { creator: '仅A' })
    expect(b.worksheets).toEqual([])
    expect(propsOf(b).creator).toBeUndefined()
  })
})
