/**
 * Plugin SDK
 * Development kit for plugin authors
 */

import { EventEmitter } from 'events';
import * as crypto from 'crypto';
import {
  PluginSDK as IPluginSDK,
  PluginLogger,
  PluginStorage,
  PluginHTTPClient,
  PluginDatabaseClient,
  PluginTransaction,
  PluginCacheClient,
  PluginQueueClient,
  PluginConfigHelper,
  PluginUtils,
  PluginConfig,
  LogLevel,
  // 注意：这里必须显式导入本仓库的 Plugin 接口。之前未导入，
  // TS 会解析到 lib.dom.d.ts 里的全局 `Plugin`（浏览器插件描述对象，
  // 只有 name/filename/description），它没有 metadata/config，
  // 于是 PluginBuilder.build() 里访问 instance.metadata / instance.config
  // 全部报 TS2339。
  Plugin,
} from './types';
import { deepClone as utilsDeepClone } from '@/lib/utils/clone';

/**
 * Plugin Logger Implementation
 */
export class PluginLoggerImpl implements PluginLogger {
  private pluginId: string;
  private prefix: string;

  constructor(pluginId: string) {
    this.pluginId = pluginId;
    this.prefix = `[${pluginId}]`;
  }

  debug(message: string, meta?: Record<string, unknown>): void {
    this.log('debug', message, meta);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.log('info', message, meta);
  }

  warn(message: string, meta?: Record<string, unknown>): void {
    this.log('warn', message, meta);
  }

  error(message: string, meta?: Record<string, unknown>): void {
    this.log('error', message, meta);
  }

  fatal(message: string, meta?: Record<string, unknown>): void {
    this.log('fatal', message, meta);
  }

  log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
    const timestamp = new Date().toISOString();
    const metaStr = meta ? ` ${JSON.stringify(meta)}` : '';
    console.log(`${timestamp} [${level.toUpperCase()}] ${this.prefix} ${message}${metaStr}`);
  }
}

/**
 * Plugin Storage Implementation
 */
export class PluginStorageImpl implements PluginStorage {
  private pluginId: string;
  private storage: Map<string, { value: unknown; expires?: number }> = new Map();

  constructor(pluginId: string) {
    this.pluginId = pluginId;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const item = this.storage.get(key);
    if (!item) {
      return undefined;
    }

    if (item.expires && Date.now() > item.expires) {
      this.storage.delete(key);
      return undefined;
    }

    return item.value as T;
  }

  async set<T = unknown>(key: string, value: T, ttl?: number): Promise<void> {
    const expires = ttl ? Date.now() + ttl * 1000 : undefined;
    this.storage.set(key, { value, expires });
  }

  async delete(key: string): Promise<void> {
    this.storage.delete(key);
  }

  async clear(): Promise<void> {
    this.storage.clear();
  }

  async has(key: string): Promise<boolean> {
    const item = this.storage.get(key);
    if (!item) {
      return false;
    }

    if (item.expires && Date.now() > item.expires) {
      this.storage.delete(key);
      return false;
    }

    return true;
  }

  async keys(): Promise<string[]> {
    return Array.from(this.storage.keys());
  }
}

/**
 * Plugin HTTP Client Implementation
 */
export class PluginHTTPClientImpl implements PluginHTTPClient {
  private pluginId: string;
  private baseUrl?: string;

  constructor(pluginId: string, baseUrl?: string) {
    this.pluginId = pluginId;
    this.baseUrl = baseUrl;
  }

  private getUrl(url: string): string {
    if (this.baseUrl && !url.startsWith('http')) {
      return `${this.baseUrl}${url}`;
    }
    return url;
  }

  async fetch(url: string, options?: RequestInit): Promise<Response> {
    return fetch(this.getUrl(url), {
      ...options,
      headers: {
        'X-Plugin-ID': this.pluginId,
        ...options?.headers,
      },
    });
  }

  async get(url: string, options?: RequestInit): Promise<Response> {
    return this.fetch(url, { ...options, method: 'GET' });
  }

  async post(url: string, body?: unknown, options?: RequestInit): Promise<Response> {
    return this.fetch(url, {
      ...options,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
      body: JSON.stringify(body),
    });
  }

  async put(url: string, body?: unknown, options?: RequestInit): Promise<Response> {
    return this.fetch(url, {
      ...options,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        ...options?.headers,
      },
      body: JSON.stringify(body),
    });
  }

  async delete(url: string, options?: RequestInit): Promise<Response> {
    return this.fetch(url, { ...options, method: 'DELETE' });
  }
}

/**
 * Plugin Database Client Implementation
 */
export class PluginDatabaseClientImpl implements PluginDatabaseClient {
  private pluginId: string;
  private db: unknown;

  constructor(pluginId: string, db: unknown) {
    this.pluginId = pluginId;
    this.db = db;
  }

  async query<T = unknown>(sql: string, params?: unknown[]): Promise<T> {
    return (this.db as { query: (sql: string, params?: unknown[]) => Promise<T> }).query(sql, params);
  }

  async transaction<T>(callback: (tx: PluginTransaction) => Promise<T>): Promise<T> {
    const db = this.db as {
      transaction: <U>(cb: (tx: PluginTransaction) => Promise<U>) => Promise<U>;
    };
    return db.transaction(callback);
  }

  async insert<T = unknown>(table: string, data: Record<string, unknown>): Promise<T> {
    const columns = Object.keys(data);
    const values = Object.values(data);
    const placeholders = values.map((_, i) => `$${i + 1}`).join(', ');

    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`;
    return this.query<T>(sql, values);
  }

  async update<T = unknown>(table: string, data: Record<string, unknown>, where: Record<string, unknown>): Promise<T> {
    const setClauses = Object.keys(data).map((key, i) => `${key} = $${i + 1}`);
    const whereClauses = Object.keys(where).map((key, i) => `${key} = $${setClauses.length + i + 1}`);
    
    const sql = `UPDATE ${table} SET ${setClauses.join(', ')} WHERE ${whereClauses.join(' AND ')}`;
    const params = [...Object.values(data), ...Object.values(where)];
    
    return this.query<T>(sql, params);
  }

  async delete(table: string, where: Record<string, unknown>): Promise<number> {
    const whereClauses = Object.keys(where).map((key, i) => `${key} = $${i + 1}`);
    const sql = `DELETE FROM ${table} WHERE ${whereClauses.join(' AND ')}`;
    
    const result = await this.query(sql, Object.values(where));
    return (result as { rowCount: number })?.rowCount ?? 0;
  }

  async find<T = unknown>(table: string, where: Record<string, unknown>): Promise<T[]> {
    const whereClauses = Object.keys(where).map((key, i) => `${key} = $${i + 1}`);
    const sql = `SELECT * FROM ${table} WHERE ${whereClauses.join(' AND ')}`;
    
    const result = await this.query(sql, Object.values(where));
    return (result as { rows: T[] })?.rows ?? [];
  }

  async findOne<T = unknown>(table: string, where: Record<string, unknown>): Promise<T | null> {
    const results = await this.find<T>(table, where);
    // NOTE: 返回 `results[0]`（空结果时为 undefined），与原实现运行时行为完全一致；
    // 声明类型 `Promise<T | null>` 来自 types.ts 的 PluginDatabaseClient 接口。
    return results[0];
  }
}

/**
 * Plugin Cache Client Implementation
 */
export class PluginCacheClientImpl implements PluginCacheClient {
  private pluginId: string;
  private cache: Map<string, { value: unknown; expires?: number }> = new Map();

  constructor(pluginId: string) {
    this.pluginId = pluginId;
  }

  async get<T = unknown>(key: string): Promise<T | undefined> {
    const item = this.cache.get(key);
    if (!item) {
      return undefined;
    }

    if (item.expires && Date.now() > item.expires) {
      this.cache.delete(key);
      return undefined;
    }

    return item.value as T;
  }

  async set<T = unknown>(key: string, value: T, ttl?: number): Promise<void> {
    const expires = ttl ? Date.now() + ttl * 1000 : undefined;
    this.cache.set(key, { value, expires });
  }

  async delete(key: string): Promise<void> {
    this.cache.delete(key);
  }

  async clear(): Promise<void> {
    this.cache.clear();
  }

  async has(key: string): Promise<boolean> {
    const item = this.cache.get(key);
    if (!item) {
      return false;
    }

    if (item.expires && Date.now() > item.expires) {
      this.cache.delete(key);
      return false;
    }

    return true;
  }
}

/**
 * Plugin Queue Client Implementation
 */
export class PluginQueueClientImpl implements PluginQueueClient {
  private pluginId: string;
  private queues: Map<string, Set<(message: unknown) => Promise<void>>> = new Map();

  constructor(pluginId: string) {
    this.pluginId = pluginId;
  }

  async publish(queue: string, message: unknown): Promise<void> {
    const handlers = this.queues.get(queue);
    if (handlers) {
      for (const handler of handlers) {
        await handler(message);
      }
    }
  }

  async subscribe(queue: string, handler: (message: unknown) => Promise<void>): Promise<void> {
    if (!this.queues.has(queue)) {
      this.queues.set(queue, new Set());
    }
    this.queues.get(queue)!.add(handler);
  }

  async unsubscribe(queue: string): Promise<void> {
    this.queues.delete(queue);
  }
}

/**
 * Plugin Config Helper Implementation
 */
/**
 * 判断配置键里是否有能污染原型链的段
 *
 * `__proto__` / `constructor` / `prototype` 三者组合起来可以把属性写到
 * `Object.prototype` 上 —— 之后**所有**对象都会带上这个属性，
 * 影响面远超本插件。
 */
function isUnsafeKey(key: string): boolean {
  return key === '__proto__' || key === 'constructor' || key === 'prototype';
}

export class PluginConfigHelperImpl implements PluginConfigHelper {
  private config: Record<string, unknown>;

  constructor(config: Record<string, unknown>) {
    this.config = config;
  }

  get<T = unknown>(key: string, defaultValue?: T): T {
    const keys = key.split('.');
    let value: unknown = this.config;

    for (const k of keys) {
      if (value === undefined || value === null) {
        return defaultValue !== undefined ? defaultValue : (undefined as T);
      }
      value = (value as Record<string, unknown>)[k];
    }

    return value !== undefined ? (value as T) : (defaultValue !== undefined ? defaultValue : (undefined as T));
  }

  set(key: string, value: unknown): void {
    const keys = key.split('.');
    let current: Record<string, unknown> = this.config;

    for (let i = 0; i < keys.length - 1; i++) {
      const k = keys[i];
      if (isUnsafeKey(k)) {
        throw new Error(`Unsafe config key: ${key}`);
      }
      if (!current[k]) {
        current[k] = {};
      }
      current = current[k] as Record<string, unknown>;
    }

    const lastKey = keys[keys.length - 1];
    if (isUnsafeKey(lastKey)) {
      throw new Error(`Unsafe config key: ${key}`);
    }
    current[lastKey] = value;
  }

  has(key: string): boolean {
    const keys = key.split('.');
    let value: unknown = this.config;

    for (const k of keys) {
      if (value === undefined || value === null) {
        return false;
      }
      value = (value as Record<string, unknown>)[k];
    }

    return value !== undefined;
  }

  getAll(): Record<string, unknown> {
    return { ...this.config };
  }

  async reload(): Promise<void> {
    // Reload configuration from source
    // Implementation depends on configuration source
  }
}

/**
 * Plugin Utils Implementation
 */
export class PluginUtilsImpl implements PluginUtils {
  debounce<T extends (...args: unknown[]) => unknown>(fn: T, delay: number): T {
    let timeoutId: NodeJS.Timeout;
    return ((...args: unknown[]) => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => fn(...args), delay);
    }) as T;
  }

  throttle<T extends (...args: unknown[]) => unknown>(fn: T, delay: number): T {
    let lastCall = 0;
    return ((...args: unknown[]) => {
      const now = Date.now();
      if (now - lastCall >= delay) {
        lastCall = now;
        return fn(...args);
      }
    }) as T;
  }

  async retry<T>(fn: () => Promise<T>, attempts: number, delay: number): Promise<T> {
    for (let i = 0; i < attempts; i++) {
      try {
        return await fn();
      } catch (error) {
        if (i === attempts - 1) {
          throw error;
        }
        await this.sleep(delay);
      }
    }
    throw new Error('Retry failed');
  }

  async timeout<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timeout')), ms);
      promise
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((error) => {
          clearTimeout(timer);
          reject(error);
        });
    });
  }

  async sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  generateId(): string {
    return crypto.randomBytes(16).toString('hex');
  }

  deepClone<T>(obj: T): T {
    // 委托中央实现（与 collab/utils 同口径）：保留 Date/RegExp/Map/Set、
    // undefined 值与循环引用；旧 JSON 往返会静默丢弃/字符串化这些类型。
    return utilsDeepClone(obj);
  }

  merge<T>(target: T, source: Partial<T>): T {
    return { ...target, ...source };
  }
}

/**
 * Plugin SDK Implementation
 */
export class PluginSDK implements IPluginSDK {
  logger: PluginLogger;
  storage: PluginStorage;
  http: PluginHTTPClient;
  events: EventEmitter;
  db: PluginDatabaseClient;
  cache: PluginCacheClient;
  queue: PluginQueueClient;
  config: PluginConfigHelper;
  utils: PluginUtils;

  constructor(pluginId: string, pluginConfig: PluginConfig, db?: unknown) {
    this.logger = new PluginLoggerImpl(pluginId);
    this.storage = new PluginStorageImpl(pluginId);
    const apiBaseUrl = pluginConfig.config?.apiBaseUrl;
    this.http = new PluginHTTPClientImpl(
      pluginId,
      typeof apiBaseUrl === 'string' ? apiBaseUrl : undefined
    );
    this.events = new EventEmitter();
    this.db = new PluginDatabaseClientImpl(pluginId, db);
    this.cache = new PluginCacheClientImpl(pluginId);
    this.queue = new PluginQueueClientImpl(pluginId);
    this.config = new PluginConfigHelperImpl(pluginConfig.config || {});
    this.utils = new PluginUtilsImpl();
  }
}

/**
 * Plugin Builder for easier plugin creation
 */
export class PluginBuilder<T extends Plugin = Plugin> {
  private id: string = '';
  private name: string = '';
  private version: string = '1.0.0';
  private description: string = '';
  // 构造注入（setPluginClass），故用 definite-assignment 断言；
  // 未调用 setPluginClass 时 build() 会抛 TypeError，与原实现行为一致。
  private pluginClass!: new () => T;
  private config: Partial<PluginConfig> = {};

  setId(id: string): this {
    this.id = id;
    return this;
  }

  setName(name: string): this {
    this.name = name;
    return this;
  }

  setVersion(version: string): this {
    this.version = version;
    return this;
  }

  setDescription(description: string): this {
    this.description = description;
    return this;
  }

  setPluginClass(pluginClass: new () => T): this {
    this.pluginClass = pluginClass;
    return this;
  }

  setConfig(config: Partial<PluginConfig>): this {
    this.config = config;
    return this;
  }

  build(): T {
    // 直接在实例上赋值并返回：展开 {...instance} 不会拷贝原型方法，
    // 且原实现把实例展开放在 builder metadata/config 之后，后者被整体覆盖失效。
    const instance = new this.pluginClass();
    instance.metadata = {
      ...instance.metadata,
      id: this.id || instance.metadata?.id,
      name: this.name || instance.metadata?.name,
      version: this.version || instance.metadata?.version,
      description: this.description || instance.metadata?.description,
    };
    // `enabled` 的优先级：builder 传入 > 插件自身 config > 默认 true。
    // 之前写成 `{ enabled: true, ...instance.config, ...this.config }`，
    // TS2783 指出 enabled 会被后面的展开无条件覆盖；
    // 改成显式求值，语义不变且不再有重复键。
    const enabled = this.config.enabled ?? instance.config?.enabled ?? true;
    instance.config = {
      ...instance.config,
      ...this.config,
      enabled,
      id: this.config.id || this.id || instance.config?.id,
    };
    return instance;
  }
}