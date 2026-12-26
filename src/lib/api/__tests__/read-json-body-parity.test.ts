/**
 * R328-B 跨栈一致性测试：后端 `readJsonBody` 与前端 `readJsonBody` 行为等价。
 *
 * 背景：仓库里存在两份**逐行等价**的 helper 实现：
 *   后端 src/lib/api/read-json-body.ts                      （R324-A）
 *   前端 7zi-frontend/src/app/api/_lib/read-json-body.ts     （R323-C）
 * 两份实现由不同任务书产出、分别演进，历史上出现过「前端重构 helper / 升级 Next
 * 后 Request 语义变化」导致双栈行为漂移的风险，而两侧测试覆盖长期不对等
 * （后端 30 例 vs 前端 8 例）。
 *
 * 本文件从**根仓**直接 import 前端实现（相对路径），对同一组输入分别调用
 * 两份实现，逐字段比较返回结果（`{ ok, data }` / `{ ok:false, reason }`），
 * 确保「同输入同结果」。
 *
 * 另外附带一组**源码文本等价**断言：去掉注释与任务号后两份实现逐行相等，
 * 用于在根仓 vitest 无法解析前端路径时（退路）仍能守住双栈漂移。
 *
 * 硬性纪律：本文件**只读**两份 helper 实现，不修改它们。
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import {
  readJsonBody as readJsonBodyBackend,
  INVALID_JSON_MESSAGE as BACKEND_INVALID_JSON_MESSAGE,
  INVALID_BODY_MESSAGE as BACKEND_INVALID_BODY_MESSAGE,
  type ReadJsonBodyOptions,
} from '../read-json-body'

import {
  readJsonBody as readJsonBodyFrontend,
  INVALID_JSON_MESSAGE as FRONTEND_INVALID_JSON_MESSAGE,
  INVALID_BODY_MESSAGE as FRONTEND_INVALID_BODY_MESSAGE,
} from '../../../../7zi-frontend/src/app/api/_lib/read-json-body'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const BACKEND_SRC = path.resolve(HERE, '../read-json-body.ts')
const FRONTEND_SRC = path.resolve(HERE, '../../../../7zi-frontend/src/app/api/_lib/read-json-body.ts')

/** 构造一个只有 text() 的请求对象 */
function textRequest(raw: string): Request {
  return {
    text: async () => raw,
  } as unknown as Request
}

/** 构造一个只有 json() 的请求对象（兼容 mock） */
function jsonOnlyRequest(value: unknown): Request {
  return {
    json: async () => value,
  } as unknown as Request
}

/** 构造一个 text() 抛错的请求对象 */
function throwingTextRequest(): Request {
  return {
    text: async () => {
      throw new Error('stream already consumed')
    },
  } as unknown as Request
}

/** 构造一个 json() 抛错的请求对象 */
function throwingJsonRequest(): Request {
  return {
    json: async () => {
      throw new SyntaxError('Unexpected token')
    },
  } as unknown as Request
}

/** 构造一个真实 Request 对象 */
function realRequest(body: string): Request {
  return new Request('http://localhost/api/parity', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
}

interface ParityCase {
  name: string
  /** 每个用例各自新建请求对象（Request 体只能读一次） */
  makeRequest: () => Request
  options?: ReadJsonBodyOptions
}

/** ≥ 12 组输入，覆盖 helper 的全部分支 */
const PARITY_CASES: ParityCase[] = [
  { name: '正常对象', makeRequest: () => textRequest('{"a":1,"b":"x"}') },
  { name: '正常对象（空对象）', makeRequest: () => textRequest('{}') },
  { name: '非法 JSON', makeRequest: () => textRequest('not-json') },
  { name: '截断的 JSON', makeRequest: () => textRequest('{"a":') },
  { name: '空 body', makeRequest: () => textRequest('') },
  { name: '空白 body', makeRequest: () => textRequest('   \n\t  ') },
  { name: 'null', makeRequest: () => textRequest('null') },
  { name: '数字标量', makeRequest: () => textRequest('123') },
  { name: '字符串标量', makeRequest: () => textRequest('"hello"') },
  { name: '布尔标量', makeRequest: () => textRequest('true') },
  { name: '数组', makeRequest: () => textRequest('[1,2,3]') },
  {
    name: '数组 + allowArray',
    makeRequest: () => textRequest('[1,2,3]'),
    options: { allowArray: true },
  },
  {
    name: '空数组 + allowArray',
    makeRequest: () => textRequest('[]'),
    options: { allowArray: true },
  },
  {
    name: 'null + allowArray',
    makeRequest: () => textRequest('null'),
    options: { allowArray: true },
  },
  {
    name: '空 body + allowEmpty',
    makeRequest: () => textRequest(''),
    options: { allowEmpty: true },
  },
  {
    name: '空白 body + allowEmpty',
    makeRequest: () => textRequest('  '),
    options: { allowEmpty: true },
  },
  {
    name: '空 body + allowEmpty + emptyValue',
    makeRequest: () => textRequest(''),
    options: { allowEmpty: true, emptyValue: { userId: 'system' } },
  },
  {
    name: '非法 JSON + allowEmpty（不应被放过）',
    makeRequest: () => textRequest('not-json'),
    options: { allowEmpty: true },
  },
  {
    name: '仅实现 json() 的 mock：返回对象',
    makeRequest: () => jsonOnlyRequest({ a: 1 }),
  },
  {
    name: '仅实现 json() 的 mock：返回数组',
    makeRequest: () => jsonOnlyRequest([1, 2]),
  },
  {
    name: '仅实现 json() 的 mock：返回数组 + allowArray',
    makeRequest: () => jsonOnlyRequest([1, 2]),
    options: { allowArray: true },
  },
  {
    name: '仅实现 json() 的 mock：返回 null',
    makeRequest: () => jsonOnlyRequest(null),
  },
  { name: '仅实现 json() 的 mock：json() 抛错', makeRequest: () => throwingJsonRequest() },
  { name: 'text() 抛错', makeRequest: () => throwingTextRequest() },
  {
    name: 'text() 抛错 + allowEmpty（仍为 invalid-json）',
    makeRequest: () => throwingTextRequest(),
    options: { allowEmpty: true },
  },
  { name: '真实 Request：非法 JSON', makeRequest: () => realRequest('not-json') },
  { name: '真实 Request：正常 JSON', makeRequest: () => realRequest('{"a":1}') },
]

describe('readJsonBody 跨栈一致性（R328-B）', () => {
  describe('行为等价（后端 vs 前端，同输入同结果）', () => {
    // 每组输入一个独立用例：既保证「用例数 ≥ 12 组输入」的门禁，
    // 又让失败时能一眼看出是哪一组输入漂移。
    for (const c of PARITY_CASES) {
      it(`同输入同结果：${c.name}`, async () => {
        const backend = await readJsonBodyBackend(c.makeRequest(), c.options)
        const frontend = await readJsonBodyFrontend(c.makeRequest(), c.options)

        // 整体相等（{ ok, data } 或 { ok:false, reason }）
        expect(frontend, `用例「${c.name}」前后端结果不一致`).toEqual(backend)

        // 逐字段比较：ok / reason / data 全部相同
        expect(frontend.ok, `用例「${c.name}」ok 字段不一致`).toBe(backend.ok)
        if (backend.ok) {
          if (!frontend.ok) throw new Error('unreachable')
          expect(frontend.data, `用例「${c.name}」data 字段不一致`).toEqual(backend.data)
        } else {
          if (frontend.ok) throw new Error('unreachable')
          expect(frontend.reason, `用例「${c.name}」reason 字段不一致`).toBe(backend.reason)
        }
      })
    }

    it('全部输入组的整体结果逐字段相等', async () => {
      for (const c of PARITY_CASES) {
        const backend = await readJsonBodyBackend(c.makeRequest(), c.options)
        const frontend = await readJsonBodyFrontend(c.makeRequest(), c.options)

        expect(frontend, `用例「${c.name}」前后端结果不一致`).toEqual(backend)
      }
    })

    it('失败原因取值域一致（invalid-json / invalid-body）', async () => {
      const reasonsBackend = new Set<string>()
      const reasonsFrontend = new Set<string>()

      for (const c of PARITY_CASES) {
        const backend = await readJsonBodyBackend(c.makeRequest(), c.options)
        const frontend = await readJsonBodyFrontend(c.makeRequest(), c.options)

        if (!backend.ok) reasonsBackend.add(backend.reason)
        if (!frontend.ok) reasonsFrontend.add(frontend.reason)
      }

      expect([...reasonsFrontend].sort()).toEqual([...reasonsBackend].sort())
      expect([...reasonsBackend].sort()).toEqual(['invalid-body', 'invalid-json'])
    })

    it('导出的错误文案常量一致', () => {
      expect(FRONTEND_INVALID_JSON_MESSAGE).toBe(BACKEND_INVALID_JSON_MESSAGE)
      expect(FRONTEND_INVALID_BODY_MESSAGE).toBe(BACKEND_INVALID_BODY_MESSAGE)
    })
  })

  describe('源码文本等价（去注释 / 去任务号后逐行相等）', () => {
    /** 去掉注释（含跨行块注释）与空白差异后的实现代码行 */
    function normalizeCode(source: string): string[] {
      return source
        // 先去掉跨行块注释
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split('\n')
        // 再去掉行注释
        .map((line) => line.replace(/\/\/.*$/, '').trim())
        .filter((line) => line.length > 0)
        // 归一化任务号（R324-A / R323-C 等），只保留实现语义
        .map((line) => line.replace(/R\d{3}-[A-Z]/g, 'RXXX'))
    }

    it('两份实现的代码行逐行相等', () => {
      const backendLines = normalizeCode(readFileSync(BACKEND_SRC, 'utf8'))
      const frontendLines = normalizeCode(readFileSync(FRONTEND_SRC, 'utf8'))

      expect(frontendLines.length).toBe(backendLines.length)
      expect(frontendLines).toEqual(backendLines)
    })

    it('两份实现导出的常量定义文本一致', () => {
      const backend = readFileSync(BACKEND_SRC, 'utf8')
      const frontend = readFileSync(FRONTEND_SRC, 'utf8')

      for (const constant of ['INVALID_JSON_MESSAGE', 'INVALID_BODY_MESSAGE']) {
        const line = backend
          .split('\n')
          .find((l) => l.includes(`export const ${constant} =`))
        expect(line, `后端缺少常量 ${constant}`).toBeDefined()

        const frontendLine = frontend
          .split('\n')
          .find((l) => l.includes(`export const ${constant} =`))
        expect(frontendLine, `前端缺少常量 ${constant}`).toBeDefined()
        expect(frontendLine).toBe(line)
      }
    })

    it('两份实现的失败原因类型联合一致', () => {
      const backend = readFileSync(BACKEND_SRC, 'utf8')
      const frontend = readFileSync(FRONTEND_SRC, 'utf8')

      const typeLine = (src: string) =>
        src
          .split('\n')
          .find((l) => l.includes('ReadJsonBodyFailureReason'))
          ?.trim()

      expect(typeLine(frontend)).toBe(typeLine(backend))
      expect(typeLine(backend)).toContain("'invalid-json'")
      expect(typeLine(backend)).toContain("'invalid-body'")
    })
  })
})
