// @vitest-environment node
/**
 * T852 — src/lib/auth/service-unified.ts
 *
 * Stubs ONLY: ./repository (recording fakes), ./password#verifyPasswordWithDummyHash,
 * ../logger (recording fake). jose SignJWT/jwtVerify run REAL; JWT_SECRET is
 * injected per test via process.env and restored after each test. No sleeps.
 */
// Real jose needs the node realm (jsdom breaks its Uint8Array checks); this
// file touches no DOM.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { SignJWT, jwtVerify } from 'jose'

const R = vi.hoisted(() => ({
  createUser: vi.fn(),
  getUserByEmail: vi.fn(),
  getUserById: vi.fn(),
  updateUser: vi.fn(),
  createUserToken: vi.fn(),
  validateUserToken: vi.fn(),
  refreshUserToken: vi.fn(),
  revokeUserToken: vi.fn(),
  revokeAllUserTokens: vi.fn(),
  updateLastLogin: vi.fn(),
  createPasswordResetToken: vi.fn(),
  validatePasswordResetToken: vi.fn(),
  deletePasswordResetToken: vi.fn(),
  verifyPassword: vi.fn(),
  getUserByRefreshToken: vi.fn(),
}))
const dummy = vi.hoisted(() => ({ verifyPasswordWithDummyHash: vi.fn((_p: string) => true) }))
const log = vi.hoisted(() => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}))

vi.mock('../repository', () => ({ ...R }))
vi.mock('../password', () => ({ verifyPasswordWithDummyHash: dummy.verifyPasswordWithDummyHash }))
vi.mock('../../logger', () => ({ logger: log.logger, default: log.logger }))
// Brief requires REAL jose; global setup substitutes a fake whose
// setExpirationTime(number) treats epoch seconds as a duration. Re-register
// the actual module in this file so SignJWT/jwtVerify run for real.
vi.mock('jose', async () => { const actual = await vi.importActual<typeof import('jose')>('jose'); return { ...actual } })

import {
  verifyJwtToken, registerUser, loginUser, logoutUser, refreshToken,
  authenticateToken, changePassword, initiatePasswordReset, resetPassword,
  hasPermission, hasAnyPermission, hasAllPermissions,
} from '../service-unified'
import { UnifiedAppError } from '../../errors/unified-error'
import { UserRole, UserStatus, type User } from '../types'

const SECRET = 't852-test-jwt-secret'
const STRONG = 'StrongPass1'
const FUTURE = () => new Date(Date.now() + 3600_000)

function makeUser(over: Partial<User> = {}): User {
  return {
    id: 'user-1', email: 'a@example.com', password: 'stored-hash', name: 'Alice',
    role: UserRole.MEMBER, roles: [], status: UserStatus.ACTIVE,
    permissions: ['read:users', 'write:posts'], customPermissions: ['custom:x'],
    metadata: {}, createdAt: new Date(), updatedAt: new Date(), ...over,
  } as User
}
function dbToken(over: Record<string, unknown> = {}) {
  return {
    id: 'tok-1', userId: 'user-1', token: 'db-jwt', refreshToken: 'refresh-1',
    expiresAt: FUTURE(), refreshExpiresAt: FUTURE(), createdAt: new Date(), ...over,
  }
}
async function craft(payload: Record<string, unknown>, secret = SECRET, expSec = 3600) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' }).setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + expSec)
    .setIssuer('7zi-api').setAudience('7zi-users')
    .sign(new TextEncoder().encode(secret))
}
async function loginOk(over: Partial<User> = {}, req: Record<string, unknown> = {}) {
  const user = makeUser(over)
  R.getUserByEmail.mockResolvedValue(user)
  R.verifyPassword.mockReturnValue(true)
  R.createUserToken.mockResolvedValue(dbToken())
  R.updateLastLogin.mockResolvedValue(undefined)
  return { user, res: await loginUser({ email: user.email, password: STRONG, ...req }) }
}

let origSecret: string | undefined, origAgent: string | undefined
beforeEach(() => {
  vi.clearAllMocks()
  dummy.verifyPasswordWithDummyHash.mockReturnValue(true)
  origSecret = process.env.JWT_SECRET; origAgent = process.env.AGENT_ENCRYPTION_SECRET
  process.env.JWT_SECRET = SECRET; delete process.env.AGENT_ENCRYPTION_SECRET
  R.getUserByEmail.mockResolvedValue(null); R.getUserById.mockResolvedValue(null)
  R.createUserToken.mockResolvedValue(dbToken()); R.updateLastLogin.mockResolvedValue(undefined)
  R.revokeUserToken.mockResolvedValue(true); R.revokeAllUserTokens.mockResolvedValue(undefined)
  R.updateUser.mockResolvedValue(makeUser()); R.createUser.mockResolvedValue(makeUser())
  R.verifyPassword.mockReturnValue(true)
})
afterEach(() => {
  if (origSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = origSecret
  if (origAgent === undefined) delete process.env.AGENT_ENCRYPTION_SECRET
  else process.env.AGENT_ENCRYPTION_SECRET = origAgent
  vi.clearAllMocks()
})

// ---------- hasPermission family (pure) ----------
describe('hasPermission / hasAny / hasAll', () => {
  it('exact match', () => expect(hasPermission(['read:users'], 'read:users')).toBe(true))
  it('no match', () => expect(hasPermission(['read:users'], 'write:users')).toBe(false))
  it('action wildcard read:*', () =>
    expect(hasPermission(['read:*'], 'read:users')).toBe(true))
  it('resource wildcard *:users', () =>
    expect(hasPermission(['*:users'], 'read:users')).toBe(true))
  it('full wildcard *:*', () => expect(hasPermission(['*:*'], 'anything:here')).toBe(true))
  it('empty permissions deny everything (even *:* requirement)', () => {
    expect(hasPermission([], 'read:users')).toBe(false)
    expect(hasPermission([], '*:*')).toBe(false)
  })
  it('requirement without colon: exact only, wildcard split yields undefined resource', () => {
    expect(hasPermission(['admin'], 'admin')).toBe(true)
    expect(hasPermission(['*:*'], 'admin')).toBe(true) // via *:*
    expect(hasPermission(['read:*'], 'admin')).toBe(false)
  })
  it('hasAny: empty required list -> false (vacuous-some lock)', () =>
    expect(hasAnyPermission(['*:*'], [])).toBe(false))
  it('hasAny: one matches via wildcard', () =>
    expect(hasAnyPermission(['read:*'], ['write:x', 'read:y'])).toBe(true))
  it('hasAny: none match', () =>
    expect(hasAnyPermission(['read:x'], ['write:x', 'delete:x'])).toBe(false))
  it('hasAll: empty required list -> true (vacuous-every lock)', () =>
    expect(hasAllPermissions([], [])).toBe(true))
  it('hasAll: all satisfied incl. wildcard', () =>
    expect(hasAllPermissions(['read:*', 'write:posts'], ['read:users', 'write:posts'])).toBe(true))
  it('hasAll: one missing -> false', () =>
    expect(hasAllPermissions(['read:users'], ['read:users', 'write:users'])).toBe(false))
})

// ---------- verifyJwtToken (real jose) ----------
describe('verifyJwtToken', () => {
  it('valid real token -> full context', async () => {
    const { res } = await loginOk()
    const ctx = await verifyJwtToken(res.token)
    expect(ctx).toMatchObject({
      userId: 'user-1', email: 'a@example.com', role: UserRole.MEMBER,
      permissions: ['read:users', 'write:posts'], customPermissions: ['custom:x'],
    })
    expect(ctx?.roles).toEqual([])
  })
  it('tampered signature -> null', async () => {
    const t = await craft({ sub: 'user-1', email: 'a@example.com', role: 'member', type: 'user' })
    const bad = t.slice(0, -2) + (t.endsWith('aa') ? 'bb' : 'aa')
    expect(await verifyJwtToken(bad)).toBeNull()
  })
  it('expired token -> null', async () => {
    const t = await craft({ sub: 'user-1', type: 'user' }, SECRET, -60)
    expect(await verifyJwtToken(t)).toBeNull()
  })
  it('wrong-secret token -> null', async () => {
    const t = await craft({ sub: 'user-1', type: 'user' }, 'other-secret')
    expect(await verifyJwtToken(t)).toBeNull()
  })
  it('payload.type !== user -> null', async () => {
    const t = await craft({ sub: 'user-1', email: 'a@example.com', role: 'admin', type: 'admin' })
    expect(await verifyJwtToken(t)).toBeNull()
  })
  it('missing type field -> null', async () => {
    const t = await craft({ sub: 'user-1', email: 'a@example.com', role: 'member' })
    expect(await verifyJwtToken(t)).toBeNull()
  })
  it('garbage / unsigned token -> null (never throws)', async () => {
    expect(await verifyJwtToken('not-a-jwt')).toBeNull()
    expect(await verifyJwtToken('a.b.c')).toBeNull()
    expect(await verifyJwtToken('')).toBeNull()
  })
  it('missing secret env -> null, does NOT throw (catch-all lock)', async () => {
    delete process.env.JWT_SECRET
    expect(await verifyJwtToken('whatever')).toBeNull()
    expect(log.logger.error).not.toHaveBeenCalled()
  })
  it('AGENT_ENCRYPTION_SECRET fallback signs+verifies when JWT_SECRET unset', async () => {
    delete process.env.JWT_SECRET; process.env.AGENT_ENCRYPTION_SECRET = SECRET
    const { res } = await loginOk()
    expect(await verifyJwtToken(res.token)).toMatchObject({ userId: 'user-1' })
  })
  it('defaults: roles/customPermissions default to [] in context', async () => {
    const { res } = await loginOk({ roles: undefined as never, customPermissions: undefined })
    const { payload } = await jwtVerify(res.token, new TextEncoder().encode(SECRET))
    expect(payload.roles).toEqual([]); expect(payload.customPermissions).toEqual([])
    expect(payload.iss).toBe('7zi-api'); expect(payload.aud).toBe('7zi-users')
    expect((payload.exp as number) - (payload.iat as number)).toBe(3600)
  })
})

// ---------- registerUser ----------
describe('registerUser', () => {
  it('success: strips password, delegates createUser verbatim (role passthrough)', async () => {
    const created = makeUser()
    R.createUser.mockResolvedValue(created)
    const out = await registerUser({ email: 'a@example.com', password: STRONG, name: 'Alice', role: UserRole.ADMIN })
    expect(out).not.toHaveProperty('password')
    expect(out).toMatchObject({ id: 'user-1', email: 'a@example.com' })
    expect(R.createUser).toHaveBeenCalledWith({
      email: 'a@example.com', password: STRONG, name: 'Alice', role: UserRole.ADMIN,
    })
  })
  it('duplicate email -> REGISTRATION_FAILED 400, createUser not called', async () => {
    R.getUserByEmail.mockResolvedValue(makeUser())
    const e = await registerUser({ email: 'a@example.com', password: STRONG, name: 'A' }).catch((x) => x)
    expect(e).toBeInstanceOf(UnifiedAppError); expect(e.statusCode).toBe(400)
    expect(e.message).toBe('Email already registered'); expect(e.details).toMatchObject({ email: 'a@example.com' })
    expect(R.createUser).not.toHaveBeenCalled()
  })
  it('duplicate check precedes strength check (existing + weak -> registration error lock)', async () => {
    R.getUserByEmail.mockResolvedValue(makeUser())
    await expect(registerUser({ email: 'a@example.com', password: 'x', name: 'A' }))
      .rejects.toMatchObject({ message: 'Email already registered' })
  })
  it.each([
    ['too short', 'Ab1'], ['no uppercase', 'lowercase1'], ['no lowercase', 'UPPERCASE1'], ['no digit', 'NoDigitPass'],
  ])('weak password (%s) -> WEAK_PASSWORD, createUser not called', async (_label, pw) => {
    const e = await registerUser({ email: 'a@example.com', password: pw, name: 'A' }).catch((x) => x)
    expect(e).toBeInstanceOf(UnifiedAppError); expect(e.statusCode).toBe(400)
    expect(e.message).toContain('at least 8 characters')
    expect(R.createUser).not.toHaveBeenCalled()
  })
})

// ---------- loginUser ----------
describe('loginUser', () => {
  it('success: real JWT, db refreshToken/expiresAt passthrough, updateLastLogin', async () => {
    const exp = FUTURE()
    const user = makeUser()
    R.getUserByEmail.mockResolvedValue(user); R.verifyPassword.mockReturnValue(true)
    R.createUserToken.mockResolvedValue({ ...dbToken(), refreshToken: 'rt-9', expiresAt: exp })
    R.updateLastLogin.mockResolvedValue(undefined)
    const res = await loginUser({ email: user.email, password: STRONG })
    expect(res.refreshToken).toBe('rt-9'); expect(res.expiresAt).toBe(exp)
    expect(res.user).not.toHaveProperty('password')
    expect(R.verifyPassword).toHaveBeenCalledWith(STRONG, 'stored-hash')
    expect(R.createUserToken).toHaveBeenCalledWith('user-1', 1)
    expect(R.updateLastLogin).toHaveBeenCalledWith('user-1')
    expect(dummy.verifyPasswordWithDummyHash).not.toHaveBeenCalled()
    const { payload } = await jwtVerify(res.token, new TextEncoder().encode(SECRET), {
      issuer: '7zi-api', audience: '7zi-users',
    })
    expect(payload.type).toBe('user'); expect(payload.sub).toBe('user-1')
  })
  it('rememberMe -> 7-day expiry (604800s) and createUserToken hours=168', async () => {
    const { res } = await loginOk({}, { rememberMe: true })
    expect(R.createUserToken).toHaveBeenCalledWith('user-1', 168)
    const { payload } = await jwtVerify(res.token, new TextEncoder().encode(SECRET))
    expect((payload.exp as number) - (payload.iat as number)).toBe(604800)
  })
  it('unknown user: dummy-hash path taken, same 401 message, no token created', async () => {
    R.getUserByEmail.mockResolvedValue(null)
    const e = await loginUser({ email: 'ghost@example.com', password: 'Whatever1' }).catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401, message: 'Invalid email or password' })
    expect(dummy.verifyPasswordWithDummyHash).toHaveBeenCalledWith('Whatever1')
    expect(R.verifyPassword).not.toHaveBeenCalled()
    expect(R.createUserToken).not.toHaveBeenCalled()
  })
  it('wrong password: identical 401 message, dummy NOT called', async () => {
    R.getUserByEmail.mockResolvedValue(makeUser()); R.verifyPassword.mockReturnValue(false)
    const e = await loginUser({ email: 'a@example.com', password: 'WrongPass1' }).catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401, message: 'Invalid email or password' })
    expect(dummy.verifyPasswordWithDummyHash).not.toHaveBeenCalled()
    expect(R.createUserToken).not.toHaveBeenCalled(); expect(R.updateLastLogin).not.toHaveBeenCalled()
  })
  it('inactive user: status checked BEFORE password verify (lock)', async () => {
    R.getUserByEmail.mockResolvedValue(makeUser({ status: UserStatus.SUSPENDED }))
    const e = await loginUser({ email: 'a@example.com', password: STRONG }).catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401, message: 'Account is not active' })
    expect(R.verifyPassword).not.toHaveBeenCalled()
    expect(dummy.verifyPasswordWithDummyHash).not.toHaveBeenCalled()
  })
  it('missing secret: internal 500 Failed to generate..., logger.error, no db token', async () => {
    delete process.env.JWT_SECRET
    R.getUserByEmail.mockResolvedValue(makeUser()); R.verifyPassword.mockReturnValue(true)
    const e = await loginUser({ email: 'a@example.com', password: STRONG }).catch((x) => x)
    expect(e).toBeInstanceOf(UnifiedAppError); expect(e.statusCode).toBe(500)
    expect(e.message).toBe('Failed to generate authentication token')
    expect(log.logger.error).toHaveBeenCalledWith('Failed to generate JWT token', expect.anything(), { category: 'auth' })
    expect(R.createUserToken).not.toHaveBeenCalled()
  })
})

// ---------- logoutUser ----------
describe('logoutUser', () => {
  it('delegates revokeUserToken(token), resolves void', async () => {
    await expect(logoutUser('tok-x')).resolves.toBeUndefined()
    expect(R.revokeUserToken).toHaveBeenCalledWith('tok-x')
  })
  it('repo throws -> internal Failed to logout + logger.error', async () => {
    R.revokeUserToken.mockRejectedValue(new Error('db down'))
    const e = await logoutUser('tok-x').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 500, message: 'Failed to logout' })
    expect(log.logger.error).toHaveBeenCalledWith('Logout failed', expect.anything(), { category: 'auth' })
  })
})

// ---------- refreshToken ----------
describe('refreshToken', () => {
  function seedRefresh(userOver: Partial<User> = {}, refreshExpiresAt = FUTURE()) {
    const user = makeUser(userOver)
    R.getUserByRefreshToken.mockResolvedValue({ user, token: { ...dbToken(), refreshExpiresAt } })
    R.refreshUserToken.mockResolvedValue({ ...dbToken(), refreshToken: 'rt-new' })
    return user
  }
  it('empty token -> unauthorized before any repo call', async () => {
    const e = await refreshToken('').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401, message: 'Refresh token is required' })
    expect(R.getUserByRefreshToken).not.toHaveBeenCalled()
  })
  it('unknown refresh token -> Invalid refresh token', async () => {
    R.getUserByRefreshToken.mockResolvedValue(null)
    await expect(refreshToken('nope')).rejects.toMatchObject({ statusCode: 401, message: 'Invalid refresh token' })
  })
  it('inactive user -> User account is inactive (message differs from login lock)', async () => {
    seedRefresh({ status: UserStatus.INACTIVE })
    await expect(refreshToken('rt')).rejects.toMatchObject({ message: 'User account is inactive' })
    expect(R.refreshUserToken).not.toHaveBeenCalled()
  })
  it('expired refreshExpiresAt -> Refresh token has expired', async () => {
    seedRefresh({}, new Date(Date.now() - 1000))
    await expect(refreshToken('rt')).rejects.toMatchObject({ message: 'Refresh token has expired' })
  })
  it('success: new real JWT (1h) + rotation via refreshUserToken(old)', async () => {
    seedRefresh()
    const out = await refreshToken('rt-old')
    expect(out.refreshToken).toBe('rt-new')
    expect(R.refreshUserToken).toHaveBeenCalledWith('rt-old')
    expect(await verifyJwtToken(out.token)).toMatchObject({ userId: 'user-1' })
    const { payload } = await jwtVerify(out.token, new TextEncoder().encode(SECRET))
    expect((payload.exp as number) - (payload.iat as number)).toBe(3600)
  })
  it('refreshUserToken -> null: internal, and logger NOT called (UnifiedAppError rethrown lock)', async () => {
    seedRefresh(); R.refreshUserToken.mockResolvedValue(null)
    const e = await refreshToken('rt').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401 + 99, message: 'Failed to refresh token' }) // 500
    expect(log.logger.error).not.toHaveBeenCalled()
  })
  it('generic repo error -> internal + logger.error Refresh token failed', async () => {
    R.getUserByRefreshToken.mockRejectedValue(new Error('db down'))
    const e = await refreshToken('rt').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 500, message: 'Failed to refresh token' })
    expect(log.logger.error).toHaveBeenCalledWith('Refresh token failed', expect.anything(), { category: 'auth' })
  })
  it('missing secret during refresh: generate error surfaces verbatim (not wrapped lock)', async () => {
    seedRefresh(); delete process.env.JWT_SECRET
    const e = await refreshToken('rt').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 500, message: 'Failed to generate authentication token' })
    expect(R.refreshUserToken).not.toHaveBeenCalled()
  })
})

// ---------- authenticateToken ----------
describe('authenticateToken', () => {
  it('empty token -> null, no repo validation', async () => {
    expect(await authenticateToken('')).toBeNull()
    expect(R.validateUserToken).not.toHaveBeenCalled()
  })
  it('invalid JWT -> null before db validation', async () => {
    expect(await authenticateToken('garbage')).toBeNull()
    expect(R.validateUserToken).not.toHaveBeenCalled()
  })
  it('valid JWT but validateUserToken null -> null', async () => {
    const { res } = await loginOk()
    R.validateUserToken.mockResolvedValue(null)
    expect(await authenticateToken(res.token)).toBeNull()
  })
  it('inactive db user -> revokeUserToken called, returns null (lock)', async () => {
    const { res, user } = await loginOk()
    R.validateUserToken.mockResolvedValue({ user: { ...user, status: UserStatus.INACTIVE }, token: dbToken() })
    expect(await authenticateToken(res.token)).toBeNull()
    expect(R.revokeUserToken).toHaveBeenCalledWith(res.token)
  })
  it('success: returns {user, context} with context from JWT claims', async () => {
    const { res, user } = await loginOk()
    R.validateUserToken.mockResolvedValue({ user, token: dbToken() })
    const out = await authenticateToken(res.token)
    expect(out?.user).toBe(user)
    expect(out?.context).toMatchObject({ userId: 'user-1', email: 'a@example.com' })
  })
  it('validateUserToken throws -> null (swallowed) + logger.error', async () => {
    const { res } = await loginOk()
    R.validateUserToken.mockRejectedValue(new Error('db down'))
    expect(await authenticateToken(res.token)).toBeNull()
    expect(log.logger.error).toHaveBeenCalledWith('Token verification failed', expect.anything(), { category: 'auth' })
  })
})

// ---------- changePassword ----------
describe('changePassword', () => {
  beforeEach(() => { R.getUserById.mockResolvedValue(makeUser()) })
  it('user not found -> NOT_FOUND 404', async () => {
    R.getUserById.mockResolvedValue(null)
    const e = await changePassword('nope', 'x', 'NewStrong1').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 404, message: 'User not found' })
    expect(R.updateUser).not.toHaveBeenCalled()
  })
  it('wrong current password -> VALIDATION 400, no update', async () => {
    R.verifyPassword.mockReturnValue(false)
    const e = await changePassword('user-1', 'bad', STRONG).catch((x) => x)
    expect(e).toMatchObject({ statusCode: 400, message: 'Current password is incorrect' })
    expect(R.updateUser).not.toHaveBeenCalled(); expect(R.revokeAllUserTokens).not.toHaveBeenCalled()
  })
  it('weak new password -> weak-password error, no update', async () => {
    const e = await changePassword('user-1', STRONG, 'weak').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 400, message: 'New password is too weak' })
    expect(R.updateUser).not.toHaveBeenCalled()
  })
  it('success: updateUser then revokeAllUserTokens (order lock)', async () => {
    await changePassword('user-1', STRONG, 'NewStrong1')
    expect(R.updateUser).toHaveBeenCalledWith('user-1', { password: 'NewStrong1' })
    expect(R.revokeAllUserTokens).toHaveBeenCalledWith('user-1')
    expect(R.updateUser.mock.invocationCallOrder[0]).toBeLessThan(R.revokeAllUserTokens.mock.invocationCallOrder[0])
  })
})

// ---------- initiatePasswordReset / resetPassword ----------
describe('initiatePasswordReset', () => {
  it('unknown email -> {} and no token created (no enumeration)', async () => {
    R.getUserByEmail.mockResolvedValue(null)
    expect(await initiatePasswordReset('ghost@example.com')).toEqual({})
    expect(R.createPasswordResetToken).not.toHaveBeenCalled()
  })
  it('known email -> {token}, createPasswordResetToken(id, 1)', async () => {
    R.getUserByEmail.mockResolvedValue(makeUser())
    R.createPasswordResetToken.mockResolvedValue('reset-tok')
    expect(await initiatePasswordReset('a@example.com')).toEqual({ token: 'reset-tok' })
    expect(R.createPasswordResetToken).toHaveBeenCalledWith('user-1', 1)
  })
  it('repo throws -> internal Failed to initiate password reset + logger', async () => {
    R.getUserByEmail.mockRejectedValue(new Error('db down'))
    const e = await initiatePasswordReset('a@example.com').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 500, message: 'Failed to initiate password reset' })
    expect(log.logger.error).toHaveBeenCalledWith('Password reset failed', expect.anything(), { category: 'auth' })
  })
})

describe('resetPassword', () => {
  it('invalid token -> unauthorized, validated BEFORE strength check (lock)', async () => {
    R.validatePasswordResetToken.mockResolvedValue(null)
    const e = await resetPassword('bad-token', 'weak').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 401, message: 'Invalid or expired reset token' })
    expect(R.updateUser).not.toHaveBeenCalled()
  })
  it('weak new password (valid token) -> weak-password error, no update/delete', async () => {
    R.validatePasswordResetToken.mockResolvedValue(makeUser())
    const e = await resetPassword('tok', 'weak').catch((x) => x)
    expect(e).toMatchObject({ statusCode: 400, message: 'New password is too weak' })
    expect(R.updateUser).not.toHaveBeenCalled(); expect(R.deletePasswordResetToken).not.toHaveBeenCalled()
  })
  it('success: updateUser -> deletePasswordResetToken -> revokeAllUserTokens (order lock)', async () => {
    R.validatePasswordResetToken.mockResolvedValue(makeUser())
    await resetPassword('tok', 'NewStrong1')
    expect(R.updateUser).toHaveBeenCalledWith('user-1', { password: 'NewStrong1' })
    expect(R.deletePasswordResetToken).toHaveBeenCalledWith('tok')
    expect(R.revokeAllUserTokens).toHaveBeenCalledWith('user-1')
    const ord = (f: { mock: { invocationCallOrder: number[] } }) => f.mock.invocationCallOrder[0]
    expect(ord(R.updateUser)).toBeLessThan(ord(R.deletePasswordResetToken))
    expect(ord(R.deletePasswordResetToken)).toBeLessThan(ord(R.revokeAllUserTokens))
  })
})
