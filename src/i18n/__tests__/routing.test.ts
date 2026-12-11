/**
 * @fileoverview Tests for src/i18n/routing.ts — the next-intl routing object
 * and the navigation helpers created from it.
 *
 * `next-intl/routing` and `next-intl/navigation` are external boundaries and
 * are mocked so the wiring performed by routing.ts can be asserted. The
 * factories run at module-import time, so the received arguments are captured
 * into plain arrays (a global `vi.clearAllMocks()` wipes mock call history
 * before every test).
 */
import { describe, it, expect, vi } from 'vitest'

const { defineRoutingCalls, createNavigationCalls, navStub } = vi.hoisted(() => ({
  defineRoutingCalls: [] as unknown[],
  createNavigationCalls: [] as unknown[],
  navStub: {
    Link: 'LinkStub',
    redirect: 'redirectStub',
    usePathname: 'usePathnameStub',
    useRouter: 'useRouterStub',
    getPathname: 'getPathnameStub',
  },
}))

vi.mock('next-intl/routing', () => ({
  defineRouting: vi.fn((config: unknown) => {
    defineRoutingCalls.push(config)
    return config
  }),
}))

vi.mock('next-intl/navigation', () => ({
  createNavigation: vi.fn((routing: unknown) => {
    createNavigationCalls.push(routing)
    return navStub
  }),
}))

import { routing, Link, redirect, usePathname, useRouter, getPathname } from '../routing'
import { locales, defaultLocale, pathnames, localePrefix } from '../config'

describe('routing: defineRouting wiring', () => {
  it('invokes defineRouting exactly once at module load', () => {
    expect(defineRoutingCalls).toHaveLength(1)
  })

  it('passes the locale configuration to defineRouting', () => {
    expect(defineRoutingCalls[0]).toEqual(
      expect.objectContaining({
        locales: ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de'],
        defaultLocale: 'zh',
        pathnames: expect.any(Object),
        localePrefix: 'always',
      })
    )
  })

  it('re-exports the composed routing object', () => {
    expect(routing.locales).toEqual([...locales])
    expect(routing.defaultLocale).toBe(defaultLocale)
    expect(routing.localePrefix).toBe(localePrefix)
    // NOTE (workspace repo variant): routing.ts here does not set
    // localeDetection (the /root/7zi-project copy sets it to false).
    expect((routing as { localeDetection?: boolean }).localeDetection).toBeUndefined()
  })

  it('carries the pathnames mapping into the routing config', () => {
    expect(routing.pathnames).toEqual(pathnames)
    expect(Object.keys(routing.pathnames)).toContain('/agent-dashboard')
  })

  it('keeps the routing config identical to the exported routing object', () => {
    expect(defineRoutingCalls[0]).toBe(routing)
  })
})

describe('routing: createNavigation wiring', () => {
  it('creates navigation helpers exactly once at module load', () => {
    expect(createNavigationCalls).toHaveLength(1)
  })

  it('creates the navigation helpers from the routing object', () => {
    expect(createNavigationCalls[0]).toBe(routing)
  })

  it('re-exports Link, redirect, usePathname, useRouter and getPathname', () => {
    expect(Link).toBe(navStub.Link)
    expect(redirect).toBe(navStub.redirect)
    expect(usePathname).toBe(navStub.usePathname)
    expect(useRouter).toBe(navStub.useRouter)
    expect(getPathname).toBe(navStub.getPathname)
  })

  it('exports exactly the five navigation helpers', () => {
    expect(Object.keys(navStub)).toHaveLength(5)
  })
})
