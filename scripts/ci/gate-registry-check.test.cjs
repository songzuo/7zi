/**
 * gate-registry-check.test.cjs — scripts/ci/gate-registry-check.cjs 的单测
 *
 * 被测文件是 CommonJS（`const fs = require('fs')`），按任务书要求用 require() 引入。
 * 但被测脚本没有任何 export 面，而是在模块加载末尾直接调用 main() 并 process.exit()，
 * 直接 require 会终止测试进程 —— 因此采用「子进程内 require」的方式：
 *   - 子进程用 `node -e <harness>` 启动，harness 内拦截 console.log/console.error/process.exit；
 *   - harness 用 require(targetPath) 真正加载被测的 CommonJS 模块（满足「用 require() 引入」）；
 *   - harness 把捕获到的退出码与 stdout/stderr 打印到协议前缀上，父进程再解析。
 *
 * 隔离策略（硬约束）：
 *   - 被测脚本的 WORKSPACE_ROOT = path.join(__dirname, '..', '..')，**不可参数化**；
 *     故把被测脚本整组复制进 fs.mkdtempSync(os.tmpdir()) 临时目录的 scripts/ci/ 下，
 *     __dirname 随副本落在临时目录内 → 真实 CI-GATE-REGISTRY.json 绝无被写/被读风险。
 *   - 用例结束用 after() 钩子清理临时目录。
 *   - 真实 CI-GATE-REGISTRY.json / .md 只做只读哈希断言。
 */

const { after, describe, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HERE = __dirname; // scripts/ci/
const REPO_ROOT = path.resolve(HERE, '..', '..');
const SCRIPT_SRC = path.join(HERE, 'gate-registry-check.cjs');
const REAL_REGISTRY_JSON = path.join(REPO_ROOT, 'CI-GATE-REGISTRY.json');
const REAL_REGISTRY_MD = path.join(REPO_ROOT, 'CI-GATE-REGISTRY.md');

const tmpDirs = [];

after(() => {
  for (const dir of tmpDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** 子进程 harness：用 require() 加载 CommonJS 被测模块，并捕获 exit code / stdout / stderr */
const HARNESS = `
const target = process.env.R336B_TARGET;
const out = [];
const err = [];
const origLog = console.log;
const origError = console.error;
console.log = (...a) => out.push(a.map((x) => String(x)).join(' '));
console.error = (...a) => err.push(a.map((x) => String(x)).join(' '));
let code = 0;
process.exit = (c) => { const e = new Error('__R336B_EXIT__'); e.__code = c == null ? 0 : c; throw e; };
try {
  require(target);
} catch (e) {
  if (e && e.__code !== undefined) {
    code = e.__code;
  } else {
    code = 1;
    err.push('__R336B_THROW__' + (e && e.stack ? e.stack : String(e)));
  }
}
console.log = origLog;
console.error = origError;
origLog('__R336B_CODE__' + code);
origLog('__R336B_OUT__');
origLog(out.join('\\n'));
origLog('__R336B_ERR__');
origLog(err.join('\\n'));
`;

/**
 * 造沙箱：临时目录/scripts/ci/gate-registry-check.cjs（被测副本）
 *       临时目录/.github/workflows/、临时目录/7zi-frontend/.github/workflows/
 */
function makeSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r336b-gate-registry-check-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'ci', 'gate-registry-check.cjs'));
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.mkdirSync(path.join(dir, '7zi-frontend', '.github', 'workflows'), { recursive: true });
  return dir;
}

function writeWorkflow(dir, relPath, content) {
  const full = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
  return full;
}

function writeRegistry(dir, obj) {
  fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), JSON.stringify(obj, null, 2) + '\n');
}

/** 在沙箱中通过 require() 运行被测 CommonJS 脚本 */
function runCheck(dir, args = []) {
  const res = spawnSync(process.execPath, ['-e', HARNESS, ...args], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, R336B_TARGET: path.join(dir, 'scripts', 'ci', 'gate-registry-check.cjs') },
  });
  const stdout = res.stdout || '';
  const codeMatch = stdout.match(/__R336B_CODE__(\d+)/);
  const outMatch = stdout.match(/__R336B_OUT__\n([\s\S]*?)\n__R336B_ERR__\n([\s\S]*)$/);
  return {
    status: codeMatch ? Number(codeMatch[1]) : res.status,
    stdout: outMatch ? outMatch[1] : stdout,
    stderr: outMatch ? outMatch[2] : (res.stderr || ''),
    rawStatus: res.status,
  };
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

describe('scripts/ci/gate-registry-check.cjs（CommonJS / require 引入）', () => {
  test('正常路径：continue-on-error 已登记 → exit 0，Registered/Unregistered 计数正确', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      [
        'name: demo',
        'jobs:',
        '  build:',
        '    steps:',
        '      - name: Run lint',
        '        continue-on-error: true',
        '',
      ].join('\n')
    );
    writeRegistry(dir, { 'foo.yml': [{ line: 6, job: 'build', step: 'Run lint' }] });

    const res = runCheck(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /=== CI Gate Registry Check ===/);
    assert.match(res.stdout, /Registry loaded from: CI-GATE-REGISTRY\.json/);
    assert.match(res.stdout, /Total continue-on-error occurrences: 1/);
    assert.match(res.stdout, /Registered: 1/);
    assert.match(res.stdout, /Unregistered: 0/);
    assert.match(res.stdout, /All continue-on-error occurrences are properly registered/);
  });

  test('正常路径：注释行里的 continue-on-error 不算真实门禁（应被跳过）', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      [
        'name: demo',
        'jobs:',
        '  build:',
        '    steps:',
        '      # 说明：这里用 continue-on-error: true 只是解释',
        '      - name: Run lint',
        '        continue-on-error: true',
        '',
      ].join('\n')
    );
    writeRegistry(dir, { 'foo.yml': [{ line: 7, job: 'build', step: 'Run lint' }] });

    const res = runCheck(dir);

    assert.equal(res.status, 0, `注释行应被忽略，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /Total continue-on-error occurrences: 1/);
    assert.match(res.stdout, /Unregistered: 0/);
  });

  test('正常路径：7zi-frontend 子仓 workflow 也被扫描（键前缀 7zi-frontend/）', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('7zi-frontend', '.github', 'workflows', 'fe.yml'),
      [
        'name: fe',
        'jobs:',
        '  build:',
        '    steps:',
        '      - name: Security Audit',
        '        continue-on-error: true',
        '',
      ].join('\n')
    );
    writeRegistry(dir, { '7zi-frontend/fe.yml': [{ line: 6, job: 'build', step: 'Security Audit' }] });

    const res = runCheck(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /7zi-frontend\/fe\.yml: 1 continue-on-error occurrences/);
    assert.match(res.stdout, /Registered: 1/);
  });

  test('负向：continue-on-error 未登记 → exit 1 并输出 ERROR 与未登记清单', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      [
        'name: demo',
        'jobs:',
        '  build:',
        '    steps:',
        '      - name: Run lint',
        '        continue-on-error: true',
        '',
      ].join('\n')
    );
    writeRegistry(dir, { 'foo.yml': [{ line: 999, job: 'build', step: 'Run lint' }] });

    const res = runCheck(dir);

    assert.equal(res.status, 1, `期望 exit 1，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /Unregistered: 1/);
    assert.match(
      res.stdout,
      /ERROR: The following continue-on-error occurrences are NOT in CI-GATE-REGISTRY\.json/
    );
    assert.match(res.stdout, /foo\.yml:line 6/);
  });

  test('负向：workflow 完全没有登记条目 → exit 1 并提示该 workflow 无任何登记项', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      ['name: demo', 'jobs:', '  build:', '    steps:', '      - name: Lint', '        continue-on-error: true', ''].join('\n')
    );
    writeRegistry(dir, { 'other.yml': [{ line: 1, job: 'x', step: 'y' }] });

    const res = runCheck(dir);

    assert.equal(res.status, 1);
    assert.match(res.stdout, /No registry entries for this workflow file/);
    assert.match(res.stdout, /Unregistered: 1/);
  });

  test('负向：缺少 CI-GATE-REGISTRY.json → 非 0 退出且报 ENOENT', () => {
    const dir = makeSandbox(); // 不写 registry

    const res = runCheck(dir);

    assert.notEqual(res.status, 0, '缺 registry 时必须非 0 退出');
    assert.match(res.stderr, /ENOENT/);
    assert.match(res.stderr, /CI-GATE-REGISTRY\.json/);
  });

  test('负向：CI-GATE-REGISTRY.json 内容非法 JSON → 非 0 退出且报 SyntaxError', () => {
    const dir = makeSandbox();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), '{ not valid json ');

    const res = runCheck(dir);

    assert.notEqual(res.status, 0, '非法 JSON 必须非 0 退出');
    assert.match(res.stderr, /SyntaxError|JSON/);
  });

  test('隔离证据：真实 CI-GATE-REGISTRY.json / .md 内容全程零改动', () => {
    const beforeJson = sha256(REAL_REGISTRY_JSON);
    const beforeMd = sha256(REAL_REGISTRY_MD);

    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      ['name: demo', 'jobs:', '  build:', '    steps:', '      - name: Lint', '        continue-on-error: true', ''].join('\n')
    );
    writeRegistry(dir, { 'foo.yml': [{ line: 6, job: 'build', step: 'Lint' }] });
    runCheck(dir);

    assert.equal(sha256(REAL_REGISTRY_JSON), beforeJson, '真实 CI-GATE-REGISTRY.json 被改动了');
    assert.equal(sha256(REAL_REGISTRY_MD), beforeMd, '真实 CI-GATE-REGISTRY.md 被改动了');
  });
});
