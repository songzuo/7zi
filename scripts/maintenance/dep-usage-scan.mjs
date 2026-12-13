#!/usr/bin/env node
/**
 * dep-usage-scan.mjs —— 只读静态引用扫描（不删依赖、不改锁文件）。
 * 扫描根 Next 应用与 7zi-frontend/ 两个入口，区分：
 * static import / dynamic import() / require() / types-only / 字符串引用。
 */
import fs from 'node:fs';
import path from 'node:path';

const WORKSPACE = process.cwd();

const ROOT_CANDIDATES = [
  'hono', '@hono/node-server', '@modelcontextprotocol/sdk',
  '@react-three/drei', '@react-three/fiber', '@xyflow/react',
  'bull', 'ioredis', 'redis',
  'socket.io', 'socket.io-client', 'jspdf',
];

const FRONTEND_CANDIDATES = ROOT_CANDIDATES.filter(p => p !== '@hono/node-server');

const ENTRY_POINTS = [
  { name: '根 Next 应用', dir: WORKSPACE, candidates: ROOT_CANDIDATES, roots: ['src', 'scripts', 'tests'] },
  { name: '7zi-frontend', dir: path.join(WORKSPACE, '7zi-frontend'), candidates: FRONTEND_CANDIDATES, roots: ['src'] },
];

function walkFiles(dir, maxFiles = 5000) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const stat = fs.statSync(dir);
  if (stat.isFile()) { out.push(dir); return out; }
  const stack = [dir];
  while (stack.length && out.length < maxFiles) {
    const d = stack.pop();
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (['node_modules', '.next', '.git', 'dist', 'coverage', 'backups'].includes(e.name)) continue;
        stack.push(full);
      } else if (/\.(ts|tsx|js|jsx|mjs|cjs|json|yaml|yml)$/.test(e.name)) {
        out.push(full);
      }
    }
  }
  return out;
}

function scanPkg(content, pkg) {
  const lines = content.split('\n');
  const hits = { static: [], dynamic: [], require: [], typeOnly: [], string: [] };
  const esc = pkg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  lines.forEach((line, i) => {
    const ln = i + 1;
    if (new RegExp(`import\\s+type\\b.*from\\s+['"]${esc}['"]`).test(line)) hits.typeOnly.push(ln);
    else if (new RegExp(`from\\s+['"]${esc}['"]`).test(line) && /^(import|export)\b/.test(line.trim())) hits.static.push(ln);
    if (new RegExp(`import\\(\\s*['"]${esc}['"]`).test(line)) hits.dynamic.push(ln);
    if (new RegExp(`require\\(\\s*['"]${esc}['"]`).test(line)) hits.require.push(ln);
    // string literals (config etc.)
    if (new RegExp(`['"]${esc}['"]`).test(line)) hits.string.push(ln);
  });
  return hits;
}

function isInstalled(dir, pkg) {
  const parts = pkg.split('/');
  if (parts[0].startsWith('@')) return fs.existsSync(path.join(dir, 'node_modules', parts[0], parts[1] || ''));
  return fs.existsSync(path.join(dir, 'node_modules', pkg));
}

const md = [];
md.push('# 依赖使用情况静态扫描（只读）');
md.push(`扫描时间：${new Date().toISOString()}`);
md.push(`工作目录：${WORKSPACE}`);
md.push('');
md.push('> 说明：文本匹配结果，不能替代完整构建树分析；动态/类型/字符串引用项均为“需人工核实”，非误报即删。');
md.push('');

for (const ep of ENTRY_POINTS) {
  md.push(`## 入口：${ep.name}（${ep.dir}）`);
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ep.dir, 'package.json'), 'utf8'));
  const declared = { ...pkgJson.dependencies, ...pkgJson.devDependencies };

  const files = [];
  for (const r of ep.roots) files.push(...walkFiles(path.join(ep.dir, r)));
  // include root config files
  for (const f of ['next.config.js', 'next.config.ts', 'next.config.mjs', 'tailwind.config.ts', 'tailwind.config.js', 'eslint.config.js', 'eslint.config.mjs', 'postcss.config.js', 'postcss.config.mjs']) {
    const full = path.join(ep.dir, f);
    if (fs.existsSync(full)) files.push(full);
  }

  md.push(`扫描文件数：${files.length}（src/ + scripts/tests + 配置文件）`);
  md.push('| 候选包 | 声明版本 | 安装 | static | dynamic | require | types-only | 字符串 | 结论 |');
  md.push('|---|---|---|---|---|---|---|---|---|');

  for (const pkg of ep.candidates) {
    const ver = declared[pkg] || '—';
    const inst = isInstalled(ep.dir, pkg) ? '已装' : '未装';
    const refs = { static: [], dynamic: [], require: [], typeOnly: [], string: [] };
    const seenStrings = new Set();
    for (const f of files) {
      const rel = path.relative(ep.dir, f);
      let content;
      try { content = fs.readFileSync(f, 'utf8'); } catch { continue; }
      const h = scanPkg(content, pkg);
      for (const k of Object.keys(refs)) {
        if (h[k].length) refs[k].push(`${rel}:${h[k].join(',')}`);
      }
      for (const ln of h.string) seenStrings.add(ln);
    }
    const total = refs.static.length + refs.dynamic.length + refs.require.length + refs.typeOnly.length + refs.string.length;
    let conclusion;
    if (total === 0) conclusion = '🔴 无引用（真未使用候选）';
    else if (refs.require.length || refs.dynamic.length) conclusion = '🟡 动态/require 引用，需核上下文';
    else if (refs.typeOnly.length && seenStrings.size === 0) conclusion = '🟡 仅类型引用，运行期未必用，保留';
    else if (!refs.static.length && seenStrings.size > 0) conclusion = '🟡 仅字符串/配置引用，需核上下文';
    else conclusion = '🟢 正在使用';
    md.push(`| \`${pkg}\` | \`${ver}\` | ${inst} | ${refs.static.length || '—'} | ${refs.dynamic.length || '—'} | ${refs.require.length || '—'} | ${refs.typeOnly.length || '—'} | ${refs.string.length || '—'} | ${conclusion} |`);
  }
  md.push('');
}

 process.stdout.write(md.join('\n') + '\n');
