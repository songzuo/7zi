/**
 * T1023 — Workflow Versioning 直测补齐
 *
 * 被测实现：`src/lib/workflow/versioning.ts`（未修改）
 *
 * 覆盖：Diff 引擎（对比/摘要/格式化）、分支管理（创建/查询/更新/删除/合并/持久化）、
 * 快照策略（配置/时间与操作触发/计数器/持久化）、导入导出（导出/导入计数/下载/文件解析）、
 * 版本压缩（阈值/合并/排除/删除/默认规则）、单例获取函数。
 *
 * 契约以真实实现为准；实现中的怪癖（合并版本不计入 deleted、首次时间策略即触发、
 * getConfig('') 返回 null、mergeBranch 返回空对象、mergeThreshold 未被使用等）如实断言。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  WorkflowDiffEngine,
  WorkflowBranchManager,
  SnapshotPolicyManager,
  VersionExportImportManager,
  VersionCompressionManager,
  getBranchManager,
  getSnapshotPolicyManager,
  getExportImportManager,
  getCompressionManager,
} from '@/lib/workflow/versioning'
import type { WorkflowDefinition, WorkflowVersion } from '@/types/workflow-version'
import type {
  CompressionRule,
  SnapshotPolicy,
  VersionBranch,
  VersionExport,
} from '@/lib/workflow/versioning'

// ============================================
// Fixtures
// ============================================

const emptyDefinition: WorkflowDefinition = { nodes: [], edges: [] }

const baseDefinition: WorkflowDefinition = {
  nodes: [
    { id: 'n1', type: 'start', data: { label: 'Start' }, position: { x: 0, y: 0 } },
    { id: 'n2', type: 'action', data: { label: 'Act' }, position: { x: 100, y: 0 } },
  ],
  edges: [{ id: 'e1', source: 'n1', target: 'n2' }],
  variables: [{ name: 'v1', type: 'string', defaultValue: 'x' }],
}

function makeVersion(
  id: string,
  createdAt: string,
  definition: WorkflowDefinition = emptyDefinition,
  changeType: 'create' | 'update' | 'rollback' = 'update'
): WorkflowVersion {
  return {
    id,
    workflowId: 'wf-1',
    version: id,
    name: `version ${id}`,
    definition,
    createdAt,
    createdBy: 'user-1',
    metadata: { changeType },
  }
}

/**
 * 轻量 localStorage fake（不使用真实 jsdom storage，避免跨用例污染）
 */
function createFakeStorage() {
  const store = new Map<string, string>()
  return {
    store,
    get length() {
      return store.size
    },
    key(index: number): string | null {
      return Array.from(store.keys())[index] ?? null
    },
    getItem(key: string): string | null {
      return store.has(key) ? (store.get(key) as string) : null
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value))
    },
    removeItem(key: string): void {
      store.delete(key)
    },
    clear(): void {
      store.clear()
    },
  }
}

type FakeStorage = ReturnType<typeof createFakeStorage>

const BRANCH_STORAGE_KEY = '7zi-workflow-branches'
const SNAPSHOT_STORAGE_KEY = '7zi-workflow-snapshot-configs'

let originalLocalStorage: unknown
let fakeStorage: FakeStorage

function installFakeStorage(): void {
  originalLocalStorage = Object.getOwnPropertyDescriptor(window, 'localStorage')
  fakeStorage = createFakeStorage()
  Object.defineProperty(window, 'localStorage', {
    value: fakeStorage,
    configurable: true,
    writable: true,
  })
}

function restoreStorage(): void {
  if (originalLocalStorage) {
    Object.defineProperty(window, 'localStorage', originalLocalStorage)
  } else {
    delete (window as unknown as { localStorage?: unknown }).localStorage
  }
}

// ============================================
// Diff Engine
// ============================================

describe('T1023 WorkflowDiffEngine', () => {
  describe('compare', () => {
    it('把新增/删除/修改的节点分别归类到 nodes', () => {
      const next: WorkflowDefinition = {
        nodes: [
          { id: 'n1', type: 'start', data: { label: 'Start' }, position: { x: 0, y: 0 } },
          { id: 'n2', type: 'action', data: { label: 'Changed' }, position: { x: 100, y: 0 } },
          { id: 'n3', type: 'end', data: { label: 'End' }, position: { x: 200, y: 0 } },
        ],
        edges: [],
      }

      const diff = WorkflowDiffEngine.compare(baseDefinition, next)

      // n2 在新旧定义中都存在（内容不同）→ 只会是 modified，不会再出现在 removed 中
      expect(diff.nodes.map(c => `${c.type}:${c.path}`)).toEqual([
        'modified:nodes.n2',
        'added:nodes.n3',
      ])
      expect(diff.nodes.find(c => c.type === 'modified')?.oldValue).toBeDefined()
      expect(diff.nodes.find(c => c.type === 'modified')?.newValue).toBeDefined()
      expect(diff.nodes.find(c => c.type === 'added')?.oldValue).toBeUndefined()
    })

    it('边与变量分别落在 edges / variables，且 path 前缀不同', () => {
      const next: WorkflowDefinition = {
        nodes: baseDefinition.nodes,
        edges: [{ id: 'e1', source: 'n1', target: 'n2', condition: 'always' }],
        variables: [
          { name: 'v1', type: 'string', defaultValue: 'x' },
          { name: 'v2', type: 'number', defaultValue: 1 },
        ],
      }

      const diff = WorkflowDiffEngine.compare(baseDefinition, next)

      expect(diff.edges).toHaveLength(1)
      expect(diff.edges[0].type).toBe('modified')
      expect(diff.edges[0].path).toBe('edges.e1')
      expect(diff.variables.map(c => `${c.type}:${c.path}`)).toEqual(['added:variables.v2'])
    })

    it('summary 汇总 nodes+edges+variables 三类变更总数（跨类累加）', () => {
      const next: WorkflowDefinition = {
        nodes: baseDefinition.nodes.slice(0, 1),
        edges: [],
        variables: [],
      }

      const diff = WorkflowDiffEngine.compare(baseDefinition, next)

      // n2 被删除、e1 被删除、v1 被删除
      expect(diff.summary).toEqual({ added: 0, removed: 3, modified: 0 })
    })

    it('完全相同的定义产生空 diff（unchanged 类型不会被产出）', () => {
      const diff = WorkflowDiffEngine.compare(baseDefinition, baseDefinition)

      expect(diff.nodes).toEqual([])
      expect(diff.edges).toEqual([])
      expect(diff.variables).toEqual([])
      expect(diff.summary).toEqual({ added: 0, removed: 0, modified: 0 })
      // 'unchanged' 类型在实现中从未被产出
      expect(diff.nodes.some(c => c.type === 'unchanged')).toBe(false)
    })

    it('variables 缺省时按空数组处理（undefined 不抛错）', () => {
      const withoutVars: WorkflowDefinition = {
        nodes: [],
        edges: [],
      }

      const diff = WorkflowDiffEngine.compare(withoutVars, withoutVars)

      expect(diff.variables).toEqual([])
    })

    it('对象键顺序不同不影响判定，键数量不同则判为修改', () => {
      const a: WorkflowDefinition = {
        nodes: [{ id: 'x', type: 't', data: { p: 1, q: 2 }, position: { x: 0, y: 0 } }],
        edges: [],
      }
      const b: WorkflowDefinition = {
        nodes: [{ id: 'x', type: 't', data: { q: 2, p: 1 }, position: { x: 0, y: 0 } }],
        edges: [],
      }
      const c: WorkflowDefinition = {
        nodes: [{ id: 'x', type: 't', data: { p: 1 }, position: { x: 0, y: 0 } }],
        edges: [],
      }

      expect(WorkflowDiffEngine.compare(a, b).summary.modified).toBe(0)
      expect(WorkflowDiffEngine.compare(a, c).summary.modified).toBe(1)
    })
  })

  describe('compareVersions', () => {
    it('基于两个版本的 definition 做对比', () => {
      const v1 = makeVersion('v1', '2026-04-04T00:00:00.000Z', baseDefinition, 'create')
      const v2 = makeVersion('v2', '2026-04-04T01:00:00.000Z', { nodes: [], edges: [] }, 'update')

      const diff = WorkflowDiffEngine.compareVersions(v1, v2)

      // 2 节点 + 1 边 + 1 变量
      expect(diff.summary.removed).toBe(4)
    })
  })

  describe('formatDiff', () => {
    it('输出摘要与非空分节（无变化的类别不出现分节标题）', () => {
      const diff = WorkflowDiffEngine.compare(baseDefinition, {
        nodes: baseDefinition.nodes,
        edges: [],
        variables: [],
      })

      const text = WorkflowDiffEngine.formatDiff(diff)

      expect(text).toContain('=== Workflow Diff Summary ===')
      expect(text).toContain('Added: 0')
      expect(text).toContain('Removed: 2')
      expect(text).toContain('Modified: 0')
      // 节点无变化 → 不输出 Nodes 分节
      expect(text).not.toContain('=== Nodes ===')
      expect(text).toContain('=== Edges ===')
      expect(text).toContain('[REMOVED] edges.e1')
      expect(text).toContain('=== Variables ===')
      expect(text).toContain('[REMOVED] variables.v1')
    })

    it('空 diff 时不输出任何分节标题', () => {
      const text = WorkflowDiffEngine.formatDiff({
        nodes: [],
        edges: [],
        variables: [],
        summary: { added: 0, removed: 0, modified: 0 },
      })

      expect(text).not.toContain('=== Nodes ===')
      expect(text).not.toContain('=== Edges ===')
      expect(text).not.toContain('=== Variables ===')
    })
  })
})

// ============================================
// Branch Manager
// ============================================

describe('T1023 WorkflowBranchManager', () => {
  let manager: WorkflowBranchManager

  beforeEach(() => {
    installFakeStorage()
    manager = new WorkflowBranchManager()
  })

  afterEach(() => {
    restoreStorage()
  })

  it('createBranch 生成 branch_ 前缀 id，currentVersionId 初始等于 baseVersionId', async () => {
    const branch = await manager.createBranch(
      {
        name: 'feature/x',
        workflowId: 'wf-1',
        baseVersionId: 'v1',
        description: 'desc',
        color: '#fff',
      },
      'user-1'
    )

    expect(branch.id).toMatch(/^branch_[a-z0-9]{9}$/)
    expect(branch.name).toBe('feature/x')
    expect(branch.workflowId).toBe('wf-1')
    expect(branch.baseVersionId).toBe('v1')
    expect(branch.currentVersionId).toBe('v1')
    expect(branch.createdBy).toBe('user-1')
    expect(branch.isMain).toBe(false)
    expect(branch.metadata).toEqual({ description: 'desc', color: '#fff' })
    expect(new Date(branch.createdAt).toString()).not.toBe('Invalid Date')
  })

  it('未提供 description/color 时 metadata 仍包含这两个 undefined 键', async () => {
    const branch = await manager.createBranch(
      { name: 'b', workflowId: 'wf-1', baseVersionId: 'v1' },
      'user-1'
    )

    expect(branch.metadata).toEqual({ description: undefined, color: undefined })
    expect(Object.keys(branch.metadata as object)).toEqual(['description', 'color'])
  })

  it('分支被持久化到 localStorage 的固定 key 下（map 结构）', async () => {
    const branch = await manager.createBranch(
      { name: 'b', workflowId: 'wf-1', baseVersionId: 'v1' },
      'user-1'
    )

    const raw = fakeStorage.getItem(BRANCH_STORAGE_KEY)
    expect(raw).not.toBeNull()
    const parsed = JSON.parse(raw as string) as Record<string, VersionBranch>
    expect(Object.keys(parsed)).toEqual([branch.id])
    expect(parsed[branch.id].name).toBe('b')
  })

  it('新实例会从 localStorage 恢复已有分支', async () => {
    const branch = await manager.createBranch(
      { name: 'persisted', workflowId: 'wf-1', baseVersionId: 'v1' },
      'user-1'
    )

    const restored = new WorkflowBranchManager()

    expect(restored.getBranch(branch.id)?.name).toBe('persisted')
  })

  it('localStorage 内容损坏时吞没异常并以空集合继续（console.warn）', () => {
    fakeStorage.setItem(BRANCH_STORAGE_KEY, '{not-json')
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const restored = new WorkflowBranchManager()

    expect(restored.getWorkflowBranches('wf-1')).toEqual([])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('getBranch 对未知 id 返回 null', () => {
    expect(manager.getBranch('nope')).toBeNull()
  })

  it('getWorkflowBranches 只返回该 workflowId 的分支', async () => {
    await manager.createBranch({ name: 'a', workflowId: 'wf-1', baseVersionId: 'v1' }, 'u')
    await manager.createBranch({ name: 'b', workflowId: 'wf-2', baseVersionId: 'v1' }, 'u')

    const branches = manager.getWorkflowBranches('wf-1')

    expect(branches).toHaveLength(1)
    expect(branches[0].workflowId).toBe('wf-1')
  })

  it('updateBranchVersion 更新 currentVersionId 并持久化', async () => {
    const branch = await manager.createBranch(
      { name: 'b', workflowId: 'wf-1', baseVersionId: 'v1' },
      'u'
    )

    await manager.updateBranchVersion(branch.id, 'v9')

    expect(manager.getBranch(branch.id)?.currentVersionId).toBe('v9')
    const parsed = JSON.parse(fakeStorage.getItem(BRANCH_STORAGE_KEY) as string) as Record<
      string,
      VersionBranch
    >
    expect(parsed[branch.id].currentVersionId).toBe('v9')
  })

  it('updateBranchVersion 对未知分支抛错', async () => {
    await expect(manager.updateBranchVersion('nope', 'v1')).rejects.toThrow(
      'Branch not found: nope'
    )
  })

  it('deleteBranch 删除分支并持久化', async () => {
    const branch = await manager.createBranch(
      { name: 'b', workflowId: 'wf-1', baseVersionId: 'v1' },
      'u'
    )

    await manager.deleteBranch(branch.id)

    expect(manager.getBranch(branch.id)).toBeNull()
    expect(fakeStorage.getItem(BRANCH_STORAGE_KEY)).toBe('{}')
  })

  it('deleteBranch 对未知分支抛错', async () => {
    await expect(manager.deleteBranch('nope')).rejects.toThrow('Branch not found: nope')
  })

  it('删除主分支被拒绝（isMain 分支只能来自持久化数据）', async () => {
    fakeStorage.setItem(
      BRANCH_STORAGE_KEY,
      JSON.stringify({
        main: {
          id: 'main',
          name: 'main',
          workflowId: 'wf-1',
          baseVersionId: 'v1',
          currentVersionId: 'v1',
          createdAt: '2026-04-04T00:00:00.000Z',
          createdBy: 'u',
          isMain: true,
        },
      })
    )

    const restored = new WorkflowBranchManager()

    await expect(restored.deleteBranch('main')).rejects.toThrow('Cannot delete main branch')
    expect(restored.getBranch('main')).not.toBeNull()
  })

  it('mergeBranch 删除分支且返回空对象占位（实现未真正生成版本）', async () => {
    const branch = await manager.createBranch(
      { name: 'b', workflowId: 'wf-1', baseVersionId: 'v1' },
      'u'
    )

    const merged = await manager.mergeBranch(branch.id, 'u')

    expect(merged).toEqual({})
    expect(manager.getBranch(branch.id)).toBeNull()
  })

  it('mergeBranch 对未知分支抛错', async () => {
    await expect(manager.mergeBranch('nope', 'u')).rejects.toThrow('Branch not found: nope')
  })

  it('mergeBranch 拒绝把主分支合并进自身', async () => {
    fakeStorage.setItem(
      BRANCH_STORAGE_KEY,
      JSON.stringify({
        main: {
          id: 'main',
          name: 'main',
          workflowId: 'wf-1',
          baseVersionId: 'v1',
          currentVersionId: 'v1',
          createdAt: '2026-04-04T00:00:00.000Z',
          createdBy: 'u',
          isMain: true,
        },
      })
    )

    const restored = new WorkflowBranchManager()

    await expect(restored.mergeBranch('main', 'u')).rejects.toThrow(
      'Cannot merge main branch into itself'
    )
  })
})

// ============================================
// Snapshot Policy Manager
// ============================================

describe('T1023 SnapshotPolicyManager', () => {
  let manager: SnapshotPolicyManager

  const timePolicy: SnapshotPolicy = {
    enabled: true,
    timeBased: { intervalMinutes: 30, maxSnapshotsPerDay: 10 },
  }

  const opPolicy: SnapshotPolicy = {
    enabled: true,
    operationBased: { operationsCount: 3, maxSnapshotsPerSession: 5 },
  }

  beforeEach(() => {
    installFakeStorage()
    manager = new SnapshotPolicyManager()
  })

  afterEach(() => {
    restoreStorage()
  })

  it('configurePolicy 建立配置并把操作计数初始化为 0', () => {
    manager.configurePolicy('wf-1', timePolicy)

    const config = manager.getConfig('wf-1')
    expect(config?.workflowId).toBe('wf-1')
    expect(config?.policy).toEqual(timePolicy)
    expect(config?.operationsSinceSnapshot).toBe(0)
    expect(config?.lastSnapshotAt).toBeUndefined()
  })

  it('配置被持久化并可由新实例恢复', () => {
    manager.configurePolicy('wf-1', opPolicy)

    const restored = new SnapshotPolicyManager()

    expect(restored.getConfig('wf-1')?.policy.operationBased?.operationsCount).toBe(3)
    expect(fakeStorage.getItem(SNAPSHOT_STORAGE_KEY)).not.toBeNull()
  })

  it('shouldSnapshot 对未配置或禁用策略返回 false', () => {
    expect(manager.shouldSnapshot('unknown')).toBe(false)

    manager.configurePolicy('wf-1', { enabled: false })
    expect(manager.shouldSnapshot('wf-1')).toBe(false)
  })

  it('时间策略在无 lastSnapshotAt 时立即触发（since=0 等于间隔已过）', () => {
    manager.configurePolicy('wf-1', timePolicy)

    expect(manager.shouldSnapshot('wf-1')).toBe(true)
  })

  it('时间策略在距上次快照不足间隔时不触发', () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-04-04T00:00:00.000Z'))
      manager.configurePolicy('wf-1', timePolicy)
      manager.markSnapshotCreated('wf-1')

      vi.setSystemTime(new Date('2026-04-04T00:10:00.000Z'))
      expect(manager.shouldSnapshot('wf-1')).toBe(false)

      vi.setSystemTime(new Date('2026-04-04T00:31:00.000Z'))
      expect(manager.shouldSnapshot('wf-1')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('操作策略在计数达到阈值时触发', () => {
    manager.configurePolicy('wf-1', opPolicy)

    manager.recordOperation('wf-1')
    manager.recordOperation('wf-1')
    expect(manager.shouldSnapshot('wf-1')).toBe(false)

    manager.recordOperation('wf-1')
    expect(manager.shouldSnapshot('wf-1')).toBe(true)
  })

  it('时间策略与操作策略并存时任一满足即触发', () => {
    manager.configurePolicy('wf-1', {
      enabled: true,
      timeBased: { intervalMinutes: 30, maxSnapshotsPerDay: 10 },
      operationBased: { operationsCount: 2, maxSnapshotsPerSession: 5 },
    })

    manager.recordOperation('wf-1')
    manager.recordOperation('wf-1')

    expect(manager.shouldSnapshot('wf-1')).toBe(true)
  })

  it('recordOperation 对未配置的工作流静默忽略', () => {
    expect(() => manager.recordOperation('unknown')).not.toThrow()
    expect(manager.getConfig('unknown')).toBeNull()
  })

  it('markSnapshotCreated 重置计数并写入时间戳', () => {
    manager.configurePolicy('wf-1', opPolicy)
    manager.recordOperation('wf-1')

    manager.markSnapshotCreated('wf-1')

    const config = manager.getConfig('wf-1')
    expect(config?.operationsSinceSnapshot).toBe(0)
    expect(typeof config?.lastSnapshotAt).toBe('string')
    expect(new Date(config?.lastSnapshotAt as string).toString()).not.toBe('Invalid Date')
  })

  it('markSnapshotCreated 对未配置的工作流静默忽略', () => {
    expect(() => manager.markSnapshotCreated('unknown')).not.toThrow()
  })

  it('getConfig 对空字符串返回 null（即使存在同名之外的配置）', () => {
    manager.configurePolicy('wf-1', timePolicy)

    expect(manager.getConfig('')).toBeNull()
    expect(manager.getConfig('wf-1')).not.toBeNull()
  })
})

// ============================================
// Export / Import Manager
// ============================================

describe('T1023 VersionExportImportManager', () => {
  const manager = new VersionExportImportManager()

  const versions: WorkflowVersion[] = [
    makeVersion('v1', '2026-04-04T00:00:00.000Z', baseDefinition, 'create'),
    makeVersion('v2', '2026-04-04T01:00:00.000Z', baseDefinition, 'update'),
  ]

  const branch: VersionBranch = {
    id: 'branch_1',
    name: 'main-line',
    workflowId: 'wf-1',
    baseVersionId: 'v1',
    currentVersionId: 'v2',
    createdAt: '2026-04-04T00:00:00.000Z',
    createdBy: 'u',
    isMain: false,
  }

  it('exportVersions 输出 json 格式并带上导出时间与操作者', async () => {
    const data = await manager.exportVersions(versions, [branch], 'user-9')

    expect(data.format).toBe('json')
    expect(data.exportedBy).toBe('user-9')
    expect(data.versions).toHaveLength(2)
    expect(data.branches).toHaveLength(1)
    expect(new Date(data.exportedAt).toString()).not.toBe('Invalid Date')
  })

  it('importVersions 按 workflowId 统计 imported / skipped，errors 始终为空', async () => {
    const other: WorkflowVersion = { ...versions[0], id: 'v3', workflowId: 'wf-2' }
    const data = await manager.exportVersions([...versions, other], [], 'u')

    const result = await manager.importVersions(data, 'wf-1')

    expect(result.imported).toBe(2)
    expect(result.skipped).toBe(1)
    expect(result.errors).toEqual([])
  })

  it('downloadExport 创建并点击 anchor 后移除，同时撤销 objectURL', () => {
    const createObjectURL = vi.fn(() => 'blob:fake-url')
    const revokeObjectURL = vi.fn()
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL
    URL.revokeObjectURL = revokeObjectURL
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})

    try {
      manager.downloadExport({
        versions,
        branches: [branch],
        exportedAt: '2026-04-04T00:00:00.000Z',
        exportedBy: 'u',
        format: 'json',
      })

      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake-url')
      expect(document.querySelector('a[download]')).toBeNull()
    } finally {
      clickSpy.mockRestore()
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('downloadExport 未指定文件名时使用带时间戳的默认名', () => {
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      expect(this.download).toMatch(/^workflow-versions-\d+\.json$/)
    })
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    URL.createObjectURL = (() => 'blob:fake') as unknown as typeof URL.createObjectURL
    URL.revokeObjectURL = () => {}

    try {
      manager.downloadExport({
        versions,
        branches: [],
        exportedAt: '2026-04-04T00:00:00.000Z',
        exportedBy: 'u',
        format: 'json',
      })
      expect(clickSpy).toHaveBeenCalledTimes(1)
    } finally {
      clickSpy.mockRestore()
      URL.createObjectURL = originalCreate
      URL.revokeObjectURL = originalRevoke
    }
  })

  it('parseExportFile 通过 FileReader 解析 JSON 文件', async () => {
    const payload: VersionExport = {
      versions,
      branches: [branch],
      exportedAt: '2026-04-04T00:00:00.000Z',
      exportedBy: 'u',
      format: 'json',
    }
    const file = new File([JSON.stringify(payload)], 'export.json', {
      type: 'application/json',
    })

    const parsed = await manager.parseExportFile(file)

    expect(parsed.versions).toHaveLength(2)
    expect(parsed.branches[0].name).toBe('main-line')
  })

  it('parseExportFile 对非法 JSON 直接抛出解析错误（未包装）', async () => {
    const file = new File(['not-json'], 'bad.json', { type: 'application/json' })

    await expect(manager.parseExportFile(file)).rejects.toThrow()
  })
})

// ============================================
// Compression Manager
// ============================================

describe('T1023 VersionCompressionManager', () => {
  const manager = new VersionCompressionManager()

  const rule: CompressionRule = {
    maxVersionsToKeep: 2,
    minTimeBetweenSnapshots: 10,
    mergeThreshold: 3,
    excludeChangeTypes: ['create', 'rollback'],
  }

  it('版本数不超过上限时原样返回（remaining 等于入参长度）', async () => {
    const result = await manager.compressVersions(
      [makeVersion('v1', '2026-04-04T00:00:00.000Z')],
      rule
    )

    expect(result).toEqual({ compressed: 0, merged: 0, deleted: 0, remaining: 1 })
  })

  it('超限时按创建时间排序后合并时间过近的版本', async () => {
    const versions = [
      makeVersion('v1', '2026-04-04T00:00:00.000Z'),
      makeVersion('v2', '2026-04-04T00:01:00.000Z'),
      makeVersion('v3', '2026-04-04T00:02:00.000Z'),
    ]

    const result = await manager.compressVersions(versions, rule)

    // 首尾版本恒保留；中间版本与前一版本间隔 < 10 分钟 → 合并
    expect(result.merged).toBe(1)
    expect(result.remaining).toBe(2)
    expect(result.deleted).toBe(0)
    expect(result.compressed).toBe(1)
  })

  it('首尾版本恒被保留，被排除的 changeType 版本也保留', async () => {
    const versions = [
      makeVersion('v1', '2026-04-04T00:00:00.000Z', emptyDefinition, 'create'),
      makeVersion('v2', '2026-04-04T00:01:00.000Z', emptyDefinition, 'rollback'),
      makeVersion('v3', '2026-04-04T00:02:00.000Z', emptyDefinition, 'update'),
      makeVersion('v4', '2026-04-04T00:03:00.000Z', emptyDefinition, 'update'),
    ]

    const result = await manager.compressVersions(versions, {
      ...rule,
      maxVersionsToKeep: 1,
      excludeChangeTypes: ['create', 'rollback'],
    })

    // toKeep = v1(create) + v2(rollback) + v4(最后)；v3 被合并
    expect(result.merged).toBe(1)
    // 超出上限后从最旧开始删除
    expect(result.deleted).toBe(2)
    expect(result.remaining).toBe(1)
    expect(result.compressed).toBe(result.merged + result.deleted)
  })

  it('超出保留上限时删除最旧的版本并计入 deleted', async () => {
    const versions = [
      makeVersion('v1', '2026-04-04T00:00:00.000Z'),
      makeVersion('v2', '2026-04-04T01:00:00.000Z'),
      makeVersion('v3', '2026-04-04T02:00:00.000Z'),
      makeVersion('v4', '2026-04-04T03:00:00.000Z'),
    ]

    const result = await manager.compressVersions(versions, {
      ...rule,
      minTimeBetweenSnapshots: 1,
      excludeChangeTypes: [],
    })

    expect(result.merged).toBe(0)
    expect(result.deleted).toBe(2)
    expect(result.remaining).toBe(2)
  })

  it('入参数组不会被就地排序（内部使用副本）', async () => {
    const versions = [
      makeVersion('v2', '2026-04-04T01:00:00.000Z'),
      makeVersion('v1', '2026-04-04T00:00:00.000Z'),
    ]

    await manager.compressVersions(versions, rule)

    expect(versions.map(v => v.id)).toEqual(['v2', 'v1'])
  })

  it('getDefaultRule 返回固定的默认压缩策略', () => {
    expect(VersionCompressionManager.getDefaultRule()).toEqual({
      maxVersionsToKeep: 50,
      minTimeBetweenSnapshots: 5,
      mergeThreshold: 3,
      excludeChangeTypes: ['create', 'rollback'],
    })
  })
})

// ============================================
// Singletons
// ============================================

describe('T1023 单例获取函数', () => {
  it('getBranchManager 始终返回同一个实例', () => {
    expect(getBranchManager()).toBe(getBranchManager())
  })

  it('getSnapshotPolicyManager 始终返回同一个实例', () => {
    expect(getSnapshotPolicyManager()).toBe(getSnapshotPolicyManager())
  })

  it('getExportImportManager 始终返回同一个实例', () => {
    expect(getExportImportManager()).toBe(getExportImportManager())
  })

  it('getCompressionManager 始终返回同一个实例', () => {
    expect(getCompressionManager()).toBe(getCompressionManager())
  })
})
