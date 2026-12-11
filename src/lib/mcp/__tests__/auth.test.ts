import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  MCPAuthManager,
  ConsoleAuditLogger,
  FileAuditLogger,
  MCPAuthError,
  mcpAuthManager,
  withAuth,
  createAccessRequest,
  type AuditLogEntry,
  type AuditLogger,
  type AuditQuery,
} from '../auth'
import { mkdtemp, rm, readFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

class MemoryAuditLogger implements AuditLogger {
  entries: AuditLogEntry[] = []
  async log(entry: AuditLogEntry): Promise<void> {
    this.entries.push(entry)
  }
  async query(filter: AuditQuery): Promise<AuditLogEntry[]> {
    return this.entries.filter(e => (filter.sessionId ? e.sessionId === filter.sessionId : true))
  }
}

describe('MCPAuthManager roles', () => {
  let mgr: MCPAuthManager

  beforeEach(() => {
    mgr = new MCPAuthManager(new MemoryAuditLogger())
  })

  it('creates with four builtin roles', () => {
    expect(mgr.getRoles()).toHaveLength(4)
  })

  it('guest role has read-only tools permission', () => {
    const guest = mgr.getRole('guest')!
    expect(guest.builtin).toBe(true)
    expect(guest.permissions.some(p => p.scope === 'tools' && p.level === 'read')).toBe(true)
  })

  it('admin role has wildcard admin permission', () => {
    const admin = mgr.getRole('admin')!
    expect(admin.permissions[0].scope).toBe('*')
    expect(admin.permissions[0].level).toBe('admin')
  })

  it('addRole registers a custom role', () => {
    mgr.addRole({ id: 'r1', name: 'R1', permissions: [], priority: 5 })
    expect(mgr.getRole('r1')?.name).toBe('R1')
  })

  it('removeRole removes a non-builtin role', () => {
    mgr.addRole({ id: 'r1', name: 'R1', permissions: [], priority: 5 })
    expect(mgr.removeRole('r1')).toBe(true)
    expect(mgr.getRole('r1')).toBeUndefined()
  })

  it('removeRole throws for builtin role', () => {
    expect(() => mgr.removeRole('admin')).toThrow(MCPAuthError)
  })

  it('removeRole returns false for unknown role', () => {
    expect(mgr.removeRole('ghost')).toBe(false)
  })

  it('setDefaultRole accepts existing role', () => {
    mgr.setDefaultRole('user')
    const sid = mgr.createSession()
    expect(mgr.getSession(sid)?.roles).toEqual(['user'])
  })

  it('setDefaultRole throws for unknown role', () => {
    expect(() => mgr.setDefaultRole('nope')).toThrow(/not found/)
  })
})

describe('MCPAuthManager sessions', () => {
  let mgr: MCPAuthManager

  beforeEach(() => {
    mgr = new MCPAuthManager(new MemoryAuditLogger())
  })

  it('createSession returns a session id', () => {
    const sid = mgr.createSession('u1')
    expect(typeof sid).toBe('string')
    expect(sid.length).toBeGreaterThan(0)
  })

  it('createSession stores userId and default role', () => {
    const sid = mgr.createSession('u1')
    const s = mgr.getSession(sid)!
    expect(s.userId).toBe('u1')
    expect(s.roles).toEqual(['guest'])
    expect(s.metadata).toEqual({})
  })

  it('createSession honors explicit roles', () => {
    const sid = mgr.createSession('u2', ['user'])
    expect(mgr.getSession(sid)?.roles).toEqual(['user'])
  })

  it('getSession returns undefined for unknown id', () => {
    expect(mgr.getSession('nope')).toBeUndefined()
  })

  it('updateSessionRoles replaces roles', () => {
    const sid = mgr.createSession('u1')
    mgr.updateSessionRoles(sid, ['admin'])
    expect(mgr.getSession(sid)?.roles).toEqual(['admin'])
  })

  it('updateSessionRoles throws for unknown session', () => {
    expect(() => mgr.updateSessionRoles('nope', [])).toThrow(/Session not found/)
  })

  it('deleteSession removes session', () => {
    const sid = mgr.createSession()
    expect(mgr.deleteSession(sid)).toBe(true)
    expect(mgr.getSession(sid)).toBeUndefined()
  })

  it('getSessions lists active sessions', () => {
    mgr.createSession('a')
    mgr.createSession('b')
    expect(mgr.getSessions()).toHaveLength(2)
  })

  it('cleanupExpiredSessions removes expired sessions only', () => {
    const expired = mgr.createSession('old')
    const alive = mgr.createSession('new')
    mgr.getSession(expired)!.expiresAt = new Date(Date.now() - 1000)
    mgr.getSession(alive)!.expiresAt = new Date(Date.now() + 60000)
    expect(mgr.cleanupExpiredSessions()).toBe(1)
    expect(mgr.getSessions()).toHaveLength(1)
  })

  it('getStats reports counts', () => {
    mgr.createSession()
    const stats = mgr.getStats()
    expect(stats.roles).toBe(4)
    expect(stats.sessions).toBe(1)
    expect(stats.permissions).toBeGreaterThan(0)
  })
})

describe('MCPAuthManager checkAccess', () => {
  let mgr: MCPAuthManager
  let logger: MemoryAuditLogger

  beforeEach(() => {
    logger = new MemoryAuditLogger()
    mgr = new MCPAuthManager(logger)
  })

  it('denies access for unknown session', async () => {
    const d = await mgr.checkAccess({
      sessionId: 'ghost',
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
    })
    expect(d.granted).toBe(false)
    expect(d.reason).toBe('Session not found')
  })

  it('denies access for expired session', async () => {
    const sid = mgr.createSession('u')
    mgr.getSession(sid)!.expiresAt = new Date(Date.now() - 1)
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
    })
    expect(d.granted).toBe(false)
    expect(d.reason).toBe('Session expired')
  })

  it('guest can read tools', async () => {
    const sid = mgr.createSession()
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'read_file',
      level: 'read',
      action: 'read',
    })
    expect(d.granted).toBe(true)
    expect(d.matchedPermissions.length).toBeGreaterThan(0)
  })

  it('guest cannot execute tools', async () => {
    const sid = mgr.createSession()
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'read_file',
      level: 'execute',
      action: 'execute',
    })
    expect(d.granted).toBe(false)
    expect(d.reason).toBe('Insufficient permissions')
  })

  it('admin role grants everything', async () => {
    const sid = mgr.createSession('u', ['admin'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'admin',
      resource: 'whatever',
      level: 'admin',
      action: 'admin',
    })
    expect(d.granted).toBe(true)
  })

  it('developer role can write resources', async () => {
    const sid = mgr.createSession('u', ['developer'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'resources',
      resource: 'r1',
      level: 'write',
      action: 'write',
    })
    expect(d.granted).toBe(true)
  })

  it('user role can execute tools', async () => {
    const sid = mgr.createSession('u', ['user'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'read_file',
      level: 'execute',
      action: 'execute',
    })
    expect(d.granted).toBe(true)
  })

  it('scope mismatch denies access', async () => {
    const sid = mgr.createSession('u', ['user'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'sessions',
      resource: 'r1',
      level: 'read',
      action: 'read',
    })
    expect(d.granted).toBe(false)
  })

  it('glob resource pattern matches', async () => {
    mgr.addRole({
      id: 'globber',
      name: 'Globber',
      priority: 1,
      permissions: [{ id: 'g1', scope: 'tools', resource: 'file_*', level: 'execute' }],
    })
    const sid = mgr.createSession('u', ['globber'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'file_read',
      level: 'execute',
      action: 'execute',
    })
    expect(d.granted).toBe(true)
  })

  it('glob pattern does not match other resource', async () => {
    mgr.addRole({
      id: 'globber2',
      name: 'Globber2',
      priority: 1,
      permissions: [{ id: 'g2', scope: 'tools', resource: 'file_*', level: 'execute' }],
    })
    const sid = mgr.createSession('u', ['globber2'])
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'net_thing',
      level: 'execute',
      action: 'execute',
    })
    expect(d.granted).toBe(false)
  })

  it('granted decision includes rateLimit', async () => {
    const sid = mgr.createSession()
    const d = await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
    })
    expect(d.rateLimit).toBe(60)
  })

  it('rate limit decreases with repeated granted requests', async () => {
    const sid = mgr.createSession()
    const req = {
      sessionId: sid,
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
    }
    const d1 = await mgr.checkAccess(req)
    const d2 = await mgr.checkAccess(req)
    expect(d1.rateLimit).toBe(60)
    expect(d2.rateLimit).toBe(59)
  })

  it('writes an audit entry with granted flag', async () => {
    const sid = mgr.createSession('u1')
    await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
      metadata: { k: 'v' },
    })
    expect(logger.entries).toHaveLength(1)
    expect(logger.entries[0].granted).toBe(true)
    expect(logger.entries[0].userId).toBe('u1')
    expect(logger.entries[0].requestMetadata).toEqual({ k: 'v' })
  })

  it('queryAuditLogs delegates to the logger', async () => {
    const sid = mgr.createSession('u1')
    await mgr.checkAccess({
      sessionId: sid,
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
    })
    const res = await mgr.queryAuditLogs({ sessionId: sid })
    expect(res).toHaveLength(1)
  })
})

describe('ConsoleAuditLogger', () => {
  it('stores entries and returns them', async () => {
    const logger = new ConsoleAuditLogger()
    const entry: AuditLogEntry = {
      id: '1',
      timestamp: new Date(),
      sessionId: 's1',
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
      granted: true,
      reason: 'ok',
    }
    await logger.log(entry)
    const res = await logger.query({})
    expect(res).toHaveLength(1)
  })

  it('filters by granted flag', async () => {
    const logger = new ConsoleAuditLogger()
    const base = {
      id: '1',
      timestamp: new Date(),
      sessionId: 's1',
      scope: 'tools' as const,
      resource: 'x',
      level: 'read' as const,
      action: 'read',
      reason: 'ok',
    }
    await logger.log({ ...base, granted: true })
    await logger.log({ ...base, id: '2', granted: false })
    expect(await logger.query({ granted: true })).toHaveLength(1)
    expect(await logger.query({ granted: false })).toHaveLength(1)
  })

  it('filters by scope and resource', async () => {
    const logger = new ConsoleAuditLogger()
    const base = {
      id: '1',
      timestamp: new Date(),
      sessionId: 's1',
      level: 'read' as const,
      action: 'read',
      granted: true,
      reason: 'ok',
    }
    await logger.log({ ...base, scope: 'tools', resource: 'a' })
    await logger.log({ ...base, id: '2', scope: 'resources', resource: 'b' })
    expect(await logger.query({ scope: 'resources' })).toHaveLength(1)
    expect(await logger.query({ resource: 'a' })).toHaveLength(1)
  })

  it('applies offset and limit', async () => {
    const logger = new ConsoleAuditLogger()
    const base = {
      timestamp: new Date(),
      sessionId: 's1',
      scope: 'tools' as const,
      resource: 'x',
      level: 'read' as const,
      action: 'read',
      granted: true,
      reason: 'ok',
    }
    for (let i = 0; i < 5; i++) await logger.log({ ...base, id: String(i) })
    expect(await logger.query({ limit: 2 })).toHaveLength(2)
    expect(await logger.query({ offset: 3, limit: 10 })).toHaveLength(2)
  })

  it('filters by sessionId', async () => {
    const logger = new ConsoleAuditLogger()
    const base = {
      id: '1',
      timestamp: new Date(),
      scope: 'tools' as const,
      resource: 'x',
      level: 'read' as const,
      action: 'read',
      granted: true,
      reason: 'ok',
    }
    await logger.log({ ...base, sessionId: 'a' })
    await logger.log({ ...base, id: '2', sessionId: 'b' })
    expect(await logger.query({ sessionId: 'b' })).toHaveLength(1)
  })
})

describe('FileAuditLogger', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 't510-audit-'))
  })

  afterEach(async () => {
    vi.useRealTimers()
    await rm(dir, { recursive: true, force: true })
  })

  it('query returns empty array', async () => {
    const logger = new FileAuditLogger(dir)
    expect(await logger.query({})).toEqual([])
    logger.stop()
  })

  it('flushes buffered entries to a dated jsonl file', async () => {
    vi.useFakeTimers()
    const logger = new FileAuditLogger(dir, 1000)
    await logger.log({
      id: '1',
      timestamp: new Date('2024-01-02T03:04:05Z'),
      sessionId: 's1',
      scope: 'tools',
      resource: 'x',
      level: 'read',
      action: 'read',
      granted: true,
      reason: 'ok',
    })
    await vi.advanceTimersByTimeAsync(1500)
    logger.stop()
    vi.useRealTimers()
    const files = (await import('fs/promises')).readdir(dir)
    const names = await files
    expect(names.some(n => n.endsWith('.jsonl'))).toBe(true)
  })
})

describe('helpers', () => {
  it('createAccessRequest builds request with default level', () => {
    const r = createAccessRequest('s1', 'tools', 'read_file', 'execute')
    expect(r).toEqual({
      sessionId: 's1',
      scope: 'tools',
      resource: 'read_file',
      action: 'execute',
      level: 'execute',
    })
  })

  it('createAccessRequest honors explicit level', () => {
    expect(createAccessRequest('s1', 'tools', 'r', 'read', 'read').level).toBe('read')
  })

  it('withAuth throws ACCESS_DENIED when not permitted', async () => {
    const req = createAccessRequest('nonexistent-session', 'tools', 'x', 'execute')
    await expect(withAuth(req, async () => 'value')).rejects.toThrow(MCPAuthError)
  })

  it('MCPAuthError carries code and name', () => {
    const e = new MCPAuthError('msg', 'CODE')
    expect(e.code).toBe('CODE')
    expect(e.name).toBe('MCPAuthError')
  })

  it('global mcpAuthManager is an MCPAuthManager instance', () => {
    expect(mcpAuthManager).toBeInstanceOf(MCPAuthManager)
  })
})
