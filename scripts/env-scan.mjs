/**
 * env-scan.mjs — 扫描仓库源码中实际读取的环境变量
 *
 * 规则：
 *  - 只扫描 JS/TS 源码（.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts）
 *  - 排除：node_modules、.next、dist、build、out、coverage、.git、__pycache__、
 *          playwright-report、test-results 等构建/产物目录
 *  - 排除测试文件（__tests__/tests/test/e2e/spec 目录下的文件）
 *  - 排除 archive/ exports/ backups/ 等历史归档目录
 *  - 绝不读取 .env / .env.production / .env.secrets 等真实值文件
 *
 * 环境变量扫描排除目录集合
 *   - 采用大小写不敏感匹配：所有目录名比对时统一转换为小写
 *   - 记录系统错误（如权限被拒、循环引用）至 stderr，并继续遍历
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * 环境变量扫描排除目录集合
 *   - 所有目录名比对时统一转换为小写，实现大小写不敏感匹配
 *   - 包含常见构建/运行时目录及 CI/cache 目录（.cache/、.mypy_cache/）
 */
export const EXCLUDED_DIRS = new Set([
  'node_modules', '.next', 'dist', 'build', 'out', 'coverage', '.git', '.turbo',
  '__pycache__', '.vercel', 'playwright-report', 'test-results', '.pytest_cache',
  '.mypy_cache', '.ruff_cache', 'htmlcov', '.cache', '.venv', 'venv',
  'backups', 'archive', 'exports', '.openclaw', '.clawhub', '.tasks',
]);

const TEST_PATH_RE = /(^|\/)(__tests__|__mocks__|tests?|e2e|spec|__spec__)\//i;
const TEST_FILE_RE = /(?:\.test|\.spec)\.[^.]+$/i;
const SOURCE_EXT_RE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

const DOT_RE = /process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g;
const BRACKET_RE = /process\.env\[\s*['"]([A-Za-z_][A-Za-z0-9_]*)['"]\s*\]/g;

/* ------------------------------------------------------------------ *
 * 部署编排层（deploy/ + monitoring/ + docker-compose* + k8s）扫描
 * ------------------------------------------------------------------ */

/** 部署编排文件后缀 */
const DEPLOY_YAML_RE = /\.(ya?ml)$/i;

/** 仓库根 / deploy/ / monitoring/ 下的 docker-compose 文件名 */
const DEPLOY_COMPOSE_RE = /^docker-compose.*\.ya?ml$/i;

/** 仓库根的 k8s 编排文件 */
const DEPLOY_K8S_FILES = ['k8s-auth-deployment.yaml'];

/** 部署编排扫描的一级目录 */
const DEPLOY_SCAN_DIRS = ['deploy', 'monitoring'];

/**
 * 变量插值：${VAR} / ${VAR:-default} / ${VAR-default} / ${VAR:?err} / ${VAR?err}
 * 只取变量名，默认值/报错文本部分不算变量名。
 */
const DEPLOY_INTERP_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:?-][^}]*)?\}/g;

/** compose environment 列表项：- NAME=value */
const DEPLOY_LIST_ITEM_RE = /^\s*-\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

/** Alertmanager / Prometheus 模板里的 .Env.VAR 引用 */
const DEPLOY_ENV_TEMPLATE_RE = /\.Env\.([A-Za-z_][A-Za-z0-9_]*)/g;

/** 行内注释：空白 + # 之后的内容 */
const DEPLOY_INLINE_COMMENT_RE = /\s+#.*$/;

/** 绝不读取的真实值文件名（防御性：即使被误传也拒绝） */
const REAL_VALUE_FILE_RE = /^\.env(\..+)?$/i;

/* ------------------------------------------------------------------ *
 * 部署编排层引用收集（R343-A）
 * ------------------------------------------------------------------ */

/** 部署编排扫描目录（相对仓库根） */
export function collectDeploymentFiles(root) {
  const files = new Set();

  const addIfDeployFile = (abs) => {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (REAL_VALUE_FILE_RE.test(path.basename(rel))) return; // 防御性：真实值文件绝不读取
    files.add(rel);
  };

  // 1) deploy/ 与 monitoring/ 递归收集 YAML
  for (const dirName of DEPLOY_SCAN_DIRS) {
    const dir = path.join(root, dirName);
    const walk = (current) => {
      let entries;
      try {
        entries = fs.readdirSync(current, { withFileTypes: true });
      } catch {
export function collectDeploymentEnvRefs(root) {
  const refs = [];
  const seen = new Set();

  const push = (file, name, line) => {
    const key = `${file}\u0000${name}\u0000${line}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push({ file, name, line });
  };

  for (const file of collectDeploymentFiles(root)) {
    let src;
    try {
      src = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue;
    }
    const lines = src.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const raw = lines[i];
      const trimmed = raw.trim();
      if (trimmed.startsWith('#')) continue;      // 整行注释
      const line = raw.replace(DEPLOY_INLINE_COMMENT_RE, ''); // 去掉行内注释
      const lineNo = i + 1;

      // ① 变量插值
      for (const m of line.matchAll(DEPLOY_INTERP_RE)) push(file, m[1], lineNo);

      // ② compose environment 空值列表项：- NAME=
      const item = line.match(DEPLOY_LIST_ITEM_RE);
      if (item && item[2].trim() === '') push(file, item[1], lineNo);

      // ③ 模板里的 .Env.VAR
      for (const m of line.matchAll(DEPLOY_ENV_TEMPLATE_RE)) push(file, m[1], lineNo);
    }
  }

  return refs;
}


/**
 * 递归收集源码文件
 * @param {string} root 仓库根目录
 * @param {{ignoreDirs?: string[], ignoreTop?: string[]}} [opts]
 * @returns {string[]}
 */
export function collectSourceFiles(root, opts = {}) {
  const ignoreTop = new Set(opts.ignoreTop ?? ['botmem', 'bot6']);
  const ignoreDirs = new Set([...(opts.ignoreDirs ?? [])]);
  const out = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      const label = `skip: ${dir} (${err.code ?? err.message})`;
      console.error(label);
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git') continue;
        if (ignoreTop.has(entry.name) && dir === root) continue;
        if (EXCLUDED_DIRS.has(entry.name.toLowerCase()) || ignoreDirs.has(entry.name.toLowerCase())) continue;
        try {
          walk(full);
        } catch (innerErr) {
          const label = `skip: ${full} (${innerErr.code ?? innerErr.message})`;
          console.error(label);
        }
      } else if (entry.isFile() && SOURCE_EXT_RE.test(entry.name)) {
        const rel = path.relative(root, full);
        if (TEST_PATH_RE.test(rel) || TEST_FILE_RE.test(rel)) continue;
        out.push(full);
      }
    }
  };

  walk(root);
  return out;
}

/**
 * 扫描环境变量引用
 * @param {string} root 仓库根目录
 * @returns {Map<string, Set<string>>} 变量名 -> 引用文件集合（相对路径）
 */
export function scanEnvUsage(root) {
  const usage = new Map();
  const files = collectSourceFiles(root);

  for (const file of files) {
    let src;
    try {
      src = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const rel = path.relative(root, file);
    const found = new Set();
    for (const m of src.matchAll(DOT_RE)) found.add(m[1]);
    for (const m of src.matchAll(BRACKET_RE)) found.add(m[1]);
    for (const name of found) {
      if (!usage.has(name)) usage.set(name, new Set());
      usage.get(name).add(rel);
    }
  }

  return usage;
}

/**
 * 解析 .env 风格文件中声明的变量名（只读取键名与注释，不输出值）
 * @param {string} filePath
 * @returns {Set<string>}
 */
export function parseEnvKeys(filePath) {
  const keys = new Set();
  let src;
  try {
    src = fs.readFileSync(filePath, 'utf8');
  } catch {
    return keys;
  }
  for (const line of src.split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m) keys.add(m[1]);
  }
  return keys;
}