/* ============================================
 * 构建分析脚本
 * 分析 Docker 构建上下文大小
 * 用法: node scripts/analyze-docker-context.mjs
 * 说明: 本脚本只做只读分析, 不写文件、不访问网络;
 *       任何子命令失败(含本机无 docker) 都降级为 N/A, 进程始终 exit 0。
 * ============================================ */
import { execSync } from 'child_process';
import { existsSync } from 'fs';
import { join } from 'path';

const workspace = process.cwd();

/** 统一的 execSync 包装: 永不抛错, 返回 {ok, stdout, code} */
function run(cmd, { timeout = 60000 } = {}) {
  try {
    const stdout = execSync(cmd, {
      cwd: workspace,
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, stdout: String(stdout), code: 0 };
  } catch (error) {
    return {
      ok: false,
      stdout: error?.stdout ? String(error.stdout) : '',
      code: typeof error?.status === 'number' ? error.status : 1,
    };
  }
}

// 获取构建上下文大小（排除 .dockerignore 中的文件）
function getBuildContextSize() {
  if (!existsSync(join(workspace, 'Dockerfile.optimized'))) {
    return 'N/A (缺少 Dockerfile.optimized)';
  }
  const docker = run('command -v docker', { timeout: 5000 });
  if (!docker.ok || !docker.stdout.trim()) {
    return 'N/A (未安装 docker)';
  }
  const build = run(
    'docker build --progress=plain -f Dockerfile.optimized --target deps . 2>&1 | grep -E "build context|transferring context"',
    { timeout: 120000 }
  );
  const line = build.stdout.trim();
  if (!line) return 'N/A (docker build 无上下文输出或失败)';
  return line;
}

// 获取源代码大小
function getSourceSize() {
  const dirs = ['src', 'app', 'components', 'lib', 'public'];

  for (const dir of dirs) {
    if (!existsSync(join(workspace, dir))) {
      console.log(`${dir}: 0 (目录不存在)`);
      continue;
    }
    const result = run(`du -sh ${dir}`, { timeout: 60000 });
    console.log(`${dir}: ${result.ok ? result.stdout.trim() : '0'}`);
  }
}

// 最大的文件（排除依赖/构建产物/版本库目录）
function getLargestFiles() {
  const cmd =
    'find . -type f ' +
    '-not -path "./node_modules/*" -not -path "./.next/*" -not -path "./.git/*" ' +
    '-not -path "*/node_modules/*" -not -path "*/.next/*" ' +
    '-exec du -h {} + 2>/dev/null | sort -rh | head -20';
  const result = run(cmd, { timeout: 120000 });
  if (!result.ok && !result.stdout.trim()) {
    console.log('N/A');
    return;
  }
  console.log(result.stdout.trim() || 'N/A');
}

function main() {
  console.log('=== Docker Build Context Analysis ===\n');
  console.log('Build Context Size:', getBuildContextSize());
  console.log('\nSource Directory Sizes:');
  getSourceSize();
  console.log('\n=== Largest Files ===');
  getLargestFiles();
}

try {
  main();
} catch (error) {
  // 兜底: 任何意外都只打印可读信息, 不抛栈
  console.log('分析中断, 已降级输出:', error?.message ?? String(error));
}

process.exitCode = 0;
