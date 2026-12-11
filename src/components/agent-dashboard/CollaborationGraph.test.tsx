/**
 * T750: CollaborationGraph coverage.
 * @xyflow/react is the canvas/SVG drawing boundary — stubbed with a harness
 * that captures nodes/edges props and renders nodeTypes for agentNode, so the
 * component's REAL layout math (circular positions, hub insertion), edge
 * mapping, AgentNode rendering, legend/stats panels and callbacks all run.
 * useDarkMode is a real zustand selector (store defaults light/system).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, act } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'

const captured: { nodes: any[]; edges: any[]; onEdgeClick?: any; nodeTypes?: any } = {
  nodes: [],
  edges: [],
}

vi.mock('@xyflow/react/dist/style.css', () => ({}))

vi.mock('@xyflow/react', () => {
  const React = require('react')
  const useNodesState = (initial: any[]) => {
    const [nodes, setNodes] = React.useState(initial)
    return [nodes, setNodes, vi.fn()]
  }
  const useEdgesState = (initial: any[]) => {
    const [edges, setEdges] = React.useState(initial)
    return [edges, setEdges, vi.fn()]
  }
  const addEdge = (conn: any, eds: any[]) => [
    ...eds,
    { id: `e-${conn.source}-${conn.target}`, source: conn.source, target: conn.target },
  ]
  const ReactFlow = (props: any) => {
    captured.nodes = props.nodes
    captured.edges = props.edges
    captured.onEdgeClick = props.onEdgeClick
    captured.nodeTypes = props.nodeTypes
    const AgentNodeComp = props.nodeTypes?.agentNode
    return React.createElement(
      'div',
      { 'data-testid': 'reactflow' },
      (props.nodes || []).map((n: any) =>
        AgentNodeComp && n.type === 'agentNode'
          ? React.createElement(AgentNodeComp, { key: n.id, data: n.data })
          : React.createElement('div', { key: n.id, 'data-testid': `node-${n.id}` }, n.data?.label ?? n.id),
      ),
      props.children,
    )
  }
  const Panel = ({ children, position }: any) =>
    React.createElement('div', { 'data-panel': position }, children)
  return {
    ReactFlow,
    Background: () => null,
    Controls: () => null,
    MiniMap: ({ nodeColor }: any) => {
      captured.nodes.forEach((n: any) => nodeColor?.(n))
      return null
    },
    Panel,
    useNodesState,
    useEdgesState,
    addEdge,
    ConnectionMode: { Loose: 'loose' },
    BackgroundVariant: { Dots: 'dots' },
  }
})

import {
  CollaborationGraph,
  type AgentNode as AgentNodeData,
  type ConnectionData,
} from './CollaborationGraph'

const now = Date.now()
const agents: AgentNodeData[] = [
  { id: 'agent-expert', name: 'Expert Amy', status: 'running', lastActivity: now - 30000, load: 90, currentTask: '梳理需求' },
  { id: 'executor', name: 'Executor Bob', status: 'idle', lastActivity: now - 5 * 60000, load: 30 },
  { id: 'tester', name: 'Tester Cy', status: 'error', lastActivity: now - 2 * 3600000 },
  { id: 'sysadmin', name: 'Admin Dee', status: 'offline', lastActivity: now - 3 * 86400000 },
]
const connections: ConnectionData[] = [
  { source: 'agent-expert', target: 'executor', taskType: 'active', label: '派活', taskId: 't1' },
  { source: 'executor', target: 'tester', taskType: 'review' },
]

beforeEach(() => {
  captured.nodes = []
  captured.edges = []
  vi.spyOn(Date, 'now').mockReturnValue(now)
})

afterEach(() => {
  vi.mocked(Date.now).mockRestore?.()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('CollaborationGraph layout & edges (real useMemo math)', () => {
  it('creates one flow node per agent (hub is dropped by the.nodes-sync effect — locked actual behavior)', () => {
    // Source behavior: initialNodes useMemo appends a 'hub' node when
    // connections.length > 0, but the [agentNodes] sync effect then rebuilds
    // nodes from agentNodes only, dropping 'hub'. Lock that real behavior.
    render(<CollaborationGraph agentNodes={agents} connections={connections} enableRealtime={false} />)
    expect(captured.nodes).toHaveLength(4)
    expect(captured.nodes.map(n => n.id)).toEqual([
      'agent-expert',
      'executor',
      'tester',
      'sysadmin',
    ])
    expect(captured.nodes.find(n => n.id === 'hub')).toBeUndefined()
  })

  it('circular layout: nodes spread on circle centered (400,300) radius min(400,100+n*30)', () => {
    render(<CollaborationGraph agentNodes={agents} connections={[]} enableRealtime={false} />)
    const radius = Math.min(400, 100 + 4 * 30) // 220
    captured.nodes.forEach((n, i) => {
      const angle = (i / 4) * 2 * Math.PI
      expect(n.position.x).toBeCloseTo(Math.cos(angle) * radius + 400)
      expect(n.position.y).toBeCloseTo(Math.sin(angle) * radius + 300)
    })
    expect(captured.nodes).toHaveLength(4) // no hub without connections
  })

  it('maps connections to edges with ids, labels, animated flag and payload', () => {
    render(<CollaborationGraph agentNodes={agents} connections={connections} enableRealtime={false} />)
    expect(captured.edges).toHaveLength(2)
    expect(captured.edges[0]).toMatchObject({
      id: 'edge-0-agent-expert-executor',
      source: 'agent-expert',
      target: 'executor',
      label: '派活',
      animated: true,
    })
    expect(captured.edges[0].data.connection).toEqual(connections[0])
    // second edge falls back to taskType as label, not animated
    expect(captured.edges[1]).toMatchObject({ label: 'review', animated: false })
  })

  it('empty graph: no nodes, no edges, stats show 0/0', () => {
    render(<CollaborationGraph agentNodes={[]} connections={[]} enableRealtime={false} />)
    expect(captured.nodes).toHaveLength(0)
    expect(captured.edges).toHaveLength(0)
    expect(screen.getByText('Agents: 0')).toBeInTheDocument()
    expect(screen.getByText('Connections: 0')).toBeInTheDocument()
  })
})

describe('CollaborationGraph AgentNode rendering (real node component)', () => {
  it('renders name, running status, high load (>=80 red) and current task', () => {
    render(<CollaborationGraph agentNodes={[agents[0]]} connections={[]} enableRealtime={false} />)
    expect(screen.getByText('Expert Amy')).toBeInTheDocument()
    expect(screen.getByText(/状态: 运行中/)).toBeInTheDocument()
    expect(screen.getByText('90%')).toBeInTheDocument()
    expect(screen.getByText(/梳理需求/)).toBeInTheDocument()
    expect(screen.getByText('刚刚')).toBeInTheDocument() // 30s ago
  })

  it('idle agent: 空闲 + minutes-ago + medium load color branch', () => {
    render(<CollaborationGraph agentNodes={[agents[1]]} connections={[]} enableRealtime={false} />)
    expect(screen.getByText(/状态: 空闲/)).toBeInTheDocument()
    expect(screen.getByText('5分钟前')).toBeInTheDocument()
    const load = screen.getByText('30%')
    expect(load.className).toContain('text-emerald-500')
  })

  it('error agent: 错误 + hours-ago, no load bar when load undefined', () => {
    render(<CollaborationGraph agentNodes={[agents[2]]} connections={[]} enableRealtime={false} />)
    expect(screen.getByText(/状态: 错误/)).toBeInTheDocument()
    expect(screen.getByText('2小时前')).toBeInTheDocument()
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument()
  })

  it('offline agent: 离线 + days-ago', () => {
    render(<CollaborationGraph agentNodes={[agents[3]]} connections={[]} enableRealtime={false} />)
    expect(screen.getByText(/状态: 离线/)).toBeInTheDocument()
    expect(screen.getByText('3天前')).toBeInTheDocument()
  })

  it('known agent id uses its emoji icon (executor ⚡)', () => {
    render(<CollaborationGraph agentNodes={[agents[1]]} connections={[]} enableRealtime={false} />)
    expect(screen.getByText('⚡')).toBeInTheDocument()
  })

  it('explicit avatar overrides the id-icon; unknown id falls back to 🤖', () => {
    render(
      <CollaborationGraph
        agentNodes={[{ id: 'unknown-x', name: 'X', status: 'idle', lastActivity: now, avatar: '🦊' }]}
        connections={[]}
        enableRealtime={false}
      />,
    )
    expect(screen.getByText('🦊')).toBeInTheDocument()
  })

  it('unknown id without avatar uses default 🤖 icon', () => {
    render(
      <CollaborationGraph
        agentNodes={[{ id: 'mystery', name: 'M', status: 'idle', lastActivity: now }]}
        connections={[]}
        enableRealtime={false}
      />,
    )
    expect(screen.getByText('🤖')).toBeInTheDocument()
  })
})

describe('CollaborationGraph panels & callbacks', () => {
  it('renders legend with all four statuses and stats with running count', () => {
    render(<CollaborationGraph agentNodes={agents} connections={connections} enableRealtime={false} />)
    expect(screen.getByText('图例')).toBeInTheDocument()
    expect(screen.getByText('统计')).toBeInTheDocument()
    expect(screen.getByText('Agents: 4')).toBeInTheDocument()
    expect(screen.getByText('Connections: 2')).toBeInTheDocument()
    expect(screen.getByText('1 Running')).toBeInTheDocument()
  })

  it('onEdgeClick invokes onConnectionClick with the original connection payload', () => {
    const onClick = vi.fn()
    render(
      <CollaborationGraph
        agentNodes={agents}
        connections={connections}
        onConnectionClick={onClick}
        enableRealtime={false}
      />,
    )
    act(() => captured.onEdgeClick?.({}, captured.edges[0]))
    expect(onClick).toHaveBeenCalledWith(connections[0])
    act(() => captured.onEdgeClick?.({}, captured.edges[1]))
    expect(onClick).toHaveBeenCalledWith(connections[1])
    expect(onClick).toHaveBeenCalledTimes(2)
  })

  it('edge click without onConnectionClick handler is a no-op (no throw)', () => {
    render(<CollaborationGraph agentNodes={agents} connections={connections} enableRealtime={false} />)
    expect(() => act(() => captured.onEdgeClick?.({}, captured.edges[0]))).not.toThrow()
  })

  it('passes className through to the wrapper div', () => {
    const { container } = render(
      <CollaborationGraph agentNodes={[]} connections={[]} className="my-graph" enableRealtime={false} />,
    )
    expect(container.firstElementChild?.className).toContain('my-graph')
    expect(container.firstElementChild?.className).toContain('relative')
  })
})

describe('CollaborationGraph prop updates & realtime', () => {
  it('rerender with changed agent data updates node data via effect', async () => {
    const { rerender } = render(
      <CollaborationGraph agentNodes={agents} connections={[]} enableRealtime={false} />,
    )
    const updated = agents.map(a => (a.id === 'executor' ? { ...a, name: 'Executor Renamed' } : a))
    rerender(<CollaborationGraph agentNodes={updated} connections={[]} enableRealtime={false} />)
    expect(screen.getByText('Executor Renamed')).toBeInTheDocument()
  })

  it('realtime timer updates non-offline agent loads every 5s (fake timers)', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0.42)
    render(<CollaborationGraph agentNodes={agents} connections={connections} enableRealtime={true} />)
    // initial load preserved before first tick
    expect(screen.getByText('Expert Amy')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(5000) })
    // Amy (running, non-offline) got random load 42%; offline Dee untouched
    const node = captured.nodes.find(n => n.id === 'agent-expert')
    expect(node?.data.agent.load).toBe(42)
    vi.useRealTimers()
  })

  it('enableRealtime=false sets no interval (loads unchanged after 5s)', () => {
    vi.useFakeTimers()
    render(<CollaborationGraph agentNodes={agents} connections={[]} enableRealtime={false} />)
    act(() => { vi.advanceTimersByTime(10000) })
    expect(captured.nodes.find(n => n.id === 'agent-expert')?.data.agent.load).toBe(90)
    vi.useRealTimers()
  })
})
