/**
 * Plugin resource limits validation (shared)
 *
 * 单一事实源：`config.ts` 的 `validatePluginConfig` 与
 * `marketplace/PluginValidator.validateConfig` 共用本模块，
 * 避免两处口径漂移（R196-C）。
 *
 * 口径（与 T558 / T962 对齐）：
 *  - undefined / null → 视为缺省，不校验、不报错
 *  - 非 number（'' / false / '512mb' / {} …）→ 报 "must be a number"
 *  - number < 0 → 报 "must be a positive number"
 *  - 0 → 合法（与 config.ts 一致，0 是有效的限额）
 *  - NaN → typeof number 且 NaN < 0 为 false → 合法（与既有行为一致）
 */

export type PluginLimitField = 'maxMemory' | 'maxCpuTime';

export interface PluginLimitIssue {
  field: PluginLimitField;
  message: string;
}

/**
 * 校验 limits 中的资源限额字段。
 * @param limits 插件 limits 对象（可缺省）
 * @returns 错误列表，空数组表示通过
 */
export function collectLimitIssues(
  limits: Record<string, unknown> | null | undefined
): PluginLimitIssue[] {
  const issues: PluginLimitIssue[] = [];
  if (!limits || typeof limits !== 'object') {
    return issues;
  }

  const check = (field: PluginLimitField): void => {
    const value = (limits as Record<string, unknown>)[field];

    // 显式 undefined/null 视为缺省（不再用 truthy 短路，避免 0 被误判）
    if (value === undefined || value === null) {
      return;
    }

    if (typeof value !== 'number') {
      issues.push({ field, message: `${field} must be a number` });
      return;
    }

    if (value < 0) {
      issues.push({ field, message: `${field} must be a positive number` });
    }
  };

  check('maxMemory');
  check('maxCpuTime');

  return issues;
}
