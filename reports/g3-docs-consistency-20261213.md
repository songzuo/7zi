# G3 文档一致性复核报告（2026-12-13）

- 范围：README.md、docs/INDEX.md、AGENTS.md 及关联文档，只读复核。
- 约束：未改源码；仅复核链接存在性、版本口径与引用真实性。

## 一致项

- 本地 Markdown 链接 0 失效：README.md 83 条、docs/INDEX.md 240 条、AGENTS.md 0 条，逐条解析相对路径均存在。
- 索引自检通过：`node scripts/gen-docs-index.mjs --check` 与磁盘现状一致。
- 版本号统一 1.14.4：根 package.json、README 徽章、CHANGELOG.md、docs/INDEX.md 一致（INDEX 注明 R160–R203 未 bump，口径自洽）。
- 快速开始属实：.nvmrc=22、.env.example、.env.production.example、迁移与 DB 入口、monitoring/README.md、prisma/README.md、docs/api/openapi.yaml、docs/ci-cd.md、docs/reports/README.md 均存在；npm ci 双锁说明与实际 lock 文件相符。
- 部署文件属实：根 Dockerfile、docker-compose.yml/.dev/.staging/.zero-downtime.yml、deploy.sh、ecosystem.config.production.js、7zi-frontend/docker-compose.prod.yml 均存在；README「根目录无 docker-compose.prod.yml」表述正确。README 中 storybook/start:websocket/test:workflow 为子项目脚本且上下文有 cd，不算失效。

## 问题与过时项

1. AGENTS.md 引用 pull_robust.py：工作区不存在（scripts/ 下亦无）；同文件含 Windows 本机/网络盘路径，服务器不可达。remote 实际有 origin/7zi，另有未在文档提及的 botmem/ssh。
2. 旧文档仍引用根 docker-compose.prod.yml：docs/CI-CD-SETUP.md、docs/CICD-OPTIMIZATION.md 与现行编排不符。
3. 双轨副本：DEPLOYMENT.md、CHANGELOG.md、API.md 在根目录与 docs/ 同时存在；INDEX 自述「根目录为唯一现行版」，但 README 导航仍优先链 docs/ 副本，易误读。
4. 存量堆积：根 *.md 共 642 份（其中 614 份在 README/INDEX 无引用）；docs/**/*.md 1041 份中 642 份为孤儿（未被 INDEX 正文引用）。与 README「新报告写 docs/reports/」约定形成历史包袱。
5. README 中 43 处简写路径（如带通配的 src/lib/automation/*）按全路径解析不存在，属行文缩写而非失效链接。

## 处置回执（主代理，2026-12-13）

- AGENTS.md：pull_robust.py 引用已改通用表述（git bundle + split 分片 + md5sum 校验），加注失效说明。
- docs/CI-CD-SETUP.md、docs/CICD-OPTIMIZATION.md：顶部已加过时标注，现行编排以四份根 compose 与 7zi-frontend/docker-compose.prod.yml 为准。
- 双轨副本横幅、642 份孤儿报告归档：涉及批量文件移动，需按仓库同步铁律先备份并单独成批处理，未在本批直接移动。

## 建议优先级

1. 双轨三文档加横幅或重定向页（根目录为现行版）。
2. 孤儿报告按批次归档至 docs/reports/archive/ 或 reports/archive/。
3. README 简写路径补全为可达全路径或加注示意。
