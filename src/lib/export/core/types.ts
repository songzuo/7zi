/**
 * 导出请求/数据源配置等中立类型定义。
 *
 * 抽取自 service/export-service.ts：原先 queue/export-queue.ts 需要
 * 从 service 导入 ExportRequest 类型，而 service 又导入 queue 的
 * ExportQueue 类，形成运行期循环依赖（madge 检出）。
 * 本文件不依赖 queue/service 任何实现，仅依赖 core/exporter 与
 * utils/filter-parser 的类型，供两侧共同引用。
 *
 * 公共 API 不变：export-service.ts 仍重导出这三个类型，
 * 既有 `import { ExportRequest } from '.../service/export-service'` 继续有效。
 */
import type { ExportField } from './exporter'
import type { FilterCondition, PaginationOptions } from '../utils/filter-parser'

/**
 * 导出请求
 */
export interface ExportRequest<T extends object = Record<string, unknown>> {
  /** 唯一请求ID */
  requestId: string
  /** 导出格式 */
  format: 'csv' | 'json' | 'xlsx' | 'excel'
  /** 数据源类型 */
  dataSource: 'database' | 'api' | 'memory'
  /** 数据获取配置 */
  dataConfig: DataSourceConfig<T>
  /** 导出配置 */
  exportConfig: ExportServiceExportConfig<T>
  /** 分页配置 */
  pagination?: PaginationOptions
  /** 过滤条件 */
  filters?: FilterCondition[]
  /** 是否后台处理 */
  background?: boolean
  /** 用户ID（用于权限控制） */
  userId?: string
  /** 回调URL（任务完成后通知） */
  callbackUrl?: string
}

/**
 * 数据源配置
 */
export interface DataSourceConfig<T extends object = Record<string, unknown>> {
  /** 数据源类型 */
  type: 'table' | 'query' | 'custom'
  /** 表名或查询名称 */
  source: string
  /** 自定义数据获取函数（仅 custom 类型有效） */
  dataProvider?: () => Promise<T[]>
  /** 自定义数据获取函数（分页） */
  dataProviderPaginated?: (
    page: number,
    pageSize: number,
    filters?: FilterCondition[]
  ) => Promise<{ data: T[]; total: number }>
  /** 数据库连接配置 */
  dbConfig?: {
    connectionString?: string
    poolSize?: number
  }
}

/**
 * 导出服务导出配置（扩展版）
 */
export interface ExportServiceExportConfig<T extends object = Record<string, unknown>> {
  /** 文件名 */
  filename: string
  /** 字段配置 */
  fields: ExportField<T>[]
  /** 选中的字段 */
  selectedFields?: (keyof T)[]
  /** 是否包含表头 */
  includeHeader?: boolean
  /** 时间戳格式 */
  timestampFormat?: 'iso' | 'locale' | 'unix'
  /** 自定义数据转换 */
  transform?: (data: T[]) => T[]
  /** Excel 专用配置 */
  excelOptions?: {
    sheetName?: string
    freezeRows?: number
    autoFilter?: boolean
  }
}

