# T947 · C2 部署链路口径修正（2026-12-13）

> 背景：`reports/c2-deploy-check-20261213.md` §3 两项明确缺陷——①旧脚本以宿主 `localhost:3000` 探活与生产拓扑（仅 nginx 80/443 对外）不符；②三份 nginx 生产配置并存、`upstream` 名与证书路径不同，误选会导致 reload 失败/证书不对。
> 本次仅改部署脚本探活逻辑与配置文件头部注释，未动 `src/`、未删任何配置文件、未 push。

## 1. 实际调用链（核实结论）

`deploy.sh` 的环境→compose 映射：`production` → `docker-compose.zero-downtime.yml`，其 nginx 服务（容器名 `7zi-nginx`）挂载 `./nginx/nginx-zero-downtime.conf:/etc/nginx/nginx.conf:ro` + `./nginx/conf.d:/etc/nginx/conf.d:ro`。deploy.sh 蓝绿切换时重写 `nginx/conf.d/upstream.conf`（`frontend_backend` → `7zi-frontend-<slot>:3000`）后 `docker exec 7zi-nginx nginx -s reload`，切换后用 `remote_http_ok https://7zi.com/api/health` 做最终验证；单槽位健康判定为「容器 running + 容器内 `docker exec … 127.0.0.1:3000/api/health`」，公开入口探活默认仅告警、`strict` 才硬失败。

**唯一权威归属**：生产权威主配置 = `nginx/nginx-zero-downtime.conf`（+ `nginx/conf.d/upstream.conf`）。`nginx/nginx.conf` 仅根 `docker-compose.yml` 单容器拓扑在用（upstream `frontend`）；根 `7zi-nginx.conf` 经核对无任何 compose/deploy 脚本引用（无 events/http 块的独立 server 片段，证书 `/etc/ssl/standby-7zi-originca/…`），属历史遗留。

## 2. 缺陷 1 修正（探活口径对齐）

| 文件 | 旧逻辑 | 新逻辑 |
|---|---|---|
| `deploy-quick.sh` | `ssh curl -sf http://localhost:3000/` 重试 10 次，失败仅静默走完仍报「完成」 | 与 deploy.sh 三层对齐：①`docker ps --filter name=7zi-frontend status=running` 定位运行容器（蓝/绿槽位名均匹配前缀）→②容器内 `docker exec <cid> node -e …http://127.0.0.1:3000/api/health`（权威依据，硬失败）→③经 nginx 公开入口 `curl -sf -A <浏览器UA> -H 'Host: 7zi.com' http://127.0.0.1/api/health`（仅告警）。全部重试后仍失败则 `exit 1`（旧实现会无条件报「快速部署完成」，已一并纠正） |
| `docker-deploy.sh` | 仅查容器名 + Docker Health.Status；结尾横幅提示 `http://localhost:3000` | health_check 末尾新增 nginx 公开入口探活（带浏览器 UA 的 `curl http://127.0.0.1/api/health`，仅告警、与 deploy.sh 默认档一致）；结尾访问地址改为 `http://localhost` / `https://7zi.com` 并注明「经 nginx 80/443 反代，应用 3000 仅容器内监听」 |

## 3. 缺陷 2 处理（注释标注，不删文件）

在以下四文件头部新增「权威归属 · T947」注释块，互指引用关系：

- `nginx/nginx-zero-downtime.conf` —— 标注为生产唯一权威主配置（deploy.sh 经 zero-downtime compose 挂载、include `conf.d/upstream.conf`），严禁生产改用另两份。
- `nginx/conf.d/upstream.conf` —— 标注其仅被上述权威配置 include、由 deploy.sh 每次切换重写。
- `nginx/nginx.conf` —— 标注仅供根 `docker-compose.yml` 单容器拓扑，禁止与零停机链路混用。
- `7zi-nginx.conf`（根）—— 标注为无人引用的历史片段（证书路径不同），仅存档参考、勿部署。

`nginx/nginx-optimized.conf`、`nginx/nginx-static.conf`、`nginx/7zi-ssr.conf` 为其他部署形态（优化版/静态导出/SSR 直连），不在本次三份混淆范围，未加注；如后续收敛建议一并标注。

## 4. 顺带发现（未改，记录备查）

`docker-deploy.sh` 与 `deploy-quick.sh` 均引用根目录 `docker-compose.prod.yml`，而该文件不存在（根仓只有 `docker-compose.yml`/`docker-compose.dev.yml`/`docker-compose.staging.yml`/`docker-compose.zero-downtime.yml`）——两脚本当前实际跑不到 restart/build 步骤。属 C2 报告 §3.4 已记的双轨事实；本次按任务范围未调整 compose 文件名与 restart 语义，建议后续单独决定改为 `docker-compose.zero-downtime.yml` 并走 `deploy.sh` 链路，或补根 `docker-compose.prod.yml`。

## 5. 校验

- `bash -n docker-deploy.sh deploy-quick.sh deploy.sh` → 全部 OK（两脚本已复确认 `chmod +x`，`-rwxr-xr-x`）。
- 非破坏性运行：`./docker-deploy.sh --help` → 正常打印用法、`exit=0`；`./deploy-quick.sh`（无参）→ 打印 `用法: ./deploy-quick.sh deploy`、`exit=1`，未触发任何远端动作。
- nginx 二进制本机未安装，未做 `nginx -t`；本次对 4 份 conf 仅增加 `#` 注释行，不改变指令语义。

## 6. 提交

仅 add 本次 7 个文件：`docker-deploy.sh`、`deploy-quick.sh`、`nginx/nginx.conf`、`nginx/nginx-zero-downtime.conf`、`nginx/conf.d/upstream.conf`、`7zi-nginx.conf`、`reports/t947-deploy-probe-alignment-20261213.md`，已提交 main，**未 push**。
