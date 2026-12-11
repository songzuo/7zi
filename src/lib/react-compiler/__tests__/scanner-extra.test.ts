/**
 * React Compiler Scanner — 补充覆盖（diagnostics/scanner.ts 未覆盖路径）
 *
 * 重点：第三方库副作用检测、effort 计算分支、glob 扫描聚合、quickScan 便捷函数。
 * 既有 scanner.test.ts 只读禁改，本文件仅补未覆盖路径。
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as path from 'path'
import * as os from 'os'
import { ComponentScanner, quickScan } from '../diagnostics/scanner'

let tempDir: string
let scanner: ComponentScanner

beforeEach(async () => {
  tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 't540-scanner-'))
  scanner = new ComponentScanner(tempDir)
})

afterEach(async () => {
  await fs.promises.rm(tempDir, { recursive: true, force: true })
})

async function writeFile(name: string, content: string): Promise<string> {
  const filePath = path.join(tempDir, name)
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true })
  await fs.promises.writeFile(filePath, content)
  return filePath
}

describe('scanner — 第三方库副作用检测', () => {
  it('检测 window 属性直接赋值', async () => {
    const filePath = await writeFile(
      'Win.tsx',
      `export function Win() { window.myGlobal = 1; return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    const issue = report.issues.find(i => i.type === 'side-effect')
    expect(issue).toBeDefined()
    expect(issue?.message).toContain('window')
    expect(issue?.severity).toBe('medium')
  })

  it('检测 document 直接操作', async () => {
    const filePath = await writeFile(
      'Doc.tsx',
      `export function Doc() { document.title = 'x'; return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.issues.some(i => i.type === 'side-effect' && i.message.includes('document'))).toBe(
      true
    )
  })

  it('检测 localStorage 读写', async () => {
    const filePath = await writeFile(
      'Store.tsx',
      `export function Store() { localStorage.setItem('k', 'v'); return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.issues.some(i => i.type === 'side-effect' && i.message.includes('localStorage'))).toBe(
      true
    )
  })

  it('三种副作用同时出现时各自记录一条', async () => {
    const filePath = await writeFile(
      'All.tsx',
      `export function All() {
        window.a = 1;
        document.title = 'x';
        localStorage.getItem('k');
        return <div/>;
      }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.issues.filter(i => i.type === 'side-effect')).toHaveLength(3)
  })

  it('干净组件无副作用问题', async () => {
    const filePath = await writeFile('Clean.tsx', `export function Clean() { return <div/>; }`)
    const report = await scanner.scanFile(filePath)
    expect(report.issues.filter(i => i.type === 'side-effect')).toHaveLength(0)
  })
})

describe('scanner — effort 计算与 canCompile 判定', () => {
  it('无问题时 estimatedEffort 为 none', async () => {
    const filePath = await writeFile('Clean.tsx', `export function Clean() { return <div/>; }`)
    const report = await scanner.scanFile(filePath)
    expect(report.estimatedEffort).toBe('none')
    expect(report.canCompile).toBe(true)
  })

  it('存在 high 问题时 estimatedEffort 为 high 且不可编译', async () => {
    const filePath = await writeFile(
      'High.tsx',
      `export function High() { const ref = useRef(null); ref.current = 1; return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.estimatedEffort).toBe('high')
    expect(report.canCompile).toBe(false)
  })

  it('存在 medium 且问题数 > 3 时 estimatedEffort 为 medium', async () => {
    const filePath = await writeFile(
      'Medium.tsx',
      `export function Medium() {
        window.a = 1;
        document.title = 'x';
        localStorage.setItem('k','v');
        const r = createRef();
        return <div/>;
      }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.estimatedEffort).toBe('medium')
  })

  it('仅 1~2 个 low 问题时 estimatedEffort 为 low', async () => {
    const filePath = await writeFile(
      'Low.tsx',
      `export function Low() {
        const x = data.filter(a => a).filter(b => b);
        return <div>{x}</div>;
      }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.estimatedEffort).toBe('low')
    expect(report.canCompile).toBe(true)
  })

  it('仅 medium 问题且数量 ≤ 3 时 estimatedEffort 为 low', async () => {
    const filePath = await writeFile(
      'M.tsx',
      `export function M() { window.a = 1; return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.estimatedEffort).toBe('low')
  })
})

describe('scanner — glob 扫描聚合', () => {
  it('scanAllComponents 汇总全部组件文件的统计', async () => {
    await writeFile(
      'src/components/A.tsx',
      `export function A() { const ref = useRef(null); ref.current = 1; return <div/>; }`
    )
    await writeFile('src/components/B.tsx', `export function B() { return <div/>; }`)

    const result = await scanner.scanAllComponents()
    expect(result.totalFiles).toBe(2)
    expect(result.reports).toHaveLength(2)
    expect(result.compatibleFiles + result.incompatibleFiles).toBe(result.totalFiles)
    expect(result.summary.bySeverity.high).toBeGreaterThan(0)
  })

  it('scanAllComponents 忽略 __tests__ 目录', async () => {
    await writeFile('src/components/A.tsx', `export function A() { return <div/>; }`)
    await writeFile('src/components/__tests__/A.test.tsx', `export function T() { return <div/>; }`)
    const result = await scanner.scanAllComponents()
    expect(result.totalFiles).toBe(1)
  })

  it('scanAllComponents 的 summary.byType 汇总所有问题类型', async () => {
    await writeFile(
      'src/components/A.tsx',
      `export function A() { const ref = useRef(null); ref.current = 1; window.a = 1; return <div/>; }`
    )
    const result = await scanner.scanAllComponents()
    expect(result.summary.byType['unsupported-pattern']).toBeGreaterThan(0)
    expect(result.summary.byType['side-effect']).toBeGreaterThan(0)
  })

  it('quickScan 便捷函数返回 ScanResult', async () => {
    await writeFile('src/components/A.tsx', `export function A() { return <div/>; }`)
    const result = await quickScan(tempDir)
    expect(result.totalFiles).toBe(1)
    expect(result.reports[0].componentName).toBe('A')
  })
})

describe('scanner — 组件名提取与行号', () => {
  it('提取 const 形式的组件名', async () => {
    const filePath = await writeFile(
      'Const.tsx',
      `export const Widget = () => { return <div/>; }`
    )
    const report = await scanner.scanFile(filePath)
    expect(report.componentName).toBe('Widget')
  })

  it('无可识别组件名时返回 undefined', async () => {
    const filePath = await writeFile('Anon.tsx', `export default () => <div/>`)
    const report = await scanner.scanFile(filePath)
    expect(report.componentName).toBeUndefined()
  })

  it('issue 记录命中的行号', async () => {
    const filePath = await writeFile(
      'Lines.tsx',
      `export function Lines() {
  const ref = useRef(null);
  ref.current = 1;
  return <div/>;
}`
    )
    const report = await scanner.scanFile(filePath)
    const issue = report.issues.find(i => i.message.includes('ref.current'))
    expect(issue?.line).toBe(3)
  })
})
