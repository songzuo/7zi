/**
 * generate-registry.test.cjs — scripts/ci/generate-registry.cjs 的单测
 *
 * 被测文件是 CommonJS（`const fs = require('fs')`），按任务书要求用 require() 引入。
 * 被测脚本无 export 面且在模块末尾直接调用 main()，因此同样采用「子进程内 require」
 * 的 harness 方式（与 gate-registry-check.test.cjs 一致），以捕获退出码与输出。
 *
 * 隔离策略（硬约束）：
 *   - 被测脚本的 OUTPUT_FILE = path.join(WORKSPACE_ROOT, 'CI-GATE-REGISTRY.json')，
 *     WORKSPACE_ROOT = path.join(__dirname, '..', '..')，**不可参数化**；
 *     故把被测脚本整组复制进 fs.mkdtempSync(os.tmpdir()) 临时目录的 scripts/ci/ 下，
 *     写盘目标自然落在临时目录内 → 真实 CI-GATE-REGISTRY.json 绝无被写风险。
 *   - 依赖 js-yaml 通过 NODE_PATH 指向仓内 node_modules 解析（不复制、不改动 node_modules）。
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
const SCRIPT_SRC = path.join(HERE, 'generate-registry.cjs');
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

function makeSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r336b-generate-registry-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'ci', 'generate-registry.cjs'));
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

/** 在沙箱中通过 require() 运行被测 CommonJS 脚本 */
function runGen(dir) {
  const res = spawnSync(process.execPath, ['-e', HARNESS], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      R336B_TARGET: path.join(dir, 'scripts', 'ci', 'generate-registry.cjs'),
      NODE_PATH: path.join(REPO_ROOT, 'node_modules'),
    },
  });
  const stdout = res.stdout || '';
  const codeMatch = stdout.match(/__R336B_CODE__(\d+)/);
  const outMatch = stdout.match(/__R336B_OUT__\n([\s\S]*?)\n__R336B_ERR__\n([\s\S]*)$/);
  return {
    status: codeMatch ? Number(codeMatch[1]) : res.status,
    stdout: outMatch ? outMatch[1] : stdout,
    stderr: outMatch ? outMatch[2] : (res.stderr || ''),
  };
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

describe('scripts/ci/generate-registry.cjs（CommonJS / require 引入）', () => {
  test('正常路径：解析 workflow 中的 continue-on-error → 临时目录生成 JSON 且 exit 0', () => {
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
        '        run: npm run lint',
        '',
      ].join('\n')
    );

    const res = runGen(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /Total: 1 continue-on-error occurrences/);
    assert.match(res.stdout, /JSON is valid!/);

    const outFile = path.join(dir, 'CI-GATE-REGISTRY.json');
    assert.ok(fs.existsSync(outFile), '临时目录应生成 CI-GATE-REGISTRY.json');

    const registry = JSON.parse(fs.readFileSync(outFile, 'utf8'));
    assert.ok(Array.isArray(registry['foo.yml']));
    assert.equal(registry['foo.yml'].length, 1);
    const entry = registry['foo.yml'][0];
    assert.equal(entry.workflow, 'foo.yml');
    assert.equal(entry.job, 'build');
    assert.equal(entry.step, 'Run lint');
    assert.equal(entry.command, 'npm run lint');
    assert.equal(entry.category, 'code-quality');
    // 行号从实际文件内容派生（不写死数字）
    const wfText = fs.readFileSync(path.join(dir, '.github', 'workflows', 'foo.yml'), 'utf8');
    const expectedLine = wfText.split('\n').findIndex((l) => l.includes('continue-on-error: true')) + 1;
    assert.equal(entry.line, expectedLine);
  });

  test('正常路径：注释行中的 continue-on-error 不计入台账（条目数不虚高）', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      [
        'name: demo',
        'jobs:',
        '  build:',
        '    steps:',
        '      # 说明：这里 continue-on-error: true 只是注释',
        '      - name: Run lint',
        '        continue-on-error: true',
        '',
      ].join('\n')
    );

    const res = runGen(dir);
    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /Total: 1 continue-on-error occurrences/);

    const registry = JSON.parse(fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), 'utf8'));
    assert.equal(registry['foo.yml'].length, 1);
  });

  test('正常路径：7zi-frontend 子仓 workflow 的键带 7zi-frontend/ 前缀', () => {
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
        '        run: pnpm audit',
        '',
      ].join('\n')
    );

    const res = runGen(dir);
    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);

    const registry = JSON.parse(fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), 'utf8'));
    assert.ok('7zi-frontend/fe.yml' in registry, '应使用 7zi-frontend/ 前缀作为键');
    assert.equal(registry['7zi-frontend/fe.yml'].length, 1);
    assert.equal(registry['7zi-frontend/fe.yml'][0].workflow, '7zi-frontend/fe.yml');
  });

  test('正常路径：没有任何 continue-on-error 时生成空对象 {} 且 exit 0', () => {
    const dir = makeSandbox();
    writeWorkflow(
      dir,
      path.join('.github', 'workflows', 'foo.yml'),
      ['name: demo', 'jobs:', '  build:', '    steps:', '      - name: Run lint', '        run: npm run lint', ''].join('\n')
    );

    const res = runGen(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /Total: 0 continue-on-error occurrences/);
    const registry = JSON.parse(fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), 'utf8'));
    assert.deepEqual(registry, {});
  });

  test('负向：workflow 路径是目录（无法读取）→ 非 0 退出并报 EISDIR', () => {
    const dir = makeSandbox();
    fs.mkdirSync(path.join(dir, '.github', 'workflows', 'bad.yml'), { recursive: true });

    const res = runGen(dir);

    assert.notEqual(res.status, 0, '读取失败必须非 0 退出');
    assert.match(res.stderr, /EISDIR/);
  });

  test('负向：输出目标 CI-GATE-REGISTRY.json 是目录 → 写盘失败非 0 退出', () => {
    const dir = makeSandbox();
    fs.mkdirSync(path.join(dir, 'CI-GATE-REGISTRY.json'), { recursive: true });

    const res = runGen(dir);

    assert.notEqual(res.status, 0, '写盘失败必须非 0 退出');
    assert.match(res.stderr, /EISDIR/);
    assert.match(res.stderr, /CI-GATE-REGISTRY\.json/);
  });

  test('正常路径（回归）：以真实 workflows 生成的台账与仓内真实 JSON 逐字节一致', () => {
    const dir = makeSandbox();
    // 只读地挂载真实 workflow 目录（软链接，不复制、不改写）
    fs.rmSync(path.join(dir, '.github'), { recursive: true, force: true });
    fs.symlinkSync(path.join(REPO_ROOT, '.github'), path.join(dir, '.github'));
    fs.rmSync(path.join(dir, '7zi-frontend'), { recursive: true, force: true });
    fs.symlinkSync(path.join(REPO_ROOT, '7zi-frontend'), path.join(dir, '7zi-frontend'));

    const res = runGen(dir);
    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);

    const generated = fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), 'utf8');
    const real = fs.readFileSync(REAL_REGISTRY_JSON, 'utf8');
    assert.equal(generated, real, '生成器输出与仓内真实 CI-GATE-REGISTRY.json 漂移了');

    // 条目数不写死：从生成结果里解析
    const registry = JSON.parse(generated);
    const total = Object.values(registry).reduce((n, arr) => n + arr.length, 0);
    assert.ok(total > 0, '真实台账不应为空');
    assert.match(res.stdout, new RegExp(`Total: ${total} continue-on-error occurrences`));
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
    runGen(dir);

    assert.equal(sha256(REAL_REGISTRY_JSON), beforeJson, '真实 CI-GATE-REGISTRY.json 被改动了');
    assert.equal(sha256(REAL_REGISTRY_MD), beforeMd, '真实 CI-GATE-REGISTRY.md 被改动了');
  });
});
