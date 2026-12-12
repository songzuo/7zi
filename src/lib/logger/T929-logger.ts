/**
 * T929-logger — 极简分级 logger（仅 console sink，无外部依赖）
 *
 * 为什么不用 `src/lib/logger/index.ts` 的现成 logger？
 * ------------------------------------------------------------------
 * 现成 logger 的默认值与「迁移但不改行为」的目标冲突：
 *  1. `minLevel` 在 production 固定为 'info'，且 `logToConsole` 里
 *     debug/info 分支带 `if (!isProduction)` 判断 —— **生产环境 info/debug 完全不打印**，
 *     裸 console.log 迁过去等于直接丢日志（行为回退）。
 *  2. `enableConsole: process.env.NODE_ENV !== 'test'` —— 测试环境整个 console sink 关闭，
 *     `src/lib/log-aggregator/__tests__/T875-LogAggregator.test.ts` 里
 *     `expect(console.error).toHaveBeenCalled()` 这类**锁定当前行为的断言**会失败。
 *  3. error/fatal 会自动推 Sentry —— 对「裸 console.log 收敛」这种纯输出通道替换来说属于副作用扩大。
 *
 * 因此本模块只复用 `src/lib/logger/utils.ts` 里已有的 `LogLevel` / `LOG_LEVEL_PRIORITY`
 * （级别语义与全仓 logger 保持一致），另外补齐两样现成 logger 没有、而本路必须要的能力：
 *  - **可关闭开关**：`LOG_LEVEL` 环境变量指定最低级别（debug/info/warn/error/fatal/off），
 *    默认 'debug'（= 保持迁移前的输出可见度，不做行为回退）；
 *  - **info → console.log 映射**：迁移前这批调用全部落在 stdout 的 console.log 上，
 *    保持该映射可让 `StdoutLogCollector`（钩 console.log/info/warn/error/debug）行为不变。
 *
 * 用法：
 * ```ts
 * const log = createLeveledLogger({ envVar: 'COLLAB_SERVER_LOG_LEVEL', minLevel: 'debug' });
 * log.debug('client connected', { clientId });
 * log.error('invalid message', error);
 * ```
 */

import { LOG_LEVEL_PRIORITY, type LogLevel } from './utils';

export type LeveledLogLevel = LogLevel | 'off';

/** 视为「关闭全部输出」的取值 */
const OFF_ALIASES = new Set(['off', 'silent', 'none', 'disabled', 'false', '0']);

/** 默认最低级别：debug —— 保证迁移后输出可见度与迁移前一致（不丢日志） */
const DEFAULT_MIN_LEVEL: LeveledLogLevel = 'debug';

/** 运行时可覆盖的级别（优先级最高） */
let runtimeMinLevel: LeveledLogLevel | undefined;

/**
 * 解析环境变量里的级别字符串。
 * 非法取值返回 undefined（调用方回落到下一优先级），不抛错 —— 配置错误不应打断业务。
 */
export function parseLogLevel(raw: string | undefined): LeveledLogLevel | undefined {
  if (!raw) return undefined;
  const value = raw.trim().toLowerCase();
  if (!value) return undefined;
  if (OFF_ALIASES.has(value)) return 'off';
  if (Object.prototype.hasOwnProperty.call(LOG_LEVEL_PRIORITY, value)) {
    return value as LogLevel;
  }
  return undefined;
}

/** 级别优先级；'off' 视为最高（关闭一切） */
function levelPriority(level: LeveledLogLevel): number {
  if (level === 'off') return Number.MAX_SAFE_INTEGER;
  return LOG_LEVEL_PRIORITY[level];
}

export interface LeveledLoggerOptions {
  /**
   * 环境变量名。运维侧设置该变量即可整体提升/关闭该模块的日志级别，
   * 无需改代码、无需重新构建。
   */
  envVar?: string;
  /**
   * 代码侧默认级别。优先级：运行时 setMinLevel > 环境变量 > 本项 > 'debug'。
   */
  minLevel?: LeveledLogLevel;
  /** 输出前缀（消息统一加在前面） */
  prefix?: string;
}

export interface LeveledLogger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, error?: unknown, data?: unknown): void;
  /** 当前生效的最低级别 */
  currentLevel(): LeveledLogLevel;
  /** 运行时覆盖最低级别（优先级最高） */
  setMinLevel(level: LeveledLogLevel | undefined): void;
  /** 某级别当前是否会被输出 */
  isEnabled(level: LeveledLogLevel): boolean;
}

/**
 * 解析当前生效的最低级别。
 * 优先级：runtimeMinLevel > envVar 环境变量 > 构造参数 > 'debug'
 */
function resolveMinLevel(options: LeveledLoggerOptions): LeveledLogLevel {
  if (runtimeMinLevel !== undefined) return runtimeMinLevel;
  const fromEnv = parseLogLevel(options.envVar ? process.env[options.envVar] : undefined);
  if (fromEnv !== undefined) return fromEnv;
  return options.minLevel ?? DEFAULT_MIN_LEVEL;
}

/**
 * 创建一个分级 logger。
 *
 * 级别 → console 映射（刻意保持与迁移前一致的落点）：
 *  - debug → console.debug
 *  - info  → console.log   （迁移前这批裸调用全部走 console.log）
 *  - warn  → console.warn
 *  - error → console.error
 */
export function createLeveledLogger(options: LeveledLoggerOptions = {}): LeveledLogger {
  const prefix = options.prefix ?? '';

  const emit = (level: LogLevel, sink: (...args: unknown[]) => void, args: unknown[]): void => {
    const minLevel = resolveMinLevel(options);
    if (minLevel === 'off') return;
    if (levelPriority(level) < levelPriority(minLevel)) return;
    sink(prefix + String(args[0]), ...args.slice(1));
  };

  const logger: LeveledLogger = {
    debug(message: string, data?: unknown): void {
      emit('debug', (...a: unknown[]) => console.debug(...a), data === undefined ? [message] : [message, data]);
    },
    info(message: string, data?: unknown): void {
      emit('info', (...a: unknown[]) => console.log(...a), data === undefined ? [message] : [message, data]);
    },
    warn(message: string, data?: unknown): void {
      emit('warn', (...a: unknown[]) => console.warn(...a), data === undefined ? [message] : [message, data]);
    },
    error(message: string, error?: unknown, data?: unknown): void {
      const args: unknown[] = [message];
      if (error !== undefined) args.push(error);
      if (data !== undefined) args.push(data);
      emit('error', (...a: unknown[]) => console.error(...a), args);
    },
    currentLevel(): LeveledLogLevel {
      return resolveMinLevel(options);
    },
    setMinLevel(level: LeveledLogLevel | undefined): void {
      runtimeMinLevel = level;
    },
    isEnabled(level: LeveledLogLevel): boolean {
      const minLevel = resolveMinLevel(options);
      if (minLevel === 'off') return false;
      return levelPriority(level) >= levelPriority(minLevel);
    },
  };

  return logger;
}

/**
 * 全局覆盖最低级别（供测试或运行时控制用）。
 * 传 undefined 取消覆盖，回到「环境变量 > 构造参数 > debug」的默认链路。
 */
export function setGlobalMinLevel(level: LeveledLogLevel | undefined): void {
  runtimeMinLevel = level;
}

export default createLeveledLogger;
