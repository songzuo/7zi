/**
 * Object utilities - deepMerge（R170-A 位置收敛，原位于 log-aggregator/utils/helpers.ts）
 *
 * 完整保留原实现与导出签名；helpers.ts 改为 re-export 转发，调用点不变、行为不变。
 * 注意：与 ConfigCenterUtils.deepMerge（src/lib/config-center/index.ts）签名相同但语义有别——
 * 本版 undefined 覆盖（仅跳过 null/数组合并），config-center 版跳过 undefined；勿混用，详见 T899_报告.md。
 */

/**
 * 深度合并对象
 */
export function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Partial<T>
): T {
  const result = { ...target };

  for (const key in source) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      const sourceValue = source[key];
      const targetValue = result[key];

      if (
        sourceValue !== null &&
        typeof sourceValue === 'object' &&
        !Array.isArray(sourceValue) &&
        targetValue !== null &&
        typeof targetValue === 'object' &&
        !Array.isArray(targetValue)
      ) {
        result[key] = deepMerge(
          targetValue as Record<string, unknown>,
          sourceValue as Record<string, unknown>
        ) as T[Extract<keyof T, string>];
      } else {
        result[key] = sourceValue as T[Extract<keyof T, string>];
      }
    }
  }

  return result;
}
