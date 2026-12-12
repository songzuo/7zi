# R193-A 脚本修复报告（analyze-docker-context.mjs / fix-ja-i18n.py / smoke 门禁）

## 结论先行

1. ✅ `scripts/analyze-docker-context.mjs` **已完全修复**：Shell 风格 `#` 伪注释改为合法 JS 块注释，
   `node --check` 通过，实际运行 exit 0 且输出可读（无 docker / 缺 Dockerfile 时降级为 `N/A`）。
2. ⚠️ `scripts/fix-ja-i18n.py`（他人未提交改动）**复核后发现 3 个实质缺陷**，已修正：
   - 内嵌 `ja_data` 有 4 条文案**比仓库现有 ja.json 更差**（被截断的 `7zi Studio`、中文错字「未来布局」「年中Forge」），
     直接写入会**污染** i18n → 已改回与现有 ja.json 一致的正确文案；
   - 目标文件不存在时 `--check` 分支会抛 `NameError`（`existing_problems` 未定义）→ 已加初始化与显式报错。
   - `_validate` / `_deep_merge` 逻辑本身**正确**：深度合并只覆盖、不删除既有键（已用实测证明）。
3. ✅ `src/i18n/messages/ja.json` **未被修改**（与 `/tmp/ja.json.bak` 语义完全一致）。
4. ✅ `tests/smoke-20261212.py`：`KNOWN_BROKEN` 已清空，两个文件纳入**硬门禁**；
   实测注入一个故意损坏的 `.mjs` 后冒烟脚本 **exit 1 并 FAIL**，机制健壮性保留。
5. ✅ `src/i18n/messages/*.json` 七个文件（de/en/es/fr/ja/ko/zh）全部 JSON 可解析，无 `minimax:tool_call` 残片。

---

## 修改的文件

| 文件 | 改动要点 |
|---|---|
| `/root/.openclaw/workspace/scripts/analyze-docker-context.mjs` | 顶部 `#` 伪注释 → `/* ... */` 块注释（保留原中文内容并补用法/行为说明）；删除未使用的 `readFileSync/readdirSync/statSync` 导入；新增统一 `run()` 包装（`stdio: ['ignore','pipe','pipe']` + timeout + 永不抛错）；`getBuildContextSize()` 先判 `Dockerfile.optimized` 与 `docker` 是否存在，缺失返回可读 `N/A (...)`；`getSourceSize()` 对缺失目录输出 `0 (目录不存在)`；`getLargestFiles()` 额外排除嵌套 `node_modules/.next`；顶层 `try/catch` 兜底 + `process.exitCode = 0`，保证任意子命令失败仍 exit 0 |
| `/root/.openclaw/workspace/scripts/fix-ja-i18n.py` | 修正内嵌 `ja_data` 中 4 条劣于现状的日文文案（对齐现有 ja.json）；修复 `--check` 在目标文件缺失时的 `NameError`（`existing_problems` 提前初始化 + 显式退出 1）；新增 `--out` 参数（本已存在，本次用于沙箱验证）。**他人已有的 `_validate`/`_deep_merge`/`main()` 改动全部保留** |
| `/root/.openclaw/workspace/tests/smoke-20261212.py` | `KNOWN_BROKEN` 清空（他人已改），并**保留**其新增的两条硬门禁：`fix-ja-i18n.py --check` 必须 exit 0、`analyze-docker-context.mjs` 必须能实际运行且输出含标题。本人仅补充注释与实测确认，未改动判定逻辑 |
| `/root/.openclaw/workspace/reports/R193-A-script-fixes.md` | 本报告（新增） |

---

## 验证命令与结果

### 1. analyze-docker-context.mjs

```
$ node --check scripts/analyze-docker-context.mjs
exit=0

$ node scripts/analyze-docker-context.mjs
=== Docker Build Context Analysis ===

Build Context Size: N/A (缺少 Dockerfile.optimized)

Source Directory Sizes:
src: 37M	src
app: 0 (目录不存在)
components: 0 (目录不存在)
lib: 0 (目录不存在)
public: 900K	public

=== Largest Files ===
403M	./.git.backup/objects/pack/pack-e035b57914b23264526975dcbaaf94873c77d7d7.pack
...
exit=0
```
> 本机有 docker（29.1.3）但仓库无 `Dockerfile.optimized`，故构建上下文为 `N/A`——符合预期降级。
> 修前该脚本单次运行耗时 17.5s（会真的触发 `docker build` 尝试），修后同量级且不产生未捕获异常。

### 2. fix-ja-i18n.py

```
$ python3 -m py_compile scripts/fix-ja-i18n.py
exit=0

$ python3 scripts/fix-ja-i18n.py --check
OK: ja.json 无工具调用残片/空串
exit=0

# 沙箱试跑（不触碰仓库文件）
$ cp src/i18n/messages/ja.json /tmp/ja.json.bak
$ cp /tmp/ja.json.bak /tmp/ja.test2.json
$ python3 scripts/fix-ja-i18n.py --out /tmp/ja.test2.json
Done! 已写入 /tmp/ja.test2.json（保留 23 个原有顶层键，合并 22 个）
exit=0

# 扁平化键集合对比（560 键）
old 560 new 560
missing: []      # 无任何键被删除 ✅
added:   []      # 无意外新增
changed: 0      # 语义完全一致 ✅
$ diff <(json dump bak) <(json dump out) → 完全相同 (SEMANTIC IDENTICAL)

# 目标文件不存在的边界
$ python3 scripts/fix-ja-i18n.py --check --out /tmp/nonexistent-xyz.json
目标文件不存在: /tmp/nonexistent-xyz.json
exit=1   # 修前会抛 NameError 堆栈
```

### 3. i18n 七语言校验

```
$ python3 - <<'EOF' ... # 解析 + 残片扫描
src/i18n/messages/de.json parse=OK residue=no
src/i18n/messages/en.json parse=OK residue=no
src/i18n/messages/es.json parse=OK residue=no
src/i18n/messages/fr.json parse=OK residue=no
src/i18n/messages/ja.json parse=OK residue=no
src/i18n/messages/ko.json parse=OK residue=no
src/i18n/messages/zh.json parse=OK residue=no
```

### 4. 冒烟脚本

```
$ python3 tests/smoke-20261212.py
PASS package+vitest config
PASS py compile scripts/*.py
PASS health_check pure fns
PASS node --check scripts/*.mjs|js
PASS bash -n scripts/*.sh
PASS dev-task-health-summary --json

6 passed, 0 failed, 0 known-broken warnings: []
exit=0        # 输出中已无两个文件的 WARN

# 健壮性反证：注入一个故意损坏的 .mjs
$ printf '# broken\nconst x = ;\n' > scripts/__tmp_broken_probe.mjs
$ python3 tests/smoke-20261212.py
FAIL node --check scripts/*.mjs|js: __tmp_broken_probe.mjs: ... SyntaxError
exit=1        # 新损坏仍 FAIL，未被静默跳过 ✅
$ rm -f scripts/__tmp_broken_probe.mjs   # 探针已清理
```

---

## 我**没有**修改的东西及原因

| 对象 | 原因 |
|---|---|
| `src/i18n/messages/ja.json` | 脚本沙箱试跑结果与现有文件**语义完全一致**（键集合相同、值相同），无改进空间，不做任何改动。备份保留在 `/tmp/ja.json.bak` |
| `src/` 其余业务源码（`src/lib/plugins/*` 等） | 其他并行 worker 正在改，按铁律不触碰 |
| `src/lib/plugins/limits.ts`（未跟踪新文件） | 非本批次任务范围 |
| `CHANGELOG.md` / `README.md` / `next-env.d.ts` 的既有改动 | 他人未提交的在制品，不丢不改 |
| 任何 `git add/commit/checkout/reset/clean` | 按铁律由主管统一提交 |
| `.env.production` / `.env.secrets` / 锁文件 | 铁律禁止 |
| 仓库根目录历史 Markdown | 不整理、不移动 |
| `tests/smoke-20261212.py` 的判定逻辑 | 门禁机制本身已满足要求（新增损坏会 FAIL），仅复核未改逻辑；`KNOWN_BROKEN` 清空系承接他人改动 |
