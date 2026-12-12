/**
 * 测试专用的环境变量写入辅助。
 *
 * 背景：Next.js 的 `next-env.d.ts` 通过 `declare namespace NodeJS { interface ProcessEnv { NODE_ENV: 'development' | 'production' | 'test' } }`
 * 把 `process.env.NODE_ENV` 声明成 **readonly**（且是必填的字面量联合类型）。
 * 这对生产代码是正确的（NODE_ENV 由构建期决定），但测试里需要在用例之间
 * 切换 NODE_ENV（development / production / test / staging）来覆盖不同分支，
 * 直接 `process.env.NODE_ENV = 'x'` 会被 TS 拒绝：
 *
 *   error TS2540: Cannot assign to 'NODE_ENV' because it is a read-only property.
 *
 * 这里不改动 Next 的类型声明（那是全仓级别的副作用），而是把 `process.env`
 * 视作一个可写的普通字典：`Record<string, string | undefined>`。
 * 运行时语义完全不变 —— Node 的 `process.env` 本来就是可写的普通对象，
 * 唯一被特殊处理的只是 `NODE_ENV`（不可删除）。
 *
 * 用法：
 *   import { setNodeEnv, restoreNodeEnv } from '@/lib/testing/env'
 *
 *   const restore = setNodeEnv('production')
 *   // ...断言...
 *   restore()
 *
 * `setNodeEnv` 返回一个幂等的 restore 函数，删除「原本不存在」这一状态。
 */

/** 可写的 env 视图；NODE_ENV 在 Node 里允许删除，所以值类型含 undefined。 */
type WritableEnv = Record<string, string | undefined>

/** 读取一份可写的 env 视图（不改变运行时行为，只是类型上放宽 readonly）。 */
export function writableEnv(): WritableEnv {
  // ProcessEnv already has a string index signature; this view only removes
  // Next.js's read-only NODE_ENV constraint. No object copy is made.
  return process.env
}

/**
 * 设置 `process.env.NODE_ENV`。
 *
 * @param value 目标取值。传 `undefined` 等价于删除该变量。
 * @returns restore 函数：把 NODE_ENV 恢复到调用前的状态；可重复调用。
 */
export function setNodeEnv(value: string | undefined): () => void {
  const env = writableEnv()
  const had = Object.prototype.hasOwnProperty.call(env, 'NODE_ENV')
  const previous = env.NODE_ENV

  if (value === undefined) {
    delete env.NODE_ENV
  } else {
    env.NODE_ENV = value
  }

  let restored = false
  return () => {
    if (restored) return
    restored = true
    if (had) {
      env.NODE_ENV = previous
    } else {
      delete env.NODE_ENV
    }
  }
}

/**
 * 捕获当前 NODE_ENV，并在之后恢复。
 *
 * 适合 `beforeEach` / `afterEach` 配对使用：
 *   let restore: () => void
 *   beforeEach(() => { restore = captureNodeEnv() })
 *   afterEach(() => restore())
 */
export function captureNodeEnv(): () => void {
  return setNodeEnv(process.env.NODE_ENV)
}
