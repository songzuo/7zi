# Search 域文档（`src/lib/search/**` + `src/lib/search-filter.ts`）

> **文档状态**：由 T319 子代理基于源码实测生成（2026-11-01）。
> 源码版本：`src/lib/search/*`（9 个模块）、`src/lib/search-filter.ts`、`src/types/search-filter.ts`。
> **标注约定**：
> - ✅ **当前实现事实** = 从源码逐行读出、可直接依赖的行为。
> - ⚠️ **待确认** = 与 T315（search 域修复）正在进行的改动相关，修复完成后需由主管回填。

---

## 1. 模块定位与职责

Search 域负责 7zi 平台的全库搜索能力，分三层：

| 层 | 文件 | 职责 |
|---|---|---|
| **L1 纯函数层** | `src/lib/search-filter.ts` | 无依赖的通用搜索/过滤/排序工具函数，组件层直接调用 |
| **L2 能力层** | `src/lib/search/advanced-search.ts`、`multi-field-search.ts`、`sort-filter.ts`、`history-manager.ts`、`debounce.ts` | Fuse.js 索引管理、多字段加权搜索、排序过滤、搜索历史、防抖节流 |
| **L3 引擎层** | `src/lib/search/unified-search.ts`、`sqlite-fts.ts`、`index-manager.ts` | 统一搜索引擎抽象（memory/fuse/sqlite-fts 三引擎）、SQLite FTS5 全文索引、全局索引管理 |

**消费方（API / UI）**：
- `src/app/api/search/route.ts` → `getGlobalSearchManager()`（L2 AdvancedSearchManager）
- `src/app/api/search/v2/route.ts` → `getGlobalUnifiedSearchManager()`（L3 UnifiedSearchManager）
- `src/app/api/search/history/route.ts`
- UI：`src/components/search/GlobalSearch.tsx`、`SearchResults.tsx`、`SearchHistory.tsx`、`src/components/SearchFilter.tsx`、`src/components/TaskBoardSearch.tsx`

---

## 2. 公开 API 签名表（实测）

### 2.1 `src/lib/search-filter.ts` — L1 纯函数层

| 导出 | 签名 | 说明 |
|---|---|---|
| `searchItems` | `searchItems<T extends object>(items: T[], query: string, config: SearchConfig = { target: 'all' }): SearchResult<T>[]` | 主搜索入口，返回带 `score`/`matchedFields`/`highlights` 的结果 |
| `highlightSearchTerm` | `highlightSearchTerm(text: string, query: string, config: Partial<SearchConfig> = {}): string` | 返回带高亮标记（`<mark>`）的文本 |
| `applyFilters` | `applyFilters<T extends object>(items: T[], filters: FilterConfig<T>[], activeFilters: ActiveFilters<T>): T[]` | 按 `ActiveFilters` 过滤，无活动过滤器时原样返回 |
| `extractFilterOptions` | `extractFilterOptions<T extends object>(items: T[], field: keyof T): FilterOption[]` | 从数据集抽取某字段的可用取值 |
| `extractLabelOptions` | `extractLabelOptions(issues: Array<{ labels?: Array<{ name: string; color: string }> }>): FilterOption[]` | 标签选项抽取 |
| `extractAssigneeOptions` | `extractAssigneeOptions(issues: Array<{ assignee?: { login: string; avatar_url: string } \| null }>): FilterOption[]` | 负责人选项抽取 |
| `applySort` | `applySort<T extends object>(items: T[], sortConfig: SortConfig<T>): T[]` | 排序；使用自定义 comparator 时走缓存 |
| `toggleSortDirection` | `toggleSortDirection(direction: 'asc' \| 'desc'): 'asc' \| 'desc'` | asc↔desc 切换 |
| `applySearchFilterSort` | `applySearchFilterSort<T extends object>(items: T[], query: string, filters: FilterConfig<T>[], activeFilters: ActiveFilters<T>, sortConfig?: SortConfig<T>, searchConfig?: SearchConfig)` | 搜索→过滤→排序 组合管道 |
| `hasActiveFilters` | `hasActiveFilters(activeFilters: ActiveFilters): boolean` | 是否存在活动过滤器 |
| `clearAllFilters` | `clearAllFilters(): ActiveFilters` | 清空过滤器 |
| `clearAllCaches` | `clearAllCaches(): void` | 清空模块内缓存 |
| `getCacheStats` | `getCacheStats(): { total: number }` | 缓存条目数 |

### 2.2 `src/lib/search/advanced-search.ts` — Fuse 索引管理

| 导出 | 签名 | 说明 |
|---|---|---|
| `AdvancedSearchManager` | `class AdvancedSearchManager<T extends Record<string, unknown>>` | 构造：`constructor(maxHistorySize = 50, maxSuggestions = 10, cacheSize = 100)` |
| `getGlobalSearchManager` | `getGlobalSearchManager<T extends Record<string, unknown>>(maxHistorySize?, maxSuggestions?, cacheSize?): AdvancedSearchManager<T>` | 全局单例 |
| `resetGlobalSearchManager` | `resetGlobalSearchManager(): void` | 重置单例（测试用） |
| `highlightSearchTerm` | `highlightSearchTerm(text: string, indices: number[][], highlightClass = 'bg-yellow-200 dark:bg-yellow-700 px-0.5 rounded'): string` | **注意**：与 `search-filter.ts` 的同名函数**签名不同**（本函数接收匹配下标数组） |
| `parseSearchQuery` | `parseSearchQuery(query: string): { text: string; filters: Map<string, string> }` | 解析 `status:open label:bug` 形式 |
| `buildSearchQuery` | `buildSearchQuery(text: string, filters: Record<string, string>): string` | 反向拼接 |

`AdvancedSearchManager` 实例方法：

| 方法 | 签名 |
|---|---|
| `createIndex` | `createIndex(id: string, items: T[], options?: Partial<Fuse.IFuseOptions<T>>): void` |
| `updateIndex` | `updateIndex(id: string, items: T[]): void` |
| `removeIndex` | `removeIndex(id: string): void` |
| `getIndexIds` | `getIndexIds(): string[]` |
| `hasIndex` | `hasIndex(id: string): boolean` |
| `search` | `search(query: string, options?: { indices?: string[]; limit?: number; config?: SearchConfig }): Promise<PaginatedSearchResult<T>>` |
| `searchIndex` | `searchIndex(indexId: string, query: string, options?): Promise<SearchResult<T>[]>` |
| `getAutocompleteSuggestions` | `getAutocompleteSuggestions(query: string, limit?: number): AutocompleteSuggestion[]` |
| `addToHistory` | `addToHistory(query: string, resultCount: number, target: SearchTarget = 'all'): void` |
| `getHistory` / `getRecentHistory` | `getHistory(limit?: number): SearchHistoryEntry[]` / `getRecentHistory(limit: number): AutocompleteSuggestion[]` |
| `clearHistory` / `removeFromHistory` | `clearHistory(): void` / `removeFromHistory(query: string): void` |
| `clearCaches` / `getCacheStats` | `clearCaches(): void` / `getCacheStats(): CacheStatistics` |

### 2.3 `src/lib/search/multi-field-search.ts` — 多字段加权搜索

| 导出 | 签名 |
|---|---|
| `multiFieldSearch` | `multiFieldSearch<T extends object>(items: T[], query: string, config: MultiFieldSearchConfig): MultiFieldSearchResult<T>[]` |
| `createMultiFieldConfig` | `createMultiFieldConfig(fields: string[], weights?: Record<string, number>): MultiFieldSearchConfig` |
| `createRequiredFieldsConfig` | `createRequiredFieldsConfig(requiredFields: string[], optionalFields: string[], weights?: Record<string, number>): MultiFieldSearchConfig` |
| `toStandardSearchResult` | `toStandardSearchResult<T>(multiFieldResults: MultiFieldSearchResult<T>[]): SearchResult<T>[]` |
| `getMultiFieldSearchStats` | `getMultiFieldSearchStats<T>(results: MultiFieldSearchResult<T>[]): { totalResults; avgScore; avgCrossFieldScore; avgMatchedFields; fieldMatchRates }` |

### 2.4 `src/lib/search/sort-filter.ts` — 排序与高级过滤

| 导出 | 签名 |
|---|---|
| `sortResults` | `sortResults<T>(results: SearchResult<T>[], config: SortConfig): SearchResult<T>[]` |
| `applyAdvancedFilters` | `applyAdvancedFilters(results: SearchResult<UnifiedEntity>[], filters: AdvancedFilter[]): SearchResult<UnifiedEntity>[]` |
| `createFiltersFromSearchFilters` | `createFiltersFromSearchFilters(searchFilters: SearchFilters): AdvancedFilter[]` |
| `executeSearch` | `executeSearch(results: SearchResult<UnifiedEntity>[], query: string, filters: AdvancedFilter[], sortConfig: SortConfig): SearchResult<UnifiedEntity>[]` |
| `parseSortOption` | `parseSortOption(option: string): SortConfig`（支持 `relevance` / `date-asc` / `date-desc` / `name-asc` / `name-desc` / `hybrid`） |
| `extractFieldValues` | `extractFieldValues(results: SearchResult<UnifiedEntity>[], field: string): unknown[]` |
| `groupResultsByField` | `groupResultsByField<T>(results: SearchResult<T>[], field: string): Map<unknown, SearchResult<T>[]>` |

类型导出：`SortOption`、`SortConfig`、`FilterMode`（`'and' \| 'or' \| 'and-not'`）、`AdvancedFilter`、`SearchContext`。

### 2.5 `src/lib/search/history-manager.ts` — 搜索历史

| 导出 | 签名 |
|---|---|
| `SearchHistoryManager` | `class SearchHistoryManager`，构造：`constructor(maxSize = 50, maxAge = 30 * 24 * 60 * 60 * 1000)` |
| `getGlobalHistoryManager` | `getGlobalHistoryManager(recreate = false): SearchHistoryManager` |
| `resetGlobalHistoryManager` | `resetGlobalHistoryManager(): void` |

实例方法：`add(entry)`、`getAll()`、`getRecent(limit = 10)`、`search(query, limit = 10)`、`getByTarget(target)`、`getPopular(limit = 10)`、`getTrending(limit = 10)`、`remove(query)`、`clear()`、`clearOld()`、`getStatistics()`、`export(): string`、`import(json): { success; imported; error? }`。

### 2.6 `src/lib/search/debounce.ts` — 防抖/节流

| 导出 | 签名 |
|---|---|
| `debounce` | `debounce<T extends (...args: unknown[]) => unknown>(fn: T, delay: number): (...args: Parameters<T>) => void` |
| `debounceLeading` | `debounceLeading<T>(fn: T, delay: number): (...args: Parameters<T>) => void`（首次立即执行） |
| `debounceCancellable` | `debounceCancellable<T>(fn: T, delay: number): { (...args: Parameters<T>): void; cancel: () => void; flush: () => void }` |
| `throttle` | `throttle<T>(fn: T, delay: number): (...args: Parameters<T>) => void` |
| `SEARCH_DEBOUNCE_DELAYS` | `{ FAST: 150; STANDARD: 300; SLOW: 500; VERY_SLOW: 800 }` |
| `createSearchDebounce` | `createSearchDebounce<T>(fn: T, delay = SEARCH_DEBOUNCE_DELAYS.STANDARD)` |
| `DebounceManager` | `class DebounceManager`（`register` / `cancel` / `flush` / `dispose` 等） |
| `getGlobalDebounceManager` / `resetGlobalDebounceManager` | 单例管理 |

### 2.7 `src/lib/search/unified-search.ts` — 统一搜索（L3）

| 导出 | 签名 |
|---|---|
| `UnifiedSearchManager` | `class UnifiedSearchManager`，构造：`constructor(options: { enableFTS?: boolean; ftsDbPath?: string; defaultEngine?: SearchEngineType } = {})` |
| `getGlobalUnifiedSearchManager` | `getGlobalUnifiedSearchManager(options?: { enableFTS?; ftsDbPath?; defaultEngine? }): UnifiedSearchManager` |
| `resetGlobalUnifiedSearchManager` | `resetGlobalUnifiedSearchManager(): void` |
| `SearchEngineType` | `'memory' \| 'fuse' \| 'sqlite-fts'` |

实例方法：

| 方法 | 签名 |
|---|---|
| `initialize` | `initialize(entities: { tasks?: UnifiedEntity[]; projects?: ...; members?: ...; agents?: ... }): Promise<void>` |
| `search` | `search(options: UnifiedSearchOptions): Promise<{ results: SearchResult<UnifiedEntity>[]; total: number; page: number; pageSize: number; hasMore: boolean }>` |
| `getAutocompleteSuggestions` | `getAutocompleteSuggestions(query: string, limit?: number): Promise<AutocompleteSuggestion[]>` |
| `updateEntities` | `updateEntities(entities: UnifiedEntity[]): Promise<void>` |
| `removeEntities` | `removeEntities(entityIds: string[]): Promise<void>` |
| `getStatistics` | `getStatistics(): SearchStatistics` |
| `clearCaches` / `close` | `clearCaches(): void` / `close(): void` |

`UnifiedSearchOptions` 字段：`query`、`targets?`、`filters?`、`sort?`、`limit?`、`offset?`、`engine?`、`includeHighlights?`、`fuzzySearch?`、`fuzzyThreshold?`。

### 2.8 `src/lib/search/sqlite-fts.ts` — SQLite FTS5 全文索引

| 导出 | 签名 |
|---|---|
| `SQLiteFTSManager` | `class SQLiteFTSManager`，构造：`constructor(options: FTSIndexOptions = {})`，`FTSIndexOptions = { dbPath?: string; inMemory?: boolean; cacheSize?: number }` |
| `getGlobalFTSManager` | `getGlobalFTSManager(options?: FTSIndexOptions): SQLiteFTSManager` |
| `resetGlobalFTSManager` | `resetGlobalFTSManager(): void` |

实例方法：`initialize()`、`createIndex(config, items)`、`upsertItems(indexId, items)`、`removeItems(indexId, entityIds)`、`search(...)`、`getAutocompleteSuggestions(...)`、`getStatistics()`、`clearCache()`、`close()`、`optimize()`。

内部表：`search_index`（fts5 虚拟表，`tokenize = 'porter unicode61'`）、`index_metadata`（普通表，带 `idx_entity_type` / `idx_last_updated` 索引）。PRAGMA：`journal_mode=WAL`、`synchronous=NORMAL`、`cache_size=-64000`。

### 2.9 `src/lib/search/index-manager.ts` — 全局索引管理

| 导出 | 签名 |
|---|---|
| `SearchIndexManager` | `class SearchIndexManager`（Fuse 多索引管理） |
| `getGlobalIndexManager` | `getGlobalIndexManager(recreate = false): SearchIndexManager` |
| `resetGlobalIndexManager` | `resetGlobalIndexManager(): void` |
| `convertIssueToTaskEntity` | `convertIssueToTaskEntity(issue: GitHubIssue): TaskEntity` |
| `convertToProjectEntity` | `convertToProjectEntity(project: ProjectInput): ProjectEntity` |
| `convertToMemberEntity` | `convertToMemberEntity(user: UserInput): MemberEntity` |
| `convertToAgentEntity` | `convertToAgentEntity(agent: AgentInput): AgentEntity` |

实例方法：`initialize()`、`createIndex(config)`、`updateIndex(id, items)`、`upsertItem(id, item)`、`removeItem(id, itemId)`、`removeIndex(id)`、`getIndex(id)`、`getAllIndices()`、`getIndexMetadata(id)`、`getAllIndexMetadata()`、`getIndexConfig(id)`、`setIndexEnabled(id, enabled)`、`isIndexEnabled(id)`、`getTotalItemCount()`、`clearAll()`、`rebuildIndex(id, items)`、`getStatistics()`。

### 2.10 `src/lib/search/types.ts` — 类型

`SearchHistoryEntry`、`SearchHistoryStorage`、`AutocompleteSuggestionType`（`'history' | 'suggestion' | 'entity'`）、`AutocompleteSuggestion`、`AutocompleteResult`、`SearchIndexMetadata`、`SearchIndexConfig`、`AdvancedSearchQuery`、`SearchFilters`、`PaginatedSearchResult<T>`、`SearchStatistics`、`SearchCacheEntry<T>`、`CacheStatistics`、`SearchableEntity`、`TaskEntity`、`ProjectEntity`、`MemberEntity`、`AgentEntity`、`UnifiedEntity`、`SearchPreferences`、`SearchEventType`、`SearchEvent`、`SearchEventListener`、`SearchResultsByType<T>`、`SearchIndexOptions<T>`，常量 `DEFAULT_SEARCH_PREFERENCES`。

> ✅ `types.ts` 从 `@/types/search-filter` 重导出 `SearchResult`。

---

## 3. 数据流 / 调用关系

```
┌── UI 层 ──────────────────────────────────────────────────────────┐
│ GlobalSearch.tsx / SearchResults.tsx / SearchHistory.tsx          │
│ SearchFilter.tsx / TaskBoardSearch.tsx                            │
└───────────────┬──────────────────────────────────────────────────┘
                │ searchItems() / applyFilters() / applySort()
                ▼
        src/lib/search-filter.ts (L1 纯函数)
                │
┌───────────────┴───────────────── API 层 ───────────────────────┐
│ /api/search      → getGlobalSearchManager()  → AdvancedSearchManager(L2, Fuse)  │
│                                   → getGlobalHistoryManager() → SearchHistoryManager │
│ /api/search/v2   → getGlobalUnifiedSearchManager() → UnifiedSearchManager (L3)   │
│ /api/search/history                                                 │
└───────────────────────────────────────────────────────────────────┘
                                     │
             UnifiedSearchManager 内部三引擎路由（engine 字段）
                     ┌───────────────┼────────────────┐
                     ▼               ▼                ▼
              AdvancedSearch   SearchIndexManager   SQLiteFTSManager
              (Fuse.js)         (多索引 Fuse)         (FTS5 虚拟表)
```

**写入路径（索引维护）**：
`index-manager` 的 `convertIssueToTaskEntity` / `convertToProjectEntity` / `convertToMemberEntity` / `convertToAgentEntity` 把各域实体转成 `UnifiedEntity` → `UnifiedSearchManager.initialize()` 建索引 → `updateEntities()` 增量 upsert → `removeEntities()` 删除。

**筛选管道（L1）**：`searchItems` → `applyFilters` → `applySort`；组合入口 `applySearchFilterSort` 一次完成三步。

**排序管道（L2）**：`executeSearch` = `applyAdvancedFilters` → `sortResults`。

---

## 4. 配置项与常量

| 常量 | 值 | 位置 | 说明 |
|---|---|---|---|
| `DEFAULT_FUSE_OPTIONS.threshold` | `0.3` | `advanced-search.ts:46` | Fuse 模糊匹配阈值 |
| `DEFAULT_FUSE_OPTIONS.distance` | `100` | `advanced-search.ts:47` | 位置距离 |
| `DEFAULT_FUSE_OPTIONS.minMatchCharLength` | `2` | `advanced-search.ts:48` | 最短匹配字符数 |
| `DEFAULT_FUSE_OPTIONS.keys` | `['title','name','description','content','body']` | `advanced-search.ts:49` | 默认检索字段 |
| `DEFAULT_FUSE_OPTIONS.includeScore/includeMatches/ignoreLocation/useExtendedSearch` | `true` | `advanced-search.ts:50-53` | Fuse 行为开关 |
| `SEARCH_HISTORY_MAX_SIZE` | `50` | `advanced-search.ts:56` | 历史最大条数 |
| `AUTOCOMPOTE_MAX_SUGGESTIONS` | `10` | `advanced-search.ts:57` | 自动补全最大建议数（**变量名拼写为 AUTOCOMPOTE，非 AUTOCOMPLETE**） |
| `SEARCH_CACHE_SIZE` | `100` | `advanced-search.ts:58` | LRU 缓存条数 |
| `MAX_HISTORY_SIZE` | `50` | `history-manager.ts:13` | 历史容量 |
| `MAX_STORAGE_AGE` | `30 天`（`30*24*60*60*1000`） | `history-manager.ts:14` | 历史过期时间 |
| `SEARCH_DEBOUNCE_DELAYS` | `FAST 150 / STANDARD 300 / SLOW 500 / VERY_SLOW 800` | `debounce.ts:177` | 防抖档位（ms） |
| `DEFAULT_SEARCH_PREFERENCES` | `defaultTarget 'all'`, `enableFuzzySearch true`, `fuzzyThreshold 0.3`, `enableHistory true`, `maxHistorySize 50`, `enableAutocomplete true`, `defaultResultLimit 50`, `enableHighlighting true`, `caseSensitive false` | `types.ts:358` | 默认搜索偏好 |

---

## 5. 环境变量

✅ **search 域自身不读取任何环境变量。** 唯一的间接依赖：

| 变量 | 读取位置 | 默认值 | 说明 |
|---|---|---|---|
| `DATABASE_PATH` | `src/lib/db/connection.ts:55` | `/tmp/7zi-database.sqlite` | 底层 SQLite 路径（`src/lib/search/index-manager.ts` 经 `getDatabase()` 间接触及） |
| `NODE_ENV` | `src/lib/db/connection.ts:60,73` | — | `test` 时使用内存库；`development` 时开性能日志 |

SQLite FTS 的 `dbPath` / `inMemory` **不是环境变量**，而是 `UnifiedSearchManager` / `SQLiteFTSManager` 构造参数；生产环境当前**没有**从 env 读取 FTS 路径的代码路径（见 ⚠️ 待确认 #S-3）。

---

## 6. 错误码与异常语义

### 6.1 L1/L2/L3 库层

✅ **search 库层几乎不抛异常**，而是返回结构化失败：

| 场景 | 行为 |
|---|---|
| 空查询 | `searchItems` / `multiFieldSearch` 提前返回（`multiFieldSearch` 返回 `matchedFields: []`、`score: 1`、`meetsRequirements: false` 的映射结果） |
| 空数组 | `applyFilters` / `applySort` / `extractLabelOptions` / `extractAssigneeOptions` 直接返回原值/空数组 |
| 索引不存在 | `AdvancedSearchManager.searchIndex` 返回空结果而非抛错 |
| 缓存命中 | 返回 `cacheHit: true` |

### 6.2 API 层错误码

API 使用统一错误封装 `src/lib/api/error-handler.ts`，`ErrorType`（`src/lib/api/error-types.ts:12`）：

`VALIDATION_ERROR`、`NOT_FOUND`、`UNAUTHORIZED`、`FORBIDDEN`、`RATE_LIMIT_EXCEEDED`、`INTERNAL_ERROR`、`BAD_REQUEST`、`SERVICE_UNAVAILABLE`、`REGISTRATION_FAILED`、`WEAK_PASSWORD`、`MISSING_TOKEN`、`CONFLICT`。

错误响应体结构：`{ success: false, error: { type, message, userMessage?, action?, help?, details?, timestamp }, requestId? }`。
非 development 环境 `message` 被替换为 `'An error occurred'`（`error-handler.ts` `buildErrorResponse`）。

---

## 7. 测试覆盖现状与运行方式

✅ **测试文件与用例数（实测统计 `it(`/`test(` 计数）**

| 测试文件 | 用例数 |
|---|---|
| `src/lib/search/__tests__/advanced-search.test.ts` | 31 |
| `src/lib/search/__tests__/debounce.test.ts` | 24 |
| `src/lib/search/__tests__/history-manager.test.ts` | 28 |
| `src/lib/search/__tests__/multi-field-search.test.ts` | 25 |
| `src/lib/search/__tests__/sort-filter.test.ts` | 33 |
| `src/lib/search/__tests__/sqlite-fts.test.ts` | 24 |
| `src/lib/search/__tests__/unified-search.test.ts` | 37 |
| **小计（src/lib/search/**）** | **202** |
| `src/lib/search-filter.test.ts` | （仓库根 lib 下，独立文件） |
| `src/lib/search-filter-enhanced.test.ts` | （同上） |

**运行方式（均在仓库根目录执行）**：

```bash
# 只跑 search 域
npx vitest run src/lib/search src/lib/search-filter.test.ts src/lib/search-filter-enhanced.test.ts

# 单文件
npx vitest run src/lib/search/__tests__/unified-search.test.ts

# 覆盖率
npx vitest run --coverage src/lib/search src/lib/search-filter.test.ts

# 全仓（内存上限 4G，见 package.json scripts）
npm run test:run
```

> ⚠️ **待确认 #S-1**：T315 正在修 search 域失败用例（任务书称基线 60 条失败）。上表用例数为 **T319 快照时刻**（2026-11-01 10:1x）的静态计数，非实跑结果；T315 完成后用例数与通过率会变化，需回填。

---

## 8. 常见问题（FAQ）

**Q1：`highlightSearchTerm` 有两个同名导出，用哪个？**
✅ 两个文件的签名不同：
- `src/lib/search-filter.ts` → `(text, query, config?)` 返回带 `<mark>` 的字符串；
- `src/lib/search/advanced-search.ts` → `(text, indices: number[][], highlightClass?)` 返回带 `highlightClass` class 的字符串。
按 import 来源区分，不要混用。

**Q2：搜索结果分数怎么算？**
✅ `searchItems` 内部按 `SearchConfig.fields` 的 `fieldWeights` 加权，并受 `minScore`（`config.minScore ?? 0`）阈值约束；`pinyinMatch` 开启时会对中文做拼音匹配（`src/lib/search-filter.ts:253,328,390`）。`multiFieldSearch` 额外计算 `crossFieldScore`（跨字段命中加成），`toStandardSearchResult` 会把它并入最终 `score`。

**Q3：`AutocompleteSuggestion` 有三种来源吗？**
✅ `AutocompleteSuggestionType = 'history' | 'suggestion' | 'entity'`。历史来自 `SearchHistoryManager`（按 `getPopular` / `getTrending` 排序），实体来自 `UnifiedEntity` 索引。

**Q4：为什么 `UnifiedSearchManager` 默认引擎是 `fuse` 而不是 `sqlite-fts`？**
✅ 构造里 `this.defaultEngine = options.defaultEngine || 'fuse'`；`enableFTS` 默认为 falsy，此时 `ftsManager` 为 `null`，`engine: 'sqlite-fts'` 会退化为不可用。测试里也显式 `enableFTS: false`（`unified-search.test.ts:22`）。

**Q5：搜索历史会持久化吗？**
✅ 不会。`SearchHistoryManager` 与 `AdvancedSearchManager` 的历史都只存内存（LRU / 数组），进程重启即丢失。`export()` / `import(json)` 提供手动搬运。

**Q6：怎么清掉 search 域的缓存（测试之间互相污染）？**
✅ `clearAllCaches()`（search-filter.ts）、`AdvancedSearchManager.clearCaches()`、`UnifiedSearchManager.clearCaches()`，以及各 `resetGlobal*Manager()` 单例重置函数。

**Q7：`sortResults` 的 `hybrid` 排序是什么？**
✅ `SortConfig.hybridWeight`（默认 `0.3`）混合「相关性分数」与「日期新旧度」，权重越大越偏相关性。

---

## 9. 相关源文件路径索引

```
src/lib/search-filter.ts                    # L1 纯函数搜索/过滤/排序
src/types/search-filter.ts                  # SearchConfig / SearchResult / FilterConfig 等类型
src/lib/search/types.ts                     # search 域类型 + DEFAULT_SEARCH_PREFERENCES
src/lib/search/advanced-search.ts           # AdvancedSearchManager（Fuse）+ 全局单例
src/lib/search/multi-field-search.ts        # 多字段加权搜索
src/lib/search/sort-filter.ts               # 排序 + 高级过滤 + 分组
src/lib/search/history-manager.ts           # 搜索历史（内存）
src/lib/search/debounce.ts                  # 防抖/节流
src/lib/search/unified-search.ts            # 统一搜索引擎（L3）
src/lib/search/sqlite-fts.ts                # SQLite FTS5 全文索引
src/lib/search/index-manager.ts             # 多索引管理 + 实体转换器
src/lib/search/__tests__/                   # 单元测试
src/app/api/search/route.ts                 # v1 搜索 API
src/app/api/search/v2/route.ts              # v2 统一搜索 API
src/app/api/search/history/route.ts         # 搜索历史 API
src/components/search/                      # GlobalSearch / SearchResults / SearchHistory
src/components/SearchFilter.tsx
src/components/TaskBoardSearch.tsx
```

**已有相关文档（历史，可能过期）**：
- `docs/SEARCH-ENHANCEMENT.md` — 模糊匹配/拼音/权重说明（对应 `search-filter.ts` 的 `SearchConfig`）
- `docs/api/search.md` — v1.4.0 搜索 API 文档（2026-03-29）

---

## 10. ⚠️ 待确认（T315 修复后需回填）

| # | 待确认点 | 说明 |
|---|---|---|
| S-1 | **用例数与通过率** | T315 正在修 search 域失败用例，本文档 §7 的用例数为 T319 快照静态计数，需在 T315 完成后回填实跑数字。 |
| S-2 | **全局 mock 干扰** | `src/test/vi-mocks.ts` 存在全局 `vi.mock`，对 `src/lib/search/**` 的单测是否也命中 stub 需 T315 确认；若命中，search 单测覆盖的有效性需重新评估。 |
| S-3 | **FTS 生产配置缺口** | 生产环境没有任何代码从环境变量读 `ftsDbPath`，`enableFTS` 也无处开启。T315 若新增 env 支持，需回填本文档 §5。 |
| S-4 | **重复导出命名** | `highlightSearchTerm` 在两个文件签名不同，是历史遗留；若 T315 统一命名，需回填 §2.1/§2.2。 |
| S-5 | **`AutocompleteSuggestionType` 值域** | `types.ts` 声明 `'history' \| 'suggestion' \| 'entity'`，但 `advanced-search.ts` 的 `getAutocompleteSuggestions` 实际产出的 type 是否覆盖全部三种，需 T315 核对后回填。 |
| S-6 | **`sort-filter.ts` 与 `search-filter.ts` 的过滤语义** | 两套过滤实现（`AdvancedFilter` vs `FilterConfig`）并存，是否会收敛为一个，需 T315/主管决定后回填。 |
| S-7 | **`getBackup`-类无** | — |

---

## 11. 需源码修复清单（发现但未改动）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| B-1 | `src/lib/search/advanced-search.ts:57` | 常量名 `AUTOCOMPOTE_MAX_SUGGESTIONS` 拼写错误（应为 `AUTOCOMPLETE`） | 重命名并同步 §4 |
| B-2 | `src/lib/search/advanced-search.ts:566` vs `src/lib/search-filter.ts:446` | `highlightSearchTerm` 同名不同签名，跨文件 import 极易误用 | 重命名其一（如 `highlightSearchTermByIndices`） |
| B-3 | `src/lib/search/index-manager.ts` | `SearchIndexManager` 与 `AdvancedSearchManager` 均封装 Fuse 索引，功能重叠 | 长期合并；短期至少在文档标注二者边界（本文档已标注） |
| B-4 | `src/lib/search/unified-search.ts` | `sqlite-fts` 引擎在 `enableFTS: false` 时无任何降级提示，`search()` 会返回空结果而非报错 | 增加显式降级或抛 `ServiceUnavailableError` |

> 以上均未改动源码，交由 T315 或主管处理。
