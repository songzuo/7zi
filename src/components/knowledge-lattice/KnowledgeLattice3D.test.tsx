/**
 * KnowledgeLattice3D 组件测试
 *
 * 对齐组件真实契约（2026-12-13 T954 断言漂移修复）：
 * - 组件真实入参是 `data: Array<{ id, title, category, connections }>`，
 *   旧用例按 `nodes` / `edges` / `nodeColor` / `edgeColor` / `nodeSize` /
 *   `loading` / `error` 断言——这些 props 组件从未支持，属断言漂移。
 * - 组件用 `next/dynamic({ ssr: false })` 包装 KnowledgeLatticeScene，
 *   场景不会同步渲染，断言必须 `await waitFor(...)`。
 * - three / drei 的 mock 需覆盖场景实际用到的 API：
 *   `Vector3`（被 `new` 调用）、drei 的 `Text` 与 `Line`。
 *
 * 断言落到真实行为：场景容器渲染、节点数、边数、空数据走默认样例、
 * 自定义数据被正确传入。
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import KnowledgeLattice3D from './KnowledgeLattice3D'

// ---------------------------------------------------------------------------
// three mock：场景中 `new Vector3(...start)` 会被调用，
// 原用例把 Vector3 mock 成 vi.fn()（返回 undefined），与真实用法不符。
// ---------------------------------------------------------------------------
vi.mock('three', () => {
  class Vector3 {
    constructor(
      public x = 0,
      public y = 0,
      public z = 0
    ) {}
  }
  return {
    Vector3,
    Scene: vi.fn(),
    PerspectiveCamera: vi.fn(),
    WebGLRenderer: vi.fn(() => ({
      setSize: vi.fn(),
      render: vi.fn(),
      dispose: vi.fn(),
      domElement: document.createElement('canvas'),
    })),
    OrbitControls: vi.fn(),
    Raycaster: vi.fn(),
    Points: vi.fn(),
    BufferGeometry: vi.fn(() => ({ setAttribute: vi.fn() })),
    Float32BufferAttribute: vi.fn(),
    PointsMaterial: vi.fn(),
    Color: vi.fn(),
  }
})

// ---------------------------------------------------------------------------
// @react-three/fiber mock：把 Canvas 渲染成可查询的容器，
// 并暴露子节点数量，供节点/边断言使用。
// ---------------------------------------------------------------------------
vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="three-canvas">{children}</div>
  ),
  useFrame: vi.fn(),
}))

// ---------------------------------------------------------------------------
// drei mock：场景用到 OrbitControls / Text / Line 三者，缺一不可。
// ---------------------------------------------------------------------------
vi.mock('@react-three/drei', () => ({
  OrbitControls: () => <div data-testid="orbit-controls" />,
  Text: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="lattice-text">{children}</div>
  ),
  Line: () => <div data-testid="lattice-line" />,
}))

describe('KnowledgeLattice3D Component', () => {
  const defaultData = [
    { id: '1', title: 'Node 1', category: '技术', connections: ['2'] },
    { id: '2', title: 'Node 2', category: '设计', connections: ['1'] },
  ]

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // R3F 的内建元素（ambientLight / mesh / sphereGeometry 等）在 jsdom 中不是
  // 合法 HTML 标签，React 会打 casing 警告。此处属预期噪音，屏蔽以免淹没
  // 真正的断言失败信息。
  const originalError = console.error

  beforeAll(() => {
    console.error = (...args: unknown[]) => {
      const first = args[0]
      if (typeof first === 'string' && first.includes('is using incorrect casing')) return
      originalError(...args)
    }
  })

  afterAll(() => {
    console.error = originalError
  })

  it('应该渲染 3D 场景容器', async () => {
    render(<KnowledgeLattice3D data={defaultData} />)
    await waitFor(() => {
      expect(screen.getByTestId('three-canvas')).toBeInTheDocument()
    })
  })

  it('应该渲染轨道控制器', async () => {
    render(<KnowledgeLattice3D data={defaultData} />)
    await waitFor(() => {
      expect(screen.getByTestId('orbit-controls')).toBeInTheDocument()
    })
  })

  it('应该按 data 渲染对应数量的节点', async () => {
    render(<KnowledgeLattice3D data={defaultData} />)
    await waitFor(() => {
      expect(screen.getAllByTestId('lattice-text')).toHaveLength(defaultData.length)
    })
  })

  it('应该渲染节点标题文本', async () => {
    render(<KnowledgeLattice3D data={defaultData} />)
    await waitFor(() => {
      expect(screen.getByText('Node 1')).toBeInTheDocument()
      expect(screen.getByText('Node 2')).toBeInTheDocument()
    })
  })

  it('应该按 connections 渲染对应数量的边', async () => {
    render(<KnowledgeLattice3D data={defaultData} />)
    await waitFor(() => {
      // defaultData 共 2 条连接（1->2、2->1）
      expect(screen.getAllByTestId('lattice-line')).toHaveLength(2)
    })
  })

  it('应该处理空数据数组（走默认样例）', async () => {
    render(<KnowledgeLattice3D data={[]} />)
    await waitFor(() => {
      expect(screen.getByTestId('three-canvas')).toBeInTheDocument()
    })
    // 默认样例为 5 个节点
    await waitFor(() => {
      expect(screen.getAllByTestId('lattice-text')).toHaveLength(5)
    })
  })

  it('应该处理无 connections 的节点（不渲染边）', async () => {
    render(
      <KnowledgeLattice3D data={[{ id: '1', title: 'Solo', category: '技术', connections: [] }]} />
    )
    await waitFor(() => {
      expect(screen.getAllByTestId('lattice-text')).toHaveLength(1)
    })
    expect(screen.queryAllByTestId('lattice-line')).toHaveLength(0)
  })

  it('应该忽略指向不存在节点的连接', async () => {
    render(
      <KnowledgeLattice3D
        data={[{ id: '1', title: 'Solo', category: '技术', connections: ['does-not-exist'] }]}
      />
    )
    await waitFor(() => {
      expect(screen.getAllByTestId('lattice-text')).toHaveLength(1)
    })
    expect(screen.queryAllByTestId('lattice-line')).toHaveLength(0)
  })

  it('应该支持不传 data（默认样例）', async () => {
    render(<KnowledgeLattice3D />)
    await waitFor(() => {
      expect(screen.getByTestId('three-canvas')).toBeInTheDocument()
    })
  })
})
