/**
 * Data Pipeline Core Types
 * @module lib/data-pipeline/types
 */

/** 源/目标系统引用：字符串标识源系统名（如 'source-db' / 'destination-db'） */
export type PipelineRecord = Record<string, unknown>

export type PipelineMode = 'insert' | 'upsert' | 'replace'

export type PipelineErrorPolicy = 'fail-fast' | 'skip' | 'quarantine'

export interface PipelineConfig {
  name: string
  source: string
  destination: string
  sourceTable: string
  destinationTable: string
  /** 幂等键列；upsert 需要 */
  primaryKey?: string
  mode: PipelineMode
  /** 源列名 -> 目标列名映射；未映射列保持原样 */
  fieldMapping?: Record<string, string>
  /** 字段转换器：目标列名 -> 转换函数（在映射之后执行） */
  transforms?: Record<string, (value: unknown, row: PipelineRecord) => unknown>
  batchSize?: number
  dryRun?: boolean
  onError?: PipelineErrorPolicy
  /** skip/quarantine 时最多容忍的错误条数，超过则整轮失败 */
  maxErrors?: number
  /** 增量游标列名（字符串时间戳/数字）；run 支持 since 断点续跑 */
  cursorColumn?: string
}

export interface PipelineStats {
  read: number
  transformed: number
  written: number
  skipped: number
  errors: number
  durationMs: number
}

export interface PipelineErrorRecord {
  index: number
  record: PipelineRecord | null
  message: string
}

export interface PipelineRunResult {
  success: boolean
  pipeline: string
  source: string
  destination: string
  mode: PipelineMode
  dryRun: boolean
  stats: PipelineStats
  errors: PipelineErrorRecord[]
  startedAt: string
  finishedAt: string
  /** 本次运行的增量游标水位（读到的最大 cursor 值），供断点续跑 */
  cursor?: string | number
}

export interface PipelineSource {
  read(config: PipelineConfig, since?: string | number): Promise<PipelineRecord[]>
}

export interface PipelineSink {
  write(
    records: PipelineRecord[],
    config: PipelineConfig
  ): Promise<{ written: number; skipped: number }>
}

export interface PipelineCheckpoint {
  load(name: string): Promise<string | number | undefined>
  save(name: string, cursor: string | number): Promise<void>
}

export class PipelineValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PipelineValidationError'
  }
}

export const DEFAULT_PIPELINE_CONFIG: Partial<PipelineConfig> = {
  mode: 'upsert',
  batchSize: 100,
  dryRun: false,
  onError: 'fail-fast',
  maxErrors: 100,
}
