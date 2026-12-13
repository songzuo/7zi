/// <reference types="vitest/globals" />

// jest-dom matcher 的类型增强。
//
// 不能直接用 `/// <reference types="@testing-library/jest-dom/vitest" />`：
// 该入口位于 pnpm store 内，其内部 `import 'vitest'` 会解析到**根仓**的 vitest
// （4.1.12），而本子应用用的是自己的 vitest（5.x），两者是不同模块实例，
// 增强不会落到本项目使用的 Assertion 上（表现为 600+ 处
// `Property 'toBeInTheDocument' does not exist on type 'Assertion<...>'`）。
//
// 因此这里在前端目录内做一次本地模块增强：'vitest' 从本目录解析，
// 命中的就是本子应用实际使用的 vitest 实例。
import 'vitest'
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers'

declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- 仅声明合并扩展 matcher，无新增成员
  interface Assertion<T = any> extends TestingLibraryMatchers<any, T> {}
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- 仅声明合并扩展 matcher，无新增成员
  interface AsymmetricMatchersContaining extends TestingLibraryMatchers<any, any> {}
}
