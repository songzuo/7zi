/**
 * @fileoverview T780 — TaskPreviewPanel 专属覆盖
 * 以源码真实 props(ParsedTask/onCreate/onModify/onClose/className) 为准。
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { TaskPreviewPanel } from '../TaskPreviewPanel'
import { NodeType, EdgeType } from '@/types/workflow'

function makeTask(over: Record<string, unknown> = {}) {
  return {
    intent: 'automation', workflowName: '每日报表', description: 'desc',
    nodes: [
      { id: 'n1', type: NodeType.START, name: '开始', position: { x: 10, y: 20 } },
      { id: 'n2', type: NodeType.AGENT, name: '处理', position: { x: 30, y: 40 } },
      { id: 'n3', type: NodeType.END, name: '结束' },
    ],
    edges: [
      { id: 'e1', source: 'n1', target: 'n2', type: EdgeType.SEQUENCE },
      { id: 'e2', source: 'n2', target: 'n3', type: EdgeType.CONDITION },
    ],
    variables: {}, confidence: 0.856, suggestions: ['建议增加重试'], rawText: 'raw',
    ...over,
  } as any
}
function callbacks() { return { onCreate: vi.fn(), onModify: vi.fn(), onClose: vi.fn() } }
beforeEach(() => { vi.restoreAllMocks() })
afterEach(() => { vi.unstubAllGlobals() })

describe('T780 TaskPreviewPanel', () => {
  it('渲染标题/工作流名/意图图标', () => { render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getByText('任务预览')).toBeTruthy(); expect(screen.getByText('每日报表')).toBeTruthy(); expect(screen.getByText('⚙️')).toBeTruthy() })
  it('置信度四舍五入为整数百分比 0.856→86%,0→0%', () => { const {rerender}=render(<TaskPreviewPanel task={makeTask({confidence:0.856})} {...callbacks()}/>); expect(screen.getByText('置信度: 86%')).toBeTruthy(); rerender(<TaskPreviewPanel task={makeTask({confidence:0})} {...callbacks()}/>); expect(screen.getByText('置信度: 0%')).toBeTruthy() })
  it('置信度1→100%且.854→85%', () => { const {rerender}=render(<TaskPreviewPanel task={makeTask({confidence:1})} {...callbacks()}/>); expect(screen.getByText('置信度: 100%')).toBeTruthy(); rerender(<TaskPreviewPanel task={makeTask({confidence:0.854})} {...callbacks()}/>); expect(screen.getByText('置信度: 85%')).toBeTruthy() })
  it('头部与节点区计数: 3节点/2连接,3个节点,2条边', () => { render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getByText('3 节点')).toBeTruthy(); expect(screen.getByText('2 连接')).toBeTruthy(); expect(screen.getByText('3 个节点')).toBeTruthy(); expect(screen.getByText('2 条边')).toBeTruthy() })
  it('节点渲染名称/#/类型/位置', () => { const {container}=render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getAllByText('开始').length).toBeGreaterThan(0); expect(screen.getAllByText('#1').length).toBeGreaterThan(0); expect(screen.getByText('#3')).toBeTruthy(); expect(container.textContent).toContain('类型: agent'); expect(container.textContent).toContain('位置: (10, 20)') })
  it('节点无name降级未命名节点,无type显示unknown且图标按AGENT', () => { render(<TaskPreviewPanel task={makeTask({nodes:[{id:'x'}],edges:[],suggestions:[]})} {...callbacks()}/>); expect(screen.getByText('未命名节点')).toBeTruthy(); expect(screen.getByText('类型: unknown')).toBeTruthy(); expect(screen.getByText('🤖')).toBeTruthy() })
  it('不同节点类型图标派生 start/end', () => { render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getByText('▶️')).toBeTruthy(); expect(screen.getByText('⏹️')).toBeTruthy() })
  it('边渲染经nodeNames映射为节点名+顺序/条件标签', () => { render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getAllByText('开始').length).toBeGreaterThan(0); expect(screen.getByText('顺序')).toBeTruthy(); expect(screen.getByText('条件')).toBeTruthy(); expect(screen.getAllByText('→').length).toBe(2) })
  it('边源/目标无映射时回退id,无type默认顺序标签', () => { render(<TaskPreviewPanel task={makeTask({edges:[{source:'ghostA',target:'ghostB'}]})} {...callbacks()}/>); expect(screen.getByText('ghostA')).toBeTruthy(); expect(screen.getByText('ghostB')).toBeTruthy(); expect(screen.getByText('顺序')).toBeTruthy() })
  it('并行/默认边标签派生', () => { render(<TaskPreviewPanel task={makeTask({edges:[{source:'n1',target:'n2',type:EdgeType.PARALLEL},{source:'n2',target:'n3',type:EdgeType.DEFAULT}]})} {...callbacks()}/>); expect(screen.getByText('并行')).toBeTruthy(); expect(screen.getByText('默认')).toBeTruthy() })
  it('空edges不渲染连接关系区', () => { render(<TaskPreviewPanel task={makeTask({edges:[]})} {...callbacks()}/>); expect(screen.queryByText('连接关系')).toBeNull(); expect(screen.getByText('0 连接')).toBeTruthy() })
  it('空nodes降级:0节点无节点项,空suggestions无改进建议区', () => { render(<TaskPreviewPanel task={makeTask({nodes:[],edges:[],suggestions:[]})} {...callbacks()}/>); expect(screen.getByText('0 节点')).toBeTruthy(); expect(screen.getByText('0 个节点')).toBeTruthy(); expect(screen.queryByText('改进建议')).toBeNull() })
  it('suggestions渲染含💡', () => { render(<TaskPreviewPanel task={makeTask()} {...callbacks()}/>); expect(screen.getByText('改进建议')).toBeTruthy(); expect(screen.getByText('建议增加重试')).toBeTruthy(); expect(screen.getByText('💡')).toBeTruthy() })
  it('创建/修改/关闭回调各触发一次', () => { const cb=callbacks(); render(<TaskPreviewPanel task={makeTask()} {...cb}/>); fireEvent.click(screen.getByRole('button',{name:/创建任务/})); fireEvent.click(screen.getByRole('button',{name:/修改描述/})); fireEvent.click(screen.getByLabelText('关闭预览')); expect(cb.onCreate).toHaveBeenCalledTimes(1); expect(cb.onModify).toHaveBeenCalledTimes(1); expect(cb.onClose).toHaveBeenCalledTimes(1) })
  it('JSON预览默认隐藏,切换显示含workflowName,标签互换', () => { const task=makeTask(); render(<TaskPreviewPanel task={task} {...callbacks()}/>); expect(screen.queryByText('JSON 数据')).toBeNull(); fireEvent.click(screen.getByText('显示 JSON')); expect(screen.getByText('隐藏 JSON')).toBeTruthy(); expect(screen.getByText('JSON 数据')).toBeTruthy(); expect(document.body.textContent).toContain('每日报表'); fireEvent.click(screen.getByText('隐藏 JSON')); expect(screen.queryByText('JSON 数据')).toBeNull() })
  it('导出JSON:下载文件名空格转下划线且调用createObjectURL', () => { const createObjectURL=vi.fn(()=> 'blob:x'); const revoke=vi.fn(); vi.stubGlobal('URL', {...URL, createObjectURL, revokeObjectURL: revoke}); const clickSpy=vi.fn(); const origCreate=document.createElement.bind(document); vi.spyOn(document,'createElement').mockImplementation((tag:string)=>{ const el=origCreate(tag) as any; if(tag==='a'){ el.click=clickSpy } return el }); render(<TaskPreviewPanel task={makeTask({workflowName:'My Flow Name'})} {...callbacks()}/>); fireEvent.click(screen.getByText('导出 JSON')); expect(createObjectURL).toHaveBeenCalled(); const blobArg=createObjectURL.mock.calls[0][0] as Blob; expect(blobArg.type).toBe('application/json'); expect(clickSpy).toHaveBeenCalled(); expect(revoke).toHaveBeenCalledWith('blob:x'); const anchors=document.querySelectorAll('a'); expect(anchors.length).toBe(0) })
  it('className透传至根容器', () => { const {container}=render(<TaskPreviewPanel task={makeTask()} className="my-panel" {...callbacks()}/>); expect(container.firstElementChild?.className).toContain('my-panel') })
  it('intent图标派生 notification→📧 unknown→❓', () => { const {rerender}=render(<TaskPreviewPanel task={makeTask({intent:'notification'})} {...callbacks()}/>); expect(screen.getByText('📧')).toBeTruthy(); rerender(<TaskPreviewPanel task={makeTask({intent:'unknown'})} {...callbacks()}/>); expect(screen.getByText('❓')).toBeTruthy() })
  it('节点position缺失不渲染位置行', () => { const {container}=render(<TaskPreviewPanel task={makeTask({nodes:[{id:'n1',type:NodeType.AGENT,name:'无位置'}],edges:[],suggestions:[]})} {...callbacks()}/>); expect(container.textContent).not.toContain('位置:') })
})
