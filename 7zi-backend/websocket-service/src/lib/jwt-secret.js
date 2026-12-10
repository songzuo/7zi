'use strict'

/**
 * JWT secret validation.
 *
 * Aligned with the canonical implementation in 7zi-backend/websocket/lib/jwt-secret.js
 * (kept as a self-contained copy because websocket-service is deployed independently).
 * Behaviour:
 *
 *   - production + missing secret  -> console.error('[FATAL] ...') + exit(1)
 *   - non-production + missing     -> console.warn + insecure dev fallback key
 *   - production + short secret    -> console.error('[ERROR] ...') + exit(1)
 *   - non-production + short secret-> console.warn (does NOT exit)
 *
 * The optional injection points (env/exit/logger) make the function unit-testable
 * without monkey-patching process globals, and prevent falling through to the
 * dev fallback after a (mocked) exit call.
 *
 * @param {object}  [options]
 * @param {object}  [options.env]      environment to read (default: process.env)
 * @param {function}[options.exit]     exit function (default: process.exit)
 * @param {function}[options.logger]   logger with .warn/.error (default: console)
 * @returns {string|undefined} the validated secret (undefined only after exit())
 */
const MIN_SECRET_LENGTH = 64
const DEV_FALLBACK_SECRET = 'dev-only-insecure-key-do-not-use-in-production-xxxxx'

function getJWTSecret(options = {}) {
  const env = options.env || process.env
  const exit = options.exit || process.exit
  const logger = options.logger || console

  const secret = env.JWT_SECRET
  const isProduction = env.NODE_ENV === 'production'

  if (!secret) {
    if (isProduction) {
      logger.error('[FATAL] JWT_SECRET environment variable is required in production.')
      logger.error(
        '[FATAL] Generate a secure key: node -e "console.log(require(\'crypto\').randomBytes(64).toString(\'hex\'))"'
      )
      exit(1)
      // process.exit() terminates, but keep a return for injected/mock exits.
      return undefined
    }
    logger.warn('[WARN] JWT_SECRET not set. Using insecure development key. DO NOT use in production!')
    return DEV_FALLBACK_SECRET
  }

  if (secret.length < MIN_SECRET_LENGTH) {
    if (isProduction) {
      logger.error(
        `[ERROR] JWT_SECRET is too short (${secret.length} chars). Minimum ${MIN_SECRET_LENGTH} chars recommended for HS256.`
      )
      exit(1)
      // process.exit() terminates, but keep a return for injected/mock exits.
      return undefined
    }
    logger.warn(
      `[WARN] JWT_SECRET is too short (${secret.length} chars). Minimum ${MIN_SECRET_LENGTH} recommended for HS256.`
    )
  }

  return secret
}

module.exports = { getJWTSecret, MIN_SECRET_LENGTH, DEV_FALLBACK_SECRET }
