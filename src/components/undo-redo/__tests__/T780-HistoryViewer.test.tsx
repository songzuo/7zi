/**
 * @fileoverview T780 — HistoryViewer 专属覆盖
 * 边界: @/lib/undo-redo useUndoRedo mock; 断言渲染/指针/回调payload/格式化/空态/展开/过滤/自定义渲染。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'

const { mockStore } = vi.hoisted(() => ({ mockStore: { state: {
  undo: vi.fn(), redo: vi.fn(), canUndo: false, canRedo: false,
  history: [] as Array<Record<string, unknown>>, currentIndex: -1,
}}}))
vi.mock('@/lib/undo-redo', () => ({ useUndoRedo: () => mockStore.state }))
import { HistoryViewer } from '@/components/undo-redo/HistoryViewer'

function entry(o: Record<string, unknown> = {}) {
  return { id: 'e1', type: 'update', description: '更新标题', timestamp: new Date('2026-12-10T08:30:15Z'), ...o }
}
function set(p: Partial<typeof mockStore.state>) { Object.assign(mockStore.state, p) }
beforeEach(() => { mockStore.state.undo = vi.fn(); mockStore.state.redo = vi.fn(); mockStore.state.canUndo=false; mockStore.state.canRedo=false; mockStore.state.history=[]; mockStore.state.currentIndex=-1 })

describe('T780 HistoryViewer', () => {
  it('空历史空态且无页脚统计', () => { const {container}=render(<HistoryViewer/>); expect(screen.getByText('暂无操作历史')).toBeTruthy(); expect(container.textContent).not.toContain('共'); expect(screen.getByText('操作历史')).toBeTruthy() })
  it('渲染条目描述与类型徽章', () => { set({history:[entry({description:'改价格',type:'create'})],currentIndex:0}); render(<HistoryViewer/>); expect(screen.getByText('改价格')).toBeTruthy(); expect(screen.getAllByText('create').length).toBeGreaterThan(0) })
  it('无描述降级为未命名操作,无类型降级default', () => { set({history:[entry({description:'',type:undefined})],currentIndex:0}); render(<HistoryViewer/>); expect(screen.getByText('未命名操作')).toBeTruthy(); expect(screen.getAllByText('default').length).toBeGreaterThan(0) })
  it('showBadges=false 不渲染类型徽章但仍显示描述', () => { set({history:[entry({type:'delete',description:'删节点'})],currentIndex:0}); render(<HistoryViewer showBadges={false}/>); expect(screen.queryByText('delete')).toBeNull(); expect(screen.getByText('删节点')).toBeTruthy() })
  it('页脚统计共N条与指针 currentIndex+1/N', () => { set({history:[entry({id:'a'}),entry({id:'b',description:'第二'}),entry({id:'c',description:'第三'})],currentIndex:1}); render(<HistoryViewer/>); expect(screen.getByText('共 3 条记录')).toBeTruthy(); expect(screen.getByText('已撤销: 2 / 3')).toBeTruthy() })
  it('指针-1时页脚显示 0/N', () => { set({history:[entry()],currentIndex:-1}); render(<HistoryViewer/>); expect(screen.getByText('已撤销: 0 / 1')).toBeTruthy() })
  it('canUndo/canRedo禁用态与点击payload调用store', () => { set({history:[entry()],currentIndex:0,canUndo:false,canRedo:true}); render(<HistoryViewer/>); const undoBtn=screen.getByText('撤销').closest('button')!; const redoBtn=screen.getByText('重做').closest('button')!; expect((undoBtn as HTMLButtonElement).disabled).toBe(true); expect((redoBtn as HTMLButtonElement).disabled).toBe(false); fireEvent.click(redoBtn); expect(mockStore.state.redo).toHaveBeenCalledTimes(1); fireEvent.click(undoBtn); expect(mockStore.state.undo).not.toHaveBeenCalled() })
  it('条目点击回调payload为(entry,filteredIndex)', () => { const onEntryClick=vi.fn(); const e2=entry({id:'e2',description:'第二步'}); set({history:[entry(),e2],currentIndex:0}); render(<HistoryViewer onEntryClick={onEntryClick}/>); fireEvent.click(screen.getByText('第二步')); expect(onEntryClick).toHaveBeenCalledTimes(1); expect(onEntryClick.mock.calls[0][0]).toBe(e2); expect(onEntryClick.mock.calls[0][1]).toBe(1) })
  it('无onEntryClick时点击不抛错', () => { set({history:[entry()],currentIndex:0}); render(<HistoryViewer/>); expect(()=>fireEvent.click(screen.getByText('更新标题'))).not.toThrow() })
  it('时间格式化HH:mm:ss(zh-CN两位)', () => { set({history:[entry({timestamp:new Date(2026,0,2,3,4,5)})],currentIndex:0}); const {container}=render(<HistoryViewer/>); expect(container.textContent).toMatch(/03:04:05/) })
  it('字符串时间戳亦格式化且showTimestamp=false隐藏', () => { set({history:[entry({timestamp:'2026-01-02T03:04:05'})],currentIndex:0}); const {container}=render(<HistoryViewer showTimestamp={false}/>); expect(container.textContent).not.toMatch(/\d{2}:\d{2}:\d{2}/) })
  it('showUser=true显示userId,false隐藏', () => { set({history:[entry({userId:'alice'})],currentIndex:0}); const a=render(<HistoryViewer/>); expect(a.container.textContent).toContain('alice'); a.unmount(); render(<HistoryViewer showUser={false}/>); expect(screen.queryByText('alice')).toBeNull() })
  it('group条目显示N操作计数,非group/无entries不显示', () => { set({history:[entry({type:'group',description:'批量',data:{entries:[1,2,3]}}),entry({id:'x',description:'单条',type:'update',data:{entries:[1]}})],currentIndex:1}); render(<HistoryViewer/>); expect(screen.getByText('3 操作')).toBeTruthy(); expect(screen.queryByText('1 操作')).toBeNull() })
  it('filter过滤条目且统计按过滤后长度,回调索引为过滤后索引', () => { const onEntryClick=vi.fn(); const keep=entry({id:'k',type:'update',description:'保留'}); set({history:[entry({id:'d',type:'delete',description:'丢弃'}),keep],currentIndex:0}); render(<HistoryViewer filter={e=>e.type==='update'} onEntryClick={onEntryClick}/>); expect(screen.queryByText('丢弃')).toBeNull(); expect(screen.getByText('保留')).toBeTruthy(); expect(screen.getByText('共 1 条记录')).toBeTruthy(); fireEvent.click(screen.getByText('保留')); expect(onEntryClick.mock.calls[0][1]).toBe(0) })
  it('filter全false显示空态', () => { set({history:[entry()],currentIndex:0}); render(<HistoryViewer filter={()=>false}/>); expect(screen.getByText('暂无操作历史')).toBeTruthy() })
  it('compact隐藏元信息与展开区', () => { set({history:[entry({userId:'bob'})],currentIndex:0}); const {container}=render(<HistoryViewer compact/>); expect(container.textContent).not.toContain('bob'); expect(container.textContent).not.toMatch(/\d{2}:\d{2}:\d{2}/); expect(screen.getByText('更新标题')).toBeTruthy() })
  it('renderEntry自定义渲染收到(entry,index,isCurrent)', () => { const renderEntry=vi.fn((e:any,i:number,cur:boolean)=>(<div>{`自定义-${i}-${cur?'当前':'非当前'}-${e.description}`}</div>)); set({history:[entry({description:'甲'}),entry({id:'2',description:'乙'})],currentIndex:1}); render(<HistoryViewer renderEntry={renderEntry}/>); expect(screen.getByText('自定义-0-非当前-甲')).toBeTruthy(); expect(screen.getByText('自定义-1-当前-乙')).toBeTruthy(); expect(renderEntry).toHaveBeenCalledTimes(2) })
  it('展开切换显示data JSON且阻止条目点击冒泡', () => { const onEntryClick=vi.fn(); set({history:[entry({data:{foo:'bar'}})],currentIndex:0}); const {container}=render(<HistoryViewer onEntryClick={onEntryClick}/>); expect(container.textContent).not.toContain('bar'); const btns=container.querySelectorAll('button'); const expandBtn=btns[btns.length-1]; fireEvent.click(expandBtn); expect(container.textContent).toContain('bar'); expect(onEntryClick).not.toHaveBeenCalled(); fireEvent.click(expandBtn); expect(container.textContent).not.toContain('bar') })
  it('maxHeight与className透传', () => { set({history:[entry()],currentIndex:0}); const {container}=render(<HistoryViewer maxHeight="250px" className="viewer-box"/>); expect(container.querySelector('.viewer-box')).toBeTruthy(); const scroller=container.querySelector('[style*="250px"]'); expect(scroller).toBeTruthy(); expect((scroller as HTMLElement).style.maxHeight).toBe('250px') })
})
