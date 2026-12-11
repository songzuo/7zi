/**
 * @fileoverview T892 · components/workflow barrel 解环回归测试
 * @description 锁定 R168-A 把 WorkflowEditorEnhanced.tsx 的子组件导入从 './index'
 *              barrel 改为直引真实来源文件之后的现状：
 *              - barrel 导出的组件与直引来源是同一实现（引用恒等，公共 API 不变）；
 *              - barrel 仍导出 WorkflowEditorEnhanced 本身；
 *              - 源码形态护栏：组件不得再从 './index' barrel 导入子组件。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import * as barrel from '../index'
import { NodeType } from '@/types/workflow'
import { NodePalette, getDefaultNodeConfig } from '../NodePalette'
import { WorkflowToolbar } from '../WorkflowToolbar'
import { WorkflowCanvas } from '../WorkflowCanvas.enhanced'
import { NodeContextMenu, useNodeContextMenu } from '../NodeContextMenu'
import { NodeEditorPanel } from '../NodeEditorPanel'
import { WorkflowEditorEnhanced } from '../WorkflowEditorEnhanced'

const SRC_ROOT = resolve(__dirname, '../../../..')
const read = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), 'utf8')

describe('T892 · workflow barrel 与直引来源引用恒等', () => {
  it('NodePalette / getDefaultNodeConfig 与 barrel 同一', () => {
    expect(barrel.NodePalette).toBe(NodePalette)
    expect(barrel.getDefaultNodeConfig).toBe(getDefaultNodeConfig)
  })

  it('WorkflowToolbar / WorkflowCanvas 与 barrel 同一', () => {
    expect(barrel.WorkflowToolbar).toBe(WorkflowToolbar)
    expect(barrel.WorkflowCanvas).toBe(WorkflowCanvas)
  })

  it('NodeContextMenu / useNodeContextMenu / NodeEditorPanel 与 barrel 同一', () => {
    expect(barrel.NodeContextMenu).toBe(NodeContextMenu)
    expect(barrel.useNodeContextMenu).toBe(useNodeContextMenu)
    expect(barrel.NodeEditorPanel).toBe(NodeEditorPanel)
  })

  it('barrel 仍导出 WorkflowEditorEnhanced（默认 + 具名）', () => {
    expect(barrel.WorkflowEditorEnhanced).toBe(WorkflowEditorEnhanced)
    expect(typeof WorkflowEditorEnhanced).toBe('function')
  })

  it('getDefaultNodeConfig 行为不变（返回带 name/description/config 的对象）', () => {
    const cfg = getDefaultNodeConfig(NodeType.AGENT)
    expect(cfg).toBeDefined()
    expect(typeof cfg).toBe('object')
    expect(cfg).toHaveProperty('name')
    expect(cfg).toHaveProperty('description')
    expect(cfg).toHaveProperty('config')
  })
})

describe('T892 · workflow 源码形态护栏', () => {
  it('WorkflowEditorEnhanced 不再从 ./index barrel 导入子组件', () => {
    const src = read('src/components/workflow/WorkflowEditorEnhanced.tsx')
    const imports = src
      .split('\n')
      .filter(line => /^\s*import\b/.test(line))
      .join('\n')
    expect(imports).not.toMatch(/from\s+'\.\/index'/)
    expect(imports).toMatch(/from '\.\/NodePalette'/)
    expect(imports).toMatch(/from '\.\/WorkflowToolbar'/)
    expect(imports).toMatch(/from '\.\/WorkflowCanvas\.enhanced'/)
    expect(imports).toMatch(/from '\.\/NodeContextMenu'/)
    expect(imports).toMatch(/from '\.\/NodeEditorPanel'/)
  })

  it('WorkflowCanvasRef 仍从 WorkflowCanvas.enhanced 直引（type-only）', () => {
    const src = read('src/components/workflow/WorkflowEditorEnhanced.tsx')
    expect(src).toMatch(/import type \{ WorkflowCanvasRef \} from '\.\/WorkflowCanvas\.enhanced'/)
  })
})
