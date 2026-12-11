/**
 * T762 QuickActions (dashboard version, distinct from chat/QuickActions) tests
 * Real rendering/clicks: default/custom actions, onClick callbacks, disabled,
 * badge, locale label/description, variant branches, loading, empty config,
 * preset arrays minimalActions/analyticsActions.
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual:any = await vi.importActual('lucide-react').catch(()=>({}))
  const Stub = (p:any) => React.createElement('span', {className:p?.className, 'data-icon':'stub'})
  const out:any = {...actual}
  for (const n of ['Plus','UserPlus','Zap','BookOpen','ChevronRight','Settings','BarChart3','Bell','HelpCircle']) if (!out[n]) out[n]=Stub
  return out
})
import { QuickActions, defaultActions, minimalActions, analyticsActions, type QuickAction } from '../QuickActions'
import { Plus, Zap } from 'lucide-react'
const act = (o: Partial<QuickAction> = {}): QuickAction => ({ id:'a1', label:'自定义动作', labelEn:'Custom', description:'描述一', descriptionEn:'Desc One', icon:Plus, color:'blue', ...o })
const byLabel = (t:string) => screen.getByText(t).closest('button') as HTMLButtonElement

describe('QuickActions rendering & callbacks', () => {
  it('renders header (zh) and default actions labels/descriptions when no prop given', () => {
    render(<QuickActions />)
    expect(screen.getByText('快捷操作')).toBeInTheDocument()
    expect(screen.getByText('创建任务')).toBeInTheDocument()
    expect(screen.getByText('创建新的待办任务')).toBeInTheDocument()
    expect(screen.getByText('通知中心')).toBeInTheDocument()
  })
  it('custom action click fires its onClick exactly once', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({onClick})]} />)
    fireEvent.click(byLabel('自定义动作'))
    expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('two actions fire respective callbacks independently', () => {
    const a = vi.fn(), b = vi.fn()
    render(<QuickActions actions={[act({id:'x', label:'甲动作', onClick:a}), act({id:'y', label:'乙动作', onClick:b})]} />)
    fireEvent.click(byLabel('乙动作'))
    expect(b).toHaveBeenCalledTimes(1); expect(a).not.toHaveBeenCalled()
  })
  it('action without onClick clicking does not throw', () => {
    render(<QuickActions actions={[act()]} />)
    expect(() => fireEvent.click(byLabel('自定义动作'))).not.toThrow()
  })
  it('disabled action renders disabled button and click does not fire callback', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({disabled:true, onClick})]} />)
    const btn = byLabel('自定义动作')
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })
  it('badge number/string rendered; absence renders no badge text', () => {
    const {rerender} = render(<QuickActions actions={[act({badge:3})]} />)
    expect(screen.getByText('3')).toBeInTheDocument()
    rerender(<QuickActions actions={[act({badge:'NEW'})]} />)
    expect(screen.getByText('NEW')).toBeInTheDocument()
    rerender(<QuickActions actions={[act()]} />)
    expect(screen.queryByText('3')).not.toBeInTheDocument()
  })
})
describe('QuickActions locale, variants, sizes, empty & loading', () => {
  it('locale=en switches header/label/description to English', () => {
    render(<QuickActions actions={[act()]} locale="en" />)
    expect(screen.getByText('Quick Actions')).toBeInTheDocument()
    expect(screen.getByText('Custom')).toBeInTheDocument()
    expect(screen.getByText('Desc One')).toBeInTheDocument()
  })
  it('locale=en falls back to zh label/description when English missing', () => {
    render(<QuickActions actions={[act({labelEn:undefined, descriptionEn:undefined})]} locale="en" />)
    expect(screen.getByText('自定义动作')).toBeInTheDocument()
    expect(screen.getByText('描述一')).toBeInTheDocument()
  })
  it('compact variant renders label without description, click still fires', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({onClick})]} variant="compact" />)
    expect(screen.getByText('自定义动作')).toBeInTheDocument()
    expect(screen.queryByText('描述一')).not.toBeInTheDocument()
    fireEvent.click(byLabel('自定义动作')); expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('icon-only variant renders button without label text but badge shown, click fires', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({onClick, badge:7})]} variant="icon-only" />)
    expect(screen.queryByText('自定义动作')).not.toBeInTheDocument()
    expect(screen.getByText('7')).toBeInTheDocument()
    fireEvent.click(screen.getByText('7').closest('button')!); expect(onClick).toHaveBeenCalledTimes(1)
  })
  it('empty actions array renders header and zero buttons', () => {
    const {container} = render(<QuickActions actions={[]} />)
    expect(screen.getByText('快捷操作')).toBeInTheDocument()
    expect(container.querySelectorAll('button').length).toBe(0)
  })
  it('loading renders skeleton placeholders equal to columns, hides labels', () => {
    const {container} = render(<QuickActions loading columns={2} />)
    expect(container.querySelectorAll('.animate-pulse').length).toBe(2)
    expect(screen.queryByText('创建任务')).not.toBeInTheDocument()
  })
  it('size lg applies p-5 padding class to button', () => {
    render(<QuickActions actions={[act()]} size="lg" />)
    expect(byLabel('自定义动作').className).toContain('p-5')
  })
  it('columns=3 applies corresponding grid class', () => {
    const {container} = render(<QuickActions actions={[act()]} columns={3} />)
    expect(container.innerHTML).toContain('sm:grid-cols-3')
  })
})
describe('QuickActions presets', () => {
  it('defaultActions has 8 entries with expected ids incl badge on notifications', () => {
    expect(defaultActions.map(a=>a.id)).toEqual(['create-task','invite-member','start-agent','learning-resources','analytics','notifications','settings','help'])
    expect(defaultActions.find(a=>a.id==='notifications')?.badge).toBe(3)
  })
  it('minimalActions = first 4 defaults; analyticsActions = last 4 defaults (same refs)', () => {
    expect(minimalActions).toHaveLength(4)
    expect(minimalActions[0]).toBe(defaultActions[0])
    expect(analyticsActions).toHaveLength(4)
    expect(analyticsActions[0]).toBe(defaultActions[4])
    expect(analyticsActions[3]).toBe(defaultActions[7])
  })
  it('rendering minimalActions shows only its 4 labels', () => {
    render(<QuickActions actions={minimalActions} />)
    expect(screen.getByText('创建任务')).toBeInTheDocument()
    expect(screen.queryByText('设置')).not.toBeInTheDocument()
  })
  it('color config applies per-color text class', () => {
    const {container} = render(<QuickActions actions={[act({color:'red', icon:Zap})]} />)
    expect(container.innerHTML).toContain('text-red-600')
  })
})
