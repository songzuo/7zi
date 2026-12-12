/**
 * T939 QuickActions frontend placeholder/disabled-action regression:
 * - disabled default actions (notifications/help, TODO placeholders) must not
 *   fire onClick or navigate even when a synthetic click reaches the handler path.
 * - enabled href actions navigate via router; external:true opens new tab.
 * - onClick takes precedence over href (unchanged public behavior).
 */
import React from 'react'
import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('lucide-react', async () => {
  const actual: any = await vi.importActual('lucide-react').catch(() => ({}))
  const Stub = (p: any) => React.createElement('span', { className: p?.className, 'data-icon': 'stub' })
  const out: any = { ...actual }
  for (const n of ['Plus', 'UserPlus', 'Zap', 'BookOpen', 'ChevronRight', 'Settings', 'BarChart3', 'Bell', 'HelpCircle'])
    if (!out[n]) out[n] = Stub
  return out
})
import { QuickActions, defaultActions, type QuickAction } from '../QuickActions'
import { Plus } from 'lucide-react'

const act = (o: Partial<QuickAction> = {}): QuickAction => ({
  id: 'a1', label: '自定义动作', icon: Plus, color: 'blue', ...o,
})
const byLabel = (t: string) => screen.getByText(t).closest('button') as HTMLButtonElement

beforeEach(() => { push.mockClear(); vi.restoreAllMocks() })

describe('T939 disabled placeholder actions', () => {
  it('default notifications/help are disabled placeholders with no href and no-op onClick', () => {
    for (const id of ['notifications', 'help']) {
      const a = defaultActions.find(x => x.id === id)!
      expect(a).toBeTruthy()
      expect(a.disabled).toBe(true)
      expect(a.href).toBeUndefined()
      expect(typeof a.onClick).toBe('function')
      expect(() => a.onClick!()).not.toThrow()
    }
  })
  it('disabled custom action: button disabled and click does not fire callback or navigate', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({ disabled: true, onClick, href: '/tasks' })]} />)
    const btn = byLabel('自定义动作')
    expect(btn.disabled).toBe(true)
    fireEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })
})

describe('T939 href / external navigation', () => {
  it('enabled href action navigates via router.push', () => {
    render(<QuickActions actions={[act({ href: '/tasks' })]} />)
    fireEvent.click(byLabel('自定义动作'))
    expect(push).toHaveBeenCalledWith('/tasks')
  })
  it('external href action opens new tab instead of router.push', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    render(<QuickActions actions={[act({ href: 'https://example.com/docs', external: true })]} />)
    fireEvent.click(byLabel('自定义动作'))
    expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer')
    expect(push).not.toHaveBeenCalled()
  })
  it('onClick takes precedence over href when both present and enabled', () => {
    const onClick = vi.fn()
    render(<QuickActions actions={[act({ href: '/tasks', onClick })]} />)
    fireEvent.click(byLabel('自定义动作'))
    expect(onClick).toHaveBeenCalledTimes(1)
    expect(push).not.toHaveBeenCalled()
  })
  it('orphan action without onClick/href is inert no-op', () => {
    render(<QuickActions actions={[act()]} />)
    expect(() => fireEvent.click(byLabel('自定义动作'))).not.toThrow()
    expect(push).not.toHaveBeenCalled()
  })
})
