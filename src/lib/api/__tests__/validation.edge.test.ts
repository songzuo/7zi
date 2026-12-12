/**
 * API Validation - boundary / regression tests (T354)
 *
 * Covers the edge cases of the Zod schemas in `../validation`:
 * - pagination defaults & coercion boundaries
 * - owner/repo defaults resolved at PARSE time (process.env aware)
 * - GitHub query schemas (issues / commits) with optional filters
 * - date / ISO 8601 validation for `since` / `until`
 * - boolean-ish query params (the `z.coerce.boolean()` trap)
 * - helper functions: validateQuery / validateBody / formatValidationErrors
 */

import { describe, it, expect, vi, afterEach } from 'vitest'
import { z } from 'zod'
import {
  paginationSchema,
  ownerRepoSchema,
  githubCommitsQuerySchema,
  githubIssuesQuerySchema,
  statusQuerySchema,
  healthQuerySchema,
  databaseActionSchema,
  jsonRpcRequestSchema,
  jsonRpcResponseSchema,
  csrfTokenSchema,
  emailSchema,
  passwordSchema,
  booleanQuerySchema,
  dateStringSchema,
  isValidDateString,
  resolveGitHubOwner,
  resolveGitHubRepo,
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
  validateQuery,
  validateBody,
  formatValidationErrors,
} from '../validation'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('paginationSchema - boundaries', () => {
  it('defaults page to 1 and per_page to 20 when nothing provided', () => {
    const result = paginationSchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.per_page).toBe(20)
    }
  })

  it('accepts the lowest legal page value', () => {
    const result = paginationSchema.safeParse({ page: 1 })
    expect(result.success).toBe(true)
  })

  it('rejects page = 0', () => {
    expect(paginationSchema.safeParse({ page: 0 }).success).toBe(false)
  })

  it('rejects negative page', () => {
    expect(paginationSchema.safeParse({ page: -5 }).success).toBe(false)
  })

  it('rejects fractional page', () => {
    expect(paginationSchema.safeParse({ page: 1.5 }).success).toBe(false)
  })

  it('accepts per_page = 1 (lower bound)', () => {
    const result = paginationSchema.safeParse({ per_page: 1 })
    expect(result.success).toBe(true)
  })

  it('accepts per_page = 100 (upper bound)', () => {
    const result = paginationSchema.safeParse({ per_page: 100 })
    expect(result.success).toBe(true)
  })

  it('rejects per_page = 101 (above upper bound)', () => {
    expect(paginationSchema.safeParse({ per_page: 101 }).success).toBe(false)
  })

  it('rejects per_page = 0', () => {
    expect(paginationSchema.safeParse({ per_page: 0 }).success).toBe(false)
  })

  it('coerces numeric strings coming from query params', () => {
    const result = paginationSchema.safeParse({ page: '3', per_page: '50' })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(3)
      expect(result.data.per_page).toBe(50)
    }
  })

  it('rejects non numeric page strings', () => {
    expect(paginationSchema.safeParse({ page: 'abc' }).success).toBe(false)
  })

  it('rejects NaN-ish strings', () => {
    expect(paginationSchema.safeParse({ per_page: 'NaN' }).success).toBe(false)
  })
})

describe('ownerRepoSchema - defaults & env resolution', () => {
  it('falls back to the public defaults when owner/repo are missing', () => {
    const result = ownerRepoSchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.owner).toBe(DEFAULT_GITHUB_OWNER)
      expect(result.data.repo).toBe(DEFAULT_GITHUB_REPO)
    }
  })

  it('public defaults are the documented values', () => {
    expect(DEFAULT_GITHUB_OWNER).toBe('songzhuo')
    expect(DEFAULT_GITHUB_REPO).toBe('openclaw-workspace')
  })

  it('honours NEXT_PUBLIC_GITHUB_OWNER / _REPO at parse time', () => {
    vi.stubEnv('NEXT_PUBLIC_GITHUB_OWNER', 'custom-owner')
    vi.stubEnv('NEXT_PUBLIC_GITHUB_REPO', 'custom-repo')
    const result = ownerRepoSchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.owner).toBe('custom-owner')
      expect(result.data.repo).toBe('custom-repo')
    }
  })

  it('resolves env overrides AFTER the module was loaded (parse-time lookup)', () => {
    // module already imported above; env changed afterwards must still be seen
    expect(resolveGitHubOwner()).toBe(DEFAULT_GITHUB_OWNER)
    vi.stubEnv('NEXT_PUBLIC_GITHUB_OWNER', 'late-owner')
    expect(resolveGitHubOwner()).toBe('late-owner')
  })

  it('resolveGitHubRepo falls back when env is empty', () => {
    vi.stubEnv('NEXT_PUBLIC_GITHUB_REPO', '')
    expect(resolveGitHubRepo()).toBe(DEFAULT_GITHUB_REPO)
  })

  it('keeps explicitly provided owner/repo untouched', () => {
    const result = ownerRepoSchema.safeParse({ owner: 'me', repo: 'my-repo' })
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.owner).toBe('me')
      expect(result.data.repo).toBe('my-repo')
    }
  })

  it('rejects an explicitly empty owner', () => {
    expect(ownerRepoSchema.safeParse({ owner: '' }).success).toBe(false)
  })

  it('rejects an explicitly empty repo', () => {
    expect(ownerRepoSchema.safeParse({ repo: '' }).success).toBe(false)
  })

  it('rejects an owner longer than 100 chars', () => {
    expect(ownerRepoSchema.safeParse({ owner: 'a'.repeat(101) }).success).toBe(false)
  })

  it('accepts an owner of exactly 100 chars', () => {
    expect(ownerRepoSchema.safeParse({ owner: 'a'.repeat(100) }).success).toBe(true)
  })

  it('accepts documented owner/repo character sets', () => {
    for (const owner of ['songzuo', 'a', 'a-b', 'A1-2b']) {
      expect(ownerRepoSchema.safeParse({ owner, repo: 'r' }).success, owner).toBe(true)
    }
    for (const repo of ['7zi', 'my-repo.js', 'a_b-c.d', '.github']) {
      expect(ownerRepoSchema.safeParse({ owner: 'o', repo }).success, repo).toBe(true)
    }
  })

  it.each([
    ['owner', 'a/b'],
    ['owner', 'a?b'],
    ['owner', 'a#b'],
    ['owner', 'a b'],
    ['owner', 'a%b'],
    ['owner', '-abc'],
    ['owner', 'abc-'],
    ['owner', '..'],
    ['repo', 'a/b'],
    ['repo', 'a?b'],
    ['repo', 'a#b'],
    ['repo', 'a b'],
    ['repo', 'a%b'],
    ['repo', '.'],
    ['repo', '..'],
  ])('rejects %s containing path/query structure characters: %s', (field, value) => {
    const input = field === 'owner' ? { owner: value, repo: 'r' } : { owner: 'o', repo: value }
    expect(ownerRepoSchema.safeParse(input).success).toBe(false)
  })

  it('gh schemas inherit the owner/repo character restrictions', () => {
    expect(githubCommitsQuerySchema.safeParse({ owner: 'a/b', repo: 'r' }).success).toBe(false)
    expect(githubIssuesQuerySchema.safeParse({ owner: 'o', repo: '../x' }).success).toBe(false)
    expect(githubCommitsQuerySchema.safeParse({ owner: 'o', repo: 'good-repo.js' }).success).toBe(true)
  })
})

describe('githubIssuesQuerySchema - boundaries', () => {
  it('applies defaults for every field when empty', () => {
    const result = githubIssuesQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.per_page).toBe(30)
      expect(result.data.owner).toBe(DEFAULT_GITHUB_OWNER)
      expect(result.data.repo).toBe(DEFAULT_GITHUB_REPO)
      expect(result.data.state).toBe('all')
      expect(result.data.sort).toBe('created')
      expect(result.data.direction).toBe('desc')
    }
  })

  it('accepts a fully specified valid query', () => {
    const result = githubIssuesQuerySchema.safeParse({
      page: 2,
      per_page: 50,
      owner: 'octocat',
      repo: 'hello-world',
      state: 'open',
      sort: 'updated',
      direction: 'asc',
      labels: 'bug,help wanted',
    })
    expect(result.success).toBe(true)
  })

  it('accepts each valid state value', () => {
    for (const state of ['open', 'closed', 'all'] as const) {
      expect(githubIssuesQuerySchema.safeParse({ state }).success).toBe(true)
    }
  })

  it('rejects an unknown state', () => {
    expect(githubIssuesQuerySchema.safeParse({ state: 'invalid' }).success).toBe(false)
  })

  it('accepts each valid sort value', () => {
    for (const sort of ['created', 'updated', 'comments'] as const) {
      expect(githubIssuesQuerySchema.safeParse({ sort }).success).toBe(true)
    }
  })

  it('rejects an unknown sort', () => {
    expect(githubIssuesQuerySchema.safeParse({ sort: 'nope' }).success).toBe(false)
  })

  it('rejects an unknown direction', () => {
    expect(githubIssuesQuerySchema.safeParse({ direction: 'sideways' }).success).toBe(false)
  })

  it('rejects a non numeric page', () => {
    expect(githubIssuesQuerySchema.safeParse({ page: 'x' }).success).toBe(false)
  })

  it('rejects per_page above 100', () => {
    expect(githubIssuesQuerySchema.safeParse({ per_page: 101 }).success).toBe(false)
  })

  it('accepts a date-only since value', () => {
    expect(githubIssuesQuerySchema.safeParse({ since: '2024-01-01' }).success).toBe(true)
  })

  it('accepts an ISO 8601 since value', () => {
    expect(githubIssuesQuerySchema.safeParse({ since: '2024-01-01T00:00:00Z' }).success).toBe(true)
  })

  it('rejects a malformed since value', () => {
    expect(githubIssuesQuerySchema.safeParse({ since: 'invalid-date' }).success).toBe(false)
  })
})

describe('githubCommitsQuerySchema - boundaries', () => {
  it('applies defaults when empty', () => {
    const result = githubCommitsQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.per_page).toBe(30)
      expect(result.data.owner).toBe(DEFAULT_GITHUB_OWNER)
      expect(result.data.repo).toBe(DEFAULT_GITHUB_REPO)
    }
  })

  it('accepts sha / path filters', () => {
    const result = githubCommitsQuerySchema.safeParse({
      owner: 'o',
      repo: 'r',
      sha: 'abc123',
      path: 'src/lib',
    })
    expect(result.success).toBe(true)
  })

  it('accepts an ISO 8601 datetime for since', () => {
    expect(githubCommitsQuerySchema.safeParse({ since: '2024-01-01T00:00:00Z' }).success).toBe(true)
  })

  it('accepts an ISO 8601 datetime with milliseconds for until', () => {
    expect(githubCommitsQuerySchema.safeParse({ until: '2024-12-31T23:59:59.000Z' }).success).toBe(
      true
    )
  })

  it('accepts an offset datetime for since', () => {
    expect(githubCommitsQuerySchema.safeParse({ since: '2024-01-01T08:00:00+08:00' }).success).toBe(
      true
    )
  })

  it('rejects an invalid datetime format', () => {
    expect(githubCommitsQuerySchema.safeParse({ since: 'invalid-date' }).success).toBe(false)
  })

  it('rejects a nonsense until value', () => {
    expect(githubCommitsQuerySchema.safeParse({ until: 'not-a-date' }).success).toBe(false)
  })
})

describe('date helpers', () => {
  it('isValidDateString accepts ISO 8601 with Z', () => {
    expect(isValidDateString('2024-01-01T00:00:00Z')).toBe(true)
  })

  it('isValidDateString accepts a plain date', () => {
    expect(isValidDateString('2024-01-01')).toBe(true)
  })

  it('isValidDateString rejects garbage', () => {
    expect(isValidDateString('invalid-date')).toBe(false)
  })

  it('isValidDateString rejects an impossible calendar date', () => {
    expect(isValidDateString('2024-13-45')).toBe(false)
  })

  it('dateStringSchema reports a helpful message', () => {
    const result = dateStringSchema.safeParse('nope')
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.error.issues[0]?.message).toContain('date')
    }
  })
})

describe('boolean query params', () => {
  it('parses "true" to true', () => {
    const result = booleanQuerySchema.safeParse('true')
    expect(result.success).toBe(true)
    if (result.success) expect(result.data).toBe(true)
  })

  it('parses "false" to false (the z.coerce.boolean() trap)', () => {
    const result = booleanQuerySchema.safeParse('false')
    expect(result.success).toBe(true)
    if (result.success) expect(result.data).toBe(false)
  })

  it('parses "1" / "0"', () => {
    const one = booleanQuerySchema.safeParse('1')
    const zero = booleanQuerySchema.safeParse('0')
    expect(one.success && one.data).toBe(true)
    expect(zero.success && zero.data).toBe(false)
  })

  it('accepts a real boolean', () => {
    const result = booleanQuerySchema.safeParse(false)
    expect(result.success && result.data).toBe(false)
  })

  it('rejects arbitrary strings', () => {
    expect(booleanQuerySchema.safeParse('invalid').success).toBe(false)
  })
})

describe('statusQuerySchema / healthQuerySchema - boundaries', () => {
  it('statusQuerySchema defaults to json + metrics included', () => {
    const result = statusQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.format).toBe('json')
      expect(result.data.include_metrics).toBe(true)
    }
  })

  it('statusQuerySchema maps include_metrics=false to false', () => {
    const result = statusQuerySchema.safeParse({ include_metrics: 'false' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.include_metrics).toBe(false)
  })

  it('statusQuerySchema rejects a non boolean include_metrics', () => {
    expect(statusQuerySchema.safeParse({ include_metrics: 'invalid' }).success).toBe(false)
  })

  it('healthQuerySchema defaults detailed to false', () => {
    const result = healthQuerySchema.safeParse({})
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.detailed).toBe(false)
  })

  it('healthQuerySchema accepts detailed=true', () => {
    const result = healthQuerySchema.safeParse({ detailed: 'true' })
    expect(result.success && result.data.detailed).toBe(true)
  })

  it('healthQuerySchema rejects detailed=maybe', () => {
    expect(healthQuerySchema.safeParse({ detailed: 'maybe' }).success).toBe(false)
  })
})

describe('misc schemas - boundaries', () => {
  it('databaseActionSchema accepts every known action', () => {
    for (const action of ['stats', 'health', 'optimize', 'backup'] as const) {
      expect(databaseActionSchema.safeParse({ action }).success).toBe(true)
    }
  })

  it('databaseActionSchema rejects unknown actions', () => {
    expect(databaseActionSchema.safeParse({ action: 'drop' }).success).toBe(false)
  })

  it('databaseActionSchema requires the action field', () => {
    expect(databaseActionSchema.safeParse({}).success).toBe(false)
  })

  it('emailSchema rejects a malformed email', () => {
    expect(emailSchema.safeParse('not-an-email').success).toBe(false)
  })

  it('emailSchema accepts a normal email', () => {
    expect(emailSchema.safeParse('a@b.com').success).toBe(true)
  })

  it('passwordSchema rejects a weak password', () => {
    expect(passwordSchema.safeParse('abc').success).toBe(false)
  })

  it('passwordSchema accepts a strong password', () => {
    expect(passwordSchema.safeParse('Abcdef12').success).toBe(true)
  })

  it('jsonRpcRequestSchema requires jsonrpc 2.0', () => {
    expect(jsonRpcRequestSchema.safeParse({ jsonrpc: '1.0', method: 'm' }).success).toBe(false)
  })

  it('jsonRpcRequestSchema rejects a null id (JSON-RPC forbids null request ids)', () => {
    const result = jsonRpcRequestSchema.safeParse({ jsonrpc: '2.0', method: 'm', id: null })
    expect(result.success).toBe(false)
  })

  it('jsonRpcRequestSchema accepts a request without id (notification)', () => {
    const result = jsonRpcRequestSchema.safeParse({ jsonrpc: '2.0', method: 'm' })
    expect(result.success).toBe(true)
  })

  it('jsonRpcResponseSchema accepts a null id', () => {
    const result = jsonRpcResponseSchema.safeParse({ jsonrpc: '2.0', result: 1, id: null })
    expect(result.success).toBe(true)
  })

  it('csrfTokenSchema rejects a 63 char token', () => {
    expect(csrfTokenSchema.safeParse({ csrfToken: 'a'.repeat(63) }).success).toBe(false)
  })
})

describe('validateQuery / validateBody / formatValidationErrors - boundaries', () => {
  it('validateQuery fills defaults for missing params', () => {
    const result = validateQuery(new URLSearchParams(), paginationSchema)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(1)
      expect(result.data.per_page).toBe(20)
    }
  })

  it('validateQuery coerces string numbers', () => {
    const result = validateQuery(new URLSearchParams('page=4&per_page=10'), paginationSchema)
    expect(result.success).toBe(true)
    if (result.success) {
      expect(result.data.page).toBe(4)
      expect(result.data.per_page).toBe(10)
    }
  })

  it('validateQuery returns errors for invalid params', () => {
    const result = validateQuery(new URLSearchParams('page=0'), paginationSchema)
    expect(result.success).toBe(false)
    if (!result.success) {
      expect(result.errors.issues.length).toBeGreaterThan(0)
    }
  })

  it('validateQuery keeps repeated params as arrays', () => {
    const params = new URLSearchParams()
    params.append('tags', 'a')
    params.append('tags', 'b')
    const schema = z.object({ tags: z.array(z.string()) })
    const result = validateQuery(params, schema)
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.tags).toEqual(['a', 'b'])
  })

  it('validateBody accepts a valid body', () => {
    const result = validateBody({ name: 'x' }, z.object({ name: z.string() }))
    expect(result.success).toBe(true)
  })

  it('validateBody rejects an invalid body', () => {
    const result = validateBody({ name: 1 }, z.object({ name: z.string() }))
    expect(result.success).toBe(false)
  })

  it('formatValidationErrors maps every issue to a dotted path', () => {
    const parsed = z.object({ a: z.object({ b: z.string().min(2) }) }).safeParse({ a: { b: '' } })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      const formatted = formatValidationErrors(parsed.error)
      expect(Object.keys(formatted)).toContain('a.b')
    }
  })

  it('formatValidationErrors returns an empty object when there are no issues', () => {
    expect(formatValidationErrors(new z.ZodError([]))).toEqual({})
  })
})
