/**
 * Data Pipeline — 编排器
 * @module lib/data-pipeline/pipeline
 *
 * 流程：读取 → 字段映射 → 转换 → 分批写入
 *
 * 错误策略（config.onError）：
 *  - fail-fast  ：第一条错误立刻抛错，中断整轮
 *  - skip       ：跳过坏行，计入 skipped
 *  - quarantine ：坏行写入隔离表
 *
 * maxErrors：skip/quarantine 下容忍的错误上限，超过则整轮失败。
 * dryRun：只统计，不写目标表。
 */

import { compareCursor, extractCursor, type SqlitePipelineSource } from './source'
import type { SqlitePipelineSink } from './sink'
import type {
  PipelineConfig,
  PipelineErrorRecord,
  PipelineRecord,
  PipelineRunResult,
  PipelineStats,
} from './types'
import { DEFAULT_PIPELINE_CONFIG, PipelineValidationError } from './types'

/** 整轮失败（超过 maxErrors）时抛出的错误 */
export class PipelineRunError extends Error {
  readonly errors: PipelineErrorRecord[]
  constructor(message: string, errors: PipelineErrorRecord[]) {
    super(message)
    this.name = 'PipelineRunError'
    this.errors = errors
  }
}

/** 管道运行所需的依赖 */
export interface PipelineRunnerDeps {
  source: SqlitePipelineSource
  sink: SqlitePipelineSink
  checkpoint?: {
    load(name: string): Promise<string | number | undefined>
    save(name: string, cursor: string | number): Promise<void>
  }
  now?: () => number
}

/** 合并默认配置 */
export function resolveConfig(config: PipelineConfig): PipelineConfig {
  return {
    ...DEFAULT_PIPELINE_CONFIG,
    ...config,
  } as PipelineConfig
}

/**
 * 字段映射 + 转换。
 * 映射先执行（源列名 → 目标列名），转换在映射之后按目标列名执行。
 */
export function mapAndTransform(
  record: PipelineRecord,
  config: PipelineConfig
): PipelineRecord {
  const mapping = config.fieldMapping ?? {}
  const transforms = config.transforms ?? {}
  const mapped: PipelineRecord = {}
  for (const [sourceKey, value] of Object.entries(record ?? {})) {
    const targetKey = mapping[sourceKey] ?? sourceKey
    mapped[targetKey] = value
  }
  for (const [targetKey, fn] of Object.entries(transforms)) {
    if (typeof fn !== 'function') continue
    // 传副本：转换函数若持有 row 引用，映射结果后续再被改写会"回溯"改变它看到的内容
    const snapshot: PipelineRecord = { ...mapped }
    mapped[targetKey] = fn(mapped[targetKey], snapshot)
  }
  return mapped
}

/** 计算一批记录里的最大游标值 */
export function computeMaxCursor(
  records: PipelineRecord[],
  cursorColumn?: string
): string | number | undefined {
  if (!cursorColumn) return undefined
  let best: unknown = undefined
  for (const record of records) {
    const value = extractCursor(record, cursorColumn)
    if (value === undefined || value === null) continue
    if (best === undefined || compareCursor(value, best) > 0) best = value
  }
  if (best === undefined) return undefined
  return best as string | number
}

/** 运行一次管道 */
export async function runPipeline(
  rawConfig: PipelineConfig,
  deps: PipelineRunnerDeps
): Promise<PipelineRunResult> {
  const config = resolveConfig(rawConfig)
  validatePipelineConfig(config)
  const now = deps.now ?? (() => Date.now())
  const startedAtMs = now()
  const startedAt = new Date(startedAtMs).toISOString()

  const stats: PipelineStats = {
    read: 0,
    transformed: 0,
    written: 0,
    skipped: 0,
    errors: 0,
    durationMs: 0,
  }
  const errors: PipelineErrorRecord[] = []
  const policy = config.onError ?? 'fail-fast'
  const maxErrors =
    typeof config.maxErrors === 'number' && config.maxErrors >= 0
      ? config.maxErrors
      : (DEFAULT_PIPELINE_CONFIG.maxErrors as number)
  const dryRun = config.dryRun === true

  const finish = (success: boolean, cursor?: string | number): PipelineRunResult => {
    stats.durationMs = Math.max(0, now() - startedAtMs)
    return {
      success,
      pipeline: config.name,
      source: config.source,
      destination: config.destination,
      mode: config.mode,
      dryRun,
      stats,
      errors,
      startedAt,
      finishedAt: new Date(startedAtMs + stats.durationMs).toISOString(),
      cursor,
    }
  }

  // ---- 断点续跑：没有显式 since 时从 checkpoint 读 ----
  let since: string | number | undefined
  if (deps.checkpoint && config.cursorColumn) {
    since = await deps.checkpoint.load(config.name)
  }

  // ---- 读取 ----
  const rawRecords = await deps.source.read(config, since)
  stats.read = rawRecords.length

  // ---- 映射 + 转换（逐行，坏行单独处理）----
  const valid: PipelineRecord[] = []
  const quarantineItems: PipelineErrorRecord[] = []
  for (let index = 0; index < rawRecords.length; index += 1) {
    const raw = rawRecords[index]
    try {
      valid.push(mapAndTransform(raw, config))
      stats.transformed += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const record: PipelineErrorRecord = { index, record: raw ?? null, message }
      stats.errors += 1
      if (policy === 'fail-fast') {
        errors.push(record)
        throw error instanceof Error ? error : new Error(message)
      }
      errors.push(record)
      if (policy === 'skip') {
        stats.skipped += 1
      } else {
        quarantineItems.push(record)
      }
      if (stats.errors > maxErrors) {
        throw new PipelineRunError(
          `pipeline "${config.name}" exceeded maxErrors (${maxErrors}); aborting run`,
          errors
        )
      }
    }
  }

  // ---- 写入（分批）----
  const batchSize =
    typeof config.batchSize === 'number' && config.batchSize > 0 ? config.batchSize : 100
  let writeError: PipelineErrorRecord[] = []

  if (!dryRun && valid.length > 0) {
    for (let offset = 0; offset < valid.length; offset += batchSize) {
      const batch = valid.slice(offset, offset + batchSize)
      try {
        const result = await deps.sink.write(batch, config)
        stats.written += result.written
        stats.skipped += result.skipped
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (policy === 'fail-fast') {
          errors.push({ index: offset, record: null, message })
          throw error instanceof Error ? error : new Error(message)
        }
        // 批失败：退化为逐行写，尽量救回能写的行
        const perRow: PipelineErrorRecord[] = []
        for (let i = 0; i < batch.length; i += 1) {
          try {
            const one = await deps.sink.write([batch[i]], config)
            stats.written += one.written
            stats.skipped += one.skipped
          } catch (rowError) {
            const rowMessage = rowError instanceof Error ? rowError.message : String(rowError)
            const item: PipelineErrorRecord = {
              index: offset + i,
              record: batch[i] ?? null,
              message: rowMessage,
            }
            perRow.push(item)
            stats.errors += 1
            errors.push(item)
            if (policy === 'skip') {
              stats.skipped += 1
            } else {
              quarantineItems.push(item)
            }
          }
        }
        writeError = perRow
        if (stats.errors > maxErrors) {
          throw new PipelineRunError(
            `pipeline "${config.name}" exceeded maxErrors (${maxErrors}); aborting run`,
            errors
          )
        }
      }
    }
  } else if (dryRun && valid.length > 0) {
    // dryRun：只统计，不落库
    stats.written += valid.length
  }

  // ---- 隔离表写入 ----
  if (quarantineItems.length > 0) {
    await deps.sink.quarantine(quarantineItems, config)
  }

  // ---- 保存游标水位 ----
  const cursor = computeMaxCursor(rawRecords, config.cursorColumn)
  // dryRun 不推进水位：空跑若推进 checkpoint，下一轮真跑会跳过这批数据。
  if (!dryRun && deps.checkpoint && cursor !== undefined) {
    await deps.checkpoint.save(config.name, cursor)
  }

  void writeError
  return finish(true, cursor)
}

/**
 * 校验配置（单独导出，便于调用方提前 fail-fast）。
 */
export function validatePipelineConfig(config: PipelineConfig): void {
  if (!config || typeof config !== 'object') {
    throw new PipelineValidationError('pipeline config is required')
  }
  if (!config.name || typeof config.name !== 'string') {
    throw new PipelineValidationError('pipeline name is required')
  }
  if (!config.sourceTable || typeof config.sourceTable !== 'string') {
    throw new PipelineValidationError('sourceTable is required')
  }
  if (!config.destinationTable || typeof config.destinationTable !== 'string') {
    throw new PipelineValidationError('destinationTable is required')
  }
  if (config.mode === 'upsert' && !config.primaryKey) {
    throw new PipelineValidationError('primaryKey is required for upsert mode')
  }
  if (config.mode && !['insert', 'upsert', 'replace'].includes(config.mode)) {
    throw new PipelineValidationError(`unsupported pipeline mode: ${config.mode}`)
  }
  if (config.onError && !['fail-fast', 'skip', 'quarantine'].includes(config.onError)) {
    throw new PipelineValidationError(`unsupported error policy: ${config.onError}`)
  }
  if (
    config.batchSize !== undefined &&
    (typeof config.batchSize !== 'number' || !(config.batchSize > 0))
  ) {
    throw new PipelineValidationError('batchSize must be a positive number')
  }
}
