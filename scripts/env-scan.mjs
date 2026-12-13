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
 */

import fs from 'node:fs';
import path from 'node:path';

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
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '.git') continue;
        if (ignoreTop.has(entry.name) && dir === root) continue;
        if (EXCLUDED_DIRS.has(entry.name) || ignoreDirs.has(entry.name)) continue;
        walk(full);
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
