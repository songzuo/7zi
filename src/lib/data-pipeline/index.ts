/**
 * Data Pipeline — 统一导出
 * @module lib/data-pipeline
 */

export * from './types'
export * from './sqlite'
export * from './source'
export * from './sink'
export * from './checkpoint'
export * from './pipeline'

import { createSqliteSource, type SqlitePipelineSource } from './source'
import { createSqliteSink, type SqlitePipelineSink } from './sink'
import { createSqliteCheckpointStore, type SqliteCheckpointStore } from './checkpoint'
import { runPipeline, type PipelineRunnerDeps } from './pipeline'
import type { PipelineConfig, PipelineRunResult } from './types'
import type { SqliteDatabaseLike } from './sqlite'

/** 一次性把管道跑完所需的全部 SQLite 组件 */
export interface DataPipeline {
  source: SqlitePipelineSource
  sink: SqlitePipelineSink
  checkpoint: SqliteCheckpointStore
  run(config: PipelineConfig): Promise<PipelineRunResult>
}

/**
 * 基于一个 SQLite 连接组装完整管道。
 */
export function createDataPipeline(db: SqliteDatabaseLike): DataPipeline {
  const source = createSqliteSource(db)
  const sink = createSqliteSink(db)
  const checkpoint = createSqliteCheckpointStore(db)
  return {
    source,
    sink,
    checkpoint,
    run(config: PipelineConfig) {
      const deps: PipelineRunnerDeps = { source, sink, checkpoint }
      return runPipeline(config, deps)
    },
  }
}
