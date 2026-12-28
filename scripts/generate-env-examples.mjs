#!/usr/bin/env node
/**
 * generate-env-examples.mjs — 由 scripts/env-catalog.mjs 生成 .env.example 与 .env.production.example
 *
 * 用法：node scripts/generate-env-examples.mjs [--check]
 *   --check  只比对生成结果与磁盘文件是否一致（不一致则退出 1），不写盘
 *
 * 生成的示例文件**绝不包含真实密钥**：所有取值均为空串或明显占位符。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { GROUPS, LEGACY_ONLY } from './env-catalog.mjs';
import { scanEnvUsage, parseEnvKeys } from './env-scan.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ENV_EXAMPLE = path.join(ROOT, '.env.example');
const PROD_EXAMPLE = path.join(ROOT, '.env.production.example');

const BAR = '# ============================================================================';
const SUB = '# ---------------------------------------------------------------------------';

const LEVEL_LABEL = {
  required: '生产必需',
  recommended: '生产建议',
  optional: '可选',
  dev: '仅开发/测试',
};

function renderGroups(groups, { includeDev }) {
  const out = [];
  for (const group of groups) {
    const entries = group.entries.filter(([, , level]) => includeDev || level !== 'dev');
    if (entries.length === 0) continue;
    out.push(BAR);
    out.push(`# ${group.title}`);
    if (group.note) out.push(`# ${group.note}`);
    out.push(BAR);
    for (const [name, desc, level, sample] of entries) {
      out.push('');
      out.push(`# ${desc}`);
      out.push(`# [${LEVEL_LABEL[level]}] ${name}`);
      out.push(`${name}=${sample}`);
    }
    out.push('');
  }
  return out.join('\n');
}

function buildEnvExample(used) {
  const header = [
    BAR,
    '# 7zi 环境变量示例（开发 / 本地）',
    BAR,
    '#',
    '# 本文件由 scripts/generate-env-examples.mjs 依据 scripts/env-catalog.mjs 生成，',
    '# 请勿手工编辑；改完目录文件后重新运行生成器。',
    '#',
    '# 校验：node scripts/check-env-example.mjs',
    '#   —— 对比源码中实际读取的 env 变量与本文件，缺失即非零退出（CI 卡口）。',
    '#',
    '# ⚠ 本文件严禁写入真实密钥。所有取值均为空值或明显占位符。',
    '# ⚠ 各子系统（vendor/szspd-ecommerce、7zi-backend/*）还有独立 .env.example。',
    '#',
    '# 标记含义：',
    '#   [生产必需]   缺失会导致鉴权/加密失效或服务拒绝启动',
    '#   [生产建议]   缺失有降级行为，但会影响可靠性或可观测性',
    '#   [可选]       按需启用的第三方集成或功能开关',
    '#   [仅开发/测试] 仅开发、测试、CI 工具链使用',
    '',
  ].join('\n');

  const body = renderGroups(GROUPS, { includeDev: true });

  const legacy = [
    BAR,
    '# 保留项（不被 src/ 直接读取，但被 deploy/ 与 monitoring/ 的 compose 编排消费，勿删）',
    BAR,
  ];
  for (const [name, desc, level, sample] of LEGACY_ONLY) {
    legacy.push('');
    legacy.push(`# ${desc}`);
    legacy.push(`# [${LEVEL_LABEL[level] ?? LEVEL_LABEL.optional}] ${name}`);
    legacy.push(`${name}=${sample}`);
  }
  legacy.push('');

  const tail = [
    BAR,
    '# 真实值文件',
    BAR,
    '# cp .env.example .env.local 后填入真实值；.env* 真实文件已被 .gitignore 排除，',
    '# 严禁提交。生产环境另见 .env.production.example。',
    '',
  ].join('\n');

  const text = `${header}\n${body}\n${legacy.join('\n')}\n${tail}`;
  void used;
  return text;
}

function buildProdExample(used) {
  const header = [
    BAR,
    '# 7zi 生产环境配置示例',
    BAR,
    '#',
    '# 本文件由 scripts/generate-env-examples.mjs 依据 scripts/env-catalog.mjs 生成，',
    '# 请勿手工编辑。',
    '#',
    '# ⚠ 本文件严禁写入真实密钥。所有取值均为空值或明显占位符；',
    '#   真实值一律放在部署环境的密钥管理系统或宿主机 env 文件中。',
    '#',
    '# 标记含义：',
    '#   [生产必需]   缺失将导致鉴权/加密失效或服务拒绝启动，必须显式配置',
    '#   [生产建议]   缺失有降级行为，但会影响可靠性或可观测性',
    '#   [可选]       按需启用的第三方集成或功能开关',
    '#',
    '# 【SECURITY 安全要求】',
    '#  1. 所有 [生产必需] 项必须配置，禁止沿用示例占位符。',
    '#  2. 密钥长度：JWT_SECRET 建议 ≥ 64 字符随机十六进制；其余密钥 ≥ 32 字符。',
    '#     生成方式：openssl rand -hex 32',
    '#  3. 密钥不得复用：JWT_SECRET / CSRF_SECRET / SIGNATURE_SECRET /',
    '#     AGENT_ENCRYPTION_SECRET / ENCRYPTION_MASTER_KEY 必须彼此独立。',
    '#  4. 本文件及任何含密钥的文件不得进入 Git；真实值文件仅存在于部署机，',
    '#     并由 .gitignore 排除（.env.production 在本仓库不追踪）。',
    '#  5. NEXT_PUBLIC_* 会被打进浏览器产物，等同公开：',
    '#     严禁放入服务端密钥（仅限受限只读 Key 或公开 ID）。',
    '#',
    '# 【密钥轮换 KEY ROTATION】',
    '#  1. JWT_SECRET：轮换会使已签发 token 全部失效，安排在低峰期并通知用户重新登录。',
    '#  2. CSRF_SECRET / SIGNATURE_SECRET：轮换需同步更新相关客户端与验签方。',
    '#  3. ENCRYPTION_MASTER_KEY：轮换前必须完成存量密文重加密，否则历史数据永久不可解。',
    '#  4. VAPID_PRIVATE_KEY：轮换会使既有 Push 订阅失效，需重新订阅。',
    '#  5. 第三方 Key（Stripe/Paystack/Slack/短信等）：在服务商后台轮换，',
    '#     确认新 Key 生效后再吊销旧 Key。',
    '#  6. 建议每 90 天轮换一次，并留存轮换记录（日期、操作人、影响的变量名）。',
    '#',
    '# 【启动必填校验 STARTUP VALIDATION】',
    '#  1. 应用启动前应执行：node scripts/check-env-example.mjs',
    '#     —— 确保代码读取的变量全部在本文件中声明。',
    '#  2. 生产启动校验的最小必填集合（缺失即拒绝启动 / 鉴权失效）：',
    '#     JWT_SECRET, CSRF_SECRET, SIGNATURE_SECRET, AGENT_ENCRYPTION_SECRET,',
    '#     ENCRYPTION_MASTER_KEY, METRICS_TOKEN, REVALIDATION_SECRET,',
    '#     ALLOWED_ORIGINS, CORS_ORIGINS, DATABASE_URL, REDIS_URL,',
    '#     SERVICE_API_KEY, WS_STRICT_AUTH, NEXT_PUBLIC_APP_URL, NEXT_PUBLIC_SITE_URL,',
    '#     NEXT_PUBLIC_WS_URL, VAPID_PRIVATE_KEY, NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_EMAIL,',
    '#     AVATAR_UPLOAD_DIR',
    '#  3. agents-scheduler 额外校验（src/lib/agents/scheduler/config/environment.ts）：',
    '#     始终需要 DATABASE_URL；NODE_ENV=production 时另需 REDIS_URL 与 CORS_ORIGINS。',
    '#  4. 密钥类模块为 fail-closed：JWT_SECRET / CSRF_SECRET / SIGNATURE_SECRET /',
    '#     AGENT_ENCRYPTION_SECRET 缺失时直接抛错，不允许使用开发兜底值。',
    '#  5. METRICS_TOKEN 缺失时 /api/metrics* 返回 401（fail-closed），',
    '#     须与 monitoring/prometheus/secrets/metrics_token 同值。',
    '#  6. ALLOWED_ORIGINS 必须显式列出真实域名，禁止使用通配符 *。',
    '',
  ].join('\n');

  const body = renderGroups(GROUPS, { includeDev: false });

  const legacy = [
    BAR,
    '# 保留项（不被 src/ 直接读取，但被 deploy/ 与 monitoring/ 的 compose 编排消费，勿删）',
    BAR,
  ];
  for (const [name, desc, level, sample] of LEGACY_ONLY) {
    legacy.push('');
    legacy.push(`# ${desc}`);
    legacy.push(`# [${LEVEL_LABEL[level] ?? LEVEL_LABEL.optional}] ${name}`);
    legacy.push(`${name}=${sample}`);
  }
  legacy.push('');

  const tail = [
    BAR,
    '# 部署提示',
    BAR,
    '# - 复制为 .env.production 后填入真实值；该文件在本仓库不被 Git 追踪。',
    '# - 容器部署时通过 docker-compose / K8s Secret 注入，而非烘焙进镜像。',
    '# - 变更后需重启对应服务进程使其生效。',
    '',
  ].join('\n');

  return `${header}\n${body}\n${legacy.join('\n')}\n${tail}`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const usage = scanEnvUsage(ROOT);
  const used = new Set(usage.keys());

  const envText = buildEnvExample(used);
  const prodText = buildProdExample(used);

  if (checkOnly) {
    const a = fs.existsSync(ENV_EXAMPLE) ? fs.readFileSync(ENV_EXAMPLE, 'utf8') : '';
    const b = fs.existsSync(PROD_EXAMPLE) ? fs.readFileSync(PROD_EXAMPLE, 'utf8') : '';
    let ok = true;
    if (a !== envText) { console.error('✖ .env.example 与生成器输出不一致，请运行 node scripts/generate-env-examples.mjs'); ok = false; }
    if (b !== prodText) { console.error('✖ .env.production.example 与生成器输出不一致，请运行 node scripts/generate-env-examples.mjs'); ok = false; }
    process.exit(ok ? 0 : 1);
  }

  fs.writeFileSync(ENV_EXAMPLE, envText);
  fs.writeFileSync(PROD_EXAMPLE, prodText);

  // 自检：生成结果必须覆盖源码里读取的全部变量
  const envKeys = parseEnvKeys(ENV_EXAMPLE);
  const prodKeys = parseEnvKeys(PROD_EXAMPLE);
  const missEnv = [...used].filter((v) => !envKeys.has(v));
  const missProd = [...used].filter((v) => !prodKeys.has(v));

  console.log(`✔ 已生成 .env.example（${envKeys.size} 个变量）`);
  console.log(`✔ 已生成 .env.production.example（${prodKeys.size} 个变量）`);
  if (missEnv.length) console.log(`⚠ .env.example 仍缺失: ${missEnv.join(', ')}`);
  if (missProd.length) console.log(`⚠ .env.production.example 仍缺失: ${missProd.join(', ')}`);
}

main();
