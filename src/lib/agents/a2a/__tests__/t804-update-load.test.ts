import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { InMemoryAgentRegistry, getAgentRegistry } from '@/lib/agents/a2a/agent-registry'
import { POST } from '@/app/api/a2a/registry/[id]/heartbeat/route'
// bypass auth: withA2AAuth wraps POSTHandler; without creds it may 401. Test registry directly + also via route if possible.
describe('updateLoad (A2A heartbeat race fix)', () => {
  let reg: InMemoryAgentRegistry
  beforeEach(() => { reg = new InMemoryAgentRegistry() })
  it('updates load in place without resetting identity', () => {
    reg.register({ id:'a1', name:'Agent1', url:'http://x', capabilities:['cap'], skills:['sk'], status:'online', lastHeartbeat:'2026-01-01T00:00:00.000Z', load:0.1, metadata:{keep:'me'} } as any)
    expect(reg.updateLoad('a1', 0.9)).toBe(true)
    const a:any = reg.get('a1')
    expect(a.load).toBe(0.9)
    expect(a.name).toBe('Agent1')
    expect(a.metadata).toEqual({keep:'me'})
    expect(a.capabilities).toEqual(['cap'])
  })
  it('returns false for unknown agent', () => { expect(reg.updateLoad('nope', 0.5)).toBe(false) })
  it('index lookups still work after load update', () => {
    reg.register({ id:'a2', name:'A2', url:'http://x', capabilities:['vision'], skills:['ocr'], status:'online', lastHeartbeat:new Date().toISOString(), load:0 } as any)
    reg.updateLoad('a2', 0.3)
    expect(reg.getByCapability('vision').map(x=>x.id)).toEqual(['a2'])
    expect(reg.getBySkill('ocr').map(x=>x.id)).toEqual(['a2'])
  })
  it('singleton path: updateLoad via getAgentRegistry', () => {
    const r = getAgentRegistry() as any
    r.register({ id:'sing-1', name:'S', url:'http://x', capabilities:[], skills:[], status:'online', lastHeartbeat:new Date().toISOString(), load:0.2 } )
    expect(r.updateLoad('sing-1', 0.77)).toBe(true)
    expect(r.get('sing-1').load).toBe(0.77)
    r.unregister('sing-1')
  })
})
