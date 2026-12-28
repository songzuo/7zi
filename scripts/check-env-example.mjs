#!/usr/bin/env node
/**
 * check-env-example.mjs — CI 卡口：校验代码实际读取的环境变量是否已在示例文件中声明
 *
 * 用法：
 *   node scripts/check-env-example.mjs              # 严格模式：有缺失即非零退出
 *   node scripts/check-env-example.mjs --report     # 只打印报告，始终退出 0
 *   node scripts/check-env-example.mjs --json       # 输出 JSON
 *
 * 退出码：
 *   0 —— 通过（或 --report 模式）
 *   1 —— 存在未声明的环境变量
 *   2 —— 用法错误 / 缺少必需文件
 *
 * 安全约束：本脚本只读取源码与 .env*.example，**绝不**读取 .env / .env.production /
 * .env.secrets 等真实值文件，也绝不打印任何真实值。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scanEnvUsage, parseEnvKeys, collectDeploymentEnvRefs } from './env-scan.mjs';
import { GROUPS } from './env-catalog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const ENV_EXAMPLE = path.join(ROOT, '.env.example');
const PROD_EXAMPLE = path.join(ROOT, '.env.production.example');

/** 明确不允许出现在示例文件中的真实值文件（仅用于断言，不读取内容） */
const FORBIDDEN_FILES = ['.env', '.env.production', '.env.secrets', '.env.test'];

const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const reportOnly = argv.includes('--report');

/**
 * 从示例文件内容中检测是否疑似写入真实密钥
 * 只匹配明显的高熵/真实格式，不打印匹配到的值本身。
 */
const SECRET_VALUE_PATTERNS = [
  /=\s*sk-[A-Za-z0-9]{20,}/,                    // OpenAI/Anthropic 风格
  /=\s*re_[A-Za-z0-9]{20,}/,                    // Resend
  /=\s*gh[pousr]_[A-Za-z0-9]{20,}/,             // GitHub token
  /=\s*AKIA[0-9A-Z]{16}/,                       // AWS
  /=\s*xox[baprs]-[A-Za-z0-9-]{10,}/,           // Slack
  /=\s*sk_live_[A-Za-z0-9]{10,}/,               // Stripe live
  /=\s*[0-9a-f]{64}(?![A-Za-z0-9])/i,           // 裸 64 位 hex（sha256/openssl rand -hex 32）
  /=\s*eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/, // JWT
];

// ⚠ 编排层变量**没有**白名单。
//
// R344-A 起，编排层引用的每一个变量都必须登记进 scripts/env-catalog.mjs
// （含 CI 构建期注入的 BUILD_DATE / GIT_COMMIT / VERSION），
// 「已登记 → 不再报缺失」这一判定**只**依赖 catalog，不存在任何豁免名单。
// 若将来确有「纯注入、用户永远无需配置」的变量，也必须逐条写明理由再登记，
// 而不是靠白名单绕过检查。

function detectLeakedSecrets(filePath) {
  let src;
  try {
    src = fs.readFileSync(filePath, 'utf8');
  } catch {
    return [];
  }
  const findings = [];
  src.split(/\r?\n/).forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('#')) return;
    for (const re of SECRET_VALUE_PATTERNS) {
      if (re.test(line)) {
        const key = (line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/) || [, '?'])[1];
        findings.push({ file: path.relative(ROOT, filePath), line: i + 1, key });
        break;
      }
    }
  });
  return findings;
}

function main() {
  for (const f of [ENV_EXAMPLE, PROD_EXAMPLE]) {
    if (!fs.existsSync(f)) {
      console.error(`✖ 缺少必需文件: ${path.relative(ROOT, f)}`);
      process.exit(2);
    }
  }

  const usage = scanEnvUsage(ROOT);
  const used = [...usage.keys()].sort();
  const envKeys = parseEnvKeys(ENV_EXAMPLE);
  const prodKeys = parseEnvKeys(PROD_EXAMPLE);

  // 目录登记的变量及其级别（dev 级不要求出现在生产示例文件中）
  const catalogLevel = new Map();
  for (const g of GROUPS) for (const [name, , level] of g.entries) catalogLevel.set(name, level);

  const missingEnv = used.filter((v) => !envKeys.has(v));
  // dev 级变量仅要求出现在 .env.example，不强制出现在 .env.production.example
  const missingProd = used.filter(
    (v) => !prodKeys.has(v) && catalogLevel.get(v) !== 'dev',
  );
  // 源码在用但目录未登记的变量（需要人工补用途与级别）
  const uncataloged = used.filter((v) => !catalogLevel.has(v));

  // 部署编排层引用（source ∪ deployment）
  const deploymentRefs = collectDeploymentEnvRefs(ROOT);
  const deploymentNames = new Set(deploymentRefs.map((r) => r.name));
  const usedBySource = new Set(usage.keys());
  const combinedUsed = new Set([...usedBySource, ...deploymentNames]);
  const missingDeploy = [...combinedUsed].filter(
    (v) =>
      !envKeys.has(v) &&
      !prodKeys.has(v) &&
      catalogLevel.get(v) !== 'dev',
  );
  const ENV_DEPLOY_REF_MISSING = 'ENV-DEPLOY-REF-MISSING';

  // 示例文件中声明但代码未读取的（仅提示，不作为失败条件）
  const unusedEnv = [...envKeys].filter((v) => !usage.has(v)).sort();
  const unusedProd = [...prodKeys].filter((v) => !usage.has(v)).sort();

  // 示例文件疑似包含真实凭据
  const leaks = [...detectLeakedSecrets(ENV_EXAMPLE), ...detectLeakedSecrets(PROD_EXAMPLE)];

  // 真实值文件：仅检查存在性，不读取内容（用于提醒确认 .gitignore 覆盖）
  const realValueFilesPresent = FORBIDDEN_FILES.filter((f) => fs.existsSync(path.join(ROOT, f)));

  const failed =
    missingEnv.length > 0 ||
    missingProd.length > 0 ||
    leaks.length > 0 ||
    missingDeploy.length > 0;

  const result = {
    ok: !failed,
    scannedVariables: used.length,
    envExample: {
      declared: envKeys.size,
      missing: missingEnv,
      unused: unusedEnv,
    },
    prodExample: {
      declared: prodKeys.size,
      missing: missingProd,
      unused: unusedProd,
    },
    possibleSecretLeaks: leaks,
    uncataloged,
    realValueFilesPresent,
    deployRefMissing: missingDeploy,
    missingDeployCount: missingDeploy.length,
  };

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(failed && !reportOnly ? 1 : 0);
  }

  console.log('═══ 环境变量示例文件一致性检查 ═══');
  console.log(`扫描源码中的环境变量: ${used.length}`);
  console.log(`.env.example 声明: ${envKeys.size}，缺失: ${missingEnv.length}`);
  console.log(`.env.production.example 声明: ${prodKeys.size}，缺失: ${missingProd.length}`);
  console.log('');

  if (missingEnv.length) {
    console.log(`✖ .env.example 缺少 ${missingEnv.length} 个变量:`);
    for (const v of missingEnv) {
      const where = [...(usage.get(v) ?? [])].slice(0, 2).join(', ');
      console.log(`   - ${v}   (引用: ${where})`);
    }
    console.log('');
  }

  if (missingProd.length) {
    console.log(`✖ .env.production.example 缺少 ${missingProd.length} 个变量:`);
    for (const v of missingProd) {
      const where = [...(usage.get(v) ?? [])].slice(0, 2).join(', ');
      console.log(`   - ${v}   (引用: ${where})`);
    }
    console.log('');
  }

  if (leaks.length) {
    console.log(`✖ 示例文件中疑似包含真实凭据 ${leaks.length} 处（不打印值）:`);
    for (const l of leaks) console.log(`   - ${l.file}:${l.line}  KEY=${l.key}`);
    console.log('');
  }

  if (missingDeploy.length) {
    console.log(`✖ ${ENV_DEPLOY_REF_MISSING}: ${missingDeploy.length} 个变量在示例文件中未声明（已在源码或编排中引用）:`);
    for (const v of missingDeploy) {
      const where = [...(usage.get(v) ?? [])].slice(0, 2).join(', ');
      console.log(`   - ${v}   (引用: ${where})`);
    }
    console.log('');
  }

  if (uncataloged.length) {
    console.log(`⚠ 有 ${uncataloged.length} 个源码变量尚未登记到 env-catalog:`);
    for (const v of uncataloged) {
      const where = [...(usage.get(v) ?? [])].slice(0, 2).join(', ');
      console.log(`   - ${v}   (引用: ${where})`);
    }
    console.log('');
  }

  const deploymentConsumedUnused = unusedEnv.filter((v) => deploymentNames.has(v));

  if (unusedEnv.length) {
    console.log(`ℹ .env.example 中有 ${unusedEnv.length} 个变量未被源码直接引用（其中 ${deploymentConsumedUnused.length} 个被部署编排消费，属预期保留项）:`);
    console.log(`   ${unusedEnv.join(', ')}`);
    console.log('');
  }

  if (unusedProd.length) {
    console.log(`ℹ .env.production.example 中有 ${unusedProd.length} 个变量当前未被源码直接引用（保留项）:`);
    console.log(`   ${unusedProd.join(', ')}`);
    console.log('');
  }

  if (realValueFilesPresent.length) {
    console.log(`ℹ 本地存在真实值文件（脚本未读取其内容，请确认已被 .gitignore 排除）:`);
    console.log(`   ${realValueFilesPresent.join(', ')}`);
    console.log('');
  }

  if (failed && !reportOnly) {
    console.error('✖ 检查未通过：请把上述缺失变量登记到 scripts/env-catalog.mjs 并重新生成示例文件。');
    process.exit(1);
  }

  console.log('✔ 检查通过。');
}

main();
