#!/bin/sh
# ============================================
# 7zi-frontend 健康检查脚本
# Docker 容器健康检查使用
# 与 Dockerfile HEALTHCHECK / docker-compose.yml 保持一致:
# - 端点必须是真实路由 /api/health (src/app/api/health/route.ts);
#   旧值 /health 在应用内不存在 (仅 nginx 层有静态 /health), 直连容器会 404。
# - runner 镜像为 node:22-alpine, 不含 curl; 改用 node (镜像必有) 发起请求。
# - 必须处理请求错误与超时, 否则服务端不可达时脚本会挂死到外层 timeout。
# 可覆盖: HEALTH_URL / HEALTH_TIMEOUT_MS (本地验证/CI 时指向桩服务)
# ============================================
set -u

HEALTH_URL="${HEALTH_URL:-http://localhost:3000/api/health}"
HEALTH_TIMEOUT_MS="${HEALTH_TIMEOUT_MS:-5000}"

exec node -e '
const fail = () => process.exit(1);
let req;
let timeoutMs = 5000;
try {
  const url = new URL(process.env.HEALTH_URL);
  // 非法/非正超时回落默认 5000: setTimeout(0) 会禁用超时导致挂死, NaN 会抛 RangeError
  timeoutMs = Number(process.env.HEALTH_TIMEOUT_MS || 5000);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) timeoutMs = 5000;
  const lib = url.protocol === "https:" ? require("https")
            : url.protocol === "http:"  ? require("http")
            : fail();
  req = lib.get(url, (res) => {
    res.resume();
    process.exit(res.statusCode === 200 ? 0 : 1);
  });
} catch (e) {
  fail();
}
req.on("error", fail);
req.setTimeout(timeoutMs, () => {
  req.destroy();
  fail();
});
'
