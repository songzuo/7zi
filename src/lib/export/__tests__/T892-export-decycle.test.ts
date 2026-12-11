/**
 * @fileoverview T892 · 导出模块 barrel 解环回归测试（export 侧）
 * @description 锁定 R168-A 把 ExportRequest / DataSourceConfig / ExportServiceExportConfig
 *              抽到 core/types.ts 之后的现状（只锁现状，不改行为）：
 *              - 公共 API 不变：service/export-service 与 export/index 仍导出同名类型；
 *              - 类型身份等价：service 重导出的类型 === core/types 的定义；
 *              - 运行时无环：queue 与 service 可各自单独加载（互不触发初始化死锁）；
 *              - 源码形态护栏：queue 不得再从 service 拉类型（防止回退成环）。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type {
  ExportRequest as CoreExportRequest,
  DataSourceConfig as CoreDataSourceConfig,
  ExportServiceExportConfig as CoreExportServiceExportConfig,
} from '../core/types'
import type {
  ExportRequest as ServiceExportRequest,
  DataSourceConfig as ServiceDataSourceConfig,
  ExportServiceExportConfig as ServiceExportServiceExportConfig,
} from '../service/export-service'
import type { ExportRequest as BarrelExportRequest } from '../index'

/** 类型恒等判定（不用 any / @ts-ignore） */
type Equals<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2 ? true : false

const SRC_ROOT = resolve(__dirname, '../../../..')

describe('T892 · export core/types 抽取后的公共 API 恒等性', () => {
  it('service 重导出的三个类型与 core/types 定义完全同一', () => {
    const a: Equals<CoreExportRequest, ServiceExportRequest> = true
    const b: Equals<CoreDataSourceConfig, ServiceDataSourceConfig> = true
    const c: Equals<CoreExportServiceExportConfig, ServiceExportServiceExportConfig> = true
    expect(a).toBe(true)
    expect(b).toBe(true)
    expect(c).toBe(true)
  })

  it('export/index 桶文件重导出的 ExportRequest 与 core/types 同一', () => {
    const same: Equals<CoreExportRequest, BarrelExportRequest> = true
    expect(same).toBe(true)
  })

  it('泛型默认值与可选字段形态未被改动（结构快照）', () => {
    // 默认泛型参数仍是 Record<string, unknown>
    const defaulted: Equals<
      CoreExportRequest,
      CoreExportRequest<Record<string, unknown>>
    > = true
    expect(defaulted).toBe(true)

    // ExportRequest 字段集保持不变
    type Keys = keyof CoreExportRequest
    const keySet: Equals<
      Keys,
      | 'requestId'
      | 'format'
      | 'dataSource'
      | 'dataConfig'
      | 'exportConfig'
      | 'pagination'
      | 'filters'
      | 'background'
      | 'userId'
      | 'callbackUrl'
    > = true
    expect(keySet).toBe(true)
  })

  it('DataSourceConfig / ExportServiceExportConfig 字段集保持不变', () => {
    type DsKeys = keyof CoreDataSourceConfig
    const ds: Equals<
      DsKeys,
      'type' | 'source' | 'dataProvider' | 'dataProviderPaginated' | 'dbConfig'
    > = true
    expect(ds).toBe(true)

    type CfgKeys = keyof CoreExportServiceExportConfig
    const cfg: Equals<
      CfgKeys,
      | 'filename'
      | 'fields'
      | 'selectedFields'
      | 'includeHeader'
      | 'timestampFormat'
      | 'transform'
      | 'excelOptions'
    > = true
    expect(cfg).toBe(true)
  })
})

describe('T892 · export 运行时无环（queue ⇄ service）', () => {
  it('单独加载 export-queue 不触发 service 侧初始化', async () => {
    const queueMod = await import('../queue/export-queue')
    expect(typeof queueMod.ExportQueue).toBe('function')
  })

  it('单独加载 export-service 正常', async () => {
    const serviceMod = await import('../service/export-service')
    expect(typeof serviceMod.ExportService).toBe('function')
  })

  it('两个模块同时加载时类引用互不污染', async () => {
    const [queueMod, serviceMod] = await Promise.all([
      import('../queue/export-queue'),
      import('../service/export-service'),
    ])
    expect(queueMod.ExportQueue).not.toBe(serviceMod.ExportService)
    expect(typeof queueMod.ExportQueue).toBe('function')
    expect(typeof serviceMod.ExportService).toBe('function')
  })
})

describe('T892 · 源码形态护栏（防止回退成环）', () => {
  const read = (rel: string) => readFileSync(resolve(SRC_ROOT, rel), 'utf8')

  it('export-queue 不再从 service/export-service 导入类型', () => {
    const src = read('src/lib/export/queue/export-queue.ts')
    expect(src).not.toMatch(/from\s+['"]\.\.\/service\/export-service['"]/)
    expect(src).toMatch(/import type \{ ExportRequest \} from '\.\.\/core\/types'/)
  })

  it('core/types 不反向依赖 queue / service（只看 import 语句，不看注释）', () => {
    const src = read('src/lib/export/core/types.ts')
    const imports = src
      .split('\n')
      .filter(line => /^\s*import\b/.test(line))
      .join('\n')
    expect(imports).not.toMatch(/queue\/export-queue/)
    expect(imports).not.toMatch(/service\/export-service/)
    // core/types 只允许依赖 core/exporter 与 utils/filter-parser
    const deps = [...imports.matchAll(/from\s+'([^']+)'/g)].map(m => m[1])
    expect(deps.sort()).toEqual(['../utils/filter-parser', './exporter'])
  })

  it('service/export-service 仍重导出三个公共类型', () => {
    const src = read('src/lib/export/service/export-service.ts')
    expect(src).toMatch(
      /export type \{ ExportRequest, DataSourceConfig, ExportServiceExportConfig \} from '\.\.\/core\/types'/
    )
  })
})
