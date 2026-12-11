/**
 * URL query-string安全解析/构建（纯函数，无副作用）。
 *
 * parseQueryParams: 支持 "a=1&b=2"、"?a=1"、完整URL、URL、URLSearchParams。
 * buildQueryParams: 支持普通对象/Map/URLSearchParams，数组重复键输出。
 *
 * 安全策略：
 * - 返回 null-prototype 对象，且丢弃 `__proto__`/`constructor`/`prototype` 危险键，
 *   避免 {...}/Object.assign/深合并等下游用法造成原型污染。
 * - 默认长度/数量上限，超限抛 RangeError，避免超长输入 DoS 面。
 * - 畸形百分号编码不抛异常，保留原始文本（+号转空格）。
 */

export type QueryValue = string;
export type QueryParams = Record<string, string | string[]>;

export type BuildValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<string | number | boolean | null | undefined>;

export interface ParseQueryOptions {
  /** 重复键策略：'array'(默认,单值->string,重复->string[]) | 'first' | 'last' */
  duplicate?: 'array' | 'first' | 'last';
  maxInputLength?: number;
  maxParams?: number;
  maxKeyLength?: number;
  maxValueLength?: number;
}

export interface BuildQueryOptions {
  /** 是否跳过 null/undefined（默认 true）。为 false 时输出空值 `key=` */
  skipNullish?: boolean;
  /** 空字符串处理：'keep'(默认, `key=`) | 'skip'（跳过） */
  emptyString?: 'keep' | 'skip';
  /** 是否按 key 升序输出（默认 false，保持插入顺序） */
  sortKeys?: boolean;
}

export const DEFAULT_QUERY_LIMITS = {
  maxInputLength: 8192,
  maxParams: 100,
  maxKeyLength: 128,
  maxValueLength: 2048,
} as const;

export const DANGEROUS_QUERY_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function safeDecode(raw: string): string {
  const plusAsSpace = raw.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plusAsSpace);
  } catch {
    return plusAsSpace;
  }
}

function assertLimit(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new TypeError(`${name} must be a non-negative finite number`);
  }
}

/** 从完整 URL 中提取查询串（取第一个 ? 之后、# 之前）；非 URL 字符串原样用。 */
function extractQueryString(input: string): string {
  let s = input.trim();
  // 完整 URL（含 scheme:// 或以 / 开头的路径含 ?）
  const q = s.indexOf('?');
  if (q >= 0 && (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s) || s.startsWith('/'))) {
    s = s.slice(q + 1);
  } else if (s.startsWith('?')) {
    s = s.slice(1);
  }
  const hash = s.indexOf('#');
  if (hash >= 0) s = s.slice(0, hash);
  return s;
}

export function parseQueryParams(
  input: string | URL | URLSearchParams,
  options: ParseQueryOptions = {},
): QueryParams {
  const maxInputLength = options.maxInputLength ?? DEFAULT_QUERY_LIMITS.maxInputLength;
  const maxParams = options.maxParams ?? DEFAULT_QUERY_LIMITS.maxParams;
  const maxKeyLength = options.maxKeyLength ?? DEFAULT_QUERY_LIMITS.maxKeyLength;
  const maxValueLength = options.maxValueLength ?? DEFAULT_QUERY_LIMITS.maxValueLength;
  assertLimit(maxInputLength, 'maxInputLength');
  assertLimit(maxParams, 'maxParams');
  assertLimit(maxKeyLength, 'maxKeyLength');
  assertLimit(maxValueLength, 'maxValueLength');

  let query: string;
  if (typeof input === 'string') {
    if (input.length > maxInputLength) {
      throw new RangeError(`Query string exceeds maxInputLength (${maxInputLength})`);
    }
    query = extractQueryString(input);
  } else if (input instanceof URL) {
    query = input.search;
    if (query.length > maxInputLength) {
      throw new RangeError(`Query string exceeds maxInputLength (${maxInputLength})`);
    }
    query = query.startsWith('?') ? query.slice(1) : query;
  } else if (input instanceof URLSearchParams) {
    query = input.toString();
    if (query.length > maxInputLength) {
      throw new RangeError(`Query string exceeds maxInputLength (${maxInputLength})`);
    }
  } else {
    throw new TypeError('parseQueryParams input must be string | URL | URLSearchParams');
  }

  const result: QueryParams = Object.create(null) as QueryParams;
  if (!query) return result;

  const pairs = query.split('&').filter((p) => p.length > 0);
  if (pairs.length > maxParams) {
    throw new RangeError(`Query string exceeds maxParams (${maxParams})`);
  }

  const dup = options.duplicate ?? 'array';
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    const rawKey = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    const key = safeDecode(rawKey);
    const value = safeDecode(rawValue);
    if (key.length === 0) continue;
    if (key.length > maxKeyLength) {
      throw new RangeError(`Query key exceeds maxKeyLength (${maxKeyLength})`);
    }
    if (value.length > maxValueLength) {
      throw new RangeError(`Query value exceeds maxValueLength (${maxValueLength})`);
    }
    if (DANGEROUS_QUERY_KEYS.has(key)) continue;
    // 去除 NUL 等控制字符，防止下游日志/头注入面
    // eslint-disable-next-line no-control-regex
    const cleanKey = key.replace(/[\u0000-\u001f\u007f]/g, '');
    if (cleanKey.length === 0 || DANGEROUS_QUERY_KEYS.has(cleanKey)) continue;

    const existing = result[cleanKey];
    if (existing === undefined) {
      result[cleanKey] = value;
    } else if (dup === 'first') {
      // 保持不变
    } else if (dup === 'last') {
      result[cleanKey] = value;
    } else if (Array.isArray(existing)) {
      existing.push(value);
    } else {
      result[cleanKey] = [existing, value];
    }
  }
  return result;
}

export function buildQueryParams(
  params:
    | Record<string, BuildValue>
    | ReadonlyMap<string, BuildValue>
    | URLSearchParams,
  options: BuildQueryOptions = {},
): string {
  const skipNullish = options.skipNullish ?? true;
  const emptyString = options.emptyString ?? 'keep';

  const entries: Array<[string, BuildValue]> = [];
  if (params instanceof URLSearchParams) {
    params.forEach((v, k) => entries.push([k, v]));
  } else if (params instanceof Map) {
    params.forEach((v, k) => entries.push([k, v]));
  } else if (params !== null && typeof params === 'object' && !Array.isArray(params)) {
    // Object.entries 不会枚举 __proto__ 等原型链污染键本身来自字面量的情况由下方过滤
    for (const [k, v] of Object.entries(params)) entries.push([k, v]);
  } else {
    throw new TypeError('buildQueryParams params must be object | Map | URLSearchParams');
  }

  type Pair = [string, string];
  const pairs: Pair[] = [];
  const emit = (key: string, v: string | number | boolean | null | undefined): void => {
    if (v === null || v === undefined) {
      if (!skipNullish) pairs.push([key, '']);
      return;
    }
    const s = String(v);
    if (s === '' && emptyString === 'skip') return;
    pairs.push([key, s]);
  };

  for (const [key, value] of entries) {
    if (typeof key !== 'string' || key.length === 0) continue;
    if (DANGEROUS_QUERY_KEYS.has(key)) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'object' && item !== null) {
          throw new TypeError(`Unsupported nested value for key "${key}"`);
        }
        emit(key, item);
      }
    } else if (typeof value === 'object' && value !== null) {
      throw new TypeError(`Unsupported object value for key "${key}"`);
    } else {
      emit(key, value);
    }
  }

  if (options.sortKeys) pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  const sp = new URLSearchParams();
  for (const [k, v] of pairs) sp.append(k, v);
  return sp.toString();
}
