/**
 * Anomaly Detection Module Barrel
 * 异常检测模块统一导出入口
 *
 * 对应目录：src/lib/performance/anomaly-detection/
 * - types.ts            异常检测类型与默认配置
 * - baseline.ts         基线管理
 * - detector.ts         异常检测器主实现与单例
 * - filters.ts          过滤器（冷却 / 置信度 / 季节性 / 系统负载 / 趋势）
 * - algorithms/         检测算法（z-score / isolation-forest）
 *
 * 注意：本目录的 `MetricDataPoint` 与 `src/lib/performance/metrics-types.ts`
 * 中的同名类型结构不同，为避免顶层 barrel 出现 TS2308（歧义再导出），
 * 本 barrel 将其重命名导出为 `AnomalyMetricDataPoint`。
 */

export type {
  MetricBaseline,
  AnomalyDetection,
  AnomalyDetectionConfig,
  AnomalyEvent,
} from './types'
export { DEFAULT_ANOMALY_CONFIG } from './types'
export type { MetricDataPoint as AnomalyMetricDataPoint } from './types'

export * from './baseline'
export * from './detector'
export * from './filters'
export * from './algorithms/z-score'
export * from './algorithms/isolation-forest'
