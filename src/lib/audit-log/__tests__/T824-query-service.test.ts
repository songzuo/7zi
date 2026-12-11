/**
 * T824 — AuditQueryService + QueryBuilder (query-service.ts)
 * In-memory FakeStorage implementing real AuditLogStorage; filter/sort/pagination
 * logic mirrors storage/memory-storage.ts semantics exactly (so service logic runs for real).
 * Service itself does no filtering — it builds/merges options and delegates.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { AuditQueryService, QueryBuilder } from '../query-service.js';
import type {
  AuditEvent, AuditLogStorage, AuditQueryOptions, AuditQueryResult, AuditQueryFilter, AuditStorageStats,
} from '../types.js';

class FakeStorage implements AuditLogStorage {
  public events: AuditEvent[] = [];
  public lastOptions: AuditQueryOptions | undefined;
  public queryCalls = 0;
  async write(e: AuditEvent) { this.events.push(e); }
  async writeBatch(es: AuditEvent[]) { this.events.push(...es); }
  async getById(id: string) { return this.events.find(e => e.id === id) ?? null; }
  async delete(id: string) { const n = this.events.length; this.events = this.events.filter(e => e.id !== id); return this.events.length !== n; }
  async deleteByFilter(f: AuditQueryFilter) { const before = this.events.length; this.events = this.events.filter(e => !this.matches(e, f)); return before - this.events.length; }
  async getStats(): Promise<AuditStorageStats> {
    const byCategory: any = {}, byLevel: any = {};
    for (const e of this.events) { byCategory[e.category] = (byCategory[e.category] ?? 0) + 1; byLevel[e.level] = (byLevel[e.level] ?? 0) + 1; }
    return { totalEvents: this.events.length, storageSize: 0, earliestEvent: this.events[0]?.timestamp, latestEvent: this.events[this.events.length-1]?.timestamp, byCategory, byLevel };
  }
  async cleanup() { return 0; }
  async close() {}

  private matches(event: AuditEvent, filter: AuditQueryFilter): boolean {
    if (filter.timeRange) {
      const t = new Date(event.timestamp).getTime();
      if (t < new Date(filter.timeRange.start).getTime() || t > new Date(filter.timeRange.end).getTime()) return false;
    }
    if (filter.userIds?.length && (!event.user || !filter.userIds.includes(event.user.userId))) return false;
    if (filter.usernames?.length && (!event.user || !filter.usernames.includes(event.user.username || ''))) return false;
    if (filter.organizationIds?.length && (!event.user || !filter.organizationIds.includes(event.user.organizationId || ''))) return false;
    if (filter.levels?.length && !filter.levels.includes(event.level)) return false;
    if (filter.categories?.length && !filter.categories.includes(event.category)) return false;
    if (filter.actions?.length && !filter.actions.includes(event.action)) return false;
    if (filter.statuses?.length && !filter.statuses.includes(event.status)) return false;
    if (filter.severities?.length && !filter.severities.includes(event.severity)) return false;
    if (filter.resourceTypes?.length && (!event.resource || !filter.resourceTypes.includes(event.resource.type))) return false;
    if (filter.resourceIds?.length && (!event.resource || !event.resource.id || !filter.resourceIds.includes(event.resource.id))) return false;
    if (filter.searchQuery) {
      const q = filter.searchQuery.toLowerCase();
      const text = [event.message, event.user?.username || '', event.user?.email || '', event.resource?.name || '', JSON.stringify(event.details || {})].join(' ').toLowerCase();
      if (!text.includes(q)) return false;
    }
    if (filter.tags?.length && (!event.tags || !filter.tags.some(t => event.tags!.includes(t)))) return false;
    if (filter.sessionIds?.length && (!event.user || !filter.sessionIds.includes(event.user.sessionId || ''))) return false;
    if (filter.correlationId && event.correlationId !== filter.correlationId) return false;
    if (filter.clientIps?.length && (!event.request || !filter.clientIps.includes(event.request.clientIp || ''))) return false;
    return true;
  }
  private sortEvents(events: AuditEvent[], sort: { field: string; order: 'asc'|'desc' }) {
    return [...events].sort((a,b) => {
      let av: number|string = 0, bv: number|string = 0;
      switch (sort.field) {
        case 'timestamp': av = new Date(a.timestamp).getTime(); bv = new Date(b.timestamp).getTime(); break;
        case 'level': { const L=['debug','info','warn','error','critical']; av=L.indexOf(a.level); bv=L.indexOf(b.level); break; }
        case 'severity': { const S=['low','medium','high','critical']; av=S.indexOf(a.severity); bv=S.indexOf(b.severity); break; }
        case 'category': av=a.category; bv=b.category; break;
      }
      const c = av < bv ? -1 : av > bv ? 1 : 0;
      return sort.order === 'asc' ? c : -c;
    });
  }
  async query(options: AuditQueryOptions): Promise<AuditQueryResult> {
    this.lastOptions = options; this.queryCalls++;
    const start = Date.now();
    let filtered = this.events.filter(e => this.matches(e, options.filter || {}));
    if (options.sort) filtered = this.sortEvents(filtered, options.sort);
    else filtered = [...filtered].sort((a,b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    const total = filtered.length;
    const pagination = options.pagination || { page: 1, pageSize: 50 };
    const startIndex = (pagination.page - 1) * pagination.pageSize;
    const paginated = filtered.slice(startIndex, startIndex + pagination.pageSize);
    const processed = paginated.map(e => {
      const p = { ...e };
      if (options.includeDetails === false) delete p.details;
      if (options.includeChanges === false) delete p.changes;
      if (options.includeMetadata === false) delete p.metadata;
      return p;
    });
    return { data: processed, total, page: pagination.page, pageSize: pagination.pageSize, totalPages: Math.ceil(total / pagination.pageSize), duration: Date.now() - start };
  }
}

function ev(partial: Partial<AuditEvent> & { id: string }): AuditEvent {
  return {
    timestamp: new Date('2026-01-01T00:00:00.000Z'), level: 'info', category: 'user', action: 'create',
    status: 'success', severity: 'low', message: `msg-${partial.id}`, ...partial,
  } as AuditEvent;
}

const DATA: AuditEvent[] = [
  ev({ id:'e1', timestamp:new Date('2026-01-01T00:00:00Z'), level:'info', category:'user', action:'create', status:'success', severity:'low', message:'Document created', user:{userId:'u1',username:'john',email:'john@x.com',sessionId:'s1',organizationId:'o1'}, request:{clientIp:'1.1.1.1'}, resource:{type:'document',id:'d1',name:'Q1 Report'}, correlationId:'c1', tags:['a','b'], details:{note:'Alpha'}, changes:[{field:'f'}], metadata:{m:1} }),
  ev({ id:'e2', timestamp:new Date('2026-01-01T00:00:00Z'), level:'warn', category:'security', action:'login_failed', status:'failure', severity:'high', message:'Brute FORCE attempt', user:{userId:'u2',username:'jane',sessionId:'s2'}, request:{clientIp:'2.2.2.2'}, resource:{type:'session',id:'s2',name:'Login Session'}, correlationId:'c2', tags:['security'] }),
  ev({ id:'e3', timestamp:new Date('2026-01-02T00:00:00Z'), level:'error', category:'admin', action:'config_change', status:'success', severity:'critical', message:'Config updated', user:{userId:'u1',username:'john',sessionId:'s1',organizationId:'o1'}, request:{clientIp:'1.1.1.1'}, resource:{type:'config',id:'c1'}, correlationId:'c1', tags:['admin'] }),
  ev({ id:'e4', timestamp:new Date('2026-01-03T00:00:00Z'), level:'info', category:'data', action:'export', status:'partial', severity:'medium', message:'Data exported', user:{userId:'u3',username:'amy'}, resource:{type:'document',id:'d2',name:'Dataset'} }),
  ev({ id:'e5', timestamp:new Date('2026-01-04T00:00:00Z'), level:'debug', category:'system', action:'system_start', status:'success', severity:'low', message:'System started' }),
  ev({ id:'e6', timestamp:new Date('2026-01-05T00:00:00Z'), level:'critical', category:'security', action:'permission_grant', status:'failure', severity:'critical', message:'Privilege escalated', user:{userId:'u2',username:'jane',sessionId:'s2'}, request:{clientIp:'2.2.2.2'} }),
  ev({ id:'e7', timestamp:new Date('2026-01-06T00:00:00Z'), level:'warn', category:'user', action:'update', status:'pending', severity:'medium', message:'Profile update pending', user:{userId:'u1',username:'john'} }),
  ev({ id:'e8', timestamp:new Date('2026-01-07T00:00:00Z'), level:'info', category:'business', action:'approve', status:'success', severity:'high', message:'Request approved', user:{userId:'u3',username:'amy',email:'amy@x.com'} }),
];

let storage: FakeStorage; let svc: AuditQueryService;
beforeEach(async () => { storage = new FakeStorage(); await storage.writeBatch(DATA.map(e => ({...e}))); svc = new AuditQueryService(storage); });
const ids = (r: AuditQueryResult) => r.data.map(e => e.id);

describe('AuditQueryService filters', () => {
  it('query({}) returns all with default pagination shape per-field', async () => {
    const r = await svc.query({});
    expect(r.total).toBe(8); expect(r.page).toBe(1); expect(r.pageSize).toBe(50); expect(r.totalPages).toBe(1);
    expect(typeof r.duration).toBe('number'); expect(r.data.length).toBe(8);
  });
  it('default sort is timestamp desc, ties keep insertion order (e1 before e2)', async () => {
    const r = await svc.query({}); expect(ids(r)).toEqual(['e8','e7','e6','e5','e4','e3','e1','e2']);
  });
  it('levels filter via query', async () => { expect(ids(await svc.query({filter:{levels:['warn']}})).sort()).toEqual(['e2','e7']); });
  it('unknown level -> empty, no throw (malformed enum locked)', async () => {
    const r = await svc.query({filter:{levels:['bogus'] as any}}); expect(r.total).toBe(0); expect(r.data).toEqual([]); expect(r.totalPages).toBe(0);
  });
  it('getByCategory', async () => { const r = await svc.getByCategory('security'); expect(ids(r).sort()).toEqual(['e2','e6']); expect(r.data.every(e=>e.category==='security')).toBe(true); });
  it('getByAction', async () => { expect(ids(await svc.getByAction('export'))).toEqual(['e4']); });
  it('getByUserId', async () => { const r = await svc.getByUserId('u1'); expect(r.total).toBe(3); expect(ids(r).sort()).toEqual(['e1','e3','e7']); });
  it('getByUserId unknown -> empty result shape', async () => { const r = await svc.getByUserId('nobody'); expect(r).toMatchObject({total:0,page:1,pageSize:50,totalPages:0}); expect(r.data).toEqual([]); });
  it('getByResource type only', async () => { expect(ids(await svc.getByResource('document')).sort()).toEqual(['e1','e4']); });
  it('getByResource type+id', async () => { expect(ids(await svc.getByResource('document','d2'))).toEqual(['e4']); });
  it('getByResource empty-string id is falsy -> ignored (locked quirk)', async () => { expect((await svc.getByResource('document','')).total).toBe(2); });
  it('statuses filter (failure)', async () => { expect(ids(await svc.query({filter:{statuses:['failure']}})).sort()).toEqual(['e2','e6']); });
  it('severities filter (critical)', async () => { expect(ids(await svc.query({filter:{severities:['critical']}})).sort()).toEqual(['e3','e6']); });
  it('multiple values in one filter are OR', async () => { expect(ids(await svc.query({filter:{categories:['admin','data']}})).sort()).toEqual(['e3','e4']); });
  it('different filter fields are AND', async () => { expect(ids(await svc.query({filter:{categories:['security'],statuses:['failure'],severities:['critical']}}))).toEqual(['e6']); });
  it('getBySessionId / getByCorrelationId / getByClientIp', async () => {
    expect(ids(await svc.getBySessionId('s1')).sort()).toEqual(['e1','e3']);
    expect(ids(await svc.getByCorrelationId('c1')).sort()).toEqual(['e1','e3']);
    expect(ids(await svc.getByClientIp('2.2.2.2')).sort()).toEqual(['e2','e6']);
  });
  it('getById hit and miss', async () => { expect((await svc.getById('e5'))?.id).toBe('e5'); expect(await svc.getById('nope')).toBeNull(); });
});

describe('time range boundaries (inclusive both ends)', () => {
  it('start==event and end==event both included', async () => {
    const r = await svc.getByTimeRange(new Date('2026-01-01T00:00:00Z'), new Date('2026-01-02T00:00:00Z'));
    expect(ids(r).sort()).toEqual(['e1','e2','e3']);
  });
  it('start==end only that instant', async () => {
    const r = await svc.getByTimeRange(new Date('2026-01-03T00:00:00Z'), new Date('2026-01-03T00:00:00Z'));
    expect(ids(r)).toEqual(['e4']);
  });
  it('inverted range (start>end) -> empty, no throw', async () => {
    const r = await svc.getByTimeRange(new Date('2026-01-05T00:00:00Z'), new Date('2026-01-01T00:00:00Z')); expect(r.total).toBe(0);
  });
  it('range excluding all -> empty', async () => { expect((await svc.getByTimeRange(new Date('2020-01-01'),new Date('2020-01-02'))).total).toBe(0); });
});

describe('keyword search semantics', () => {
  it('case-insensitive on message', async () => { expect(ids(await svc.search('force'))).toEqual(['e2']); expect(ids(await svc.search('FORCE'))).toEqual(['e2']); });
  it('matches username and email', async () => { expect((await svc.search('JANE')).total).toBe(2); expect(ids(await svc.search('amy@x.com'))).toEqual(['e8']); });
  it('matches resource name and details JSON', async () => { expect(ids(await svc.search('dataset'))).toEqual(['e4']); expect(ids(await svc.search('alpha'))).toEqual(['e1']); });
  it('does NOT search fields outside message/user/resource/details (category name not searched)', async () => {
    // 'security' appears as category for e2/e6 but not in searchable text (e2 tags not searched either)
    const r = await svc.search('security'); expect(r.total).toBe(0);
  });
  it('empty search string disables filter (falsy check locked)', async () => { expect((await svc.search('')).total).toBe(8); });
  it('no-match keyword -> empty', async () => { expect((await svc.search('zzzz')).total).toBe(0); });
});

describe('mergeOptions semantics (workspace source)', () => {
  it('caller filter on different key coexists with primary', async () => {
    const r = await svc.getByUserId('u1', { filter: { categories: ['admin'] } });
    expect(ids(r)).toEqual(['e3']); expect(storage.lastOptions?.filter).toMatchObject({ userIds:['u1'], categories:['admin'] });
  });
  it('caller filter same key overwrites primary (locked)', async () => {
    const r = await svc.getByUserId('u1', { filter: { userIds: ['u2'] } });
    expect(ids(r).sort()).toEqual(['e2','e6']); expect(storage.lastOptions?.filter?.userIds).toEqual(['u2']);
  });
  it('caller sort/pagination preserved through merge', async () => {
    const r = await svc.getByUserId('u1', { sort:{field:'timestamp',order:'asc'}, pagination:{page:1,pageSize:2} });
    expect(ids(r)).toEqual(['e1','e3']); expect(r.total).toBe(3); expect(r.totalPages).toBe(2);
  });
  it('getFailedOperations default sort timestamp desc passed to storage', async () => {
    const r = await svc.getFailedOperations(); expect(ids(r)).toEqual(['e6','e2']); expect(storage.lastOptions?.sort).toEqual({field:'timestamp',order:'desc'});
  });
  it('getFailedOperations caller sort overwrites default', async () => {
    const r = await svc.getFailedOperations({ sort:{field:'timestamp',order:'asc'} }); expect(ids(r)).toEqual(['e2','e6']);
  });
  it('getSecurityEvents / getAdminOperations', async () => {
    expect(ids(await svc.getSecurityEvents())).toEqual(['e6','e2']);
    expect(ids(await svc.getAdminOperations())).toEqual(['e3']);
    expect(storage.lastOptions?.sort).toEqual({field:'timestamp',order:'desc'});
  });
});

describe('ordering', () => {
  it('sortBy timestamp asc', async () => { expect(ids(await svc.query({sort:{field:'timestamp',order:'asc'}}))).toEqual(['e1','e2','e3','e4','e5','e6','e7','e8']); });
  it('ties on timestamp asc keep insertion order', async () => { const r = await svc.query({sort:{field:'timestamp',order:'asc'}}); expect(ids(r).slice(0,2)).toEqual(['e1','e2']); });
  it('sort by severity asc uses ordinal low<medium<high<critical', async () => {
    const r = await svc.query({sort:{field:'severity',order:'asc'}}); expect(r.data[0].severity).toBe('low'); expect(r.data[r.data.length-1].severity).toBe('critical');
  });
  it('sort by level desc', async () => { const r = await svc.query({sort:{field:'level',order:'desc'}}); expect(r.data[0].level).toBe('critical'); });
  it('unknown sort field -> all zero comparisons, stable original order (locked)', async () => {
    const r = await svc.query({sort:{field:'bogus',order:'asc'}}); expect(ids(r)).toEqual(['e1','e2','e3','e4','e5','e6','e7','e8']);
  });
});

describe('pagination edges', () => {
  it('page2 size3', async () => { const r = await svc.query({sort:{field:'timestamp',order:'asc'},pagination:{page:2,pageSize:3}}); expect(ids(r)).toEqual(['e4','e5','e6']); expect(r).toMatchObject({page:2,pageSize:3,total:8,totalPages:3}); });
  it('last partial page', async () => { const r = await svc.query({sort:{field:'timestamp',order:'asc'},pagination:{page:3,pageSize:3}}); expect(ids(r)).toEqual(['e7','e8']); });
  it('page beyond end -> empty data but total/totalPages intact', async () => { const r = await svc.query({pagination:{page:99,pageSize:10}}); expect(r.data).toEqual([]); expect(r.total).toBe(8); expect(r.totalPages).toBe(1); });
  it('pageSize larger than total', async () => { const r = await svc.query({pagination:{page:1,pageSize:100}}); expect(r.data.length).toBe(8); expect(r.totalPages).toBe(1); });
  it('pageSize 0 locked: slice empty, totalPages Infinity via ceil(total/0)', async () => {
    const r = await svc.query({pagination:{page:1,pageSize:0}}); expect(r.data).toEqual([]); expect(r.total).toBe(8); expect(r.totalPages).toBe(Infinity);
  });
  it('negative page locked: pageSize2 page0 -> slice(-2,0) empty, page echoed 0', async () => {
    const r = await svc.query({pagination:{page:0,pageSize:2}}); expect(r.data).toEqual([]); expect(r.page).toBe(0); expect(r.totalPages).toBe(4);
  });
  it('negative pageSize locked: slice(0,-1) drops last (service does no validation)', async () => {
    const r = await svc.query({sort:{field:'timestamp',order:'asc'},pagination:{page:1,pageSize:-1}}); expect(r.data.length).toBe(7); expect(ids(r)).not.toContain('e8');
  });
});

describe('QueryBuilder', () => {
  it('buildQuery returns QueryBuilder; all setters return this (chain identity)', () => {
    const b = svc.buildQuery(); expect(b).toBeInstanceOf(QueryBuilder);
    expect(b.categories('user')).toBe(b); expect(b.userIds('u1')).toBe(b); expect(b.levels('info')).toBe(b);
    expect(b.sortBy('timestamp')).toBe(b); expect(b.paginate(1,10)).toBe(b); expect(b.search('x')).toBe(b);
  });
  it('chained filters AND together on execute', async () => {
    const r = await svc.buildQuery().categories('security').statuses('failure').severities('high').execute(); expect(ids(r)).toEqual(['e2']);
  });
  it('repeated same setter overwrites, does NOT append (locked)', async () => {
    const r = await svc.buildQuery().categories('user').categories('security').execute(); expect(ids(r).sort()).toEqual(['e2','e6']);
    expect(storage.lastOptions?.filter?.categories).toEqual(['security']);
  });
  it('userIds() with no args sets [] -> storage treats empty as no-filter (locked)', async () => {
    const r = await svc.buildQuery().userIds().execute(); expect(r.total).toBe(8); expect(storage.lastOptions?.filter?.userIds).toEqual([]);
  });
  it('sortBy default order is desc', async () => { await svc.buildQuery().sortBy('timestamp').execute(); expect(storage.lastOptions?.sort).toEqual({field:'timestamp',order:'desc'}); });
  it('execute defaults include* true explicitly', async () => {
    await svc.buildQuery().execute(); expect(storage.lastOptions).toMatchObject({includeDetails:true,includeChanges:true,includeMetadata:true});
  });
  it('include* false strips fields in result (Fake mirrors memory storage)', async () => {
    const r = await svc.buildQuery().userIds('u1').categories('user').actions('create').includeDetailsField(false).includeChangesField(false).includeMetadataField(false).execute();
    expect(r.data[0].details).toBeUndefined(); expect(r.data[0].changes).toBeUndefined(); expect(r.data[0].metadata).toBeUndefined();
  });
  it('no reset/build method exists (locked API surface)', () => {
    const b:any = svc.buildQuery(); expect(typeof b.reset).toBe('undefined'); expect(typeof b.build).toBe('undefined');
  });
  it('repeated execute reuses accumulated state; mutating between executes affects next (no snapshot)', async () => {
    const b = svc.buildQuery().categories('user');
    expect((await b.execute()).total).toBe(2);
    b.categories('security'); expect((await b.execute()).total).toBe(2); // different set, same count
    expect(ids(await b.execute()).sort()).toEqual(['e2','e6']);
  });
  it('two builders from same service are independent', async () => {
    const a = svc.buildQuery().categories('user'); const b = svc.buildQuery().categories('admin');
    expect(ids(await a.execute()).sort()).toEqual(['e1','e7']); expect(ids(await b.execute())).toEqual(['e3']);
  });
  it('count() and exists()', async () => {
    expect(await svc.buildQuery().categories('security').count()).toBe(2);
    expect(await svc.buildQuery().categories('security').exists()).toBe(true);
    expect(await svc.buildQuery().categories('nope').exists()).toBe(false);
  });
  it('first() returns first and MUTATES pagination to {1,1} permanently (locked quirk)', async () => {
    const b = svc.buildQuery().sortBy('timestamp','asc');
    expect((await b.first())?.id).toBe('e1');
    const after = await b.all(); expect(after.length).toBe(1); expect(after[0].id).toBe('e1');
  });
  it('first() on empty -> null', async () => { expect(await svc.buildQuery().categories('nope').first()).toBeNull(); });
  it('all() returns data array only', async () => { const a = await svc.buildQuery().userIds('u1').all(); expect(Array.isArray(a)).toBe(true); expect(a.length).toBe(3); });
  it('direct QueryBuilder constructor + tags/org/usernames/clients filters', async () => {
    expect(ids(await new QueryBuilder(storage).tags('admin').execute())).toEqual(['e3']);
    expect((await new QueryBuilder(storage).organizationIds('o1').execute()).total).toBe(2);
    expect((await new QueryBuilder(storage).usernames('jane').execute()).total).toBe(2);
    expect((await new QueryBuilder(storage).clientIps('1.1.1.1').execute()).total).toBe(2);
    expect((await new QueryBuilder(storage).levels('warn').actions('update').execute()).total).toBe(1);
  });
  it('builder timeRange/search/correlationId/sessionIds/resource setters', async () => {
    expect((await svc.buildQuery().timeRange(new Date('2026-01-06'),new Date('2026-01-07')).execute()).total).toBe(2);
    expect(ids(await svc.buildQuery().search('approved').execute())).toEqual(['e8']);
    expect((await svc.buildQuery().correlationId('c1').execute()).total).toBe(2);
    expect((await svc.buildQuery().sessionIds('s2').execute()).total).toBe(2);
    expect((await svc.buildQuery().resourceTypes('document').resourceIds('d1').execute()).total).toBe(1);
  });
});

describe('FakeStorage interface completeness (service delegation)', () => {
  it('query() passes options object through verbatim (identity of contents)', async () => {
    const opts: AuditQueryOptions = { filter:{categories:['user']}, pagination:{page:1,pageSize:5} };
    await svc.query(opts); expect(storage.lastOptions).toEqual(opts); expect(storage.queryCalls).toBe(1);
  });
  it('empty storage -> empty result shape', async () => {
    const empty = new AuditQueryService(new FakeStorage()); const r = await empty.query({});
    expect(r).toMatchObject({total:0,page:1,pageSize:50,totalPages:0}); expect(r.data).toEqual([]);
  });
});
