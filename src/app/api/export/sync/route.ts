/**
 * @fileoverview 导出 API 路由 - 同步导出
 * @description POST /api/export/sync - 同步导出数据（真实数据库）
 * @version 1.1.0
 */

import { NextRequest, NextResponse } from 'next/server'
import { ExportService, ExportRequest } from '@/lib/export/service/export-service'
import { FilterOperator, FilterCondition, SortOptions } from '@/lib/export/utils/filter-parser'
import { authMiddleware } from '@/middleware/auth.middleware'
import { logger } from '@/lib/logger'
import { readJsonBody } from '@/lib/api/read-json-body'
import { parseBoundedIntParam } from '@/lib/api/pagination'
import {
  TASK_FIELDS,
  TASK_FIELD_NAMES,
  FETCH_TASKS_MAX_PAGE_SIZE,
  fetchTasks,
  TaskEntity,
} from '../lib/task-repository'

// ============================================================================
// 类型定义
// ============================================================================

/**
 * 导出请求体
 */
interface ExportRequestBody {
  format: 'csv' | 'json' | 'xlsx' | 'excel'
  filename: string
  selectedFields?: string[]
  filters?: Array<{
    field: string
    operator:
      | 'eq'
      | 'ne'
      | 'gt'
      | 'gte'
      | 'lt'
      | 'lte'
      | 'like'
      | 'notLike'
      | 'in'
      | 'notIn'
      | 'between'
      | 'isNull'
      | 'isNotNull'
      | 'startsWith'
      | 'endsWith'
    value: unknown
  }>
  sort?: Array<{
    field: string
    order: 'asc' | 'desc'
  }>
  page?: number
  pageSize?: number
}

const VALID_FORMATS = ['csv', 'json', 'xlsx', 'excel'] as const
// T646 保留项：单次导出总行数兜底（防呆上限）。它不是单页 pageSize —— fetchTasks
// 已按 FETCH_TASKS_MAX_PAGE_SIZE=1000 截断单页，故该兜底当前恒不触发；保留是为
// 将来若上层改走不分页数据源时，仍有一道防无限/超大导出的硬上限。与 pageSize
// 上限不可混为一谈（后者见 getExportService 的 maxPageSize）。
const MAX_EXPORT_ROWS = 100000

// ============================================================================
// 导出服务实例
// ============================================================================

let exportService: ExportService<TaskEntity>

/**
 * 获取导出服务实例
 */
function getExportService(): ExportService<TaskEntity> {
  if (!exportService) {
    exportService = new ExportService<TaskEntity>({
      maxConcurrentExports: 3,
      exportTimeoutMs: 5 * 60 * 1000, // 5分钟
      streamingThreshold: 10 * 1024 * 1024, // 10MB
      // T646：单页上限与仓储层 FETCH_TASKS_MAX_PAGE_SIZE(=1000) 同口径复用同一常量，
      // 不再自带 100000 魔数（该值此前仅声明、fetchData 未生效，属口径漂移）。
      defaultPageSize: FETCH_TASKS_MAX_PAGE_SIZE,
      maxPageSize: FETCH_TASKS_MAX_PAGE_SIZE,
      enableQueue: false, // 同步导出不需要队列
    })
  }
  return exportService
}

// ============================================================================
// 请求参数解析
// ============================================================================

/**
 * T993：page/pageSize 解析 —— 保留现行「缺失/非法/≤0 → undefined」语义
 * （undefined 时 fetchTasks 回落仓储默认 page=1、pageSize=
 * FETCH_TASKS_DEFAULT_PAGE_SIZE=100；既有测试 pagination-caps-route.test.ts
 * 锁定「0/负数落回缺省、第 1 页默认 100 行」），仅新增 pageSize 上限钳制
 * （FETCH_TASKS_MAX_PAGE_SIZE=1000，与仓储层同口径，依据见
 * reports/t993-remaining-numeric-parse-migration-20261213.md）。
 * 实现：parseBoundedIntParam 用区间外哨兵（-1）承接缺失/非法（哨兵不能取
 * 0/1——"0" 是合法有限数会被钳成下界），有限值 ≤0 再显式落 undefined，
 * 与旧兜底（`x && x > 0 ? x : undefined`）逐点等价；上限钳制为新增语义。
 */
const UNDEFINED_SENTINEL = -1

function parsePageParam(raw: string | number | null | undefined): number | undefined {
  const parsed = parseBoundedIntParam(raw, {
    defaultValue: UNDEFINED_SENTINEL,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  })
  if (parsed === UNDEFINED_SENTINEL) return undefined
  // 合法有限值 ≤0：与旧 `page && page > 0` 兜底一致，落回缺省而非钳 1
  if (typeof raw === 'number' ? raw <= 0 : Number(raw) <= 0) return undefined
  return parsed
}

function parsePageSizeParam(raw: string | number | null | undefined): number | undefined {
  const parsed = parseBoundedIntParam(raw, {
    defaultValue: UNDEFINED_SENTINEL,
    min: 1,
    max: FETCH_TASKS_MAX_PAGE_SIZE,
  })
  if (parsed === UNDEFINED_SENTINEL) return undefined
  if (typeof raw === 'number' ? raw <= 0 : Number(raw) <= 0) return undefined
  return parsed
}

/**
 * 解析并校验过滤条件
 */
function parseFilters(
  raw: ExportRequestBody['filters']
): { filters: FilterCondition[]; invalid: number } {
  const filters: FilterCondition[] = []
  let invalid = 0

  for (const f of raw ?? []) {
    if (!f || typeof f.field !== 'string' || !f.field) {
      invalid++
      continue
    }
    filters.push({
      field: f.field,
      operator: f.operator as FilterOperator,
      value: f.value,
    })
  }

  return { filters, invalid }
}

/**
 * 解析并校验排序条件
 */
function parseSort(raw: ExportRequestBody['sort']): { sort: SortOptions[]; invalid: number } {
  const sort: SortOptions[] = []
  let invalid = 0

  for (const s of raw ?? []) {
    if (!s || typeof s.field !== 'string' || !s.field) {
      invalid++
      continue
    }
    sort.push({
      field: s.field,
      order: s.order === 'desc' ? 'desc' : 'asc',
    })
  }

  return { sort, invalid }
}

/**
 * 校验 selectedFields，只保留白名单内的字段
 */
function parseSelectedFields(raw: string[] | undefined): (keyof TaskEntity)[] | undefined {
  if (!raw || raw.length === 0) return undefined

  const valid = raw.filter(f => TASK_FIELD_NAMES.has(f))
  if (valid.length === 0) return undefined

  return valid as (keyof TaskEntity)[]
}

// ============================================================================
// 响应辅助
// ============================================================================

/**
 * 组装导出文件响应
 */
function buildFileResponse(
  result: {
    data?: ArrayBuffer | string
    filename: string
    mimeType: string
    size: number
  },
  extraHeaders: Record<string, string>
): NextResponse {
  const headers = new Headers()
  headers.set('Content-Type', result.mimeType)
  headers.set('Content-Disposition', `attachment; filename="${result.filename}"`)
  headers.set('Content-Length', String(result.size))

  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value)
  }

  return new NextResponse(result.data as BodyInit, {
    status: 200,
    headers,
  })
}

// ============================================================================
// GET /api/export/sync - 同步导出数据
// ============================================================================
export async function GET(request: NextRequest) {
  // 认证检查
  const authResponse = await authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  try {
    const searchParams = request.nextUrl.searchParams
    const formatParam = searchParams.get('format')
    const format = (VALID_FORMATS as readonly string[]).includes(formatParam ?? '')
      ? (formatParam as 'csv' | 'json' | 'xlsx' | 'excel')
      : 'csv'
    const filename = searchParams.get('filename') || 'export'
    const selectedFields = parseSelectedFields(searchParams.get('fields')?.split(','))

    const page = parsePageParam(searchParams.get('page'))
    const pageSize = parsePageSizeParam(searchParams.get('pageSize'))

    // 从真实数据库读取（过滤 / 排序在 SQL 层生效）
    const { rows, degraded, reason, ignoredFields } = await fetchTasks({ page, pageSize })

    const exportRequest: ExportRequest<TaskEntity> = {
      requestId: `export_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      format,
      dataSource: 'memory',
      dataConfig: {
        type: 'custom',
        source: 'tasks',
        dataProvider: async () => rows,
      },
      exportConfig: {
        filename,
        fields: TASK_FIELDS,
        selectedFields,
        includeHeader: true,
        timestampFormat: 'locale',
      },
      background: false,
    }

    const service = getExportService()
    const result = await service.export(exportRequest)

    if (!result.success) {
      logger.error('[Export API] 同步导出失败', { requestId: exportRequest.requestId })
      return NextResponse.json(
        { error: '导出失败' },
        { status: 500 }
      )
    }

    const extraHeaders: Record<string, string> = {
      'X-Export-Row-Count': String(rows.length),
    }
    if (degraded) {
      extraHeaders['X-Export-Degraded'] = 'true'
      extraHeaders['X-Export-Reason'] = reason ?? 'database unavailable'
    }
    if (ignoredFields.length > 0) {
      extraHeaders['X-Export-Ignored-Fields'] = ignoredFields.join(',')
    }

    return buildFileResponse(
      {
        data: result.data,
        filename: result.filename,
        mimeType: result.mimeType,
        size: result.size,
      },
      extraHeaders
    )
  } catch (error) {
    logger.error('[Export API] 同步导出失败', {
      error: error instanceof Error ? error.message : '未知错误',
    })

    return NextResponse.json(
      { error: '导出失败' },
      { status: 500 }
    )
  }
}

// ============================================================================
// POST /api/export/sync - 同步导出数据（支持过滤和排序）
// ============================================================================
export async function POST(request: NextRequest) {
  // 认证检查
  const authResponse = await authMiddleware(request)
  if (authResponse.status !== 200) {
    return authResponse
  }

  try {
    const json = await readJsonBody<ExportRequestBody>(request)
    if (!json.ok) {
      // R326-A（export 族）：invalid-json（语法错误 / 空 body）沿用既有中文文案
      // 「请求体不是合法 JSON」；invalid-body（null / 数组 / 标量）不是「JSON 语法」
      // 问题，交由下方 T857 必填字段校验统一给出「缺少必填字段」。
      if (json.reason === 'invalid-json') {
        return NextResponse.json(
          { error: '请求体不是合法 JSON' },
          { status: 400 }
        )
      }
      return NextResponse.json(
        { error: '缺少必填字段: format, filename' },
        { status: 400 }
      )
    }
    const body = json.data

    // 验证必填字段（T857：JSON null 体时 body.format 会抛 TypeError 落 500，应为 400）
    if (!body || typeof body !== 'object' || !body.format || !body.filename) {
      return NextResponse.json(
        { error: '缺少必填字段: format, filename' },
        { status: 400 }
      )
    }

    if (!(VALID_FORMATS as readonly string[]).includes(body.format)) {
      return NextResponse.json(
        { error: `不支持的导出格式: ${body.format}` },
        { status: 400 }
      )
    }

    const { filters, invalid: invalidFilters } = parseFilters(body.filters)
    const { sort, invalid: invalidSort } = parseSort(body.sort)
    const selectedFields = parseSelectedFields(body.selectedFields)

    // 从真实数据库读取：过滤 / 排序在 SQL 层真实生效
    const { rows, degraded, reason, ignoredFields } = await fetchTasks({
      filters,
      sort,
      page: parsePageParam(body.page),
      pageSize: parsePageSizeParam(body.pageSize),
    })

    if (rows.length > MAX_EXPORT_ROWS) {
      logger.warn('[Export API] 导出行数超过上限，已截断', {
        rowCount: rows.length,
        max: MAX_EXPORT_ROWS,
      })
      rows.length = MAX_EXPORT_ROWS
    }

    // 构建导出请求
    const exportRequest: ExportRequest<TaskEntity> = {
      requestId: `export_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      format: body.format,
      dataSource: 'memory',
      dataConfig: {
        type: 'custom',
        source: 'tasks',
        dataProvider: async () => rows,
      },
      exportConfig: {
        filename: body.filename,
        fields: TASK_FIELDS,
        selectedFields,
        includeHeader: true,
        timestampFormat: 'locale',
      },
      background: false,
    }

    // 执行导出
    const service = getExportService()
    const result = await service.export(exportRequest)

    if (!result.success) {
      logger.error('[Export API] 同步导出失败', { requestId: exportRequest.requestId })
      return NextResponse.json(
        { error: '导出失败' },
        { status: 500 }
      )
    }

    const extraHeaders: Record<string, string> = {
      'X-Export-Row-Count': String(rows.length),
    }
    if (degraded) {
      extraHeaders['X-Export-Degraded'] = 'true'
      extraHeaders['X-Export-Reason'] = reason ?? 'database unavailable'
    }
    if (ignoredFields.length > 0 || invalidFilters > 0 || invalidSort > 0) {
      const ignored = [...ignoredFields]
      if (invalidFilters > 0) ignored.push(`invalid-filters:${invalidFilters}`)
      if (invalidSort > 0) ignored.push(`invalid-sort:${invalidSort}`)
      extraHeaders['X-Export-Ignored-Fields'] = ignored.join(',')
    }

    return buildFileResponse(
      {
        data: result.data,
        filename: result.filename,
        mimeType: result.mimeType,
        size: result.size,
      },
      extraHeaders
    )
  } catch (error) {
    logger.error('[Export API] 同步导出失败', {
      error: error instanceof Error ? error.message : '未知错误',
    })

    return NextResponse.json(
      { error: '导出失败' },
      { status: 500 }
    )
  }
}
