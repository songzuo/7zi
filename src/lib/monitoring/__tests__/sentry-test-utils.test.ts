/**
 * Unit tests for src/lib/monitoring/sentry-test.ts
 *
 * Covers the pure-ish surface of the Sentry test helper:
 * `getSentryStatus()` (env-derived, fully deterministic) and the
 * production guard / capture wiring of `testSentryIntegration()`.
 * `@sentry/nextjs` is mocked at the module boundary, following the
 * convention in `src/app/api/sentry-test/__tests__/route.test.ts`.
 */
import { writableEnv } from '@/lib/testing/env'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  withScope: vi.fn((cb: (scope: unknown) => void) =>
    cb({
      setTag: vi.fn(),
      setLevel: vi.fn(),
      setExtra: vi.fn(),
    })
  ),
}));

import * as Sentry from '@sentry/nextjs';
import { getSentryStatus, logSentryStatus, testSentryIntegration } from '../sentry-test';

// process.env.NODE_ENV is declared readonly by next-env.d.ts; the test needs to
// flip it between cases, so go through a writable view of process.env.
const env = writableEnv()

const ENV_KEYS = [
  'NODE_ENV',
  'NEXT_PUBLIC_SENTRY_DSN',
  'NEXT_PUBLIC_SENTRY_ENVIRONMENT',
  'NEXT_PUBLIC_SENTRY_RELEASE',
  'NEXT_PUBLIC_SENTRY_DEBUG',
  'SENTRY_TRACES_SAMPLE_RATE',
  'SENTRY_REPLAYS_SESSION_SAMPLE_RATE',
  'SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE',
] as const;

let savedEnv: Record<string, string | undefined>;

beforeEach(() => {
  vi.clearAllMocks();
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, env[k]]));
  for (const k of ENV_KEYS) delete env[k];
});

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete env[k];
    else env[k] = savedEnv[k];
  }
  vi.restoreAllMocks();
});

describe('getSentryStatus', () => {
  it('defaults when no Sentry env vars are set', () => {
    env.NODE_ENV = 'test';
    const s = getSentryStatus();
    expect(s.dsn).toBe(false);
    expect(s.environment).toBe('test');
    expect(s.release).toBeUndefined();
    expect(s.debug).toBe(false);
    expect(s.tracesSampleRate).toBe(0.1);
    expect(s.replaysSessionSampleRate).toBe(0.1);
    expect(s.replaysOnErrorSampleRate).toBe(1.0);
  });

  it('reads explicit env values', () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = 'https://key@o.ingest.sentry.io/1';
    process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT = 'staging';
    process.env.NEXT_PUBLIC_SENTRY_RELEASE = 'app@1.2.3';
    process.env.NEXT_PUBLIC_SENTRY_DEBUG = 'true';
    process.env.SENTRY_TRACES_SAMPLE_RATE = '0.5';
    process.env.SENTRY_REPLAYS_SESSION_SAMPLE_RATE = '0.25';
    process.env.SENTRY_REPLAYS_ON_ERROR_SAMPLE_RATE = '0.75';
    const s = getSentryStatus();
    expect(s.dsn).toBe(true);
    expect(s.environment).toBe('staging');
    expect(s.release).toBe('app@1.2.3');
    expect(s.debug).toBe(true);
    expect(s.tracesSampleRate).toBe(0.5);
    expect(s.replaysSessionSampleRate).toBe(0.25);
    expect(s.replaysOnErrorSampleRate).toBe(0.75);
  });

  it('debug is false for any value other than exactly "true"', () => {
    process.env.NEXT_PUBLIC_SENTRY_DEBUG = '1';
    expect(getSentryStatus().debug).toBe(false);
    process.env.NEXT_PUBLIC_SENTRY_DEBUG = 'TRUE';
    expect(getSentryStatus().debug).toBe(false);
  });

  it('non-numeric sample-rate env vars coerce via Number() (documents current contract)', () => {
    process.env.SENTRY_TRACES_SAMPLE_RATE = 'abc';
    expect(Number.isNaN(getSentryStatus().tracesSampleRate)).toBe(true);
    process.env.SENTRY_TRACES_SAMPLE_RATE = '';
    expect(getSentryStatus().tracesSampleRate).toBe(0);
  });

  it('empty DSN string counts as no DSN', () => {
    process.env.NEXT_PUBLIC_SENTRY_DSN = '';
    expect(getSentryStatus().dsn).toBe(false);
  });
});

describe('logSentryStatus', () => {
  it('is a no-op that does not throw or log', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(() => logSentryStatus()).not.toThrow();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('testSentryIntegration', () => {
  it('production without NEXT_PUBLIC_SENTRY_DEBUG=true: warns and captures nothing', () => {
    env.NODE_ENV = 'production';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    testSentryIntegration();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('disabled in production'));
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('production with NEXT_PUBLIC_SENTRY_DEBUG=true proceeds to capture', () => {
    env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_SENTRY_DEBUG = 'true';
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    testSentryIntegration();
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    const err = (Sentry.captureException as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('Sentry Integration Test Exception');
    expect(Sentry.captureMessage).toHaveBeenCalledWith('Sentry Integration Test Message', 'info');
  });

  it('non-production proceeds and schedules the async error', () => {
    env.NODE_ENV = 'development';
    vi.useFakeTimers();
    try {
      testSentryIntegration();
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(Sentry.withScope).toHaveBeenCalledTimes(1);
      expect(() => vi.runAllTimers()).toThrow('Sentry Integration Test - Async Error');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a throwing capture is caught and reported via console.error, not propagated', () => {
    env.NODE_ENV = 'development';
    (Sentry.captureException as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw new Error('sentry down');
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => testSentryIntegration()).not.toThrow();
    expect(errSpy).toHaveBeenCalledWith(
      '❌ Sentry test failed:',
      expect.objectContaining({ message: 'sentry down' })
    );
  });
});
