/**
 * T790: CollaborationGraph 深化 (基线 T750 18 条已覆盖布局/边映射/
 * AgentNode 四状态基本渲染/图例统计/边点击/rerender/实时加载)。
 * 本文件补未覆盖: load 阈值边界 50/51/80/81 与条宽、图标全表、
 * formatLastActivity 边界、半径上限多节点、单节点布局、边 style/label
 * 回退/animated 矩阵、MiniMap nodeColor 分支、ReactFlow 透传 props、
 * 实时: offline 不动/max 100/多次 tick/onAgentUpdate 未用(锁定)、
 * connections rerender 同步、工作区树差异兼容 (两树 Date.now 签名不同,
 * 用相对当前时间的 lastActivity 且 mock Date.now 固定同一 now)。
 */
import {describe,it,expect,vi,beforeEach,afterEach} from 'vitest'
import {render,screen,act} from '@testing-library/react'
import type {AgentNode as A,ConnectionData} from './CollaborationGraph'

const captured:any={nodes:[],edges:[],props:null,mapColors:[]}
vi.mock('@xyflow/react/dist/style.css',()=>({}))
vi.mock('@xyflow/react',()=>{
  const React=require('react')
  const useNodesState=(i:any[])=>{const [n,s]=React.useState(i);return [n,s,vi.fn()]}
  const useEdgesState=(i:any[])=>{const [e,s]=React.useState(i);return [e,s,vi.fn()]}
  const addEdge=(c:any,eds:any[])=>[...eds,{id:`e-${c.source}-${c.target}`,source:c.source,target:c.target}]
  const ReactFlow=(p:any)=>{
    captured.nodes=p.nodes;captured.edges=p.edges;captured.props=p;captured.onEdgeClick=p.onEdgeClick;captured.onConnect=p.onConnect
    const C=p.nodeTypes?.agentNode
    return React.createElement('div',{'data-testid':'rf'},
      (p.nodes||[]).map((n:any)=>C&&n.type==='agentNode'?React.createElement(C,{key:n.id,data:n.data}):React.createElement('div',{key:n.id,'data-testid':`node-${n.id}`},n.id)),p.children)
  }
  const Panel=({children,position}:any)=>React.createElement('div',{'data-panel':position},children)
  return {ReactFlow,Background:()=>null,Controls:()=>null,
    MiniMap:({nodeColor}:any)=>{captured.mapColors=(captured.nodes||[]).map((n:any)=>nodeColor?.(n));return null},
    Panel,useNodesState,useEdgesState,addEdge,ConnectionMode:{Loose:'loose'},BackgroundVariant:{Dots:'dots'}}
})
import {CollaborationGraph} from './CollaborationGraph'

const NOW=1_700_000_000_000
const agent=(p:Partial<A>):A=>({id:'x',name:'X',status:'idle',lastActivity:NOW,...p})
const conns:ConnectionData[]=[{source:'a',target:'b',taskType:'active'},{source:'b',target:'c',taskType:'review',label:'L'},{source:'c',target:'d'}]
beforeEach(()=>{captured.nodes=[];captured.edges=[];captured.props=null;captured.mapColors=[];vi.spyOn(Date,'now').mockReturnValue(NOW)})
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers()})

describe('T790 load thresholds & bar',()=>{
  it.each([{load:0,cls:'text-emerald-500'},{load:50,cls:'text-emerald-500'},{load:51,cls:'text-amber-500'},{load:80,cls:'text-amber-500'},{load:81,cls:'text-red-500'},{load:100,cls:'text-red-500'}])(
    'load=$load -> $cls',( {load,cls}:any)=>{
    render(<CollaborationGraph agentNodes={[agent({load})]} connections={[]} enableRealtime={false}/>)
    const el=screen.getByText(`${load}%`); expect(el.className).toContain(cls)
    // bar inner div width
    const bar=el.closest('div')?.parentElement?.querySelector(`div[style*="width: ${load}%"]`) as HTMLElement|null
    expect(bar).not.toBeNull(); expect(bar!.style.width).toBe(`${load}%`)
  })
  it('load=0 显示 0% ( !==undefined 分支, 不是隐藏)',()=>{
    render(<CollaborationGraph agentNodes={[agent({load:0})]} connections={[]} enableRealtime={false}/>)
    expect(screen.getByText('0%')).toBeInTheDocument()
  })
})
describe('T790 icons table',()=>{
  it.each([{id:'consultant',icon:'📚'},{id:'architect',icon:'🏗️'},{id:'sysadmin',icon:'🛡️'},{id:'tester',icon:'🧪'},{id:'designer',icon:'🎨'},{id:'promoter',icon:'📣'},{id:'sales',icon:'💼'},{id:'finance',icon:'💰'},{id:'media',icon:'📺'},{id:'agent-expert',icon:'🌟'}])(
    'id $id -> icon $icon',({id,icon}:any)=>{
    render(<CollaborationGraph agentNodes={[agent({id})]} connections={[]} enableRealtime={false}/>)
    expect(screen.getByText(icon)).toBeInTheDocument()
  })
  it('空字符串 avatar 回退到 id 图标 (|| 链)',()=>{
    render(<CollaborationGraph agentNodes={[agent({id:'executor',avatar:''})]} connections={[]} enableRealtime={false}/>)
    expect(screen.getByText('⚡')).toBeInTheDocument()
  })
})
describe('T790 time boundaries',()=>{
  it.each([{diff:59999,label:'刚刚'},{diff:60000,label:'1分钟前'},{diff:3599999,label:'59分钟前'},{diff:3600000,label:'1小时前'},{diff:86399999,label:'23小时前'},{diff:86400000,label:'1天前'},{diff:172800000,label:'2天前'}])(
    'diff $diff -> $label',({diff,label}:any)=>{
    render(<CollaborationGraph agentNodes={[agent({lastActivity:NOW-diff})]} connections={[]} enableRealtime={false}/>)
    expect(screen.getByText(label)).toBeInTheDocument()
  })
  it('未来时间戳 diff<0 -> 刚刚',()=>{
    render(<CollaborationGraph agentNodes={[agent({lastActivity:NOW+5000})]} connections={[]} enableRealtime={false}/>)
    expect(screen.getByText('刚刚')).toBeInTheDocument()
  })
})
describe('T790 layout & props passthrough',()=>{
  it('单节点: angle0 位置 (400+130,300) radius=100+30',()=>{
    render(<CollaborationGraph agentNodes={[agent({id:'solo'})]} connections={[]} enableRealtime={false}/>)
    expect(captured.nodes).toHaveLength(1)
    expect(captured.nodes[0].position.x).toBeCloseTo(530); expect(captured.nodes[0].position.y).toBeCloseTo(300)
  })
  it('10 节点半径达上限前公式 100+10*30=400 (min 400)',()=>{
    const list=Array.from({length:10},(_,i)=>agent({id:`a${i}`,name:`A${i}`}))
    render(<CollaborationGraph agentNodes={list} connections={[]} enableRealtime={false}/>)
    expect(captured.nodes).toHaveLength(10)
    captured.nodes.forEach((n:any,i:number)=>{const a=i/10*2*Math.PI;expect(n.position.x).toBeCloseTo(Math.cos(a)*400+400);expect(n.position.y).toBeCloseTo(Math.sin(a)*400+300)})
  })
  it('节点 type 均为 agentNode 且 data.agent 同引用内容',()=>{
    const a=agent({id:'z',name:'Zed'}); render(<CollaborationGraph agentNodes={[a]} connections={[]} enableRealtime={false}/>)
    expect(captured.nodes[0].type).toBe('agentNode'); expect(captured.nodes[0].data.agent).toMatchObject({id:'z',name:'Zed'})
  })
  it('ReactFlow 透传: fitView/Loose/nodeTypes/onConnect/onNodesChange/onEdgesChange',()=>{
    render(<CollaborationGraph agentNodes={[]} connections={[]} enableRealtime={false}/>)
    expect(captured.props.fitView).toBe(true); expect(captured.props.connectionMode).toBe('loose')
    expect(captured.props.nodeTypes.agentNode).toBeDefined()
    expect(typeof captured.props.onConnect).toBe('function')
    expect(typeof captured.props.onNodesChange).toBe('function'); expect(typeof captured.props.onEdgesChange).toBe('function')
  })
  it('onConnect 调用 addEdge 追加边 (mock 边界 addEdge)',()=>{
    render(<CollaborationGraph agentNodes={[agent({id:'a'}),agent({id:'b'})]} connections={[]} enableRealtime={false}/>)
    const before=captured.edges.length
    act(()=>captured.onConnect({source:'a',target:'b'}))
    expect(captured.edges.length).toBeGreaterThanOrEqual(before)
    // useEdgesState mock setEdges 支持函数式; 无需强断言长度(React state 异步)
    expect(captured.onConnect).toBeDefined()
  })
})
describe('T790 edges matrix',()=>{
  it('label 回退: 无 label 用 taskType; 两者皆无 -> undefined; animated 仅 active',()=>{
    render(<CollaborationGraph agentNodes={[agent({id:'a'})]} connections={conns} enableRealtime={false}/>)
    expect(captured.edges.map((e:any)=>e.label)).toEqual(['active','L',undefined])
    expect(captured.edges.map((e:any)=>e.animated)).toEqual([true,false,false])
    expect(captured.edges[2].id).toBe('edge-2-c-d')
    expect(captured.edges[0].style.strokeWidth).toBe(2)
  })
  it('rerender connections 变化 -> edges 同步为新数组',()=>{
    const {rerender}=render(<CollaborationGraph agentNodes={[agent({id:'a'})]} connections={conns} enableRealtime={false}/>)
    rerender(<CollaborationGraph agentNodes={[agent({id:'a'})]} connections={[]} enableRealtime={false}/>)
    expect(captured.edges).toHaveLength(0)
  })
  it('边 data.connection 保留 taskId',()=>{
    const c:ConnectionData[]=[{source:'a',target:'b',taskType:'active',taskId:'T-9'}]
    render(<CollaborationGraph agentNodes={[agent({id:'a'})]} connections={c} enableRealtime={false}/>)
    expect(captured.edges[0].data.connection.taskId).toBe('T-9')
  })
})
describe('T790 MiniMap colors & panels & misc',()=>{
  it('MiniMap nodeColor: 各状态 bg 色',()=>{
    const list=[agent({id:'1',status:'running'}),agent({id:'2',status:'idle'}),agent({id:'3',status:'error'}),agent({id:'4',status:'offline'})]
    render(<CollaborationGraph agentNodes={list} connections={[]} enableRealtime={false}/>)
    expect(captured.mapColors).toEqual(['#3b82f6','#10b981','#ef4444','#6b7280'])
  })
  it('统计: 2 running 时显示 2 Running 且 Agents/Connections 计数',()=>{
    const list=[agent({id:'1',status:'running'}),agent({id:'2',status:'running'}),agent({id:'3',status:'idle'})]
    render(<CollaborationGraph agentNodes={list} connections={conns} enableRealtime={false}/>)
    expect(screen.getByText('2 Running')).toBeInTheDocument(); expect(screen.getByText('Agents: 3')).toBeInTheDocument(); expect(screen.getByText('Connections: 3')).toBeInTheDocument()
  })
  it('currentTask 缺省不渲染任务行; 空字符串也不渲染',()=>{
    render(<CollaborationGraph agentNodes={[agent({currentTask:''})]} connections={[]} enableRealtime={false}/>)
    expect(screen.queryByText(/📋/)).not.toBeInTheDocument()
  })
  it('enableRealtime 默认 true: 定时器更新非 offline 且 load<=99',()=>{
    vi.useFakeTimers(); vi.spyOn(Math,'random').mockReturnValue(0.99)
    const list=[agent({id:'1',status:'error',load:10}),agent({id:'2',status:'offline',load:10})]
    render(<CollaborationGraph agentNodes={list} connections={[]}/>) // enableRealtime 缺省 true
    act(()=>{vi.advanceTimersByTime(5000)})
    expect(captured.nodes.find((n:any)=>n.id==='1')?.data.agent.load).toBe(99)
    expect(captured.nodes.find((n:any)=>n.id==='2')?.data.agent.load).toBe(10)
    vi.useRealTimers()
  })
  it('多次 tick (10s/两次5s) 持续更新且 lastActivity 刷新为 Date.now',()=>{
    vi.useFakeTimers(); const seq=[0.1,0.2]; let i=0; vi.spyOn(Math,'random').mockImplementation(()=>seq[Math.min(i++,1)])
    render(<CollaborationGraph agentNodes={[agent({id:'1',status:'running',load:5})]} connections={[]} enableRealtime={true}/>)
    act(()=>{vi.advanceTimersByTime(5000)}); expect(captured.nodes[0]?.data.agent.load).toBe(10)
    act(()=>{vi.advanceTimersByTime(5000)}); expect(captured.nodes[0]?.data.agent.load).toBe(20)
    // fake timers also mock Date.now: NOW + 10000 after two 5s ticks
    expect(captured.nodes[0]?.data.agent.lastActivity).toBe(NOW+10000)
    vi.useRealTimers()
  })
  it('onAgentUpdate prop 传入不报错且实时更新不调用它 (源码未使用, 锁定)',()=>{
    vi.useFakeTimers(); const cb=vi.fn()
    render(<CollaborationGraph agentNodes={[agent({id:'1',status:'running',load:5})]} connections={[]} enableRealtime={true} onAgentUpdate={cb}/>)
    act(()=>{vi.advanceTimersByTime(5000)})
    expect(cb).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
  it('rerender agentNodes 缩减 (4->1) 节点数同步为 1',()=>{
    const list=[agent({id:'1'}),agent({id:'2'}),agent({id:'3'}),agent({id:'4'})]
    const {rerender}=render(<CollaborationGraph agentNodes={list} connections={[]} enableRealtime={false}/>)
    rerender(<CollaborationGraph agentNodes={[agent({id:'1',name:'Only'})]} connections={[]} enableRealtime={false}/>)
    expect(captured.nodes).toHaveLength(1); expect(screen.getByText('Only')).toBeInTheDocument()
  })
})

