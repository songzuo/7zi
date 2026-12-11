/**
 * T762 RoomCreateModal tests
 * Real rendering/input/click: closed state, fields, name required/disabled
 * submit, type/visibility selection, advanced options (documentId default
 * backfill, maxParticipants slider, checkboxes, autoCleanup hidden for
 * project), submit payload + onClose, cancel/overlay/X close, isLoading
 * disabling, reset on reopen. next-intl mocked in setup: t(key)=key.
 * NOTE two-tree diff: workspace tree adds Esc-close & queueMicrotask reset;
 * assertions here avoid that divergent behaviour so both trees pass.
 */
import React from 'react'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'

vi.mock('lucide-react', async () => {
  const actual:any = await vi.importActual('lucide-react').catch(()=>({}))
  const Stub = (p:any) => React.createElement('span', {className:p?.className, 'data-icon':'stub'})
  const out:any = {...actual}
  for (const n of ['X','Plus','Users','Eye','EyeOff','Globe','Lock','Mail']) if (!out[n]) out[n]=Stub
  return out
})
import { RoomCreateModal } from '../RoomCreateModal'
const setup = (props:any={}) => {
  const onSubmit = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  const utils = render(<RoomCreateModal isOpen onSubmit={onSubmit} onClose={onClose} {...props} />)
  return { onSubmit, onClose, ...utils }
}
const nameInput = (c:any) => c.container.querySelector('#room-name') as HTMLInputElement
const typeBtn = (label:string) => screen.getByText(label).closest('button') as HTMLButtonElement
const visBtn = (label:string) => screen.getByText(label).closest('button') as HTMLButtonElement

describe('RoomCreateModal visibility & fields', () => {
  it('isOpen=false renders nothing', () => {
    const onSubmit=vi.fn(), onClose=vi.fn()
    const {container} = render(<RoomCreateModal isOpen={false} onSubmit={onSubmit} onClose={onClose} />)
    expect(container.firstElementChild).toBeNull()
  })
  it('renders dialog with title/subtitle keys, name input placeholder and 0/100 counter', () => {
    const {container} = setup()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByText('room.create:title')).toBeInTheDocument()
    expect(screen.getByText('room.create:subtitle')).toBeInTheDocument()
    expect(nameInput({container}).placeholder).toMatch(/roomNamePlaceholder$/)
    expect(screen.getByText('0/100')).toBeInTheDocument()
    expect(screen.getByText('聊天室')).toBeInTheDocument()
    expect(screen.getByText('公开')).toBeInTheDocument()
  })
  it('typing name updates counter length', () => {
    const {container} = setup()
    fireEvent.change(nameInput({container}), {target:{value:'abc'}})
    expect(screen.getByText('3/100')).toBeInTheDocument()
  })
  it('all six room types rendered', () => {
    setup()
    for (const l of ['聊天室','任务协作','项目协作','文档协作','语音会议','视频会议']) expect(screen.getByText(l)).toBeInTheDocument()
  })
  it('all three visibility options rendered', () => {
    setup()
    for (const l of ['公开','私有','仅邀请']) expect(screen.getByText(l)).toBeInTheDocument()
  })
})
describe('RoomCreateModal submit payload & validation', () => {
  it('empty/whitespace name disables create button and submit not called', async () => {
    const {container, onSubmit} = setup()
    const createBtn = screen.getByRole('button', {name:/create$/}) as HTMLButtonElement
    expect(createBtn.disabled).toBe(true)
    fireEvent.change(nameInput({container}), {target:{value:'   '}})
    expect(createBtn.disabled).toBe(true)
    fireEvent.click(createBtn)
    expect(onSubmit).not.toHaveBeenCalled()
  })
  it('valid submit sends trimmed name + defaults payload and closes', async () => {
    const {container, onSubmit, onClose} = setup()
    fireEvent.change(nameInput({container}), {target:{value:'  我的房间  '}})
    fireEvent.click(screen.getByRole('button', {name:/create$/}))
    await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0]).toEqual({
      name:'我的房间', type:'chat', documentId:undefined, visibility:'public',
      maxParticipants:100, allowGuests:true, messageHistoryEnabled:true, autoCleanupMinutes:30,
    })
    await waitFor(()=>expect(onClose).toHaveBeenCalled())
  })
  it('selected type & visibility reflected in payload', async () => {
    const {container, onSubmit} = setup()
    fireEvent.change(nameInput({container}), {target:{value:'R1'}})
    fireEvent.click(typeBtn('视频会议')); fireEvent.click(visBtn('私有'))
    fireEvent.click(screen.getByRole('button', {name:/create$/}))
    await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0].type).toBe('video')
    expect(onSubmit.mock.calls[0][0].visibility).toBe('private')
  })
  it('onSubmit rejection prevents onClose (await throws)', async () => {
    const onSubmit = vi.fn().mockRejectedValue(new Error('boom'))
    const onClose = vi.fn()
    const {container} = render(<RoomCreateModal isOpen onSubmit={onSubmit} onClose={onClose} />)
    fireEvent.change(nameInput({container}), {target:{value:'X'}})
    const errors:any[]=[]
    const trap=(e:any)=>{errors.push(e.reason ?? e)}
    process.on('unhandledRejection', trap)
    try {
      fireEvent.click(screen.getByRole('button', {name:/create$/}))
      await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
      await new Promise(r=>setTimeout(r,80))
    } finally { process.off('unhandledRejection', trap) }
    expect(onClose).not.toHaveBeenCalled()
  })
})
describe('RoomCreateModal advanced options & defaults', () => {
  it('advanced hidden by default; toggle button shows documentId/maxParticipants/checkboxes/autoCleanup', () => {
    const {container} = setup()
    expect(container.querySelector('#document-id')).toBeNull()
    fireEvent.click(screen.getByText(/showAdvanced$/))
    expect(container.querySelector('#document-id')).not.toBeNull()
    expect(container.querySelector('#max-participants')).not.toBeNull()
    expect(screen.getByText(/allowGuests$/)).toBeInTheDocument()
    expect(screen.getByText(/messageHistory$/)).toBeInTheDocument()
    expect(screen.getByText(/autoCleanup$/)).toBeInTheDocument()
  })
  it('showAdvanced prop opens advanced initially', () => {
    const {container} = setup({showAdvanced:true})
    expect(container.querySelector('#document-id')).not.toBeNull()
    expect(screen.getByText(/hideAdvanced$/)).toBeInTheDocument()
  })
  it('defaultDocumentId backfilled into documentId input and submitted', async () => {
    const {container, onSubmit} = setup({showAdvanced:true, defaultDocumentId:'doc-42'})
    expect((container.querySelector('#document-id') as HTMLInputElement).value).toBe('doc-42')
    fireEvent.change(nameInput({container}), {target:{value:'R'}})
    fireEvent.click(screen.getByRole('button', {name:/create$/}))
    await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0].documentId).toBe('doc-42')
  })
  it('maxParticipants slider change reflected in payload', async () => {
    const {container, onSubmit} = setup({showAdvanced:true})
    fireEvent.change(container.querySelector('#max-participants')!, {target:{value:'250'}})
    expect(screen.getByText('250')).toBeInTheDocument()
    fireEvent.change(nameInput({container}), {target:{value:'R'}})
    fireEvent.click(screen.getByRole('button', {name:/create$/}))
    await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
    expect(onSubmit.mock.calls[0][0].maxParticipants).toBe(250)
  })
  it('unchecking allowGuests/messageHistory reflected in payload; autoCleanup select change reflected', async () => {
    const {container, onSubmit} = setup({showAdvanced:true})
    const boxes = container.querySelectorAll('input[type="checkbox"]')
    fireEvent.click(boxes[0]); fireEvent.click(boxes[1])
    fireEvent.change(container.querySelector('#auto-cleanup')!, {target:{value:'60'}})
    fireEvent.change(nameInput({container}), {target:{value:'R'}})
    fireEvent.click(screen.getByRole('button', {name:/create$/}))
    await waitFor(()=>expect(onSubmit).toHaveBeenCalled())
    const p = onSubmit.mock.calls[0][0]
    expect(p.allowGuests).toBe(false); expect(p.messageHistoryEnabled).toBe(false); expect(p.autoCleanupMinutes).toBe(60)
  })
  it('autoCleanup field hidden when type=project selected', () => {
    const {container} = setup({showAdvanced:true})
    expect(container.querySelector('#auto-cleanup')).not.toBeNull()
    fireEvent.click(typeBtn('项目协作'))
    expect(container.querySelector('#auto-cleanup')).toBeNull()
  })
})
describe('RoomCreateModal close & loading states', () => {
  it('cancel button calls onClose without submit', () => {
    const {onClose, onSubmit} = setup()
    fireEvent.click(screen.getByRole('button', {name:/cancel$/}))
    expect(onClose).toHaveBeenCalledTimes(1); expect(onSubmit).not.toHaveBeenCalled()
  })
  it('X close button (aria-label 关闭) calls onClose', () => {
    const {onClose} = setup()
    fireEvent.click(screen.getByLabelText('关闭'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
  it('isLoading disables name input, type buttons, cancel and create', () => {
    const {container} = setup({isLoading:true})
    expect(nameInput({container}).disabled).toBe(true)
    expect(typeBtn('聊天室').disabled).toBe(true)
    expect((screen.getByRole('button', {name:/cancel$/}) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', {name:/create$/}) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByLabelText('关闭') as HTMLButtonElement).disabled).toBe(true)
  })
  it('reopen (isOpen toggle) resets previously typed name', async () => {
    const onSubmit=vi.fn().mockResolvedValue(undefined), onClose=vi.fn()
    const {container, rerender} = render(<RoomCreateModal isOpen onSubmit={onSubmit} onClose={onClose} />)
    fireEvent.change(nameInput({container}), {target:{value:'temp'}})
    expect(screen.getByText('4/100')).toBeInTheDocument()
    rerender(<RoomCreateModal isOpen={false} onSubmit={onSubmit} onClose={onClose} />)
    rerender(<RoomCreateModal isOpen onSubmit={onSubmit} onClose={onClose} />)
    await waitFor(()=>expect(screen.getByText('0/100')).toBeInTheDocument())
  })
})
