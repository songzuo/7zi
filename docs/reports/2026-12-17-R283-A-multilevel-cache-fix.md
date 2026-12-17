# R283-A MultilevelCache Fix Report

**Date:** 2026-12-17  
**Task:** `src/lib/cache/MultiLevelCache.ts` — fix warmup truncation & tag-lost expiry, plus optional cleanups.  
**New file:** `src/lib/cache/__tests__/multilevel-r283.test.ts` (23 tests).  
**Report path:** `docs/reports/2026-12-17-R283-A-multilevel-cache-fix.md`

---

## 1. Probe — real behavior before the fix

A temporary probe file (`src/lib/cache/__tests__/probe-r283.test.ts`) was written first to confirm the actual runtime shape **before** any edits. It was removed afterwards.

| # | Scenario | Before (buggy) | After (fixed) |
|---|----------|----------------|---------------|
| 1 | `warmup(keys=100, batchSize=100, concurrency=10)` | `fetchFn` called **10 times** (only first 10 per batch → 90% dropped); `size()=10`. | `fetchFn` called **100 times**; `size()=100`. |
| 2 | `warmup(keys=1000, ...)` | `fetchFn` called **100 times** (one per batch, not all 1000). | `fetchFn` called **1000 times**; `size()=1000`. |
| 3 | `maxInflight` while running | `maxInflight=5` (capped by `batch.slice(0, concurrency)`, i.e. 5 out of 20 keys processed simultaneously even though batch had 20). | Worker-pool run keeps concurrent tasks ≤ `concurrency` (tested with `concurrency=4`, `maxInflight≤4`). |
| 4 | `fetchFn` throws on some keys | Whole `warmup()` aborted → only 2 keys loaded, `size()=1`. | Single-key failure is caught; other keys still loaded; `failed++` counted. |
| 5 | Overwrite same key twice | `memoryUsage` doubled (16 instead of 8) because `set` added size each time without subtracting old. | `memoryUsage` restored to single value (8). |
| 6 | Expired entry via `get`: memoryUsage leak | After `vi.advanceTimersByTime(101)`, `get('a')` returned null but `memoryUsage` stayed at 8 and `entries` stayed at 1. | After expired `get`, `memoryUsage=0`, `entries=0`. |
| 7 | `invalidateByTag('hot')` leaves tagged expired key | Keys after call = `['exp']` (the expired+tagged key never deleted), `size()=1`. | Keys after call = `[]` (both expired+tagged and live+tagged removed). |
| 8 | `clear()` left stats stale | After `clear()`, `hits=1, misses=1, hitRate=1, avgAccessTime=old`. | All four reset to 0; `lastReset=Date.now()`. |
| 9 | `updateAccessTime` divide-by-zero | When `total(hits+misses)=0` → `avgAccessTime=NaN`. | Guarded: if `total<=0`, set `avgAccessTime=0` and return. |

### Probe command (pre-fix)

```ts
// src/lib/cache/__tests__/probe-r283.test.ts   (temporary, now removed)
```

### Probe command (post-fix)

```bash
npx vitest run src/lib/cache/__tests__/multilevel-r283.test.ts
```

All 23 assertions pass.

---

## 2. Changes in `src/lib/cache/MultiLevelCache.ts`

### A. L1Cache — expired-get consistency
- `get()`'s expired branch previously did `this.entries.delete(key)` directly, leaving `stats.memoryUsage` and `stats.entries` inconsistent.
- **Fix:** call `await this.delete(key)` so both map removal and stat decrement happen together.

### B. L1Cache — overwrite double-counting
- `set()` added `this.stats.memoryUsage += size` every time a key existed, so overwriting `'k'` twice inflated usage by 2×.
- **Fix:** subtract `previous.size` before adding the new one.

### C. L1Cache — `clear()` stat reset
- `clear()` only cleared `entries` and `memoryUsage`.
- **Fix:** also reset `hits`, `misses`, `hitRate`, `avgAccessTime`, `lastReset`.

### D. L1Cache — `updateAccessTime` divide-by-zero guard
- `updateAccessTime` computed `(avg* (total-1) + duration) / total`; if `total==0` → `NaN`.
- **Fix:** guard `if (total <= 0) { avgAccessTime = 0; return }`.

### E. New public method `peekEntry<T>`
- Read-only accessor returning raw entry (including expired) without touching stats.
- Used by `invalidateByTag` to detect tags on expired entries that `getEntry` would have reported as `null`.

### F. `invalidateByTag` — use `peekEntry`
- Old code: `const entry = await this.l1.getEntry(key)`. For an expired entry `getEntry` returns `null` → tag never seen → key never deleted → memory leak.
- **Fix:** `const entry = this.l1.peekEntry(key)`. Then `entry?.tags?.includes(tag) ? await this.delete(key) : continue`.

### G. `warmup` — worker pool instead of `slice(0, concurrency)`
- Old: `batch.slice(0, concurrency).map(...)` truncated each batch, silently dropping keys beyond `concurrency` per batch (≈90% loss at default `batchSize=100, concurrency=10`).
- **Fix:** process each batch through a small worker pool whose size is capped at `Math.min(concurrency, batch.length)`. Every key in the batch is fetched/set exactly once; failures are isolated per key; progress counter counts every attempted key.

### H. Optional cleanup
- `L1Cache.set()` now subtracts prior size on overwrite.
- `L1Cache.clear()` resets `hits/misses/hitRate/avgAccessTime/lastReset`.
- `updateAccessTime` defensive zero-guard.

---

## 3. Verification

### Tests
- `npx vitest run src/lib/cache/__tests__/multilevel-r283.test.ts` — **23 passed**.
- `npx vitest run src/lib/cache/` — **727 passed** (18 files).
- Existing suite (627 baseline tests) unaffected — no breakage.

### Coverage (MultiLevelCache.ts)
| Run | Stmts % | Branch % | Funcs % | Lines % |
|-----|--------|----------|---------|--------|
| Baseline (original code, existing tests) | 98.83 | 89.47 | 100 | 98.78 |
| After fix + new tests | 98.52 | 94.39 | 100 | 98.46 |

### Type check
- `node scripts/type-check-tests.mjs --only src/lib/cache` — **0 errors** in my files (baseline was 0).
- The remaining 68 errors are in `redis-store-r283.test.ts` and `redis-cluster-client-r283.test.ts` under `src/lib/cache/distributed/` and `cache-aside/` — these are **worker B's** deliverables (untracked `??` files, marked "他人在制品 — 不动"). My changes introduce none.

### Test checklist (from task book)
- [x] 100+ key warmup, no drops.
- [x] Concurrent upper bound enforced (workers ≤ concurrency).
- [x] `fetchFn` throw does not abort whole round.
- [x] Expired tagged key cleaned by `invalidateByTag`.
- [x] `clear()` resets hits/misses/hitRate/avgAccessTime.
- [x] Memory usage stays consistent after overwrite/delete/expire.
- [x] No NaN in `avgAccessTime`.
- [x] `peekEntry` exists and returns raw entry incl. expired.
- [x] `invalidateByTag` uses `peekEntry` to catch expired tagged keys.

---

## 4. Backup & git

- Pre-edit backup: `/tmp/R283-A-backup/MultiLevelCache.ts` (cp before edit).
- Patch: `/tmp/R283-A.patch` (git diff HEAD > /tmp/R283-A.patch).
- Modified file: `src/lib/cache/MultiLevelCache.ts` (single file).
- New file: `src/lib/cache/__tests__/multilevel-r283.test.ts`.
- No commits made (per AGENTS.md iron law —主管统一提交). Verify with `git status --short`:
  - `M` lines are unrelated workers' changes (left untouched).
  - `??` untracked files: only my new test file and the pre-existing ones listed above.

---

## 5. Notes for the main agent

- Task A scope: **only** `src/lib/cache/MultiLevelCache.ts` + new `__tests__/multilevel-r283.test.ts`. Other `src/lib/cache/**` files remain read-only.
- I created a temporary probe file `probe-r283.test.ts` which has been removed; do not forget to remove it before committing.
- Worker B's parallel work produced `redis-store-r283.test.ts` and `redis-cluster-client-r283.test.ts` inside `src/lib/cache/.../distributed/` and `cache-aside/` — those are tracked by them, not mine. Do not touch or commit them.
- Full verification commands (run once more before handover):
  ```bash
  npx vitest run src/lib/cache/__tests__/multilevel-r283.test.ts
  npx vitest run src/lib/cache/
  node scripts/type-check-tests.mjs --only src/lib/cache
  ```
