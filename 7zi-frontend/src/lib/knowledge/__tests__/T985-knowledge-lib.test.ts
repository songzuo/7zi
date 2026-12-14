/**
 * T985：知识库 lib 补测（7zi-frontend/src/lib/knowledge）
 *
 * 背景：`reports/d2-test-discovery-20261213.md` §5 指出 src/lib/knowledge 7 个源码文件 0 测试。
 * 说明：主仓（/root/.openclaw/workspace/src/lib/knowledge）实际不存在，
 *       知识库 lib 的真实位置是 7zi-frontend/src/lib/knowledge（见 T985_报告.md §5）。
 *
 * 覆盖：
 *  - document-pipeline.ts：DocumentProcessor 解析/分块/嵌入、DocumentChunker
 *  - vector-store.ts：WeaviateVectorStore / LocalVectorStore / VectorStoreFactory
 *  - smart-retriever.ts：SmartRetriever（RRF/阈值/重排）、BM25Searcher
 *  - rag-qa.ts：RAGQA（问答/流式/引用/置信度）、CitationTracer
 *  - index.ts：createRAGSystem / quickAsk 工厂导出面
 *
 * 纪律：
 * - 不改任何被测源文件；
 * - 只 mock 外部世界：fetch、@/lib/logger、DOMParser（jsdom 自带）；
 * - 禁止 sleep，全部用 fake timers；
 * - 断言钉住「当前真实行为」，怪癖如实记录（见 T985_报告.md）。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

import {
  DocumentProcessor,
  DocumentChunker,
  WeaviateVectorStore,
  LocalVectorStore,
  VectorStoreFactory,
  SmartRetriever,
  BM25Searcher,
  RAGQA,
  CitationTracer,
  createRAGSystem,
  quickAsk,
} from '../index'
import type { Document, DocumentChunk, HybridSearchResult, RAGAnswer } from '../types'

// ---- mock 外部世界：logger ----
vi.mock('@/lib/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  },
  createLogger: vi.fn(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  })),
  default: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    fatal: vi.fn(),
  },
}))

// ---- mock 外部世界：fetch ----
const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const chunk = (over: Partial<DocumentChunk> = {}): DocumentChunk => ({
  id: 'c1',
  documentId: 'd1',
  content: 'hello world content',
  embedding: [1, 0, 0],
  metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 10 },
  ...over,
})

// ==================== document-pipeline ====================
describe('T985 · knowledge · DocumentProcessor.parseDocument', () => {
  it('不支持的 MIME 类型 → 抛错', async () => {
    const p = new DocumentProcessor()
    await expect(p.parseDocument(Buffer.from('x'), 'application/zip')).rejects.toThrow(
      'Unsupported MIME type: application/zip'
    )
  })

  it('MIME 前缀匹配即视为支持（application/json; charset=utf-8 → 走 text 分支）', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('{"a":1}'), 'application/json; charset=utf-8')
    expect(doc.content).toBe('{"a":1}')
  })

  it('text/plain → 内容原样返回，id 以 doc_ 前缀生成', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('hello'), 'text/plain')
    expect(doc.id).toMatch(/^doc_/)
    expect(doc.content).toBe('hello')
    expect(doc.mimeType).toBe('text/plain')
  })

  it('metadata.title 优先于自动提取的标题', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('first line\nsecond'), 'text/plain', {
      title: '给定标题',
    })
    expect(doc.title).toBe('给定标题')
  })

  it('无 metadata.title → 取首行前 100 字符作为标题', async () => {
    const p = new DocumentProcessor()
    const long = 'x'.repeat(150)
    const doc = await p.parseDocument(Buffer.from(long), 'text/plain')
    expect(doc.title).toHaveLength(100)
  })

  it('空内容 → 标题回退为 Untitled Document', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from(''), 'text/plain')
    expect(doc.title).toBe('Untitled Document')
  })

  it('metadata.fileSize 用 Buffer.length；metadata.source 透传', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('12345'), 'text/plain', { source: 'upload://a' })
    expect(doc.metadata?.fileSize).toBe(5)
    expect(doc.source).toBe('upload://a')
  })

  it('text/html → 走 DOMParser 提取正文文本', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(
      Buffer.from('<html><body><p>Hello <b>World</b></p></body></html>'),
      'text/html'
    )
    expect(doc.content).toContain('Hello')
    expect(doc.content).toContain('World')
  })

  it('text/html 且无 <title> → 标题回退为首行文本', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(
      Buffer.from('<html><body><p>BodyText</p></body></html>'),
      'text/html'
    )
    expect(doc.title).not.toBe('Untitled Document')
  })

  it('application/pdf → 返回占位文本（PDF 解析未实现）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('abc'), 'application/pdf')
    expect(doc.content).toContain('[PDF Content - 3 bytes]')
    expect(warn).toHaveBeenCalled()
  })

  it('application/msword → 返回占位文本（Word 解析未实现）', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('abcd'), 'application/msword')
    expect(doc.content).toContain('[Word Document Content - 4 bytes]')
  })

  it('text/markdown → 内容原样保留', async () => {
    const p = new DocumentProcessor()
    const doc = await p.parseDocument(Buffer.from('# Title\n\nbody'), 'text/markdown')
    expect(doc.content).toBe('# Title\n\nbody')
  })

  it('支持自定义 supportedMimeTypes', async () => {
    const p = new DocumentProcessor({ supportedMimeTypes: ['text/csv'] })
    await expect(p.parseDocument(Buffer.from('a'), 'text/plain')).rejects.toThrow(
      'Unsupported MIME type'
    )
    const doc = await p.parseDocument(Buffer.from('a,b'), 'text/csv')
    expect(doc.content).toBe('a,b')
  })
})

describe('T985 · knowledge · DocumentProcessor.chunkDocument', () => {
  // 注意：chunkOverlap > 0 时 recursiveChunk / fixedChunk 会无限循环（见 T985_报告.md §2.3 怪癖 B-01），
  // 因此以下「正常路径」用例一律显式使用 chunkOverlap: 0；
  // 无限循环本身由下面的独立子进程见证用例覆盖。
  it('短文本 → 单个 chunk，id 形如 chunk_<docId>_0', async () => {
    const p = new DocumentProcessor({ chunkOverlap: 0 })
    const doc: Document = {
      id: 'docA',
      title: 'Doc A',
      content: 'short text',
      mimeType: 'text/plain',
      source: 's1',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    }
    const chunks = await p.chunkDocument(doc)
    expect(chunks).toHaveLength(1)
    expect(chunks[0].id).toBe('chunk_docA_0')
    expect(chunks[0].documentId).toBe('docA')
  })

  it('chunk metadata 含 title/chunkIndex/startChar/endChar', async () => {
    const p = new DocumentProcessor({ chunkOverlap: 0 })
    const chunks = await p.chunkDocument({
      id: 'docB',
      title: 'Doc B',
      content: 'aaa bbb ccc',
    })
    expect(chunks[0].metadata.title).toBe('Doc B')
    expect(chunks[0].metadata.chunkIndex).toBe(0)
    expect(typeof chunks[0].metadata.startChar).toBe('number')
    expect(typeof chunks[0].metadata.endChar).toBe('number')
  })

  it('chunk metadata 透传 documentSource / documentMimeType / documentCreatedAt', async () => {
    const p = new DocumentProcessor({ chunkOverlap: 0 })
    const chunks = await p.chunkDocument({
      id: 'docC',
      title: 'Doc C',
      content: 'body',
      source: 'src-1',
      mimeType: 'text/plain',
      createdAt: new Date('2026-01-01T00:00:00Z'),
    })
    expect(chunks[0].metadata.documentSource).toBe('src-1')
    expect(chunks[0].metadata.documentMimeType).toBe('text/plain')
    expect(chunks[0].metadata.documentCreatedAt).toBe('2026-01-01T00:00:00.000Z')
  })

  it('空内容 → 返回空数组', async () => {
    const p = new DocumentProcessor({ chunkOverlap: 0 })
    const chunks = await p.chunkDocument({ id: 'd', title: 't', content: '' })
    expect(chunks).toEqual([])
  })

  it('fixed 策略 → 严格按 maxChunkSize 切分', async () => {
    const p = new DocumentProcessor({
      chunkingStrategy: 'fixed',
      maxChunkSize: 10,
      chunkOverlap: 0,
    })
    const chunks = await p.chunkDocument({
      id: 'd',
      title: 't',
      content: 'a'.repeat(35),
    })
    expect(chunks.length).toBe(4)
    expect(chunks[0].content).toHaveLength(10)
    expect(chunks[3].content).toHaveLength(5)
  })

  it('semantic 策略 → 回退到递归分块并打警告（怪癖）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const p = new DocumentProcessor({
      chunkingStrategy: 'semantic',
      maxChunkSize: 50,
      chunkOverlap: 0,
    })
    const chunks = await p.chunkDocument({ id: 'd', title: 't', content: 'x'.repeat(120) })
    expect(chunks.length).toBeGreaterThan(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Semantic chunking not implemented'))
  })

  it('超长输入（>10000 字符）→ 能切成多块且不抛错（overlap=0）', async () => {
    const p = new DocumentProcessor({ maxChunkSize: 1000, chunkOverlap: 0 })
    const chunks = await p.chunkDocument({
      id: 'big',
      title: 'big',
      content: 'lorem ipsum dolor sit amet '.repeat(600),
    })
    expect(chunks.length).toBeGreaterThan(10)
    expect(chunks.every(c => typeof c.content === 'string')).toBe(true)
  })

  it('recursive 策略在分隔符处切分（chunkIndex 递增、startChar 单调）', async () => {
    const p = new DocumentProcessor({ maxChunkSize: 20, chunkOverlap: 0 })
    const chunks = await p.chunkDocument({
      id: 'd',
      title: 't',
      content: 'alpha beta. gamma delta. epsilon zeta.',
    })
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.map(c => c.metadata.chunkIndex)).toEqual(chunks.map((_, i) => i))
  })
})

describe('T985 · knowledge · 分块无限循环怪癖（B-01，回归见证）', () => {
  /**
   * 怪癖 B-01（见 T985_报告.md §2.3）：
   * recursiveChunk / fixedChunk 的推进式为 currentStart = chunkEnd - overlap，
   * 而 chunkEnd <= text.length，故 overlap > 0 时 currentStart 永远 < text.length
   * → while 循环永不终止，chunk 数组无限增长 → 内存耗尽（OOM）。
   *
   * 该用例在子进程中运行（父进程设置超时），避免拖垮 vitest worker。
   */
  it('chunkOverlap > 0 时 chunkDocument 不返回（子进程超时=死循环证据）', async () => {
    const { spawnSync } = await import('node:child_process')
    const { readFileSync, writeFileSync, mkdtempSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const ts = await import('typescript')

    const srcPath = join(process.cwd(), 'src/lib/knowledge/document-pipeline.ts')
    const source = readFileSync(srcPath, 'utf-8')
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    })

    const dir = mkdtempSync(join(tmpdir(), 't985-'))
    const modPath = join(dir, 'document-pipeline.mjs')
    // 类型导入在转译后被擦除，运行时不再依赖 ./types
    writeFileSync(modPath, outputText)

    const runner = join(dir, 'run.mjs')
    writeFileSync(
      runner,
      `import { DocumentProcessor } from './document-pipeline.mjs';
       const p = new DocumentProcessor({ maxChunkSize: 50, chunkOverlap: 10 });
       const chunks = await p.chunkDocument({ id: 'd', title: 't', content: 'x'.repeat(120) });
       console.log('CHUNKS', chunks.length);`
    )

    const res = spawnSync(process.execPath, [runner], {
      timeout: 5000,
      encoding: 'utf-8',
    })

    // 超时被杀 → 证明 chunkDocument 在 overlap>0 时不终止
    expect(res.signal).toBe('SIGTERM')
    expect(res.stdout).not.toContain('CHUNKS')
  }, 20000)
})

describe('T985 · knowledge · DocumentProcessor.generateEmbeddings', () => {
  it('空数组 → 直接返回空数组，不调用 fetch', async () => {
    const p = new DocumentProcessor()
    const r = await p.generateEmbeddings([])
    expect(r).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('正常路径 → 每个 chunk 挂上 embedding', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ data: [{ embedding: [0.1, 0.2] }] }),
    })
    const p = new DocumentProcessor()
    const r = await p.generateEmbeddings([chunk()])
    expect(r[0].embedding).toEqual([0.1, 0.2])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('请求 URL / method / body 符合预期', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ data: [{ embedding: [1] }] }) })
    const p = new DocumentProcessor()
    await p.generateEmbeddings([chunk()], 'my-model')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://api.openai.com/v1/embeddings')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body).model).toBe('my-model')
    expect(JSON.parse(init.body).input).toEqual(['hello world content'])
  })

  it('API 返回 !ok → 抛错被捕获，chunk 原样返回（embedding 保持原值不被覆盖）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValue({ ok: false, text: async () => 'boom' })
    const p = new DocumentProcessor()
    const r = await p.generateEmbeddings([chunk({ embedding: undefined })])
    expect(r).toHaveLength(1)
    expect(r[0].embedding).toBeUndefined()
    expect(r[0].id).toBe('c1')
  })

  it('API 返回 !ok → 失败批次保留原有 embedding（怪癖：catch 分支直接 push 原 chunk）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValue({ ok: false, text: async () => 'boom' })
    const p = new DocumentProcessor()
    const r = await p.generateEmbeddings([chunk({ embedding: [1, 0, 0] })])
    expect(r[0].embedding).toEqual([1, 0, 0])
  })

  it('fetch 抛网络异常 → 错误被吞掉，chunk 原样返回', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValue(new Error('network down'))
    const p = new DocumentProcessor()
    const r = await p.generateEmbeddings([chunk()])
    expect(r).toHaveLength(1)
    expect(r[0].id).toBe('c1')
  })

  it('超过 100 个 chunk → 分批调用 fetch（怪癖：单批失败只影响该批）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValue(new Error('network down'))
    const p = new DocumentProcessor()
    const many = Array.from({ length: 250 }, (_, i) => chunk({ id: `c${i}`, content: `text ${i}` }))
    const r = await p.generateEmbeddings(many)
    expect(r).toHaveLength(250)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

describe('T985 · knowledge · DocumentChunker', () => {
  it('chunk 纯文本 → 返回带 metadata.title 的分块', async () => {
    const c = new DocumentChunker({ maxChunkSize: 20, chunkOverlap: 0 })
    const chunks = await c.chunk('hello world', { title: 'MyTitle' })
    expect(chunks.length).toBeGreaterThan(0)
    expect(chunks[0].metadata.title).toBe('MyTitle')
    expect(chunks[0].metadata.chunkIndex).toBe(0)
  })

  it('无 metadata → 标题回退 Untitled', async () => {
    const c = new DocumentChunker({ chunkOverlap: 0 })
    const chunks = await c.chunk('hello')
    expect(chunks[0].metadata.title).toBe('Untitled')
  })

  it('空字符串 → 返回空数组', async () => {
    const c = new DocumentChunker({ chunkOverlap: 0 })
    expect(await c.chunk('')).toEqual([])
  })
})

// ==================== vector-store ====================
describe('T985 · knowledge · VectorStoreFactory', () => {
  it("provider='local' → LocalVectorStore", () => {
    expect(VectorStoreFactory.create({ provider: 'local' })).toBeInstanceOf(LocalVectorStore)
  })

  it("provider='weaviate' → WeaviateVectorStore", () => {
    expect(VectorStoreFactory.create({ provider: 'weaviate' })).toBeInstanceOf(WeaviateVectorStore)
  })

  it('不支持的 provider → 抛错', () => {
    expect(() => VectorStoreFactory.create({ provider: 'pinecone' as never })).toThrow(
      'Unsupported vector store provider: pinecone'
    )
  })
})

describe('T985 · knowledge · LocalVectorStore', () => {
  let store: LocalVectorStore
  beforeEach(async () => {
    store = new LocalVectorStore()
    await store.initialize()
  })

  it('addChunks + getChunk → 能取回', async () => {
    await store.addChunks([chunk()])
    const got = await store.getChunk('c1')
    expect(got?.content).toBe('hello world content')
  })

  it('getChunk 不存在的 id → null', async () => {
    expect(await store.getChunk('nope')).toBeNull()
  })

  it('addChunks 空数组 → 不抛错', async () => {
    await expect(store.addChunks([])).resolves.toBeUndefined()
  })

  it('addChunks 重复 id → 后者覆盖前者（去重）', async () => {
    await store.addChunks([chunk({ content: 'first' })])
    await store.addChunks([chunk({ content: 'second' })])
    const got = await store.getChunk('c1')
    expect(got?.content).toBe('second')
    expect((await store.getDocumentChunks('d1')).length).toBe(1)
  })

  it('getDocumentChunks → 按文档 id 聚合', async () => {
    await store.addChunks([
      chunk({ id: 'c1' }),
      chunk({ id: 'c2', documentId: 'd1' }),
      chunk({ id: 'c3', documentId: 'd2' }),
    ])
    expect((await store.getDocumentChunks('d1')).length).toBe(2)
    expect((await store.getDocumentChunks('d2')).length).toBe(1)
  })

  it('getDocumentChunks 不存在的文档 → 空数组', async () => {
    expect(await store.getDocumentChunks('nope')).toEqual([])
  })

  it('deleteDocument → 删除该文档所有块，其他文档不受影响', async () => {
    await store.addChunks([chunk({ id: 'c1' }), chunk({ id: 'c2', documentId: 'd2' })])
    await store.deleteDocument('d1')
    expect(await store.getChunk('c1')).toBeNull()
    expect(await store.getChunk('c2')).not.toBeNull()
  })

  it('deleteDocument 不存在的文档 → 不抛错', async () => {
    await expect(store.deleteDocument('nope')).resolves.toBeUndefined()
  })

  it('dropCollection → 清空所有块', async () => {
    await store.addChunks([chunk()])
    await store.dropCollection()
    expect(await store.getChunk('c1')).toBeNull()
    expect(await store.getDocumentChunks('d1')).toEqual([])
  })

  it('search → 按余弦相似度降序返回 topK', async () => {
    await store.addChunks([
      chunk({ id: 'near', embedding: [1, 0, 0] }),
      chunk({ id: 'far', embedding: [0, 1, 0] }),
    ])
    const r = await store.search([1, 0, 0], 10)
    expect(r.length).toBe(2)
    expect(r[0].chunkId).toBe('near')
    expect(r[0].score).toBeGreaterThan(r[1].score)
  })

  it('search topK 限制返回条数', async () => {
    await store.addChunks([
      chunk({ id: 'a', embedding: [1, 0, 0] }),
      chunk({ id: 'b', embedding: [0.9, 0.1, 0] }),
      chunk({ id: 'c', embedding: [0, 1, 0] }),
    ])
    expect((await store.search([1, 0, 0], 2)).length).toBe(2)
  })

  it('search 向量维度不一致 → 相似度 0，但结果仍返回', async () => {
    await store.addChunks([chunk({ id: 'a', embedding: [1, 0, 0] })])
    const r = await store.search([1, 0], 10)
    expect(r).toHaveLength(1)
    expect(r[0].score).toBe(0)
  })

  it('search 零向量 → 相似度 0（避免除零）', async () => {
    await store.addChunks([chunk({ id: 'a', embedding: [0, 0, 0] })])
    const r = await store.search([0, 0, 0], 10)
    expect(r[0].score).toBe(0)
  })

  it('search 无 embedding 的 chunk → 被跳过', async () => {
    await store.addChunks([chunk({ id: 'a', embedding: undefined })])
    expect(await store.search([1, 0, 0], 10)).toEqual([])
  })

  it('search filters 按 metadata 精确匹配过滤', async () => {
    await store.addChunks([
      chunk({
        id: 'a',
        metadata: { title: 'A', chunkIndex: 0, startChar: 0, endChar: 1, kind: 'x' },
      }),
      chunk({
        id: 'b',
        metadata: { title: 'B', chunkIndex: 1, startChar: 0, endChar: 1, kind: 'y' },
      }),
    ])
    const r = await store.search([1, 0, 0], 10, { kind: 'y' })
    expect(r).toHaveLength(1)
    expect(r[0].chunkId).toBe('b')
  })

  it('search filters 不匹配 → 空数组', async () => {
    await store.addChunks([chunk()])
    expect(await store.search([1, 0, 0], 10, { kind: 'zzz' })).toEqual([])
  })

  it('batchSearch → 每个 query 一组结果', async () => {
    await store.addChunks([chunk({ id: 'a', embedding: [1, 0, 0] })])
    const r = await store.batchSearch(
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
      5
    )
    expect(r).toHaveLength(2)
    expect(r[0]).toHaveLength(1)
    expect(r[1]).toHaveLength(1)
  })

  it('batchSearch 空 queries → 空数组', async () => {
    expect(await store.batchSearch([], 5)).toEqual([])
  })
})

describe('T985 · knowledge · WeaviateVectorStore', () => {
  it('initialize 幂等 → 第二次直接返回', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    await expect(s.initialize()).resolves.toBeUndefined()
    await expect(s.initialize()).resolves.toBeUndefined()
  })

  it('search → 返回模拟结果，最多 5 条', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    const r = await s.search([1, 0, 0], 100)
    expect(r).toHaveLength(5)
    expect(r[0].chunkId).toBe('chunk_mock_0')
    expect(r[0].score).toBe(0.9)
  })

  it('search topK=2 → 只返回 2 条', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    expect((await s.search([1], 2)).length).toBe(2)
  })

  it('search topK=0 → 空数组', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    expect(await s.search([1], 0)).toEqual([])
  })

  it('getChunk → 恒返回 null（未接真实客户端）', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    expect(await s.getChunk('any')).toBeNull()
  })

  it('getDocumentChunks → 恒返回空数组', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    expect(await s.getDocumentChunks('any')).toEqual([])
  })

  it('addChunks 空数组 → 不抛错', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    await expect(s.addChunks([])).resolves.toBeUndefined()
  })

  it('addChunks 非空 → 不抛错（本地模拟写入）', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    await expect(s.addChunks([chunk()])).resolves.toBeUndefined()
  })

  it('deleteDocument / dropCollection → 不抛错', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    await expect(s.deleteDocument('d1')).resolves.toBeUndefined()
    await expect(s.dropCollection()).resolves.toBeUndefined()
  })

  it('batchSearch → 每个 query 一组模拟结果', async () => {
    const s = new WeaviateVectorStore({ provider: 'weaviate' })
    const r = await s.batchSearch([[1], [2]], 2)
    expect(r).toHaveLength(2)
    expect(r[0]).toHaveLength(2)
  })
})

// ==================== smart-retriever ====================
describe('T985 · knowledge · SmartRetriever.retrieve', () => {
  const fakeStore = (results: ReturnType<typeof chunk>[]) => ({
    initialize: vi.fn(async () => {}),
    addChunks: vi.fn(async () => {}),
    deleteDocument: vi.fn(async () => {}),
    search: vi.fn(async () => []),
    batchSearch: vi.fn(async () => []),
    getChunk: vi.fn(async () => null),
    getDocumentChunks: vi.fn(async () => []),
    dropCollection: vi.fn(async () => {}),
    __results: results,
  })

  it('检索为空 → 返回空数组', async () => {
    const store = fakeStore([])
    const r = new SmartRetriever(store as never)
    const out = await r.retrieve({ query: 'hello' })
    expect(out).toEqual([])
  })

  it('向量结果 → combinedScore = 1/(rrfK+rank+1) * vectorWeight', async () => {
    const store = {
      search: vi.fn(async () => [
        {
          chunkId: 'c1',
          documentId: 'd1',
          content: 'x',
          score: 0.9,
          metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
        },
      ]),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never, {
      vectorWeight: 0.7,
      keywordWeight: 0.3,
      rrfK: 60,
      minScore: 0, // 怪癖：RRF 分数量级 ~0.011，默认 minScore=0.1 会把结果全过滤掉
    })
    const out = await r.retrieve({ query: 'hello' })
    expect(out).toHaveLength(1)
    expect(out[0].combinedScore).toBeCloseTo((1 / 61) * 0.7, 10)
    expect(out[0].vectorScore).toBe(0.9)
    expect(out[0].keywordScore).toBe(0)
  })

  it('minScore 阈值过滤掉低分结果', async () => {
    const store = {
      search: vi.fn(async () => [
        {
          chunkId: 'c1',
          documentId: 'd1',
          content: 'x',
          score: 0.9,
          metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
        },
      ]),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never, { minScore: 0.99 })
    expect(await r.retrieve({ query: 'hello' })).toEqual([])
  })

  it('topK 截断结果条数', async () => {
    const mk = (i: number) => ({
      chunkId: `c${i}`,
      documentId: 'd1',
      content: 'x',
      score: 1 - i / 100,
      metadata: { title: 'T', chunkIndex: i, startChar: 0, endChar: 1 },
    })
    const store = {
      search: vi.fn(async () => [mk(0), mk(1), mk(2), mk(3)]),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never, { minScore: 0 })
    const out = await r.retrieve({ query: 'hello', topK: 2 })
    expect(out).toHaveLength(2)
  })

  it('向量搜索与关键词搜索并发执行（Promise.all）', async () => {
    const store = {
      search: vi.fn(async () => []),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never)
    await r.retrieve({ query: 'a b' })
    expect(store.search).toHaveBeenCalledTimes(1)
  })

  it('search 抛错 → 错误向上传播（不吞异常）', async () => {
    const store = {
      search: vi.fn(async () => {
        throw new Error('store down')
      }),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never)
    await expect(r.retrieve({ query: 'hello' })).rejects.toThrow('store down')
  })

  it('rerank=true → 结果被重排，score 被改写为 rerankScore', async () => {
    const store = {
      search: vi.fn(async () => [
        {
          chunkId: 'c1',
          documentId: 'd1',
          content: 'hello there world',
          score: 0.9,
          metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
        },
      ]),
      initialize: vi.fn(async () => {}),
      addChunks: vi.fn(async () => {}),
      deleteDocument: vi.fn(async () => {}),
      batchSearch: vi.fn(async () => []),
      getChunk: vi.fn(async () => null),
      getDocumentChunks: vi.fn(async () => []),
      dropCollection: vi.fn(async () => {}),
    }
    const r = new SmartRetriever(store as never, { minScore: 0 })
    const out = await r.retrieve({ query: 'hello', rerank: true })
    expect(out).toHaveLength(1)
    expect(out[0].score).not.toBe(0.9)
    expect(out[0].combinedScore).toBe(out[0].score)
  })
})

describe('T985 · knowledge · BM25Searcher', () => {
  it('buildIndex 空数组 → avgDocLength 为 NaN，但 search 不抛错', () => {
    const b = new BM25Searcher()
    b.buildIndex([])
    expect(() => b.search('q')).not.toThrow()
    expect(b.search('q')).toEqual([])
  })

  it('buildIndex 后 search → 命中词频高的文档排前面', () => {
    const b = new BM25Searcher()
    b.buildIndex([
      chunk({ id: 'c1', content: 'apple banana cherry' }),
      chunk({ id: 'c2', content: 'apple apple apple' }),
    ])
    const r = b.search('apple')
    expect(r.length).toBeGreaterThan(0)
    expect(r[0].chunkId).toBe('c2')
  })

  it('search 无匹配词 → 空数组', () => {
    const b = new BM25Searcher()
    b.buildIndex([chunk({ id: 'c1', content: 'apple banana' })])
    expect(b.search('zebra')).toEqual([])
  })

  it('search topK 限制条数', () => {
    const b = new BM25Searcher()
    b.buildIndex([
      chunk({ id: 'c1', content: 'apple a' }),
      chunk({ id: 'c2', content: 'apple b' }),
      chunk({ id: 'c3', content: 'apple c' }),
    ])
    expect(b.search('apple', 2)).toHaveLength(2)
  })

  it('buildIndex 会清空旧索引（重建语义）', () => {
    const b = new BM25Searcher()
    b.buildIndex([chunk({ id: 'c1', content: 'apple' })])
    expect(b.search('apple')).toHaveLength(1)
    b.buildIndex([chunk({ id: 'c2', content: 'banana' })])
    expect(b.search('apple')).toEqual([])
    expect(b.search('banana')).toHaveLength(1)
  })

  it('search 大小写不敏感', () => {
    const b = new BM25Searcher()
    b.buildIndex([chunk({ id: 'c1', content: 'Apple Banana' })])
    expect(b.search('APPLE').length).toBeGreaterThan(0)
  })

  it('重复同 id 的 chunk → 索引只保留最后一个（去重）', () => {
    const b = new BM25Searcher()
    b.buildIndex([chunk({ id: 'c1', content: 'apple' }), chunk({ id: 'c1', content: 'banana' })])
    const r = b.search('banana')
    expect(r).toHaveLength(1)
    expect(r[0].content).toBe('banana')
  })
})

// ==================== rag-qa ====================
describe('T985 · knowledge · RAGQA.ask', () => {
  const retrieverWith = (chunks: HybridSearchResult[]) =>
    ({
      retrieve: vi.fn(async () => chunks),
    }) as never

  const hybrid = (over: Partial<HybridSearchResult> = {}): HybridSearchResult => ({
    chunkId: 'c1',
    documentId: 'd1',
    content: '这是文档内容，包含答案。',
    score: 0.9,
    combinedScore: 0.8,
    metadata: { title: '标题一', chunkIndex: 0, startChar: 0, endChar: 10 },
    ...over,
  })

  it('检索为空 → 返回固定兜底文案，confidence=0，sources=[]', async () => {
    const qa = new RAGQA(retrieverWith([]))
    const a = await qa.ask('问题')
    expect(a.answer).toContain('抱歉，我没有找到与您问题相关的足够信息')
    expect(a.sources).toEqual([])
    expect(a.chunks).toEqual([])
    expect(a.confidence).toBe(0)
  })

  it('检索为空时完全不调用 fetch（不产生 LLM 费用）', async () => {
    const qa = new RAGQA(retrieverWith([]))
    await qa.ask('问题')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('正常路径 → LLM 返回内容进入 answer，sources 由 chunks 生成', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '这是生成的答案。' } }],
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
      }),
    })
    const qa = new RAGQA(retrieverWith([hybrid()]))
    const a = await qa.ask('问题')
    expect(a.answer).toBe('这是生成的答案。')
    expect(a.sources).toHaveLength(1)
    expect(a.sources[0].documentId).toBe('d1')
    expect(a.sources[0].title).toBe('标题一')
    expect(a.metadata?.tokensUsed).toBe(30)
  })

  it('LLM 返回 !ok → 回退到模拟答案，不抛错（错误被吞）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockResolvedValue({ ok: false, text: async () => 'boom' })
    const qa = new RAGQA(retrieverWith([hybrid()]))
    const a = await qa.ask('问题')
    expect(a.answer).toContain('我无法提供确切的答案')
    expect(a.metadata?.tokensUsed).toBe(150)
  })

  it('fetch 网络异常 → 回退到模拟答案', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    fetchMock.mockRejectedValue(new Error('net'))
    const qa = new RAGQA(retrieverWith([hybrid()]))
    const a = await qa.ask('问题')
    expect(a.answer).toContain('我无法提供确切的答案')
  })

  it('LLM 返回缺少 choices → answer 为兜底文案', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) })
    const qa = new RAGQA(retrieverWith([hybrid()]))
    const a = await qa.ask('问题')
    expect(a.answer).toBe('抱歉，无法生成答案。')
  })

  it('includeCitations=false 不影响 sources 生成（怪癖：该配置项未被使用）', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }] }),
    })
    const qa = new RAGQA(retrieverWith([hybrid()]), { includeCitations: false })
    const a = await qa.ask('问题')
    expect(a.sources).toHaveLength(1)
  })

  it('maxSourceChunks 限制 sources 数量', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x' } }] }),
    })
    const qa = new RAGQA(
      retrieverWith([
        hybrid({ documentId: 'd1' }),
        hybrid({ documentId: 'd2' }),
        hybrid({ documentId: 'd3' }),
      ]),
      { maxSourceChunks: 2 }
    )
    const a = await qa.ask('问题')
    expect(a.sources).toHaveLength(2)
  })

  it('confidence 被夹到 [0,1]', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ choices: [{ message: { content: 'x'.repeat(300) } }] }),
    })
    const qa = new RAGQA(retrieverWith([hybrid({ combinedScore: 5 })]))
    const a = await qa.ask('问题')
    expect(a.confidence).toBeLessThanOrEqual(1)
    expect(a.confidence).toBeGreaterThanOrEqual(0)
  })

  it('ask 传入 topK → 透传给 retriever.retrieve', async () => {
    const retriever = { retrieve: vi.fn(async () => []) }
    const qa = new RAGQA(retriever as never)
    await qa.ask('q', { topK: 3 })
    expect(retriever.retrieve).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'q', topK: 3 })
    )
  })
})

describe('T985 · knowledge · RAGQA.askStream', () => {
  it('检索为空 → 不产出任何 chunk', async () => {
    const qa = new RAGQA({ retrieve: vi.fn(async () => []) } as never)
    const out: string[] = []
    for await (const c of qa.askStream('q')) out.push(c)
    expect(out).toEqual([])
  })

  it('正常流式 → 逐块产出 content，遇 [DONE] 停止', async () => {
    const encoder = new TextEncoder()
    const body =
      'data: ' +
      JSON.stringify({ choices: [{ delta: { content: '你好' } }] }) +
      '\n' +
      'data: ' +
      JSON.stringify({ choices: [{ delta: { content: '世界' } }] }) +
      '\n' +
      'data: [DONE]\n'
    const bytes = encoder.encode(body)
    let readCount = 0
    const reader = {
      read: vi.fn(async () => {
        readCount += 1
        if (readCount > 1) return { done: true, value: undefined }
        return { done: false, value: bytes }
      }),
    }
    fetchMock.mockResolvedValue({ ok: true, body: { getReader: () => reader } })

    const qa = new RAGQA({
      retrieve: vi.fn(async () => [
        {
          chunkId: 'c1',
          documentId: 'd1',
          content: 'x',
          score: 0.9,
          combinedScore: 0.8,
          metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
        },
      ]),
    } as never)

    const out: string[] = []
    for await (const c of qa.askStream('q')) out.push(c)
    expect(out).toEqual(['你好', '世界'])
  })

  it('stream 响应 !ok → 抛错（与 ask 的吞错行为不同，怪癖）', async () => {
    const qa = new RAGQA({
      retrieve: vi.fn(async () => [
        {
          chunkId: 'c1',
          documentId: 'd1',
          content: 'x',
          score: 0.9,
          combinedScore: 0.8,
          metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
        },
      ]),
    } as never)
    fetchMock.mockResolvedValue({ ok: false, statusText: 'Unauthorized' })
    await expect(async () => {
      for await (const _ of qa.askStream('q')) {
        // consume
      }
    }).rejects.toThrow('LLM stream error')
  })
})

describe('T985 · knowledge · CitationTracer', () => {
  const tracer = new CitationTracer()
  const sources = [
    { documentId: 'd1', title: '标题一', content: 'c1', score: 0.9 },
    { documentId: 'd2', title: '标题二', content: 'c2', score: 0.8 },
  ]

  it('extractCitations: 按 [文档 N] 编号提取', () => {
    const ids = tracer.extractCitations('根据 [文档 1] 和 [文档 2] 得出', sources)
    expect(ids).toEqual(['d1', 'd2'])
  })

  it('extractCitations: 编号越界 → 忽略', () => {
    expect(tracer.extractCitations('见 [文档 9]', sources)).toEqual([])
  })

  it('extractCitations: 按标题匹配', () => {
    expect(tracer.extractCitations('参见 标题二 的说明', sources)).toEqual(['d2'])
  })

  it('extractCitations: 无任何引用 → 空数组', () => {
    expect(tracer.extractCitations('普通回答', sources)).toEqual([])
  })

  it('extractCitations: 重复引用同一文档 → 去重', () => {
    const ids = tracer.extractCitations('[文档 1] 与 [文档 1]', sources)
    expect(ids).toEqual(['d1'])
  })

  it('traceSourceChunks: 匹配到长句（>20 字符）→ 返回 chunk 与句子', () => {
    const sentence = '这是一个足够长的句子用于匹配测试用例的完整内容。'
    const chunks: HybridSearchResult[] = [
      {
        chunkId: 'c1',
        documentId: 'd1',
        content: sentence,
        score: 0.9,
        combinedScore: 0.8,
        metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
      },
    ]
    const r = tracer.traceSourceChunks(sentence, chunks)
    expect(r).toHaveLength(1)
    expect(r[0].matchedText).toContain('这是一个足够长的句子')
    expect(r[0].chunk.chunkId).toBe('c1')
  })

  it('traceSourceChunks: 句子恰好 <=8 字符 → 不匹配（阈值 >8，R260-B/D-6 变更）', () => {
    // 阈值变更依据：旧阈值 >20 按英文设计，中文自然句（探针实测各 11 字符）全被滤除致引用追溯恒失效，
    // R259-D 定性为实现缺陷，R260-B 将阈值降为 >8。本例同步验证新边界：恰好 8 字符不匹配。
    const s8 = '一二三四五六七八'
    expect(s8).toHaveLength(8)
    const chunks: HybridSearchResult[] = [
      {
        chunkId: 'c1',
        documentId: 'd1',
        content: s8,
        score: 0.9,
        combinedScore: 0.8,
        metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
      },
    ]
    expect(tracer.traceSourceChunks(s8, chunks)).toEqual([])
  })

  it('traceSourceChunks: 句子短于阈值（>8）字符 → 不匹配', () => {
    const chunks: HybridSearchResult[] = [
      {
        chunkId: 'c1',
        documentId: 'd1',
        content: '短句。',
        score: 0.9,
        combinedScore: 0.8,
        metadata: { title: 'T', chunkIndex: 0, startChar: 0, endChar: 1 },
      },
    ]
    expect(tracer.traceSourceChunks('短句。', chunks)).toEqual([])
  })

  it('generateCitationReport → 含置信度百分比与来源列表', () => {
    const answer: RAGAnswer = {
      answer: 'a',
      sources,
      chunks: [],
      confidence: 0.856,
      metadata: { retrievalTime: 12 },
    }
    const report = tracer.generateCitationReport(answer)
    expect(report).toContain('## 引用报告')
    expect(report).toContain('85.6%')
    expect(report).toContain('**来源数量**: 2')
    expect(report).toContain('1. 标题一 (相关性: 90.0%)')
  })

  it('generateCitationReport: sources 为空 → 只有头部', () => {
    const report = tracer.generateCitationReport({
      answer: 'a',
      sources: [],
      chunks: [],
      confidence: 0,
    })
    expect(report).toContain('**来源数量**: 0')
  })
})

// ==================== examples.ts ====================
describe('T985 · knowledge · examples 导出面', () => {
  it('导出 6 个示例函数', async () => {
    const mod = await import('../examples')
    expect(typeof mod.basicExample).toBe('function')
    expect(typeof mod.batchProcessingExample).toBe('function')
    expect(typeof mod.advancedRetrievalExample).toBe('function')
    expect(typeof mod.streamingQAExample).toBe('function')
    expect(typeof mod.citationExample).toBe('function')
    expect(typeof mod.productionExample).toBe('function')
  })

  it('导入 examples 模块不会自动执行示例（无副作用，怪癖：示例需手动调用）', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    await import('../examples')
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

// ==================== index.ts 工厂 ====================
describe('T985 · knowledge · index 工厂函数', () => {
  it('createRAGSystem 返回 4 个成员且类型正确', () => {
    const sys = createRAGSystem({ provider: 'local' })
    expect(sys.vectorStore).toBeInstanceOf(LocalVectorStore)
    expect(sys.retriever).toBeInstanceOf(SmartRetriever)
    expect(sys.qa).toBeInstanceOf(RAGQA)
    expect(sys.documentProcessor).toBeInstanceOf(DocumentProcessor)
  })

  it('createRAGSystem 传 weaviate → WeaviateVectorStore', () => {
    const sys = createRAGSystem({ provider: 'weaviate' })
    expect(sys.vectorStore).toBeInstanceOf(WeaviateVectorStore)
  })

  it('createRAGSystem 不支持的 provider → 抛错', () => {
    expect(() => createRAGSystem({ provider: 'qdrant' as never })).toThrow(
      'Unsupported vector store provider: qdrant'
    )
  })

  it('quickAsk: 检索为空 → 返回兜底答案', async () => {
    const a = await quickAsk('问题', { provider: 'local' })
    expect(a.answer).toContain('抱歉')
    expect(a.confidence).toBe(0)
  })

  it('quickAsk: options.retrieval / options.qa 透传不报错', async () => {
    const a = await quickAsk(
      '问题',
      { provider: 'local' },
      {
        retrieval: { topK: 2, minScore: 0.5 },
        qa: { model: 'gpt-4o', maxSourceChunks: 1 },
      }
    )
    expect(a.metadata?.model).toBe('gpt-4o')
  })
})
