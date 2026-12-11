/**
 * @fileoverview T646 ExportService 分页上限回归测试（服务层）
 * @description 验证 T646 收口后，ExportService 的单页上限与仓储层同口径：
 *              - 常量口径：EXPORT_MAX_PAGE_SIZE / 默认值均为 1000，导出可复用；
 *              - 超大 pageSize（100000 旧口径 / 1001）经 dataProviderPaginated
 *                分支被截断到 maxPageSize（默认 1000，显式配置更小值时从其配置）；
 *              - 缺省分页走默认 1000，合法小 pageSize 原样透传；
 *              - NaN / Infinity 等非有限值回落到合法区间（page→1 / pageSize→默认）。
 *              走真实 ExportService.export()，仅 dataProviderPaginated 用 spy
 *              记录服务层规整后的 (page, pageSize)，不 mock 服务本身。
 */

import { describe, it, expect, vi } from 'vitest'
import {
  ExportService,
  EXPORT_DEFAULT_PAGE_SIZE,
  EXPORT_MAX_PAGE_SIZE,
  type ExportRequest,
} from '../export-service'

type Row = Record<string, unknown>

function makeRequest(
  pagination: ExportRequest<Row>['pagination'],
  dataProviderPaginated: ExportRequest<Row>['dataConfig']['dataProviderPaginated']
): ExportRequest<Row> {
  return {
    requestId: 't646-test',
    format: 'csv',
    dataSource: 'memory',
    dataConfig: {
      type: 'custom',
      source: 'tasks',
      dataProviderPaginated,
    },
    exportConfig: {
      filename: 'tasks',
      fields: [{ key: 'id', label: 'ID' }],
    },
    pagination,
    background: false,
  }
}

function makeService(config: ConstructorParameters<typeof ExportService<Row>>[0] = {}) {
  return new ExportService<Row>({ enableQueue: false, ...config })
}

describe('T646 ExportService 分页上限', () => {
  it('常量口径：默认与上限均为 1000（与 FETCH_TASKS_MAX_PAGE_SIZE 同族）', () => {
    expect(EXPORT_DEFAULT_PAGE_SIZE).toBe(1000)
    expect(EXPORT_MAX_PAGE_SIZE).toBe(1000)
  })

  it('缺省分页（无 pagination）走默认页大小 1000、第 1 页', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    const result = await makeService().export(makeRequest(undefined, provider))
    expect(result.success).toBe(true)
    expect(provider).toHaveBeenCalledWith(1, 1000, undefined)
  })

  it('超大 pageSize=100000（旧口径上限）被截断到 1000', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    await makeService().export(makeRequest({ page: 1, pageSize: 100000 }, provider))
    expect(provider).toHaveBeenCalledWith(1, 1000, undefined)
  })

  it('pageSize=1001（刚超上限）被截断到 1000', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    await makeService().export(makeRequest({ page: 1, pageSize: 1001 }, provider))
    expect(provider).toHaveBeenCalledWith(1, 1000, undefined)
  })

  it('合法小 pageSize 原样透传（如 5）', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    await makeService().export(makeRequest({ page: 2, pageSize: 5 }, provider))
    expect(provider).toHaveBeenCalledWith(2, 5, undefined)
  })

  it('显式 maxPageSize 配置更小时从其配置截断（如 10）', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    await makeService({ maxPageSize: 10 }).export(
      makeRequest({ page: 1, pageSize: 100000 }, provider)
    )
    expect(provider).toHaveBeenCalledWith(1, 10, undefined)
  })

  it('pageSize 非有限值（NaN/Infinity）回落默认 1000，<=0 规整到 1', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    const service = makeService()
    await service.export(makeRequest({ page: 1, pageSize: Number.NaN }, provider))
    expect(provider).toHaveBeenLastCalledWith(1, 1000, undefined)
    await service.export(
      makeRequest({ page: 1, pageSize: Number.POSITIVE_INFINITY }, provider)
    )
    expect(provider).toHaveBeenLastCalledWith(1, 1000, undefined)
    await service.export(makeRequest({ page: 1, pageSize: 0 }, provider))
    expect(provider).toHaveBeenLastCalledWith(1, 1, undefined)
    await service.export(makeRequest({ page: 1, pageSize: -5 }, provider))
    expect(provider).toHaveBeenLastCalledWith(1, 1, undefined)
  })

  it('page 非有限值（NaN/Infinity）或 <=0 回落到第 1 页', async () => {
    const provider = vi.fn(async () => ({ data: [] as Row[], total: 0 }))
    const service = makeService()
    await service.export(makeRequest({ page: Number.NaN, pageSize: 5 }, provider))
    expect(provider).toHaveBeenLastCalledWith(1, 5, undefined)
    await service.export(
      makeRequest({ page: Number.POSITIVE_INFINITY, pageSize: 5 }, provider)
    )
    expect(provider).toHaveBeenLastCalledWith(1, 5, undefined)
    await service.export(makeRequest({ page: 0, pageSize: 5 }, provider))
    expect(provider).toHaveBeenLastCalledWith(1, 5, undefined)
  })
})
