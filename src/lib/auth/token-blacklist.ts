/**
 * Token Blacklist Service
 * Implements secure token revocation and blacklist management
 */

import { createHash } from 'node:crypto'
import { getDatabaseAsync } from '../db'
import { logger } from '../logger'

/**
 * Blacklisted token entry
 */
export interface BlacklistedToken {
  id: string
  tokenHash: string // SHA-256 hash of the token
  userId: string
  reason: string
  blacklistedAt: Date
  expiresAt: Date // Token expiration time (for cleanup)
  ipAddress?: string
  userAgent?: string
}

/**
 * Blacklist reason types
 */
export enum BlacklistReason {
  LOGOUT = 'logout',
  SECURITY_BREACH = 'security_breach',
  PASSWORD_CHANGE = 'password_change',
  ACCOUNT_SUSPENDED = 'account_suspended',
  TOKEN_REFRESH = 'token_refresh',
  ADMIN_REVOCATION = 'admin_revocation',
  SUSPICIOUS_ACTIVITY = 'suspicious_activity',
}

/**
 * Initialize blacklist table
 */
export async function initializeBlacklistTable(): Promise<void> {
  const db = await getDatabaseAsync()

  db.exec(`
    CREATE TABLE IF NOT EXISTS token_blacklist (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      blacklisted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      expires_at TEXT NOT NULL,
      ip_address TEXT,
      user_agent TEXT
    )
  `)

  // Indexes must be created with their own statement: inline `INDEX ...`
  // definitions are not valid SQLite syntax.
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_token_hash ON token_blacklist(token_hash);
    CREATE INDEX IF NOT EXISTS idx_user_id ON token_blacklist(user_id);
    CREATE INDEX IF NOT EXISTS idx_expires_at ON token_blacklist(expires_at);
  `)
}

/**
 * Hash a token for storage
 * We store only the hash for security
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/**
 * Add token to blacklist.
 *
 * Public contract (unchanged): blacklisting an already-blacklisted token
 * throws `Error('Token is already blacklisted')`. Batch flows that need
 * idempotency use the internal `blacklistTokenIdempotent` helper instead.
 */
export async function blacklistToken(params: {
  token: string
  userId: string
  reason: BlacklistReason | string
  expiresAt: Date
  ipAddress?: string
  userAgent?: string
}): Promise<BlacklistedToken> {
  await initializeBlacklistTable()

  const entry = await blacklistTokenIdempotent(params)
  if (!entry) {
    throw new Error('Token is already blacklisted')
  }
  return entry
}

/**
 * Check if token is blacklisted
 */
export async function isTokenBlacklisted(token: string): Promise<boolean> {
  await initializeBlacklistTable()

  const db = await getDatabaseAsync()
  const tokenHash = hashToken(token)

  const stmt = db.prepare(`
    SELECT id FROM token_blacklist 
    WHERE token_hash = ? AND expires_at > ?
  `)

  const result = stmt.get(tokenHash, new Date().toISOString())
  return !!result
}

/**
 * Get all blacklisted tokens for a user
 */
export async function getUserBlacklistedTokens(userId: string): Promise<BlacklistedToken[]> {
  await initializeBlacklistTable()

  const db = await getDatabaseAsync()

  const stmt = db.prepare(`
    SELECT * FROM token_blacklist 
    WHERE user_id = ? AND expires_at > ?
    ORDER BY blacklisted_at DESC
  `)

  const rows = stmt.all(userId, new Date().toISOString()) as Record<string, unknown>[]

  return rows.map(row => ({
    id: row.id as string,
    tokenHash: row.token_hash as string,
    userId: row.user_id as string,
    reason: row.reason as string,
    blacklistedAt: new Date(row.blacklisted_at as string),
    expiresAt: new Date(row.expires_at as string),
    ipAddress: row.ip_address as string | undefined,
    userAgent: row.user_agent as string | undefined,
  }))
}

/**
 * Internal: insert one row into the blacklist, returning false when the
 * token is already blacklisted instead of throwing.
 *
 * `blacklistToken` keeps its public contract (duplicate → throw); the
 * batch path in `revokeAllUserTokens` uses this helper so a single
 * already-blacklisted token does not abort the whole batch (idempotent).
 */
async function blacklistTokenIdempotent(params: {
  token: string
  userId: string
  reason: BlacklistReason | string
  expiresAt: Date
  ipAddress?: string
  userAgent?: string
}): Promise<BlacklistedToken | null> {
  await initializeBlacklistTable()

  const db = await getDatabaseAsync()
  const tokenHash = hashToken(params.token)

  const existing = db
    .prepare('SELECT id FROM token_blacklist WHERE token_hash = ?')
    .get(tokenHash)
  if (existing) {
    return null
  }

  const id = `bl_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
  db.prepare(`
    INSERT INTO token_blacklist (
      id, token_hash, user_id, reason,
      blacklisted_at, expires_at, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    tokenHash,
    params.userId,
    params.reason,
    new Date().toISOString(),
    params.expiresAt.toISOString(),
    params.ipAddress || null,
    params.userAgent || null
  )

  logger.info('Token blacklisted', {
    userId: params.userId,
    reason: params.reason,
    category: 'auth',
  })
  return {
    id,
    tokenHash,
    userId: params.userId,
    reason: params.reason,
    blacklistedAt: new Date(),
    expiresAt: params.expiresAt,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  }
}

/**
 * Revoke all tokens for a user (real implementation).
 *
 * Reads the user's not-yet-expired tokens from `user_tokens` (owned by
 * `repository.ts` — this module never creates that table) and writes each
 * one to the blacklist, returning the number of newly blacklisted tokens.
 *
 * Safety properties:
 * - Idempotent: tokens already in the blacklist are skipped, not thrown
 *   on (the public `blacklistToken` still throws on duplicates).
 * - Already-expired tokens are skipped (the blacklist itself is pruned by
 *   `cleanupExpiredBlacklistEntries`).
 * - If `user_tokens` does not exist yet (schema not initialized) or cannot
 *   be read, this degrades gracefully: logs a warning and returns 0
 *   instead of throwing into callers such as the password-change flow.
 */
export async function revokeAllUserTokens(params: {
  userId: string
  reason: BlacklistReason | string
  ipAddress?: string
  userAgent?: string
}): Promise<number> {
  const db = await getDatabaseAsync()
  const nowIso = new Date().toISOString()

  let rows: Record<string, unknown>[] = []
  try {
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_tokens'")
      .get()
    if (!table) {
      logger.warn('user_tokens table missing; skipping token revocation', {
        userId: params.userId,
        category: 'auth',
      })
      logger.info('All tokens revoked for user', {
        userId: params.userId,
        reason: params.reason,
        count: 0,
        category: 'auth',
      })
      return 0
    }

    rows = db
      .prepare(
        'SELECT token, expires_at FROM user_tokens WHERE user_id = ? AND expires_at > ?'
      )
      .all(params.userId, nowIso) as Record<string, unknown>[]
  } catch (error) {
    logger.warn('Failed to read user_tokens for revocation; returning 0', {
      userId: params.userId,
      category: 'auth',
      error: error instanceof Error ? error.message : String(error),
    })
    return 0
  }

  let revoked = 0
  for (const row of rows) {
    const token = row.token as string
    const expiresAtRaw = row.expires_at as string
    const expiresAt = new Date(expiresAtRaw)
    // Belt-and-braces expiry recheck (SQL already filters, but stored
    // values could be unparseable).
    if (!token || Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) {
      continue
    }

    const inserted = await blacklistTokenIdempotent({
      token,
      userId: params.userId,
      reason: params.reason,
      expiresAt,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
    })
    if (inserted) revoked++
  }

  logger.info('All tokens revoked for user', {
    userId: params.userId,
    reason: params.reason,
    count: revoked,
    category: 'auth',
  })

  return revoked
}

/**
 * Cleanup expired blacklist entries
 * Should be called periodically
 */
export async function cleanupExpiredBlacklistEntries(): Promise<number> {
  await initializeBlacklistTable()

  const db = await getDatabaseAsync()

  const stmt = db.prepare(`
    DELETE FROM token_blacklist 
    WHERE expires_at < ?
  `)

  const result = stmt.run(new Date().toISOString())

  if (result.changes > 0) {
    logger.info('Cleaned up expired blacklist entries', {
      count: result.changes,
      category: 'auth',
    })
  }

  return result.changes
}

/**
 * Get blacklist statistics
 */
export async function getBlacklistStats(): Promise<{
  totalBlacklisted: number
  activeBlacklisted: number
  topReasons: { reason: string; count: number }[]
}> {
  await initializeBlacklistTable()

  const db = await getDatabaseAsync()

  // Total blacklisted
  const totalStmt = db.prepare('SELECT COUNT(*) as count FROM token_blacklist')
  const totalResult = totalStmt.get() as { count: number }

  // Active blacklisted (not expired)
  const activeStmt = db.prepare(`
    SELECT COUNT(*) as count FROM token_blacklist 
    WHERE expires_at > ?
  `)
  const activeResult = activeStmt.get(new Date().toISOString()) as { count: number }

  // Top reasons
  const reasonsStmt = db.prepare(`
    SELECT reason, COUNT(*) as count 
    FROM token_blacklist 
    GROUP BY reason 
    ORDER BY count DESC 
    LIMIT 5
  `)
  const reasonsResult = reasonsStmt.all() as { reason: string; count: number }[]

  return {
    totalBlacklisted: totalResult.count,
    activeBlacklisted: activeResult.count,
    topReasons: reasonsResult,
  }
}
