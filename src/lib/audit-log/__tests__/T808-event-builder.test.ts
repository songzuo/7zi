/**
 * T808 — AuditEventBuilder (event-builder.ts) real-behavior tests.
 * Asserts exact current workspace behavior; quirks locked with comments.
 */
import { describe, it, expect } from 'vitest';
import { AuditEventBuilder, createAuditEvent, quickAuditEvent } from '../event-builder.js';
import type { AuditEvent } from '../types.js';

const TS = new Date('2026-01-02T03:04:05.000Z');
function base(): AuditEventBuilder {
  return new AuditEventBuilder()
    .withId('evt-808').withTimestamp(TS).withLevel('info')
    .withCategory('security').withAction('login')
    .withStatus('success').withSeverity('medium').withMessage('login ok');
}

describe('T808 build() defaults & required validation', () => {
  it('builds with every required field set exactly', () => {
    const e = base().build();
    expect(e.id).toBe('evt-808'); expect(e.timestamp).toBe(TS);
    expect(e.level).toBe('info'); expect(e.category).toBe('security');
    expect(e.action).toBe('login'); expect(e.status).toBe('success');
    expect(e.severity).toBe('medium'); expect(e.message).toBe('login ok');
  });
  it('optional fields are absent (not undefined keys) when unset', () => {
    const e = base().build();
    for (const k of ['actionName','details','user','request','resource','changes','error','correlationId','parentId','tags','metadata','signature'] as const)
      expect(k in e).toBe(false);
  });
  it('empty builder throws listing all 8 missing fields in order', () => {
    expect(() => new AuditEventBuilder().build()).toThrowError(
      'Missing required audit event fields: id, timestamp, level, category, action, status, severity, message');
  });
  it('error lists only the missing subset', () => {
    expect(() => new AuditEventBuilder().withId('x').withMessage('m').build()).toThrowError(
      'Missing required audit event fields: timestamp, level, category, action, status, severity');
  });
  it('QUIRK: empty-string message counts as missing (falsy check, not undefined check)', () => {
    expect(() => base().withMessage('').build()).toThrowError('Missing required audit event fields: message');
  });
  it('QUIRK: empty-string id counts as missing', () => {
    expect(() => base().withId('').build()).toThrowError('Missing required audit event fields: id');
  });
  it('build() does not consume builder — second build succeeds identically', () => {
    const b = base(); expect(b.build()).toEqual(b.build());
  });
});

describe('T808 scalar withX setters & chaining', () => {
  it('every chainable method returns the same instance', () => {
    const b = new AuditEventBuilder();
    expect(b.withId('a')).toBe(b); expect(b.withTimestamp(TS)).toBe(b);
    expect(b.withLevel('debug')).toBe(b); expect(b.withCategory('data')).toBe(b);
    expect(b.withAction('read')).toBe(b); expect(b.withActionName('n')).toBe(b);
    expect(b.withStatus('pending')).toBe(b); expect(b.withSeverity('low')).toBe(b);
    expect(b.withMessage('m')).toBe(b); expect(b.withSignature('s')).toBe(b);
    expect(b.addDetail('k',1)).toBe(b); expect(b.addTag('t')).toBe(b);
    expect(b.addMetadata('k',1)).toBe(b); expect(b.addChange({field:'f'})).toBe(b);
    expect(b.success()).toBe(b); expect(b.reset()).toBe(b);
  });
  it('later withX overwrites earlier value for scalars', () => {
    const e = base().withLevel('error').withMessage('second').withActionName('custom-op').withSignature('sig1').build();
    expect(e.level).toBe('error'); expect(e.message).toBe('second');
    expect(e.actionName).toBe('custom-op'); expect(e.signature).toBe('sig1');
  });
  it('withTimestamp stores the exact Date reference (no copy)', () => {
    expect(base().build().timestamp).toBe(TS);
  });
});

describe('T808 withX(undefined/null/falsy) no-op semantics', () => {
  it('withDetails(undefined) is no-op and preserves prior details', () => {
    expect(base().withDetails({a:1}).withDetails(undefined).build().details).toEqual({a:1});
    expect('details' in base().withDetails(undefined).build()).toBe(false);
  });
  it('withUser/withRequest/withResource(undefined) preserve prior values', () => {
    const e = base().withUser({userId:'u1'}).withUser(undefined)
      .withRequest({requestId:'r1'}).withRequest(undefined)
      .withResource({type:'doc'}).withResource(undefined).build();
    expect(e.user).toEqual({userId:'u1'}); expect(e.request).toEqual({requestId:'r1'});
    expect(e.resource).toEqual({type:'doc'});
  });
  it('withChanges/withError/withCorrelationId/withParentId/withTags/withMetadata(undefined) are no-ops preserving prior', () => {
    const e = base().withChanges([{field:'f',newValue:1}]).withChanges(undefined)
      .withError({message:'boom'}).withError(undefined)
      .withCorrelationId('c1').withCorrelationId(undefined)
      .withParentId('p1').withParentId(undefined)
      .withTags(['a']).withTags(undefined)
      .withMetadata({m:1}).withMetadata(undefined).build();
    expect(e.changes).toEqual([{field:'f',newValue:1}]); expect(e.error).toEqual({message:'boom'});
    expect(e.correlationId).toBe('c1'); expect(e.parentId).toBe('p1');
    expect(e.tags).toEqual(['a']); expect(e.metadata).toEqual({m:1});
  });
  it('QUIRK: withCorrelationId("") falsy no-op, unlike withId("") which assigns then fails build', () => {
    expect('correlationId' in base().withCorrelationId('').build()).toBe(false);
  });
  it('QUIRK: withDetails(null as any) also no-op (truthiness guard)', () => {
    expect('details' in base().withDetails(null as any).build()).toBe(false);
  });
});

describe('T808 details/tags/metadata/changes append semantics', () => {
  it('addDetail accumulates and overwrites same key', () => {
    expect(base().addDetail('a',1).addDetail('b',2).addDetail('a',99).build().details).toEqual({a:99,b:2});
  });
  it('withDetails REPLACES (discards addDetail fields) but shallow-copies input', () => {
    const src = {x:1}; const b = base().addDetail('old',1).withDetails(src);
    src.x = 2; // shallow copy at call time: later input mutation does not leak
    expect(b.build().details).toEqual({x:1});
  });
  it('addTag appends, allows duplicates, preserves order', () => {
    expect(base().addTag('a').addTag('b').addTag('a').build().tags).toEqual(['a','b','a']);
  });
  it('withTags REPLACES prior tags and copies the array', () => {
    const arr = ['z']; const b = base().addTag('a').withTags(arr); arr.push('leak');
    expect(b.build().tags).toEqual(['z']);
  });
  it('addMetadata accumulates/overwrites; withMetadata MERGES (asymmetric with withDetails)', () => {
    const e = base().addMetadata('keep',1).addMetadata('over','old')
      .withMetadata({over:'new',extra:2}).build();
    expect(e.metadata).toEqual({keep:1,over:'new',extra:2});
  });
  it('addChange appends in order; withChanges REPLACES and copies array', () => {
    const arr = [{field:'b',newValue:2}];
    const e = base().addChange({field:'a',oldValue:1,newValue:2}).withChanges(arr).addChange({field:'c'}).build();
    expect(e.changes).toEqual([{field:'b',newValue:2},{field:'c'}]);
  });
  it('QUIRK: addChange stores the caller object reference (pre-build mutation visible via peek())', () => {
    const ch = {field:'f',newValue:1}; const b = base().addChange(ch); ch.newValue = 42;
    // peek() is shallow; the stored change object is the same reference
    expect((b.peek().changes![0] as any).newValue).toBe(42);
    // but build() copies each change ({...c}), so built event is snapshot-ish at build time
    expect(b.build().changes![0].newValue).toBe(42);
  });
});

describe('T808 success/failure/partial + severity shortcuts', () => {
  it('success() sets status=success and defaults level=info when unset', () => {
    const b = new AuditEventBuilder().success();
    expect(b.peek().status).toBe('success'); expect(b.peek().level).toBe('info');
  });
  it('failure()/partial() set status and default level=warn when unset', () => {
    expect(new AuditEventBuilder().failure().peek()).toMatchObject({status:'failure',level:'warn'});
    expect(new AuditEventBuilder().partial().peek()).toMatchObject({status:'partial',level:'warn'});
  });
  it('presets do NOT overwrite an already-set level', () => {
    expect(base().withLevel('error').failure().peek().level).toBe('error');
    expect(base().withLevel('debug').success().peek()).toMatchObject({status:'success',level:'debug'});
  });
  it('QUIRK: failure() then success() keeps level=warn (first preset fills level, later presets only change status)', () => {
    expect(new AuditEventBuilder().failure().success().peek()).toMatchObject({status:'success',level:'warn'});
    expect(new AuditEventBuilder().success().failure().peek()).toMatchObject({status:'failure',level:'info'});
  });
  it('low/medium/highSeverity set only severity, level untouched', () => {
    expect(new AuditEventBuilder().lowSeverity().peek()).toEqual({severity:'low'});
    expect(base().mediumSeverity().peek().level).toBe('info');
    expect(new AuditEventBuilder().highSeverity().peek()).toEqual({severity:'high'});
  });
  it('QUIRK: criticalSeverity() also forces level=critical, overwriting even an explicit level', () => {
    expect(base().withLevel('info').criticalSeverity().peek()).toMatchObject({severity:'critical',level:'critical'});
    expect(base().withLevel('debug').criticalSeverity().build().level).toBe('critical');
  });
  it('withSeverity after criticalSeverity does not reset level', () => {
    expect(base().criticalSeverity().withSeverity('low').peek()).toMatchObject({severity:'low',level:'critical'});
  });
});

describe('T808 peek/reset/clone isolation', () => {
  it('peek() returns snapshot of partial state usable for debugging mid-chain', () => {
    const b = new AuditEventBuilder().withId('x').addTag('t');
    expect(b.peek()).toEqual({id:'x',tags:['t']});
  });
  it('QUIRK: peek() is shallow — mutating peek().details/tags leaks into builder', () => {
    const b = base().withDetails({a:1}).withTags(['t']);
    const p = b.peek(); (p.details as any).a = 99; p.tags!.push('leak');
    expect(b.build().details).toEqual({a:99}); expect(b.build().tags).toEqual(['t','leak']);
  });
  it('reset() clears all state and returns this; builder reusable', () => {
    const b = base().addDetail('a',1);
    expect(b.reset()).toBe(b); expect(b.peek()).toEqual({});
    expect(() => b.build()).toThrow(/Missing required/);
    expect(b.withId('n').withTimestamp(TS).withLevel('info').withCategory('user').withAction('read').withStatus('success').withSeverity('low').withMessage('m').build().id).toBe('n');
  });
  it('clone() copies details/tags/changes/metadata — mutations to clone do not affect original', () => {
    const b = base().addDetail('a',1).addTag('t').addMetadata('m',1).addChange({field:'f',newValue:1});
    const c = b.clone();
    c.addDetail('a',99).addTag('u').addMetadata('m',99).addChange({field:'g'});
    expect(b.build().details).toEqual({a:1}); expect(b.build().tags).toEqual(['t']);
    expect(b.build().metadata).toEqual({m:1}); expect(b.build().changes).toEqual([{field:'f',newValue:1}]);
    expect(c.build().details).toEqual({a:99});
  });
  it('QUIRK: clone() does NOT copy user/request/resource/error — those objects are shared with the clone', () => {
    const b = base().withUser({userId:'u1',roles:['r']}).withResource({type:'doc'});
    const c = b.clone(); c.peek().user!.userId = 'mutated'; // shared ref via clone
    expect(b.build().user!.userId).toBe('mutated');
    c.peek().resource!.type = 'mutated-res'; // clone shares resource object with original
    expect(b.build().resource!.type).toBe('mutated-res');
  });
  it('clone() is a distinct builder and preserves scalar/original state', () => {
    const b = base(); const c = b.clone();
    expect(c).not.toBe(b); expect(c).toBeInstanceOf(AuditEventBuilder);
    c.withMessage('clone-msg'); expect(b.build().message).toBe('login ok'); expect(c.build().message).toBe('clone-msg');
  });
});

describe('T808 build() copy isolation', () => {
  it('mutating builder after build() does not alter the built event (details/tags/metadata/changes)', () => {
    const b = base().addDetail('a',1).addTag('t').addMetadata('m',1).addChange({field:'f',newValue:1});
    const e = b.build();
    b.addDetail('a',99).addTag('u').addMetadata('m',99).addChange({field:'g'});
    expect(e.details).toEqual({a:1}); expect(e.tags).toEqual(['t']);
    expect(e.metadata).toEqual({m:1}); expect(e.changes).toEqual([{field:'f',newValue:1}]);
  });
  it('QUIRK: build() copy is shallow per nested object — user.roles array and resource.metadata are shared references', () => {
    const b = base().withUser({userId:'u',roles:['r1']}).withResource({type:'doc',metadata:{k:1}});
    const e = b.build(); e.user!.roles!.push('leak'); (e.resource!.metadata as any).k = 99;
    expect(b.build().user!.roles).toEqual(['r1','leak']); expect(b.build().resource!.metadata).toEqual({k:99});
  });
  it('two builds return distinct top-level and details objects', () => {
    const b = base().addDetail('a',1); const e1 = b.build(); const e2 = b.build();
    expect(e1).not.toBe(e2); expect(e1.details).not.toBe(e2.details); expect(e1).toEqual(e2);
  });
});

describe('T808 fromEvent partial override', () => {
  it('fromEvent replaces (not merges) prior builder state', () => {
    const b = base().addDetail('old',1).addTag('oldtag');
    b.fromEvent({id:'from'}); expect(b.peek()).toEqual({id:'from'});
  });
  it('fromEvent with partial then completing fields builds correctly', () => {
    const e = new AuditEventBuilder()
      .fromEvent({id:'e1',message:'hi',category:'admin',action:'export',severity:'high'})
      .withTimestamp(TS).withLevel('warn').withStatus('partial').build();
    expect(e).toMatchObject({id:'e1',message:'hi',category:'admin',action:'export',severity:'high',level:'warn',status:'partial'});
  });
  it('fromEvent deep-copies nested containers — later source mutation does not leak', () => {
    const src: Partial<AuditEvent> = {id:'e1',details:{a:1},tags:['t'],changes:[{field:'f',newValue:1}],metadata:{m:1},user:{userId:'u'}};
    const b = new AuditEventBuilder().fromEvent(src);
    (src.details as any).a = 99; src.tags!.push('leak'); src.changes![0].newValue = 99;
    (src.metadata as any).m = 99; src.user!.userId = 'leak';
    const p = b.peek();
    expect(p.details).toEqual({a:1}); expect(p.tags).toEqual(['t']);
    expect(p.changes).toEqual([{field:'f',newValue:1}]); expect(p.metadata).toEqual({m:1}); expect(p.user).toEqual({userId:'u'});
  });
  it('fromEvent returns this for chaining', () => {
    const b = new AuditEventBuilder(); expect(b.fromEvent({id:'x'})).toBe(b);
  });
});

describe('T808 factory functions', () => {
  it('createAuditEvent returns a fresh AuditEventBuilder each call', () => {
    const a = createAuditEvent(); const bb = createAuditEvent();
    expect(a).toBeInstanceOf(AuditEventBuilder); expect(a).not.toBe(bb); expect(a.peek()).toEqual({});
  });
  it('quickAuditEvent defaults: level=info status=success severity=low, generated id & timestamp', () => {
    const before = Date.now(); const e = quickAuditEvent('user','create','made');
    expect(e).toMatchObject({category:'user',action:'create',message:'made',level:'info',status:'success',severity:'low'});
    expect(e.id).toMatch(/^audit_[a-z0-9]+_[a-z0-9]+$/);
    expect(e.timestamp).toBeInstanceOf(Date); expect(e.timestamp.getTime()).toBeGreaterThanOrEqual(before);
    expect(e.timestamp.getTime()).toBeLessThanOrEqual(Date.now());
  });
  it('quickAuditEvent honors all options including userId and resource', () => {
    const e = quickAuditEvent('security','login_failed','denied',{level:'error',status:'failure',severity:'critical',userId:'u9',resourceType:'session',resourceId:'s1'});
    expect(e).toMatchObject({level:'error',status:'failure',severity:'critical',user:{userId:'u9'},resource:{type:'session',id:'s1'}});
  });
  it('QUIRK: quickAuditEvent with only resourceId defaults resource type to "unknown"', () => {
    expect(quickAuditEvent('data','read','r',{resourceId:'d1'}).resource).toEqual({type:'unknown',id:'d1'});
  });
  it('QUIRK: quickAuditEvent with only resourceType sets id property to undefined', () => {
    const r = quickAuditEvent('data','read','r',{resourceType:'doc'}).resource!;
    expect(r.type).toBe('doc'); expect(r.id).toBeUndefined();
  });
  it('quickAuditEvent without options leaves user/resource absent; empty-string options treated as unset (truthiness)', () => {
    const e = quickAuditEvent('user','logout','bye',{userId:'',resourceType:''});
    expect('user' in e).toBe(false); expect('resource' in e).toBe(false); expect(e.level).toBe('info');
  });
  it('quickAuditEvent generates distinct ids across calls', () => {
    expect(quickAuditEvent('user','read','a').id).not.toBe(quickAuditEvent('user','read','a').id);
  });
});

describe('T808 with* shallow-copy of object inputs', () => {
  it('withUser copies top level but shares nested roles array (mutating source roles leaks)', () => {
    const u = {userId:'u1',roles:['r1']}; const b = base().withUser(u); u.roles.push('leak'); u.userId='changed';
    expect(b.build().user).toEqual({userId:'u1',roles:['r1','leak']});
  });
  it('withError/withRequest/withResource copy top level (source top-level mutation does not leak)', () => {
    const err = {message:'boom'}; const req = {requestId:'r1'}; const res = {type:'doc'};
    const b = base().withError(err).withRequest(req).withResource(res);
    err.message='changed'; req.requestId='changed'; res.type='changed';
    const e = b.build(); expect(e.error).toEqual({message:'boom'}); expect(e.request).toEqual({requestId:'r1'}); expect(e.resource).toEqual({type:'doc'});
  });
});
