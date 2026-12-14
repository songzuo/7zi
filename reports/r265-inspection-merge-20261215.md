# R265 四路巡检合并（2026-12-15，安全/文档/仓库健康/代码质量，均为只读巡检）

## 总评
当前 HEAD 与 origin/main 同步（`2d559da0bc`）。巡检实测：根仓与子项目 tsc exit 0、`pnpm audit` 0 漏洞、`.gitignore` 对真实 env 覆盖扎实、Next 安全头齐全、docs 索引脚本 `--check` 通过、链接 0 失效。主要风险不在当前代码，而在历史与默认值。

## P0（需主人决策，不可擅自执行）
1. **历史 env blob 轮换**：提交 `e47cb7c2a5`（2026-03-07）曾包含 `.env.production`，`eb4e0c1a17` 已 `git rm --cached` 脱离追踪，但历史 blob 仍可经多分支/标签 `v1.14.0` 取回（remote 为 GitHub）。须轮换当时全部密钥 + 全历史 gitleaks 扫描；是否用 filter-repo 重写历史与 AGENTS.md「禁止 force push/只快进」铁律冲突，须单独决策并协调多副本。
2. **大小写双份文件**：`src/components/errors/ErrorBoundaryFactory.tsx` 与 `error-boundary-factory.tsx` md5 相同、diff 为空，index 与两个测试分别从不同大小写导入。在 Windows/网络盘副本上极易互覆盖。建议留 PascalCase 一份，另一份删除或改一行 re-export shim（删前确认大小写敏感引用）。此项低风险、可单独派单。

## P1
- **CORS 通配默认值**：`src/lib/middleware/cors.ts:147`、`src/middleware/cors.ts:275,299` 等默认 `Access-Control-Allow-Origin: *`。须核查实际生产挂载并收窄为显式白名单；切勿与 `Allow-Credentials: true` 同用通配。
- **人工审 `src/lib/middleware/csrf.ts` 硬编码命中**（启发式扫描，非测试文件），确认是否为真实回退密钥。
- **类型安全盲区**：150 个测试文件整文件 `@ts-nocheck` + 主 tsconfig exclude 测试；建议把 `type-check:test` 纳入 CI 门禁、按目录分批摘 `@ts-nocheck`。生产代码 `@ts-expect-error` 集群（websocket 约 20 处、plugins、undo-redo 9 处）逐簇还债。
- **统一包管理器**：`vercel.json` 用 npm 而仓库实际 pnpm + `pnpm-lock.yaml`，易构建漂移/审计盲区。

## 文档/结构（低风险补登）
- README/CHANGELOG 手工段落停在 R202/R203（2026-12-13），`git log` 已到 R264；INDEX 已有 R204/R205/R252/R265 头注但 R206–R251、R253–R264 未登记。须按提交/报告回填，勿臆造数字。
- README 两处称服务器副本用 `git update-index --skip-worktree`，与 AGENTS.md/同步规范正本矛盾（当前工作副本无 skip-worktree 标记、仅靠 `.gitignore`，实测 `git ls-files -v` 无 S 标记）。以正本为准改 README。
- INDEX 手工计数漂移：根目录 `*.md` 磁盘 550/跟踪 500（文档称 538/414）、根 `reports/` tracked 320（文档称 310）；文末审查日期与头部不一致。
- **rooms 测试三副本风险**：`__tests__/lib/collaboration/rooms.test.ts` 不在 vitest include（永不执行）、`tests/lib/collaboration/rooms.test.ts`、`src/lib/collaboration/rooms.test.ts` 并存。建议定规范位置（`tests/`）后去重，CI 加重复路径检查。
- 杂物文件混在 `src/`（`fix-i18n.js`、`*.manual.ts`、probe、examples、84 个 `.md`）建议移出并从 tsconfig include 排除。

## P2
- CSP `unsafe-inline`（Next 内联数据所迫，nonce 后续项）、`connect-src/img-src` 宽泛；开发环境头降级须确保部署 `NODE_ENV=production`；关闭 `poweredByHeader`；`.gitignore` 宽泛 `*secret*` 收窄并加例外。
- 确认 `scripts/strip-standalone-env.mjs` 已挂入正式 build 且 standalone 产物无 `.env*`。
- vitest 4 `--reporter=basic` 已失效（脚本/文档若推荐须改）；巨型文件与生产路径 `console.log` 随手收敛。

## 巡检时点的工作区在制品（勿丢弃/勿覆盖）
巡检发现另一 worker 在制品：`HEARTBEAT.md`、双份 rooms 测试（+300 行级真实断言改写）、`docs/INDEX.md` R265 头部、`PerformanceDashboard.tsx` 常量提取、若干 memory 未跟踪文件。按铁律 3 未触碰。处置须先备份留档、确认意图后再提交。
