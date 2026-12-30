#!/usr/bin/env node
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
 *   - 所有目录名比对时统一转换为小写，实现大小写不敏感匹配
 *   - 包含常见构建/运行时目录及 CI/cache 目录（.cache/、.mypy_cache/）
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * 环境变量扫描排除目录集合
 *   - 所有目录名比对时统一转换为小写，实现大小码不敏感匹配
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

/** 仓库根的 k8s 编排文件名 */
const DEPLOY_K8S_FILES = ['k8s-auth-deployment.yaml'];

/**
 * 部署编排扫描的一级目录。
 *
 * R346-A：`deploy-scripts` 纳入扫描 —— 该目录下的
 * `docker/docker-compose.v170.yml` 与 `cluster/docker-compose.cluster.yml`
 * 是真实的生产/集群编排，此前完全在 env 守卫视野之外。
 *
 * ⚠ 只递归收集 `.yml` / `.yaml`：
 *  - `deploy-scripts/Dockerfile.templates/**`、`deploy-scripts/scripts/*.sh`
 *    不在收集范围（Dockerfile / shell 里的 `${VAR:-default}` 是脚本局部变量，
 *    不是用户需要配置的环境变量，纳入会制造误报）。
 */
const DEPLOY_SCAN_DIRS = ['deploy', 'monitoring', 'deploy-scripts'];

/** 扫描时跳过的目录名（node_modules 等噪声） */
const DEPLOY_SKIP_DIRS = new Set(['node_modules', '.git']);

/**
 * 变量插值：`${VAR}` / `${VAR:-default}` / `${Var-default}` / `${VAR:?err}` / `${Var?err}`
 * 只取变量名，不看默认值内容。
 */
const DEPLOY_INTERP_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?:[:?-][^}]*)?\}/g;

/** compose `environment:` 段的列表项：`- NAME=`（值为空表示从宿主环境透传） */
const DEPLOY_LIST_ITEM_RE = /^\s*-\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/** 模板里的 `.Env.VAR`（如 Alertmanager / Prometheus 配置模板） */
const DEPLOY_ENV_TEMPLATE_RE = /\.Env\.([A-Za-z_][A-Za-z0-9_]*)/g;

/**
 * 行内注释：空白 + # 之后的内容
 */
const DEPLOY_INLINE_COMMENT_RE = /\s+#.*$/;

/**
 * 绝不读取的真实值文件名（防御性：即使被误传也拒绝）
 */
const REAL_VALUE_FILE_RE = /^\.env(?:\.(?!example$)[^.]+)?$/i;

/**
 * 收集仓库内的部署编排文件（相对仓库根的 posix 路径，已排序）。
 *
 * 覆盖范围：
 *  - deploy/** 与 monitoring/** 下的 *.yml / *.yaml
 *  - 仓库根、deploy/、monitoring/ 下的 docker-compose*.yml
 *  - 仓库根的 k8s-auth-deployment.yaml
 *
 * ⚠️ 绝不读取 .env / .env.production / .env.secrets 等真实值文件。
 *
 * @param {string} root 仓库根目录
 * @returns {string[]} 相对仓库根的 posix 路径数组
 */
export function collectDeploymentFiles(root) {
  const files = new Set();

  const addFile = (abs) => {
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
        return;
      }
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (DEPLOY_SKIP_DIRS.has(entry.name)) continue;
          walk(full);
        } else if (entry.isFile() && DEPLOY_YAML_RE.test(entry.name)) {
          addFile(full);
        }
      }
    };
    walk(path.join(root, dirName));
  }

  // 2) 仓库根 / deploy/ / monitoring/ 下的 docker-compose*.yml
  for (const dirName of ['', ...DEPLOY_SCAN_DIRS]) {
    const dir = dirName ? path.join(root, dirName) : root;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!DEPLOY_COMPOSE_RE.test(entry.name)) continue;
      addFile(path.join(dir, entry.name));
    }
  }

  // 3) 仓库根的 k8s 编排文件
  for (const name of DEPLOY_K8S_FILES) {
    const full = path.join(root, name);
    if (fs.existsSync(full)) addFile(full);
  }

  return [...files].sort();
}

/**
 * 收集部署编排层引用的环境变量。
 *
 * 解析形态：
 *  - 变量插值 `${VAR}` / `${VAR:-default}` / `${Var-default}` / `${VAR:?err}` / `${Var?err}` → 取 `VAR`
 *  - compose `environment:` 段的**空值列表项** `- NAME=` → 取 `NAME`
 *    （compose 语义：`- NAME=` 表示「从宿主环境透传 NAME」；`- NAME=字面量` 里的字面量
 *      是容器侧常量、不是用户要配置的环境变量，故不计入）
 *  - 模板里的 `.Env.VAR` → 取 `VAR`
 *
 * 排除：
 *  - 注释行（行首 `#`）与行内注释（` #` 之后）里的引用
 *  - 真实值文件（.env / .env.production / .env.secrets 等）—— 根本不进入扫描集合
 *
 * @param {string} root 仓库根目录
 * @returns {{file: string, name: string, line: number}[]}
 *   file = 相对仓库根的 posix 路径，line = 从 1 起的行号
 */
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
      if (trimmed.startsWith('#')) continue; // 整行注释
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
 * 解构赋值里的环境变量名（`const { A, B: C = 'x' } = process.env`）。
 *
 * ⚠ 只取**属性名**（A、B），不取被重命名的本地变量名（C）——
 *   C 只是本地别名，真正被读取的仍然是 process.env 上的 B。
 */
export const DESTRUCTURE_RE = /\{([^{}]*)\}\s*=\s*process\.env/g;

/** 解析解构列表里的单个条目 → 环境变量名（不合法的返回 null）。 */
export function parseDestructuredName(raw) {
  if (!raw) return null;
  // 去掉默认值（`A = 1`）与类型标注（`A: B`）
  let name = raw.split('=')[0].split(':')[0].trim();
  // 去掉行内注释残留
  name = name.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '').trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return null;
  return name;
}

/**
 * 扫描源码，返回变量名 -> 消费信息。
 *
 * 单次读盘覆盖三种消费形态：
 *   - dot      : 点式读取（`process` `.env` `.NAME`）
 *   - bracket  : 括号式读取（`process.env` + 方括号里放变量名）
 *   - destructure: 解构式读取（`const { NAME } = process.env`）
 *
 * ⚠ R350-C 新增 destructure：像 `vendor/szspd-ecommerce/src/config/email.ts` 这种
 *   「一次性解构整个 process.env」的写法，dot/bracket 两种正则都扫不到，
 *   会把「确实被源码消费」的登记项误判成「无人消费」（例：EMAIL_ALERTING_ENABLED）。
 *
 * @param {string} root 仓库根目录
 * @returns {Map<string, {files:Set<string>, via:Set<string>}>}
 *   files = 相对仓库根的 posix 路径集合；via = 消费形态集合
 */
export function collectEnvConsumption(root) {
  const consumption = new Map();
  const files = collectSourceFiles(root);

  const touch = (name, rel, via) => {
    if (!consumption.has(name)) consumption.set(name, { files: new Set(), via: new Set() });
    const rec = consumption.get(name);
    rec.files.add(rel);
    rec.via.add(via);
  };

  for (const file of files) {
    let src;
    try {
      src = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const rel = path.relative(root, file).split(path.sep).join('/');
    for (const m of src.matchAll(DOT_RE)) touch(m[1], rel, 'dot');
    for (const m of src.matchAll(BRACKET_RE)) touch(m[1], rel, 'bracket');
    for (const m of src.matchAll(DESTRUCTURE_RE)) {
      for (const part of m[1].split(',')) {
        const name = parseDestructuredName(part);
        if (name) touch(name, rel, 'destructure');
      }
    }
  }

  return consumption;
}

/**
 * 扫描源码文件，返回变量名 -> 引用文件集合（相对路径）。
 *
 * 口径与历史实现完全一致（只认 dot / bracket 两种显式读取），
 * 供既有调用方使用；需要识别「解构式读取」时用 collectEnvConsumption()。
 */
export function scanEnvUsage(root) {
  const usage = new Map();
  for (const [name, rec] of collectEnvConsumption(root)) {
    if (rec.via.has('dot') || rec.via.has('bracket')) usage.set(name, rec.files);
  }
  return usage;
}

/* ------------------------------------------------------------------ *
 * compose 字面量注入扫描（R350-C）
 * ------------------------------------------------------------------ */

/** compose `environment:` 段里的列表项：`- NAME=value` */
const COMPOSE_ENV_LIST_RE = /^\s*-\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;

/** compose `environment:` 段里的映射项：`NAME: value` */
const COMPOSE_ENV_MAP_RE = /^\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;

/**
 * 扫描 compose 文件里 `environment:` 段**显式注入的变量名**。
 *
 * 与 collectDeploymentEnvRefs() 的区别：
 *   - collectDeploymentEnvRefs 只收「用户需要配置」的变量（`${VAR}` 插值 / `- NAME=` 空值透传），
 *     因为它服务于「示例文件必须声明它」的判定；
 *   - 本函数收「编排层在管这个名字」的**全部**形态，含硬编码字面量
 *     （例：`- HOSTNAME=0.0.0.0`）—— 这类变量虽不可配，但编排层确实在管这个名字，
 *     判定「登记项是否已无人消费」时必须算作消费点，否则会把这类条目误报成孤儿。
 *
 * @param {string} root 仓库根目录
 * @returns {Map<string, Set<string>>} 变量名 -> 相对路径集合
 */
export function collectComposeLiteralEnvRefs(root) {
  const out = new Map();
  const push = (name, rel) => {
    if (!out.has(name)) out.set(name, new Set());
    out.get(name).add(rel);
  };

  for (const file of collectDeploymentFiles(root)) {
    if (!/^docker-compose.*\.ya?ml$/i.test(path.basename(file))) continue;
    let src;
    try {
      src = fs.readFileSync(path.join(root, file), 'utf8');
    } catch {
      continue;
    }
    const lines = src.split(/\r?\n/);
    let envIndent = null;
    for (const raw of lines) {
      if (envIndent === null) {
        const m = raw.match(/^(\s*)environment:\s*$/);
        if (m) envIndent = m[1].length;
        continue;
      }
      const trimmed = raw.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      const indent = raw.match(/^\s*/)[0].length;
      if (indent <= envIndent) {
        envIndent = null; // 退出 environment 段
        continue;
      }
      const list = raw.match(COMPOSE_ENV_LIST_RE);
      if (list) {
        push(list[1], file);
        continue;
      }
      const map = raw.match(COMPOSE_ENV_MAP_RE);
      if (map && !map[1].endsWith('-')) push(map[1], file);
    }
  }

  return out;
}

/* ------------------------------------------------------------------ *
 * 工具链脚本消费扫描（R350-C）
 * ------------------------------------------------------------------ */

/** 工具链脚本后缀 */
const TOOLING_SCRIPT_EXT_RE = /\.(sh|bash|zsh|ps1|bat|cmd)$/i;

/**
 * 扫描工具链脚本（shell / powershell / bat）里对指定变量名的**赋值或导出**。
 *
 * 只在 `candidates` 名单内匹配（避免把脚本里的普通局部变量也算成消费点），
 * 且排除比较表达式（`[ "$FOO" = "x" ]`、`X == y`、`X != y`）。
 *
 * @param {string} root 仓库根目录
 * @param {Iterable<string>} candidates 变量名名单
 * @returns {Map<string, Set<string>>} 变量名 -> 相对路径集合
 */
export function collectToolingEnvUsage(root, candidates) {
  const names = [...new Set([...candidates])].filter((n) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(n));
  const out = new Map();
  if (names.length === 0) return out;
  const escaped = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  // 变量名后面必须紧跟 `=`，且 `=` 后面不能再是 `=` / `~`
  const re = new RegExp(`(?<![A-Za-z0-9_])(${escaped})\\s*=(?![=~])`, 'g');

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git') continue;
        if (EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue;
        walk(full);
      } else if (entry.isFile() && TOOLING_SCRIPT_EXT_RE.test(entry.name)) {
        let src;
        try {
          src = fs.readFileSync(full, 'utf8');
        } catch {
          continue;
        }
        const rel = path.relative(root, full).split(path.sep).join('/');
        for (const line of src.split(/\r?\n/)) {
          const code = line.replace(/\s+#.*$/, '').trimStart();
          if (code.startsWith('#')) continue;
          for (const m of line.matchAll(re)) {
            const name = m[1];
            if (!out.has(name)) out.set(name, new Set());
            out.get(name).add(rel);
          }
        }
      }
    }
  };

  walk(root);
  return out;
}

/**
 * 找出所有源码文件（.ts/.tsx/.js/.jsx/.mjs/.cjs/.mts/.cts），排除测试相关路径和排除目录。
 */
export function collectSourceFiles(root, opts = {}) {
  const ignoreTop = new Set(opts.ignoreTop ?? ['botmem', 'bot6']);
  const ignoreDirs = new Set(opts.ignoreDirs ?? []);
  const out = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      const label = `skip: ${dir} (${err?.code ?? err?.message})`;
      console.error(label);
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git') continue;
        if (ignoreTop.has(entry.name) && dir === root) continue;
        if (EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue;
        if (ignoreDirs.has(entry.name.toLowerCase())) continue;
        try {
          walk(full);
        } catch (innerErr) {
          const label = `skip: ${full} (${innerErr?.code ?? innerErr?.message})`;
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
 * 解析 .env 风格文件中声明的变量名（只读取键名与注释，不输出值）。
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