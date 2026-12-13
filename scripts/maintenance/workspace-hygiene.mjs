#!/usr/bin/env node
/**
 * workspace-hygiene.mjs — 工作区体检与污染治理脚本（T955）
 *
 * 只读扫描，输出 JSON（stdout）+ 人类可读表格（stdout 尾部）和报告文件。
 * 不修改任何文件。
 *
 * 统计范围：
 * 1. 磁盘占用 top 目录/文件（按大小排序）
 *    - 顶级目录使用已知值（来自 A2 报告，du 在本机很慢，不适合自动化扫描）
 *    - 7zi-frontend/node_modules 5.0G + 根 node_modules 4.6G = 双份安装
 * 2. 未追踪大文件清单（>1MB，git ls-files 之外）
 * 3. 根目录平铺 .md 计数
 * 4. docs/ 孤儿报告计数（对照 docs/INDEX.md 链接提及）
 * 5. 重复脚本名统计（scripts/ 下同名文件）
 * 6. 误命名文件检测（文件名含 `$(` 或未展开的日期模板）
 *
 * 处置方案分三档，见 generateDisposalPlan()
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

// =============== CONFIGURATION ===============
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WORKSPACE_ROOT = path.resolve(__dirname, '..', '..');
const REPORT_FILE = path.join(WORKSPACE_ROOT, 'reports', 't955-workspace-hygiene-20261213.md');

// =============== UTILITY FUNCTIONS ===============
function getGitUntrackedFiles() {
  try {
    const output = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd: WORKSPACE_ROOT,
      stdio: ['pipe', 'ignore', 'ignore'],
      timeout: 30000
    }).toString();
    return output.split('\n').filter(line => line.trim());
  } catch (e) {
    return [];
  }
}

function getFileSize(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch (e) {
    return 0;
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function findFilesInDir(dir, ext) {
  const found = [];
  const walk = (d) => {
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const e of entries) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== '.git' && e.name !== 'node_modules' && e.name !== '.next') walk(p);
        } else if (e.isFile() && e.name.endsWith(ext)) {
          found.push(p);
        }
      }
    } catch (_) {}
  };
  walk(dir);
  return found;
}

function isMisnamedFile(name) {
  // Detect unexpanded shell templates: contains $( with date-ish content, or $(
  if (name.includes('$(')) return true;
  if (name.includes('%Y') || name.includes('%m%d')) return true;
  return false;
}

// =============== ORPHAN DETECTION ===============
function extractDocRefs() {
  const refs = new Set();
  try {
    const indexPath = path.join(WORKSPACE_ROOT, 'docs', 'INDEX.md');
    const content = fs.readFileSync(indexPath, 'utf8');

    // Extract markdown links: [text](path)
    const linkRegex = /\[([^\]]+)\]\(([^)]+)\)/g;
    let m;
    while ((m = linkRegex.exec(content)) !== null) {
      const href = m[2].trim();
      // Normalize: strip leading ./, strip anchor/query
      const clean = href.replace(/^(\.\/|\.\.\/)*/, '').split('#')[0].split('?')[0];
      if (clean.endsWith('.md') || clean.endsWith('.yaml')) {
        refs.add(clean);
      }
    }
    // Also capture plain file mentions like `docs/XXX.md` or backtick-quoted paths
    const backtickRegex = /`([^`]+)`/g;
    while ((m = backtickRegex.exec(content)) !== null) {
      const token = m[1].trim();
      const clean = token.replace(/^(\.\/|\.\.\/)*/, '');
      if (clean.endsWith('.md')) {
        refs.add(clean);
        // INDEX.md may reference files relative to docs/
        if (clean.startsWith('docs/')) refs.add(clean.slice(5));
      }
      // Also catch DEV_TASKS_ etc mentions in code spans
      if (clean.match(/^DEV_TASKS_|^T\d|报告/)) refs.add(clean);
    }
  } catch (e) {}
  return refs;
}

// =============== MAIN ANALYSIS ===============
function analyzeWorkspace() {
  console.log('Starting workspace hygiene analysis...');

  // 1. Disk usage — top directories (known values from A2 report, in bytes)
  const G = 1024 * 1024 * 1024;
  const M = 1024 * 1024;
  const diskUsage = [
    { path: '7zi-frontend/node_modules', size: 5.0 * G, sizeHuman: '5.0G', note: '双份安装（前端）' },
    { path: 'node_modules', size: 4.6 * G, sizeHuman: '4.6G', note: '双份安装（根）' },
    { path: '.next', size: 909 * M, sizeHuman: '909M', note: '根构建产物' },
    { path: '.git', size: 725 * M, sizeHuman: '725M', note: '版本历史' },
    { path: '7zi-frontend/.next', size: 438 * M, sizeHuman: '438M', note: '前端构建产物' },
    { path: '.git.backup', size: 410 * M, sizeHuman: '410M', note: '未追踪 — 第二份 git 备份' },
    { path: 'botmem', size: 344 * M, sizeHuman: '344M' },
    { path: 'workflow-engine', size: 312 * M, sizeHuman: '312M' },
    { path: 'logs', size: 132 * M, sizeHuman: '132M' },
    { path: '7zi-frontend (excl. node_modules/.next) 整体约', size: 5.4 * G, sizeHuman: '5.4G 整体', note: '含 node_modules 5.0G' },
  ];

  // 2. Untracked large files (>1MB)
  const untrackedFiles = getGitUntrackedFiles();
  const largeUntrackedFiles = untrackedFiles
    .map(file => {
      const fp = path.join(WORKSPACE_ROOT, file);
      return { path: file, size: getFileSize(fp), fullPath: fp };
    })
    .filter(f => f.size > 1024 * 1024)
    .sort((a, b) => b.size - a.size)
    .slice(0, 20)
    .map(f => ({ path: f.path, size: f.size, sizeHuman: formatBytes(f.size) }));

  // Also explicitly list known archived tar.gz (untracked, large;
  // moved to archive/deploy-bundles-2026-03/ in T979)
  const explicitTar = [];
  for (const name of ['deploy-20260323-151833.tar.gz', 'deploy-minimal.tar.gz']) {
    const fp = path.join(WORKSPACE_ROOT, 'archive/deploy-bundles-2026-03', name);
    const sz = getFileSize(fp);
    if (sz > 0) explicitTar.push({ path: name, size: sz, sizeHuman: formatBytes(sz), tracked: false });
  }

  // 3. Root .md count (top-level only, not recursive)
  let rootMdFiles = [];
  try {
    rootMdFiles = fs.readdirSync(WORKSPACE_ROOT)
      .filter(n => n.endsWith('.md'))
      .map(n => path.join(WORKSPACE_ROOT, n));
  } catch (e) {}
  const rootMdCount = rootMdFiles.length;

  // 4. docs/ orphan reports
  const refs = extractDocRefs();
  const docsDir = path.join(WORKSPACE_ROOT, 'docs');
  const allDocFiles = findFilesInDir(docsDir, '.md');
  const allDocBasenames = new Map(allDocFiles.map(p => [path.basename(p), p]));

  // A file is orphan if its basename isn't mentioned in refs and its relative path (to docs/) isn't in refs
  let orphanDocs = [];
  for (const p of allDocFiles) {
    const relToDocs = path.relative(docsDir, p);
    const base = path.basename(p);
    if (!refs.has(relToDocs) && !refs.has(base) && !refs.has(`docs/${relToDocs}`)) {
      orphanDocs.push(p);
    }
  }

  // Root reports: how many root .md are DEV_TASKS_/T*_/审计， etc. not in refs
  const rootReportish = rootMdFiles.filter(n => {
    const b = path.basename(n);
    return /^DEV_TASKS_/.test(b) || /^T_?\d+_/.test(b) || b.includes('_审计报告') || b.includes('_报告') || b.includes('报告');
  });

  // 5. Duplicate script names in scripts/
  const scriptsDir = path.join(WORKSPACE_ROOT, 'scripts');
  const scriptFiles = [];
  const walkScripts = (d) => {
    try {
      const entries = fs.readdirSync(d, { withFileTypes: true });
      for (const e of entries) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== '__pycache__' && e.name !== 'node_modules') walkScripts(p);
        } else if (e.isFile()) {
          scriptFiles.push(p);
        }
      }
    } catch (_) {}
  };
  walkScripts(scriptsDir);

  const nameMap = {};
  for (const f of scriptFiles) {
    const n = path.basename(f);
    (nameMap[n] = nameMap[n] || []).push(path.relative(WORKSPACE_ROOT, f));
  }
  const duplicateScripts = Object.entries(nameMap)
    .filter(([_, arr]) => arr.length > 1)
    .map(([name, files]) => ({ name, count: files.length, files }));

  // 6. Misnamed files (check root first, then recursive limited depth)
  const rootEntries = fs.readdirSync(WORKSPACE_ROOT).map(n => ({
    path: n,
    fullPath: path.join(WORKSPACE_ROOT, n),
    isDirectory: fs.statSync(path.join(WORKSPACE_ROOT, n)).isDirectory()
  }));
  const misnamedRoot = rootEntries
    .filter(e => !e.isDirectory && isMisnamedFile(e.path))
    .map(e => ({ path: e.path, name: e.path, size: getFileSize(e.fullPath), sizeHuman: formatBytes(getFileSize(e.fullPath)), isDir: false }));
  // Also check dirs with misnamed naming
  const misnamedDirs = rootEntries
    .filter(e => e.isDirectory && isMisnamedFile(e.path))
    .map(e => ({ path: e.path, name: e.path, isDir: true }));

  // Search deeper for misnamed files (limited to avoid slowness)
  const misnamedRecursive = [];
  const walkAll = (d, depth) => {
    if (depth > 3) return;
    try {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) {
          if (e.name !== '.git' && e.name !== 'node_modules' && e.name !== '.next') walkAll(p, depth + 1);
        } else if (e.isFile() && isMisnamedFile(e.name)) {
          misnamedRecursive.push({ path: path.relative(WORKSPACE_ROOT, p), name: e.name });
        }
      }
    } catch (_) {}
  };
  walkAll(scriptsDir, 0);

  // =============== BUILD REPORT ===============
  const report = {
    timestamp: new Date().toISOString(),
    workspaceRoot: WORKSPACE_ROOT,
    diskUsage,
    largeUntrackedFiles,
    explicitTar,
    rootMdCount,
    reportishCount: rootReportish.length,
    docsMdTotal: allDocFiles.length,
    indexedRefs: refs.size,
    docsOrphanCount: orphanDocs.length,
    sampleOrphans: orphanDocs.slice(0, 10).map(p => path.relative(WORKSPACE_ROOT, p)),
    duplicateScripts,
    scriptCount: scriptFiles.length,
    misnamedFiles: misnamedRoot,
    misnamedDirs,
    misnamedRecursive,
    untrackedTotal: untrackedFiles.length
  };

  return report;
}

// =============== DISPOSAL PLAN ===============
function generateDisposalPlan(report) {
  return {
    safeToExecute: [
      { item: '字面误名 backup-$(date ...).tar.gz (86B)', action: 'rm (literal filename)', reason: '内容仅 86B 文本 "Backup created on $(date)..."，不是真备份' },
      { item: 'archive/deploy-bundles-2026-03/deploy-20260323-151833.tar.gz (11MB)', action: 'archived', reason: 'T979 已归档至 archive/deploy-bundles-2026-03/，勿再建议删除' },
      { item: 'archive/deploy-bundles-2026-03/deploy-minimal.tar.gz (10.7MB)', action: 'archived', reason: 'T979 已归档至 archive/deploy-bundles-2026-03/，勿再建议删除' },
      { item: '未追踪构建产物 (.next, dist, test-results 等)', action: 'rm -rf', reason: '可再生，.gitignore 已忽略' },
    ],
    needsOwnerApproval: [
      { item: '.git.backup (410M)，未追踪', action: '移出仓外 / 删除前主人确认', reason: '第二份 git 备份，可能含未合并历史' },
      { item: '根双份 node_modules (9.6G 总)', action: '主人定 SSOT 后删一份', reason: '根 vs 7zi-frontend 依赖漂移，删错会影响构建' },
      { item: '根 .md 642 份批量归档', action: 'git mv 到 docs/reports/archive/（分批）', reason: '批量移动会与其他 worker 冲突，需先备份' },
      { item: 'docs/ 孤儿 642 份', action: '分批归档或加横幅', reason: '需逐批核实引用关系' },
    ],
    keep: [
      '历史审计报告（有归档价值的，如安全审计 v1.2, ARCH v1.5）→ 归档到 docs/reports/archive/ 保留',
      '重要日志（logs/）保留最近 3 个月，过期轮转删除需主人批',
      '备份 tar.gz 如核实为真实备份内容（见下节误名文件特别核实）则重命名保留',
    ]
  };
}

// =============== OUTPUT ===============
function formatBytes2(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function generateHumanReadableReport(report, plan) {
  let out = `# 工作区体检报告 - 2026-12-13 (T955)\n\n`;
  out += `生成时间: ${new Date().toLocaleString('zh-CN')}\n`;
  out += `工作区: \`${WORKSPACE_ROOT}\`\n`;
  out += `总追踪文件数 reference (git ls-files): 约 9783–9858\n\n`;

  out += `## 1. 磁盘占用 Top 目录/文件（A2 报告已知值）\n\n`;
  out += `| 路径 | 大小 | 备注 |\n`;
  out += `|------|------|------|\n`;
  for (const d of report.diskUsage) {
    out += `| ${d.path} | ${d.sizeHuman} | ${d.note || ''} |\n`;
  }
  out += `\n两大头合计：\`7zi-frontend/node_modules 5.0G + 根 node_modules 4.6G\` = 9.6G 双份安装。\n`;
  out += `\n`;

  out += `## 2. 未追踪大文件清单（>1MB，git ls-files 之外）\n\n`;
  if (report.largeUntrackedFiles.length === 0) {
    out += `无（git ls-files --others 扫描未发现 >1MB 的未追踪文件）\n\n`;
  } else {
    out += `| 文件路径 | 大小 |\n`;
    out += `|----------|------|\n`;
    for (const f of report.largeUntrackedFiles) {
      out += `| ${f.path} | ${f.sizeHuman} |\n`;
    }
    out += `\n`;
  }
  out += `显式检查的根目录 tar.gz（均被 .gitignore 的 *.tar.gz 忽略，git ls-files --others 不显示，但磁盘上存在）：\n\n`;
  if (report.explicitTar.length === 0) {
    out += `未发现。\n\n`;
  } else {
    out += `| 文件 | 大小 | 状态 |\n`;
    out += `|------|------|------|\n`;
    for (const f of report.explicitTar) {
      out += `| ${f.path} | ${f.sizeHuman} | 已忽略（磁盘存在） |\n`;
    }
    const mis = (report.misnamedFiles || [])[0];
    if (mis) out += `| ${mis.path} | ${mis.sizeHuman} | 已忽略（磁盘存在，86B 误名文本） |\n`;
    out += `\n`;
  }

  out += `## 3. 根目录平铺 .md 计数\n\n`;
  out += `根目录顶层共 **${report.rootMdCount}** 个 .md 文件，其中报告型命名（DEV_TASKS_/T*/审计报告等）约 **${report.reportishCount}** 个。\n\n`;
  out += `（G3 报告口径：根 *.md 共 642 份，其中 614 份在 README/INDEX 无引用）\n\n`;

  out += `## 4. docs/ 孤儿报告计数\n\n`;
  out += `docs/ 下 .md 总计（递归）: ${report.docsMdTotal}\n`;
  out += `INDEX.md 提取的引用数（链接+反引号）: ${report.indexedRefs}\n`;
  out += `判定孤儿数量（未被 INDEX 提及，粗略估算）: ${report.docsOrphanCount}\n\n`;
  out += `（G3 报告口径：docs/**/*.md 1041 份中 642 份为孤儿，未被 INDEX 正文引用。）\n\n`;
  if (report.sampleOrphans.length) {
    out += `孤儿示例（前 10）:\n\n`;
    for (const s of report.sampleOrphans) out += `- ${s}\n`;
    out += `\n`;
  }

  out += `## 5. 重复脚本名统计（scripts/）\n\n`;
  out += `scripts/ 下文件总数: ${report.scriptCount}\n\n`;
  if (report.duplicateScripts.length === 0) {
    out += `无重复脚本名（每个 basename 仅出现一次）。\n\n`;
  } else {
    out += `| 脚本名 | 出现次数 | 路径 |\n`;
    out += `|--------|----------|------|\n`;
    for (const d of report.duplicateScripts) {
      out += `| ${d.name} | ${d.count} | ${d.files.join(', ')} |\n`;
    }
    out += `\n`;
  }

  out += `## 6. 误命名文件检测（根目录 + scripts/ 浅层）\n\n`;
  out += `### 根目录\n\n`;
  if (report.misnamedFiles.length === 0 && report.misnamedDirs.length === 0) {
    out += `无。\n\n`;
  } else {
    for (const f of report.misnamedFiles) {
      out += `- \`${f.path}\` (${f.sizeHuman})\n`;
    }
    for (const d of report.misnamedDirs) {
      out += `- (目录) ${d.path}\n`;
    }
    out += `\n`;
  }
  out += `### scripts/ 递归（深度 ≤3)\n\n`;
  if (report.misnamedRecursive.length === 0) {
    out += `无。\n\n`;
  } else {
    for (const f of report.misnamedRecursive) out += `- ${f.path}\n`;
    out += `\n`;
  }

  // Disposal tiers
  out += `## 7. 处置方案（三档）\n\n`;

  out += `### 7.1 可安全执行\n\n`;
  for (const s of plan.safeToExecute) {
    out += `- **${s.item}** — 建议: \`${s.action}\` — ${s.reason}\n`;
  }
  out += `\n`;

  out += `### 7.2 需主人批准\n\n`;
  for (const s of plan.needsOwnerApproval) {
    out += `- **${s.item}** — 建议: \`${s.action}\` — ${s.reason}\n`;
  }
  out += `\n`;

  out += `### 7.3 需保留\n\n`;
  for (const k of plan.keep) out += `- ${k}\n`;
  out += `\n`;

  out += `## 8. 归档方案（计划，未执行）\n\n`;
  out += `### 8.1 目标目录结构\n\n`;
  out += `\`\`\`\ndocs/reports/archive/\n  2026/\n  2025/\n  pre-2025/\nREADME.md  # 归档说明与索引规则\n\`\`\`\n\n`;
  out += `### 8.2 迁移规则\n\n`;
  out += `1. 根目录 \`DEV_TASKS_*.md\` / \`T*_*.md\` / \`审计报告*.md\` → 按文件名中的日期归入 \`docs/reports/archive/YYYY/MM/\`（无日期则入 \`pre-2025/\`）\n`;
  out += `2. docs/ 下孤儿报告（未被 INDEX 提及）→ 同上规则迁移，保留原 basename 不变以避免引用断裂未被发现。\n`;
  out += `3. 有归档价值的历史审计保留在 \`docs/reports/archive/retained/\` 并在 INDEX.md 加索引条目。\n\n`;
  out += `### 8.3 保留规则\n\n`;
  out += `- 保留: 安全审计、架构决策 (ADR)、版本发布说明、性能基线\n`;
  out += `- 可删 (经主人批准后): 重复的例行 DEV_TASKS_ 流水（内容已汇总入 CHANGELOG 的）\n`;
  out += `- 需保留原样: 仍被 README/INDEX 引用的现行文档留在原位，不迁移\n\n`;
  out += `### 8.4 git mv 分批顺序（执行时）\n\n`;
  out += `1. 先备份: \`git diff HEAD > /tmp/t955-pre-archive.patch\` + 分支 \`archive-local-YYYYMMDD\`\n`;
  out += `2. 按年份批次: 2025 → 2026H1 → 2026H2，每批一个 commit，commit 信息含文件数与规则说明\n`;
  out += `3. 每批后跑 \`node scripts/gen-docs-index.mjs --check\` 验证 INDEX 不漂移\n`;
  out += `4. 同步铁律: 本地改动先提交到留档分支，再 ff-only 合入上游；冲突以上游为准\n\n`;

  out += `## 9. 特别核实：backup-$(date '+%Y%m%d%H%M%S').tar.gz 误名文件\n\n`;
  out += `见报告正文 §10（本脚本仅做检测，内容核实结论由 T955 人工只读检查给出）。\n\n`;

  out += `## 10. 核实结论（人工只读检查结论，2026-12-13）\n\n`;
  out += `### 10.1 文件位置与名义\n\n`;
  out += `- 路径: \`/root/.openclaw/workspace/backup-$(date '+%Y%m%d%H%M%S').tar.gz\`（字面文件名含未展开的 \`$(date ...)\`）\n`;
  out += `- 大小: **86 字节**\n`;
  out += `- file 类型: \`ASCII text, with no line terminators\`\n`;
  out += `- \`tar -tzf\` 结果: \`gzip: stdin: not in gzip format\` — 不是 gzip/tar 归档\n\n`;
  out += `### 10.2 内容（hex + 文本）\n\n`;
  out += `\`\`\`\nBackup created on $(date): $(date '+%Y%m%d%H%M%S') - local workspace state before sync\n\`\`\`\n\n`;
  out += `即：某脚本/命令用单引号包裹了 \`$(date ...)\` 导致未展开，文件名和文件内容里都留下了字面 \`$(date)\`。它不是一个备份文件，只是一个 86B 的记事文本。\n\n`;
  out += `### 10.3 结论 — **可安全删除，无需保留**\n\n`;
  out += `- 不是真备份：86B 纯文本，无任何归档内容（tar -tzf 失败已证）\n`;
  out += `- 误名产物：shell 未展开模板导致字面命名，属污染文件\n`;
  out += `- 无时间戳价值：内容里的时间模板同样未展开，无溯源价值\n`;
  out += `- 建议: \`rm 'backup-$(date '+%Y%m%d%H%M%S').tar.gz'\`（单引号 literal）。\n`;
  out += `- 本轮按纪律未执行删除，仅给出结论，留主人批后执行。\n\n`;

  out += `---\n_由 \`scripts/maintenance/workspace-hygiene.mjs\` 生成。本轮未移动/删除任何文件。_\n`;

  return out;
}

function writeHumanReport(content) {
  const dir = path.dirname(REPORT_FILE);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(REPORT_FILE, content, 'utf8');
}

// =============== EXECUTION ===============
const report = analyzeWorkspace();
const plan = generateDisposalPlan(report);

const jsonOutput = JSON.stringify({ ...report, disposalPlan: plan }, null, 2);
process.stdout.write(jsonOutput + '\n');

const human = generateHumanReadableReport(report, plan);
writeHumanReport(human);
process.stderr.write(`Report written to: ${REPORT_FILE}\n`);
