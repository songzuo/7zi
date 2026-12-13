# T-DISPATCH-12：.env 卫生与忽略规则巡检报告（只读）

> 派发：T-DISPATCH-12；巡检时间：2026-12-13；工作区：`/root/.openclaw/workspace`
> 口径：只读核查 `.env` 文件分布、git 忽略/跟踪状态、文件权限与历史记录；**不读取、不输出任何密钥值**，只报告文件:行号级疑点。

## 1. 结论摘要

- 磁盘上找到 7 份真实 `.env`：`7zi-frontend/.env`、`7zi-backend/.env`、`botmem/projects/auth/.env`、`botmem/moltbook-gateway/.env`、`botmem/monitoring/.env`、`botmem/bot6/projects/auth/.env`、`botmem/bot6/moltbook-gateway/.env`（`find` 另在 `botmem/bot6/projects/auth/` 等镜像路径下重复出现）。
- **当前跟踪状态健康**：父仓 `git ls-files` 中无真实 `.env`；`7zi-frontend/.env` 与 `7zi-backend/.env` 被根 `.gitignore:44 (*.env)` 命中；子模块 `botmem` 内真实 `.env` 未被跟踪（仅 `bot6/projects/auth/.env.example` 在跟踪清单内）。
- **疑点 1（权限）**：`botmem/bot6/projects/auth/.env` 权限为 `0644`，其余 `.env` 均为 `0600`。该文件在同机其他用户可读的场景下会泄露，建议收紧为 `0600`。
- **疑点 2（历史）**：`git log --all --name-only` 显示历史上曾提交过真实 `.env` 文件名：`bot6/moltbook-gateway/.env`、`bot6/projects/auth/.env`、`moltbook-gateway/.env`、`monitoring/.env`、`projects/auth/.env`，另有 `mem9/openclaw-plugin/node_modules/bottleneck/.env`（依赖目录内文件，性质另议）。这些路径位于子模块 `botmem` 的历史中（父仓只跟踪子模块指针 `botmem`，未跟踪其内部文件）。是否曾推送到远端、是否需要轮换其中密钥，需在 `botmem` 仓内另行核查。
- **疑点 3（规则覆盖误解）**：根 `.gitignore` 第 46–52 行的「botmem 纵深防御」注释（`botmem/**/.env` 等）对父仓有效，但 `botmem` 是子模块，父仓规则**不进入**子模块内部；真正生效的是子模块自身的 `botmem/.gitignore:8 (*.env)` 与 `:22 (.env*)`。巡检中 `git check-ignore botmem/.env` 报 “Pathspec … is in submodule”，即属此理。注释本身无害，但不应据此认为父仓规则保护了子模块内容。

## 2. 证据（只读命令结果摘录）

| 项 | 结果 |
|---|---|
| 根 `.gitignore` 相关行 | `:32 .env`、`:39 .env.*`、`:44 *.env`、`:49 botmem/**/.env`、`:54 .env.secrets`、`:131 botmem` |
| `git check-ignore -v .env .env.production` | `.gitignore:44:*.env`、`.gitignore:39:.env.*` 命中 |
| `git check-ignore -v 7zi-frontend/.env 7zi-backend/.env` | 均命中 `.gitignore:44:*.env` |
| `git ls-files \| grep '(^\|/)\.env$'`（父仓） | 无输出（未跟踪） |
| 子模块 | `botmem` → `https://github.com/songzuo/botmem.git`，父仓仅跟踪指针 |
| `botmem/.gitignore` | `:8 *.env`、`:22 .env*`、`:23 !*.env.example` |
| `git -C botmem ls-files` 中的 env | 仅 `bot6/projects/auth/.env.example` |
| `git -C botmem status --short` | 无 `.env` 相关条目 |
| 权限 | 7 份 `.env` 中 6 份 `0600`，`botmem/bot6/projects/auth/.env` 为 `0644` |

## 3. 建议（待主人批准，本报告不执行）

1. 将 `botmem/bot6/projects/auth/.env` 权限收紧为 `0600`（`chmod 600`）。
2. 在 `botmem` 仓内核查上述历史 `.env` 是否曾推送远端；若曾推送，按已泄露处理：轮换相关密钥，并在确认后用 `git filter-repo`/重写历史（需全员重新同步，属重操作，不在本轮执行）。
3. 修订根 `.gitignore` 第 46–48 行注释：写明子模块内部由其自身 `.gitignore` 负责，父仓规则只是防止父仓误加子模块内部文件。
4. 继续保持代码层扫描口径：发现把密钥写死在源码中（文件:行号）应单独登记，本轮巡检未输出任何值，如需该项请另派只查行号、不查值的专项。
