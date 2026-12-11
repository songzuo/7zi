/**
 * T868 — AuditEventBuilder / createAuditEvent / quickAuditEvent (event-builder.ts)
 * Real-behavior tests. Assertions follow the CURRENT source (490 lines, v1.10.0).
 * Quirks (source does not validate enums, clone() shallow-copies some nested objects,
 * build() copies instead of sharing) are locked with explicit comments — no source change.
 *
 * Only external boundaries are stubbed:
 *   - time source: Date.now / new Date() via vi.useFakeTimers + vi.setSystemTime
 *   - random id source: Math.random via vi.spyOn
 * Everything else (builder logic, cloning, merging, validation) runs for real.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AuditEventBuilder,
  createAuditEvent,
  quickAuditEvent,
} from '../event-builder.js';
import type { AuditEvent } from '../types.js';

const FIXED_NOW = new Date('2026-03-04T05:06:07.000Z');

/** A builder with all 8 required fields already satisfied. */
function base(): AuditEventBuilder {
  return new AuditEventBuilder()
    .withId('evt-868')
    .withTimestamp(FIXED_NOW)
    .withLevel('info')
    .withCategory('security')
    .withAction('login')
    .withStatus('success')
    .withSeverity('medium')
    .withMessage('login ok');
}

describe('T868 · builder chain — every setter writes the expected field', () => {
  it('withId / withTimestamp / withLevel / withCategory / withAction write verbatim', () => {
    const e = base().build();
    expect(e.id).toBe('evt-868');
    expect(e.timestamp).toBe(FIXED_NOW);
    expect(e.level).toBe('info');
    expect(e.category).toBe('security');
    expect(e.action).toBe('login');
  });

  it('withActionName / withMessage / withStatus / withSeverity write verbatim', () => {
    const e = base()
      .withActionName('custom.action')
      .withStatus('partial')
      .withSeverity('high')
      .withMessage('changed')
      .build();
    expect(e.actionName).toBe('custom.action');
    expect(e.status).toBe('partial');
    expect(e.severity).toBe('high');
    expect(e.message).toBe('changed');
  });

  it('withDetails copies the details object (source object is not shared)', () => {
    const details = { a: 1, b: 'two' };
    const e = base().withDetails(details).build();
    expect(e.details).toEqual({ a: 1, b: 'two' });
    expect(e.details).not.toBe(details);
    details.a = 999;
    expect(e.details?.a).toBe(1);
  });

  it('withDetails(undefined) is a no-op — no details key is created', () => {
    const e = base().withDetails(undefined).build();
    expect('details' in e).toBe(false);
  });

  it('addDetail creates the details map on first call and appends afterwards', () => {
    const e = base().addDetail('k1', 'v1').addDetail('k2', 2).build();
    expect(e.details).toEqual({ k1: 'v1', k2: 2 });
  });

  it('withUser copies the user context and ignores undefined', () => {
    const user = { userId: 'u-1', username: 'bob', roles: ['admin'] };
    const e = base().withUser(user).build();
    expect(e.user).toEqual(user);
    expect(e.user).not.toBe(user);
    expect('user' in base().withUser(undefined).build()).toBe(false);
  });

  it('withRequest copies the request context and ignores undefined', () => {
    const req = { requestId: 'r-1', clientIp: '10.0.0.1', method: 'POST' };
    const e = base().withRequest(req).build();
    expect(e.request).toEqual(req);
    expect(e.request).not.toBe(req);
    expect('request' in base().withRequest(undefined).build()).toBe(false);
  });

  it('withResource copies the resource object and ignores undefined', () => {
    const res = { type: 'user', id: 'res-1', name: 'Bob' };
    const e = base().withResource(res).build();
    expect(e.resource).toEqual(res);
    expect(e.resource).not.toBe(res);
    expect('resource' in base().withResource(undefined).build()).toBe(false);
  });

  it('withChanges copies the array (not the same reference) and ignores undefined', () => {
    const changes = [{ field: 'email', oldValue: 'a@b.c', newValue: 'd@e.f' }];
    const e = base().withChanges(changes).build();
    expect(e.changes).toEqual(changes);
    expect(e.changes).not.toBe(changes);
    expect('changes' in base().withChanges(undefined).build()).toBe(false);
  });

  it('addChange creates the changes array on first call and appends afterwards', () => {
    const e = base()
      .addChange({ field: 'a', newValue: 1 })
      .addChange({ field: 'b', oldValue: 0 })
      .build();
    expect(e.changes).toEqual([
      { field: 'a', newValue: 1 },
      { field: 'b', oldValue: 0 },
    ]);
  });

  it('withError copies the error object and ignores undefined', () => {
    const err = { code: 'E_1', message: 'boom', stack: 'at x' };
    const e = base().withError(err).build();
    expect(e.error).toEqual(err);
    expect(e.error).not.toBe(err);
    expect('error' in base().withError(undefined).build()).toBe(false);
  });

  it('QUIRK: withCorrelationId / withParentId use a truthiness guard — empty string is ignored', () => {
    const e = base().withCorrelationId('').withParentId('').build();
    expect('correlationId' in e).toBe(false);
    expect('parentId' in e).toBe(false);
  });

  it('withCorrelationId / withParentId write strings and ignore undefined', () => {
    const e = base().withCorrelationId('corr-1').withParentId('parent-1').build();
    expect(e.correlationId).toBe('corr-1');
    expect(e.parentId).toBe('parent-1');
    const none = base().withCorrelationId(undefined).withParentId(undefined).build();
    expect('correlationId' in none).toBe(false);
    expect('parentId' in none).toBe(false);
  });

  it('withTags copies the tag array and ignores undefined', () => {
    const tags = ['a', 'b'];
    const e = base().withTags(tags).build();
    expect(e.tags).toEqual(['a', 'b']);
    expect(e.tags).not.toBe(tags);
    expect('tags' in base().withTags(undefined).build()).toBe(false);
  });

  it('addTag creates the tag array on first call and appends afterwards', () => {
    const e = base().addTag('t1').addTag('t2').build();
    expect(e.tags).toEqual(['t1', 't2']);
  });

  it('withMetadata merges into an existing metadata map and copies it', () => {
    const meta = { tenant: 'acme' };
    const e = base().withMetadata(meta).withMetadata({ region: 'cn' }).build();
    expect(e.metadata).toEqual({ tenant: 'acme', region: 'cn' });
    expect(e.metadata).not.toBe(meta);
    meta.tenant = 'changed';
    expect(e.metadata?.tenant).toBe('acme');
  });

  it('withMetadata(undefined) is a no-op and addMetadata creates the map', () => {
    expect('metadata' in base().withMetadata(undefined).build()).toBe(false);
    const e = base().addMetadata('m', 1).addMetadata('n', true).build();
    expect(e.metadata).toEqual({ m: 1, n: true });
  });

  it('withSignature writes the signature string', () => {
    const e = base().withSignature('sig-abc').build();
    expect(e.signature).toBe('sig-abc');
  });

  it('withActionName stores the name verbatim (no trimming / no case folding)', () => {
    const e = base().withActionName('  Custom.Action  ').build();
    expect(e.actionName).toBe('  Custom.Action  ');
  });

  it('withId stores the id verbatim (no trimming)', () => {
    const e = base().withId('  spaced-id  ').build();
    expect(e.id).toBe('  spaced-id  ');
  });
});

describe('T868 · status/severity shortcut helpers', () => {
  it('success() sets status success and defaults level to info', () => {
    const e = new AuditEventBuilder()
      .withId('i')
      .withTimestamp(FIXED_NOW)
      .withCategory('system')
      .withAction('system_start')
      .withSeverity('low')
      .withMessage('m')
      .success()
      .build();
    expect(e.status).toBe('success');
    expect(e.level).toBe('info');
  });

  it('failure() sets status failure and defaults level to warn', () => {
    const e = new AuditEventBuilder()
      .withId('i')
      .withTimestamp(FIXED_NOW)
      .withCategory('system')
      .withAction('system_stop')
      .withSeverity('high')
      .withMessage('m')
      .failure()
      .build();
    expect(e.status).toBe('failure');
    expect(e.level).toBe('warn');
  });

  it('partial() sets status partial and defaults level to warn', () => {
    const e = new AuditEventBuilder()
      .withId('i')
      .withTimestamp(FIXED_NOW)
      .withCategory('system')
      .withAction('config_change')
      .withSeverity('low')
      .withMessage('m')
      .partial()
      .build();
    expect(e.status).toBe('partial');
    expect(e.level).toBe('warn');
  });

  it('success()/failure()/partial() do NOT overwrite an already-set level', () => {
    const e = base().withLevel('error').failure().build();
    expect(e.level).toBe('error');
    expect(e.status).toBe('failure');
  });

  it('success() does NOT overwrite an already-set level either', () => {
    const e = base().withLevel('debug').success().build();
    expect(e.level).toBe('debug');
    expect(e.status).toBe('success');
  });

  it('partial() does NOT overwrite an already-set level either', () => {
    const e = base().withLevel('critical').partial().build();
    expect(e.level).toBe('critical');
    expect(e.status).toBe('partial');
  });

  it('low/medium/high/critical severity helpers set severity, critical also forces level critical', () => {
    expect(base().lowSeverity().build().severity).toBe('low');
    expect(base().mediumSeverity().build().severity).toBe('medium');
    expect(base().highSeverity().build().severity).toBe('high');
    const crit = base().criticalSeverity().build();
    expect(crit.severity).toBe('critical');
    expect(crit.level).toBe('critical');
  });
});

describe('T868 · build() required-field validation', () => {
  it('an empty builder throws listing all 8 required fields in declaration order', () => {
    expect(() => new AuditEventBuilder().build()).toThrowError(
      'Missing required audit event fields: id, timestamp, level, category, action, status, severity, message',
    );
  });

  it('the error names only the fields that are actually missing', () => {
    expect(() =>
      new AuditEventBuilder().withId('x').withMessage('m').build(),
    ).toThrowError(
      'Missing required audit event fields: timestamp, level, category, action, status, severity',
    );
  });

  it('a single missing field is reported alone', () => {
    const b = base();
    // message is required and truthy; drop severity by re-writing it as undefined
    (b as unknown as { event: Partial<AuditEvent> }).event.severity = undefined;
    expect(() => b.build()).toThrowError(
      'Missing required audit event fields: severity',
    );
  });

  it.each([
    ['id', 'id'],
    ['timestamp', 'timestamp'],
    ['level', 'level'],
    ['category', 'category'],
    ['action', 'action'],
    ['status', 'status'],
    ['severity', 'severity'],
    ['message', 'message'],
  ])('missing %s is reported in the error message', (field, expected) => {
    const b = base();
    (b as unknown as { event: Record<string, unknown> }).event[field] = undefined;
    expect(() => b.build()).toThrowError(
      `Missing required audit event fields: ${expected}`,
    );
  });

  it('QUIRK: falsy values count as missing (empty-string message is rejected)', () => {
    expect(() => base().withMessage('').build()).toThrowError(
      'Missing required audit event fields: message',
    );
    expect(() => base().withId('').build()).toThrowError(
      'Missing required audit event fields: id',
    );
  });
});

describe('T868 · invalid enum values are passed through unchanged (no runtime validation)', () => {
  it.each([
    ['action', 'not_a_real_action'],
    ['category', 'not_a_real_category'],
    ['severity', 'not_a_real_severity'],
    ['status', 'not_a_real_status'],
    ['level', 'not_a_real_level'],
  ])('invalid %s is stored verbatim and build() succeeds', (field, bogus) => {
    const b = base();
    (b as unknown as { event: Record<string, unknown> }).event[field] = bogus;
    const e = b.build();
    expect((e as unknown as Record<string, unknown>)[field]).toBe(bogus);
  });
});

describe('T868 · build() returns a copy and does not consume builder state', () => {
  it('build() returns an object distinct from the builder internal state', () => {
    const b = base();
    const e1 = b.build();
    const e2 = b.build();
    expect(e1).not.toBe(e2);
    expect(e1).toEqual(e2);
  });

  it('mutating the builder AFTER build() does not change the already-built event', () => {
    const b = base().addDetail('k', 'v');
    const e = b.build();
    b.addDetail('k2', 'v2').addTag('late').addMetadata('late', true);
    expect(e.details).toEqual({ k: 'v' });
    expect('tags' in e).toBe(false);
    expect(e.metadata).toBeUndefined();
  });

  it('mutating the built event does not change the builder state (build copies)', () => {
    const b = base().addDetail('k', 'v');
    const e = b.build();
    (e.details as Record<string, unknown>).k = 'mutated';
    expect(b.peek().details).toEqual({ k: 'v' });
  });

  it('build() output contains no optional keys that were never set', () => {
    const e = base().build();
    for (const k of [
      'actionName',
      'details',
      'user',
      'request',
      'resource',
      'changes',
      'error',
      'correlationId',
      'parentId',
      'tags',
      'metadata',
      'signature',
    ] as const) {
      expect(k in e).toBe(false);
    }
  });
});

describe('T868 · setter copy semantics observed at peek() level (not masked by build())', () => {
  it('withDetails stores a COPY of the source object (mutating the source does not leak in)', () => {
    const details = { a: 1 };
    const b = base().withDetails(details);
    details.a = 999;
    expect(b.peek().details).toEqual({ a: 1 });
    expect(b.peek().details).not.toBe(details);
  });

  it('withTags stores a COPY of the source array (mutating the source does not leak in)', () => {
    const tags = ['a'];
    const b = base().withTags(tags);
    tags.push('b');
    expect(b.peek().tags).toEqual(['a']);
    expect(b.peek().tags).not.toBe(tags);
  });

  it('withChanges stores a COPY of the source array (mutating the source does not leak in)', () => {
    const changes = [{ field: 'f' }];
    const b = base().withChanges(changes);
    changes.push({ field: 'g' });
    expect(b.peek().changes).toHaveLength(1);
    expect(b.peek().changes).not.toBe(changes);
  });

  it('withUser stores a COPY of the source object (mutating the source does not leak in)', () => {
    const user = { userId: 'u-1' };
    const b = base().withUser(user);
    user.userId = 'mutated';
    expect(b.peek().user).toEqual({ userId: 'u-1' });
    expect(b.peek().user).not.toBe(user);
  });

  it('withRequest stores a COPY of the source object (mutating the source does not leak in)', () => {
    const request = { requestId: 'r-1' };
    const b = base().withRequest(request);
    request.requestId = 'mutated';
    expect(b.peek().request).toEqual({ requestId: 'r-1' });
    expect(b.peek().request).not.toBe(request);
  });

  it('withResource stores a COPY of the source object (mutating the source does not leak in)', () => {
    const resource = { type: 'user' };
    const b = base().withResource(resource);
    resource.type = 'mutated';
    expect(b.peek().resource).toEqual({ type: 'user' });
    expect(b.peek().resource).not.toBe(resource);
  });

  it('withError stores a COPY of the source object (mutating the source does not leak in)', () => {
    const error = { message: 'boom' };
    const b = base().withError(error);
    error.message = 'mutated';
    expect(b.peek().error).toEqual({ message: 'boom' });
    expect(b.peek().error).not.toBe(error);
  });

  it('withMetadata stores a COPY of the source object (mutating the source does not leak in)', () => {
    const metadata = { tenant: 'acme' };
    const b = base().withMetadata(metadata);
    metadata.tenant = 'mutated';
    expect(b.peek().metadata).toEqual({ tenant: 'acme' });
    expect(b.peek().metadata).not.toBe(metadata);
  });

  it.each([
    ['user', (b: AuditEventBuilder, v: never) => b.withUser(v)],
    ['request', (b: AuditEventBuilder, v: never) => b.withRequest(v)],
    ['resource', (b: AuditEventBuilder, v: never) => b.withResource(v)],
    ['error', (b: AuditEventBuilder, v: never) => b.withError(v)],
    ['details', (b: AuditEventBuilder, v: never) => b.withDetails(v)],
    ['tags', (b: AuditEventBuilder, v: never) => b.withTags(v)],
    ['changes', (b: AuditEventBuilder, v: never) => b.withChanges(v)],
    ['metadata', (b: AuditEventBuilder, v: never) => b.withMetadata(v)],
  ])(
    'QUIRK: with%s uses a truthiness guard — null is treated as "not provided" and ignored',
    (key, apply) => {
      const b = apply(base(), null as never);
      const state = b.peek() as Record<string, unknown>;
      expect(state[key]).toBeUndefined();
    },
  );
});

describe('T868 · peek() / reset() / clone()', () => {
  it('peek() returns a shallow snapshot of the current state', () => {
    const b = base().addDetail('k', 'v');
    const p = b.peek();
    expect(p.id).toBe('evt-868');
    expect(p.details).toEqual({ k: 'v' });
    expect(p).not.toBe(b.peek());
  });

  it('reset() clears all state so the next build() reports everything missing', () => {
    const b = base();
    expect(b.reset()).toBe(b);
    expect(b.peek()).toEqual({});
    expect(() => b.build()).toThrowError(
      'Missing required audit event fields: id, timestamp, level, category, action, status, severity, message',
    );
  });

  it('clone() produces an independent builder with the same state', () => {
    const b = base().addDetail('k', 'v').addTag('t').withMetadata({ m: 1 });
    const c = b.clone();
    expect(c).not.toBe(b);
    expect(c.peek()).toEqual(b.peek());
    expect(c.build()).toEqual(b.build());
  });

  it('clone() deep-copies details / tags / changes / metadata', () => {
    const b = base()
      .addDetail('k', 'v')
      .addTag('t')
      .addChange({ field: 'f' })
      .withMetadata({ m: 1 });
    const c = b.clone();
    c.addDetail('k2', 'v2').addTag('t2').addChange({ field: 'g' }).addMetadata('m2', 2);
    expect(b.peek().details).toEqual({ k: 'v' });
    expect(b.peek().tags).toEqual(['t']);
    expect(b.peek().changes).toHaveLength(1);
    expect(b.peek().metadata).toEqual({ m: 1 });
    expect(c.peek().details).toEqual({ k: 'v', k2: 'v2' });
    expect(c.peek().tags).toEqual(['t', 't2']);
    expect(c.peek().changes).toHaveLength(2);
    expect(c.peek().metadata).toEqual({ m: 1, m2: 2 });
  });

  it('build() copies user/request/resource/error so the built event is detached from the builder', () => {
    const b = base()
      .withUser({ userId: 'u-1' })
      .withRequest({ requestId: 'r-1' })
      .withResource({ type: 'user' })
      .withError({ message: 'boom' });
    const e = b.build();
    expect(e.user).not.toBe(b.peek().user);
    expect(e.request).not.toBe(b.peek().request);
    expect(e.resource).not.toBe(b.peek().resource);
    expect(e.error).not.toBe(b.peek().error);
    expect(e.user).toEqual({ userId: 'u-1' });
    expect(e.request).toEqual({ requestId: 'r-1' });
    expect(e.resource).toEqual({ type: 'user' });
    expect(e.error).toEqual({ message: 'boom' });
  });

  it('QUIRK: clone() does NOT copy user/request/resource/error (nested refs are shared)', () => {
    const b = base()
      .withUser({ userId: 'u-1' })
      .withRequest({ requestId: 'r-1' })
      .withResource({ type: 'user' })
      .withError({ message: 'boom' });
    const c = b.clone();
    expect(c.peek().user).toBe(b.peek().user);
    expect(c.peek().request).toBe(b.peek().request);
    expect(c.peek().resource).toBe(b.peek().resource);
    expect(c.peek().error).toBe(b.peek().error);
  });
});

describe('T868 · fromEvent()', () => {
  it('copies a partial event and deep-copies the nested containers', () => {
    const src: Partial<AuditEvent> = {
      id: 'src-1',
      timestamp: FIXED_NOW,
      level: 'warn',
      category: 'data',
      action: 'update',
      status: 'success',
      severity: 'high',
      message: 'src',
      details: { a: 1 },
      tags: ['x'],
      changes: [{ field: 'f' }],
      metadata: { m: 1 },
      user: { userId: 'u' },
      request: { requestId: 'r' },
      resource: { type: 't' },
      error: { message: 'e' },
    };
    const b = createAuditEvent().fromEvent(src);
    const p = b.peek();
    expect(p.id).toBe('src-1');
    expect(p.details).not.toBe(src.details);
    expect(p.tags).not.toBe(src.tags);
    expect(p.changes?.[0]).not.toBe(src.changes?.[0]);
    expect(p.metadata).not.toBe(src.metadata);
    expect(p.user).not.toBe(src.user);
    expect(p.request).not.toBe(src.request);
    expect(p.resource).not.toBe(src.resource);
    expect(p.error).not.toBe(src.error);
    expect(b.build().id).toBe('src-1');
  });

  it('fromEvent REPLACES the whole builder state (previous setters are dropped)', () => {
    const b = base().addDetail('old', 1).fromEvent({ id: 'only-id' });
    expect(b.peek().id).toBe('only-id');
    expect(b.peek().details).toBeUndefined();
    expect(b.peek().message).toBeUndefined();
  });
});

describe('T868 · createAuditEvent() factory', () => {
  it('returns a new AuditEventBuilder instance', () => {
    const b = createAuditEvent();
    expect(b).toBeInstanceOf(AuditEventBuilder);
  });

  it('each call returns an independent instance (no shared state)', () => {
    const a = createAuditEvent();
    const c = createAuditEvent();
    expect(a).not.toBe(c);
    a.addDetail('only-a', 1);
    expect(c.peek()).toEqual({});
  });

  it('is chainable exactly like the constructor', () => {
    const e = createAuditEvent()
      .withId('factory-1')
      .withTimestamp(FIXED_NOW)
      .withLevel('info')
      .withCategory('user')
      .withAction('create')
      .withStatus('success')
      .withSeverity('low')
      .withMessage('made')
      .build();
    expect(e.id).toBe('factory-1');
    expect(e.action).toBe('create');
  });
});

describe('T868 · quickAuditEvent() shortcut (time + random are stubbed)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FIXED_NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('fills id / timestamp / level / category / action / status / severity / message', () => {
    const e = quickAuditEvent('business', 'export', 'exported');
    expect(e.timestamp).toEqual(FIXED_NOW);
    expect(e.level).toBe('info');
    expect(e.category).toBe('business');
    expect(e.action).toBe('export');
    expect(e.status).toBe('success');
    expect(e.severity).toBe('low');
    expect(e.message).toBe('exported');
    expect(typeof e.id).toBe('string');
  });

  it('generates an id of the form audit_<base36 timestamp>_<base36 random>', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.123456789);
    const e = quickAuditEvent('system', 'backup', 'b');
    const expectedRandom = (0.123456789).toString(36).substring(2, 15);
    expect(e.id).toBe(
      `audit_${FIXED_NOW.getTime().toString(36)}_${expectedRandom}`,
    );
    expect(e.id.startsWith('audit_')).toBe(true);
    expect(e.id.split('_')).toHaveLength(3);
  });

  it('applies the explicit level / status / severity options', () => {
    const e = quickAuditEvent('security', 'login_failed', 'nope', {
      level: 'error',
      status: 'failure',
      severity: 'critical',
    });
    expect(e.level).toBe('error');
    expect(e.status).toBe('failure');
    expect(e.severity).toBe('critical');
  });

  it('QUIRK: empty-string options fall through to the defaults (truthiness guard)', () => {
    const e = quickAuditEvent('user', 'login', 'hi', {
      level: '' as never,
      status: '' as never,
      severity: '' as never,
      userId: '',
      resourceType: '',
      resourceId: '',
    });
    expect(e.level).toBe('info');
    expect(e.status).toBe('success');
    expect(e.severity).toBe('low');
    expect('user' in e).toBe(false);
    // resourceType '' is falsy but resourceId '' is also falsy → no resource at all
    expect('resource' in e).toBe(false);
  });

  it('maps userId into the user context', () => {
    const e = quickAuditEvent('user', 'login', 'hi', { userId: 'u-9' });
    expect(e.user).toEqual({ userId: 'u-9' });
  });

  it('omits the user context when userId is not provided', () => {
    const e = quickAuditEvent('user', 'login', 'hi');
    expect('user' in e).toBe(false);
  });

  it('maps resourceType / resourceId into the resource context', () => {
    const e = quickAuditEvent('data', 'read', 'r', {
      resourceType: 'order',
      resourceId: 'o-1',
    });
    expect(e.resource).toEqual({ type: 'order', id: 'o-1' });
  });

  it('QUIRK: resourceId alone yields resource.type = "unknown"', () => {
    const e = quickAuditEvent('data', 'read', 'r', { resourceId: 'o-1' });
    expect(e.resource).toEqual({ type: 'unknown', id: 'o-1' });
  });

  it('QUIRK: resourceType alone yields a resource whose id is undefined', () => {
    const e = quickAuditEvent('data', 'read', 'r', { resourceType: 'order' });
    expect(e.resource?.type).toBe('order');
    expect(e.resource?.id).toBeUndefined();
  });

  it('omits the resource context when neither type nor id is provided', () => {
    const e = quickAuditEvent('data', 'read', 'r');
    expect('resource' in e).toBe(false);
  });

  it('produces an event equivalent to the equivalent chained builder', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const quick = quickAuditEvent('compliance', 'approve', 'ok', {
      level: 'warn',
      status: 'partial',
      severity: 'high',
      userId: 'u-2',
      resourceType: 'doc',
      resourceId: 'd-2',
    });
    const chained = createAuditEvent()
      .withId(quick.id)
      .withTimestamp(quick.timestamp)
      .withLevel('warn')
      .withCategory('compliance')
      .withAction('approve')
      .withMessage('ok')
      .withStatus('partial')
      .withSeverity('high')
      .withUser({ userId: 'u-2' })
      .withResource({ type: 'doc', id: 'd-2' })
      .build();
    expect(quick).toEqual(chained);
  });

  it('two quick calls at the same frozen instant get different ids (random part differs)', () => {
    const a = quickAuditEvent('system', 'system_start', 'a');
    const b = quickAuditEvent('system', 'system_start', 'b');
    expect(a.id).not.toBe(b.id);
  });
});
