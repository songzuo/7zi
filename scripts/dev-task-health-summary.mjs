/**
 * dev-task-health-summary.mjs — 只读健康摘要脚本（Dev Task 2 新功能）
 *
 * README / 用法:
 *   node scripts/dev-task-health-summary.mjs          # 可读文本输出
 *   node scripts/dev-task-health-summary.mjs --json   # JSON 输出（便于脚本/CI 消费）
 *
 * 功能: 汇总 git 状态（已修改/未跟踪/暂存文件数）、Node 版本、内存与磁盘概览。
 * 约束: 只读 — 不修改仓库/文件系统；仅用 Node 内置模块（os/fs/child_process/path/url），无外部依赖。
 * 退出码: 正常完成恒为 0（即使非 git 仓库也优雅降级并在输出中标注）。
 */
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const jsonMode = process.argv.includes("--json");

const pct = (used, total) => total ? +((used / total) * 100).toFixed(1) : null;
const fmt = (n) => n == null ? "n/a" : (n / 1024 / 1024 / 1024).toFixed(2) + " GiB";

function gitRun(args, timeout = 10000) {
  return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", timeout }).trim();
}

function gitStatus() {
  const empty = { isGitRepo: false, branch: null, totalChanged: 0, staged: 0, modified: 0, untracked: 0, other: 0 };
  let lines;
  try { lines = gitRun(["status", "--porcelain"]).split("\n").filter(Boolean); }
  catch { return empty; }
  const counts = { staged: 0, modified: 0, untracked: 0, other: 0 };
  for (const line of lines) {
    const xy = line.slice(0, 2);
    if (xy === "??") counts.untracked++;
    else if (xy[0] !== " " && xy[0] !== "?") counts.staged++;
    else if (xy[1] === "M" || xy[1] === "D" || xy[1] === "R") counts.modified++;
    else counts.other++;
  }
  let branch = null;
  try { branch = gitRun(["rev-parse", "--abbrev-ref", "HEAD"]); } catch {}
  return { isGitRepo: true, branch, totalChanged: lines.length, ...counts };
}

function diskInfo(dir) {
  const none = { path: dir, totalBytes: null, freeBytes: null, availableBytes: null, usedBytes: null, usedPercent: null };
  try {
    if (typeof fs.statfsSync !== "function") return none;
    const s = fs.statfsSync(dir);
    const total = s.bsize * s.blocks, free = s.bsize * s.bavail;
    return { path: dir, totalBytes: total, freeBytes: free, availableBytes: free, usedBytes: total - free, usedPercent: pct(total - free, total) };
  } catch { return none; }
}

const git = gitStatus();
const disk = diskInfo(repoRoot);
const totalMem = os.totalmem(), freeMem = os.freemem();
const cpus = os.cpus(), uptime = os.uptime(), loadAvg = os.loadavg(), hostname = os.hostname();

const summary = {
  generatedAt: new Date().toISOString(),
  repoRoot,
  node: { version: process.version, platform: process.platform, arch: process.arch },
  system: { hostname, uptimeSeconds: Math.round(uptime), loadAvg, cpuCount: cpus.length, cpuModel: cpus[0]?.model ?? null },
  memory: { totalBytes: totalMem, freeBytes: freeMem, usedBytes: totalMem - freeMem, usedPercent: pct(totalMem - freeMem, totalMem) },
  disk,
  git,
};

if (jsonMode) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log("=== Dev Task Health Summary ===");
  console.log(`Time:      ${summary.generatedAt}`);
  console.log(`Repo:      ${repoRoot}`);
  console.log(`Node:      ${process.version} (${process.platform}/${process.arch})`);
  console.log(`Host:      ${hostname}  CPUs: ${cpus.length}  Uptime: ${Math.round(uptime/3600)}h`);
  console.log(`LoadAvg:   ${loadAvg.map(v => v.toFixed(2)).join(", ")}`);
  console.log(`Memory:    ${fmt(totalMem-freeMem)} / ${fmt(totalMem)} used (${summary.memory.usedPercent}%)`);
  console.log(`Disk:      ${fmt(disk.usedBytes)} / ${fmt(disk.totalBytes)} used (${disk.usedPercent ?? "n/a"}%)  [${disk.path}]`);
  if (git.isGitRepo) {
    console.log(`Git:       branch=${git.branch ?? "?"} changed=${git.totalChanged} (modified=${git.modified} staged=${git.staged} untracked=${git.untracked} other=${git.other})`);
    console.log(`           ⚠ 未提交改动多为他人在制品，勿 discard/reset。`);
  } else {
    console.log(`Git:       not a git repository`);
  }
}
process.exit(0);
