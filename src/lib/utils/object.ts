/**
 * Object utilities - deepMerge（R170-A 位置收敛，原位于 log-aggregator/utils/helpers.ts）
 *
 * 完整保留原实现与导出签名；helpers.ts 改为 re-export 转发，调用点不变、行为不变。
 * 注意：与 ConfigCenterUtils.deepMerge（src/lib/config-center/index.ts）签名相同但语义有别——
 * 本版 undefined 覆盖（仅跳过 null/数组合并），config-center 版跳过 undefined；勿混用，详见 T899_报告.md。
 */

/** 可递归合并的对象：非 null、非数组的 object（两值均满足才深合并）。 */
function isMergeableObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  // Only plain objects participate in recursive merging. Dates, class instances,
  // and other objects with a custom prototype are treated as leaf values.
  const prototype = Object.getPrototypeOf(value) as unknown
  return prototype === Object.prototype || prototype === null
}

function cloneMergeValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneMergeValue(item)) as T
  }
  if (isMergeableObject(value)) {
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      if (isUnsafeKey(key)) continue
      copy[key] = cloneMergeValue((value as Record<string, unknown>)[key])
    }
    return copy as T
  }
  return value
}

/**
 * 原型污染（prototype pollution）高危键名。
 *
 * - `__proto__` 在普通对象上存在 setter（`Object.prototype.__proto__` 的 accessor），
 *   `result['__proto__'] = value` 会改写结果对象的原型链，而不是写入一个普通自有属性；
 * - `constructor` / `prototype` 可能把恶意对象挂到构造器上，影响下游 `new` 调用。
 *
 * 这三者一律跳过，不写入结果对象（R279-A）。
 */
const UNSAFE_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype'])

/** 判断键名是否为原型污染高危键。 */
function isUnsafeKey(key: PropertyKey): boolean {
  return typeof key === 'string' && UNSAFE_KEYS.has(key)
}

/**
 * 深度合并对象
 */
export function deepMerge<T extends Record<string, unknown>>(
  target: T,
  source: Partial<T>
): T {
  const result = {} as T;
  const targetKeys = target !== null && typeof target === 'object'
    ? Reflect.ownKeys(target) as Array<Extract<keyof T, string | symbol>>
    : [];
  for (const key of targetKeys) {
    if (typeof key === 'string' && isUnsafeKey(key)) continue
    const descriptor = Object.getOwnPropertyDescriptor(target, key)
    if (descriptor?.enumerable) {
      // Preserve enumerable symbol keys too; clone only data-property values.
      const cloned = 'value' in descriptor
        ? cloneMergeValue(descriptor.value)
        : descriptor.get?.call(target)
      Object.defineProperty(result, key, {
        ...descriptor,
        value: cloned,
      })
    }
  }
  // Object.keys 等价于原 for...in + hasOwnProperty（均只取自有可枚举键），
  // 且避免在循环内反复 lookup hasOwnProperty。
  for (const key of Object.keys(source)) {
    // 原型污染高危键一律跳过，不写入结果对象（R279-A）。
    if (isUnsafeKey(key)) continue

    const sourceValue = cloneMergeValue(source[key as keyof T]);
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
