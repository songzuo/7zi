#!/usr/bin/env node
/** dep-drift-table.mjs —— 输出四份清单漂移对照表（只读） */
import fs from 'node:fs';
import path from 'node:path';

const WS = process.cwd();
const files = {
  root: 'package.json',
  front: '7zi-frontend/package.json',
  botmem: 'botmem/package.json',
  vendor: 'vendor/szspd-ecommerce/package.json',
};
const load = (p) => JSON.parse(fs.readFileSync(path.join(WS, p), 'utf8'));
const root = load(files.root), front = load(files.front), botmem = load(files.botmem), vendor = load(files.vendor);

const isIdentical = JSON.stringify(root) === JSON.stringify(botmem);
console.log(`# 清单漂移对照表（只读）`);
console.log(`生成时间：${new Date().toISOString()}`);
console.log(`botmem == 根 package.json: ${isIdentical ? '✅ 逐字一致' : '❌ 不一致'}`);
console.log(`根 version: ${root.version}, 7zi-frontend: ${front.version}, botmem: ${botmem.version}, vendor: ${vendor.version}`);
console.log('');

function deps(pkg) { return { ...pkg.dependencies, ...pkg.devDependencies }; }
const rootDeps = deps(root), frontDeps = deps(front), botmemDeps = deps(botmem), vendorDeps = deps(vendor);

const allNames = [...new Set([...Object.keys(rootDeps), ...Object.keys(frontDeps), ...Object.keys(botmemDeps), ...Object.keys(vendorDeps)])].sort();

console.log('| 包名 | 根 | 7zi-frontend | botmem | vendor | 备注 |');
console.log('|---|---|---|---|---|---|');

let driftCount = 0;
for (const name of allNames) {
  const rv = rootDeps[name] || '—';
  const fv = frontDeps[name] || '—';
  const bv = botmemDeps[name] || '—';
  const vv = vendorDeps[name] || '—';
  const versions = new Set([rv, fv, bv, vv].filter(v => v !== '—'));
  const isPresentAll = [rv, fv, bv, vv].every(v => v !== '—');
  const isDrift = versions.size > 1 || (!isPresentAll && versions.size >= 1);
  if (isDrift) driftCount++;
  let remark = '';
  if (bv === rv) remark = 'botmem同根';
  if (rv === '—') remark = '仅他处有';
  if (fv === '—') remark = (remark ? remark + '；' : '') + '前端无';
  if (rv !== '—' && fv !== '—' && rv !== fv) remark = (remark ? remark + '；' : '') + '版本漂移';
  console.log(`| \`${name}\` | ${rv} | ${fv} | ${bv} | ${vv} | ${remark} |`);
}
console.log(`\n漂移/缺失项：${driftCount} / 共 ${allNames.length} 项`);
console.log('');

// ---------- 声明缺失：代码中 import 了但 package.json 未声明 ----------
console.log('## 前端入口代码引用但未声明（潜在缺声明）');
function walk(dir, out=[]) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules','.next','.git','dist'].includes(e.name)) walk(full, out); }
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(e.name)) out.push(full);
  }
  return out;
}
const builtins = new Set(['fs','path','os','crypto','http','https','url','util','stream','events','buffer','child_process','process','assert','timers','zlib','net','tls','readline','querystring','string_decoder','worker_threads']);
function pkgNameFrom(spec) {
  if (spec.startsWith('@')) return spec.split('/').slice(0,2).join('/');
  return spec.split('/')[0];
}
const noise = new Set(['react','react-dom','next','next-intl']);
for (const [label, dir, pkgJson] of [['根', WS, root], ['7zi-frontend', path.join(WS,'7zi-frontend'), front]]) {
  const declared = new Set(Object.keys({ ...pkgJson.dependencies, ...pkgJson.devDependencies }));
  const filesSrc = walk(path.join(dir, 'src'));
  const referenced = new Map();
  for (const f of filesSrc) {
    const c = fs.readFileSync(f, 'utf8');
    const re = /(?:import|export).*?from\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(c))) {
      const spec = m[1]||m[2]||m[3]||m[4];
      if (!spec || spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('@\/')) continue;
      const name = pkgNameFrom(spec);
      if (builtins.has(name) || name.startsWith('node:')) continue;
      if (!referenced.has(name)) referenced.set(name, []);
      referenced.get(name).push(path.relative(dir, f));
    }
  }
  const missing = [...referenced.keys()].filter(n => !declared.has(n) && !noise.has(n)).sort();
  console.log(`### ${label} 已用但未声明：${missing.length} 项`);
  for (const n of missing) console.log(`- \`${n}\` ← ${referenced.get(n).slice(0,3).join(', ')}`);
  console.log('');
}
