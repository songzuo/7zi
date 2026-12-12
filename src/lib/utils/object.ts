/**
 * Object utilities - deepMerge（R170-A 位置收敛，原位于 log-aggregator/utils/helpers.ts）
 *
 * 完整保留原实现与导出签名；helpers.ts 改为 re-export 转发，调用点不变、行为不变。
 * 注意：与 ConfigCenterUtils.deepMerge（src/lib/config-center/index.ts）签名相同但语义有别——
 * 本版 undefined 覆盖（仅跳过 null/数组合并），config-center 版跳过 undefined；勿混用，详见 T899_报告.md。
 */

/** 可递归合并的对象：非 null、非数组的 object（两值均满足才深合并）。 */
function isMergeableObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * 深度合并对象
 */
export function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Partial<T>
): T {
  const result = { ...target };
  // Object.keys 等价于原 for...in + hasOwnProperty（均只取自有可枚举键），
  // 且避免在循环内反复 lookup hasOwnProperty。
  for (const key of Object.keys(source)) {
    const sourceValue = source[key as keyof T];
    const targetValue = result[key as keyof T];

    if (isMergeableObject(sourceValue) && isMergeableObject(targetValue)) {
      result[key as keyof T] = deepMerge(
        targetValue,
        sourceValue as Partial<T[keyof T] & Record<string, unknown>>
      ) as unknown as T[keyof T];
    } else {
      result[key as keyof T] = sourceValue as T[keyof T];
    }
  }

  return result;
}
