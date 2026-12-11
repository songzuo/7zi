# 代码优化报告 2026-12-09

## 巡检范围
- `/root/.openclaw/workspace`、`/root/7zi-project`（只读巡检）
- 两仓均有大量未提交改动（workspace 675 项、7zi-project 数十项，含 `.env.example`、lockfile 等他 worker 在制品），**一律未触碰**。

## 已落地优化（1 处，低风险）

**文件**：`7zi-backend/websocket-service/src/lib/jwt-secret.js`（唯一调用方 `src/index.js:36` 无参调用；改前 git 干净）

**问题**：与 `7zi-backend/websocket/lib/jwt-secret.js` 重复实现同一 JWT 校验逻辑，但旧版落后：
- 硬编码 fallback 字符串字面量，无 `DEV_FALLBACK_SECRET` 常量导出；
- 直接依赖 `process.env/process.exit/console` 全局，单测必须猴补丁 `process.exit/console.warn` + 清 require 缓存，脆弱易串扰；
- 生产缺密钥 `exit(1)` 后无 return，注入/mock exit 时会 fall-through 到 dev fallback（安全隐患：mock/异常路径下静默用不安全密钥）。

**改动**：对齐 canonical 版逻辑：支持 `{env, exit, logger}` 注入、导出 `DEV_FALLBACK_SECRET`、exit 后 `return undefined`。默认行为（无参调用）与原版完全一致（日志文案、exit 码、fallback 值不变），保留独立部署的自包含副本（跨服务 require 不可靠，仅注释标注对齐来源）。

## 验证
| 方法 | 结果 |
|---|---|
| `node --check` | OK |
| `node --test test/jwt-secret.test.js`（该目录原有测试，含 jsonwebtoken 用例） | **7/7 通过** |
| 注入冒烟：production + 无密钥 | exit(1) 被捕获、返回 `undefined`（不再 fall-through）✅ |
| 注入冒烟：development + 无密钥 | 返回 dev fallback ✅ |
| 与 canonical 版 diff | 仅注释差异，逻辑一致 ✅ |

注：`7zi-backend/websocket/__tests__/jwt-secret.test.js` 用 `node --test` 跑报 `describe is not defined`——该测试为 jest 风格、需 jest 运行器，属既有问题，与本次改动无关（该文件未修改）。

## 未落地的后续建议（仅报告，风险/冲突较高）
1. `scripts/fix-ja-i18n.py`：含 `<minimax:tool_call>` 污染字符串（生成175 时工具调用泄漏进数据），应清理并加断言校验 `src/i18n/messages/ja.json`。
2. 两仓 lockfile/未提交改动量大：建议待各 worker 收口后统一走 ff-only 同步（见 AGENTS.md 铁律），本次不介入。
3. `websocket` 与 `websocket-service` 双份 jwt-secret 后续可考虑抽公共包，但涉及部署边界，超出本次低风险范围。

## 约束遵守
未做 git force/reset/commit/push；除上表 1 文件与本报告外无其他改动（`git diff --stat` 仅该文件 46+/30-）。
