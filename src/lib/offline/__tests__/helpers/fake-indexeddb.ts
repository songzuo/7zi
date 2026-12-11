/**
 * 轻量 in-memory IndexedDB 假实现（测试用「外部边界」替身）
 *
 * 只实现本仓 offline-store / draft-storage 实际用到的 IDB 子集：
 *   open / createObjectStore / createIndex / transaction / objectStore /
 *   put / add / get / delete / clear / getAll / count / index(...).getAll /
 *   index(...).openCursor
 *
 * 回调通过 microtask 触发（不是 setTimeout），因此在 vitest fake timers 下
 * 依然会正常 settle；否则 fake timers 会把 IDB 回调一起冻住。
 *
 * ⚠️ 它只替掉浏览器存储边界，offline-store / draft-storage 的真实实现照常跑。
 */

/* eslint-disable @typescript-eslint/no-explicit-any */

type Handler = (event: any) => void

const SEP = ' '

function keyOfKey(key: any): string {
  if (Array.isArray(key)) return key.map(part => String(part)).join(SEP)
  return String(key)
}

function keyOfValue(value: any, keyPath: any): string {
  if (keyPath == null) return `auto:${Math.random()}`
  if (Array.isArray(keyPath)) return keyPath.map(part => String(value?.[part])).join(SEP)
  return String(value?.[keyPath])
}

interface StoreState {
  keyPath: any
  records: Map<string, any>
  indexes: Map<string, string>
}

/**
 * 造一个「赋 onsuccess 即回调」的 request：
 * 赋值后在下一个 microtask 回调一次。
 */
function createRequest<T>(compute: () => T, onSettled?: () => void): any {
  const req: any = {
    result: undefined,
    error: null,
    onupgradeneeded: null,
  }
  let fired = false

  const fire = () => {
    if (fired) return
    fired = true
    queueMicrotask(() => {
      try {
        req.result = compute()
        req.onsuccess?.({ target: req })
      } catch (err) {
        req.error = err
        req.onerror?.({ target: req })
      } finally {
        onSettled?.()
      }
    })
  }

  Object.defineProperty(req, 'onsuccess', {
    configurable: true,
    get: () => req._onsuccess ?? null,
    set: (fn: Handler | null) => {
      req._onsuccess = fn
      if (typeof fn === 'function') fire()
    },
  })

  Object.defineProperty(req, 'onerror', {
    configurable: true,
    get: () => req._onerror ?? null,
    set: (fn: Handler | null) => {
      req._onerror = fn
    },
  })

  // 真实 IndexedDB 中请求随事务自动推进，不依赖是否挂了 handler。
  // 创建即调度一次（微任务），未挂 handler 的请求也要落盘并推进事务完成；
  // 若随后赋值 onsuccess，fire() 的 fired 守卫保证不重复触发。
  queueMicrotask(fire)

  return req
}

export interface FakeIndexedDBController {
  install(): void
  uninstall(): void
  dump(storeName: string): any[]
  failNextOpen(message?: string): void
  getDatabase(): any
}

export function createFakeIndexedDB(_dbName = 'fake-db'): FakeIndexedDBController {
  let database: any = null
  // 真实 IndexedDB：同一个 dbName 多次 open 拿到的是同一份数据（持久化）
  const persistentStores = new Map<string, StoreState>()
  let openFailure: string | null = null
  let original: any

  const controller: FakeIndexedDBController = {
    install() {
      original = (globalThis as any).indexedDB
      ;(globalThis as any).indexedDB = {
        open(name: string, version: number) {
          const req: any = {
            result: null,
            error: null,
            onsuccess: null,
            onerror: null,
            onupgradeneeded: null,
          }
          queueMicrotask(() => {
            if (openFailure) {
              req.error = new Error(openFailure)
              openFailure = null
              req.onerror?.({ target: req })
              return
            }
            const stores = persistentStores
            const db: any = {
              name,
              version,
              __stores: stores,
              objectStoreNames: { contains: (n: string) => stores.has(n) },
              createObjectStore(storeName: string, options?: any) {
                const state: StoreState = {
                  keyPath: options?.keyPath ?? null,
                  records: new Map(),
                  indexes: new Map(),
                }
                stores.set(storeName, state)
                return {
                  createIndex: (indexName: string, keyPath: string) => {
                    state.indexes.set(indexName, keyPath)
                    return {}
                  },
                  deleteIndex: () => ({}),
                  indexNames: { contains: (n: string) => state.indexes.has(n) },
                }
              },
              deleteObjectStore: (storeName: string) => {
                stores.delete(storeName)
              },
              close: () => {},
              transaction(storeNames: string | string[], mode = 'readonly') {
                // 保留 storeNames 归一化语义（list 变量未被后续逻辑使用，仅为对齐真实 API 的入参形态）
                const _list = Array.isArray(storeNames) ? storeNames : [storeNames]
                void _list
                let pending = 0
                let cursorActive = false
                let completed = false

                const maybeComplete = () => {
                  if (completed || pending > 0 || cursorActive) return
                  completed = true
                  tx.oncomplete?.({ target: tx })
                }
                // 空事务（0 个 request）也要触发 oncomplete —— 真实 IndexedDB 行为
                queueMicrotask(maybeComplete)

                const tx: any = {
                  mode,
                  oncomplete: null,
                  onerror: null,
                  onabort: null,
                  error: null,
                  abort: () => {},
                  commit: () => {},
                  objectStore(storeName: string) {
                    const state = stores.get(storeName)
                    if (!state) throw new Error(`NotFoundError: ${storeName}`)

                    const settle = () => {
                      pending--
                      queueMicrotask(maybeComplete)
                    }

                    const indexFacade = (indexName: string) => ({
                      getAll: (query?: any) => {
                        pending++
                        return createRequest(
                          () =>
                            Array.from(state.records.values()).filter(v =>
                              query === undefined
                                ? true
                                : v?.[state.indexes.get(indexName)] === query
                            ),
                          settle
                        )
                      },
                      openCursor: (query?: any) => {
                        pending++
                        const matches = Array.from(state.records.values()).filter(v =>
                          query === undefined ? true : v?.[state.indexes.get(indexName)] === query
                        )
                        let idx = -1
                        const req: any = {
                          result: null,
                          error: null,
                          _onsuccess: null,
                        }
                        const advance = () => {
                          idx++
                          if (idx >= matches.length) {
                            cursorActive = false
                            req.result = null
                            req.onsuccess?.({ target: req })
                            settle()
                            return
                          }
                          const item = matches[idx]
                          req.result = {
                            value: item,
                            key: keyOfValue(item, state.keyPath),
                            delete: () => {
                              state.records.delete(keyOfValue(item, state.keyPath))
                            },
                            continue: () => queueMicrotask(advance),
                          }
                          req.onsuccess?.({ target: req })
                        }
                        cursorActive = true
                        Object.defineProperty(req, 'onsuccess', {
                          configurable: true,
                          get: () => req._onsuccess ?? null,
                          set: (fn: Handler | null) => {
                            req._onsuccess = fn
                            if (typeof fn === 'function' && !req._started) {
                              req._started = true
                              queueMicrotask(advance)
                            }
                          },
                        })
                        Object.defineProperty(req, 'onerror', {
                          configurable: true,
                          get: () => null,
                          set: () => {},
                        })
                        return req
                      },
                    })

                    return {
                      name: storeName,
                      keyPath: state.keyPath,
                      indexNames: { contains: (n: string) => state.indexes.has(n) },
                      createIndex: (indexName: string, keyPath: string) => {
                        state.indexes.set(indexName, keyPath)
                        return {}
                      },
                      deleteIndex: () => ({}),
                      put: (value: any) => {
                        pending++
                        return createRequest(
                          () => {
                            const key = keyOfValue(value, state.keyPath)
                            state.records.set(key, value)
                            return key
                          },
                          settle
                        )
                      },
                      add: (value: any) => {
                        pending++
                        return createRequest(
                          () => {
                            const key = keyOfValue(value, state.keyPath)
                            if (state.records.has(key)) {
                              throw new Error(`ConstraintError: duplicate key ${key}`)
                            }
                            state.records.set(key, value)
                            return key
                          },
                          settle
                        )
                      },
                      get: (key: any) => {
                        pending++
                        return createRequest(() => state.records.get(keyOfKey(key)), settle)
                      },
                      getAll: () => {
                        pending++
                        return createRequest(() => Array.from(state.records.values()), settle)
                      },
                      count: () => {
                        pending++
                        return createRequest(() => state.records.size, settle)
                      },
                      clear: () => {
                        pending++
                        return createRequest(
                          () => {
                            state.records.clear()
                            return undefined
                          },
                          settle
                        )
                      },
                      delete: (key: any) => {
                        pending++
                        return createRequest(
                          () => {
                            state.records.delete(keyOfKey(key))
                            return undefined
                          },
                          settle
                        )
                      },
                      index: indexFacade,
                    }
                  },
                }
                return tx
              },
            }
            database = db
            req.result = db
            req.onupgradeneeded?.({ target: req })
            req.onsuccess?.({ target: req })
          })
          return req
        },
        deleteDatabase: () => Promise.resolve(),
      }
    },
    uninstall() {
      if (original === undefined) {
        delete (globalThis as any).indexedDB
      } else {
        ;(globalThis as any).indexedDB = original
      }
    },
    dump(storeName: string) {
      const state = database?.__stores?.get(storeName)
      return state ? Array.from(state.records.values()) : []
    },
    failNextOpen(message = 'open failed') {
      openFailure = message
    },
    getDatabase() {
      return database
    },
  }

  return controller
}
