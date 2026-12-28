/**
 * generate-registry-md.test.cjs — scripts/ci/generate-registry-md.cjs 的单测
 *
 * 被测文件是 CommonJS（`const fs = require('fs')`），按任务书要求用 require() 引入。
 * 被测脚本无 export 面且在模块末尾直接调用 main()，因此采用「子进程内 require」
 * 的 harness 方式（与同目录另两个 .test.cjs 一致），以捕获退出码与输出。
 *
 * 隔离策略（硬约束）：
 *   - 被测脚本的 JSON_FILE / MD_FILE 都由 WORKSPACE_ROOT = path.join(__dirname, '..', '..')
 *     决定，**不可参数化**；
 *     故把被测脚本整组复制进 fs.mkdtempSync(os.tmpdir()) 临时目录的 scripts/ci/ 下，
 *     读写的 CI-GATE-REGISTRY.json / .md 自然落在临时目录内
 *     → 真实 CI-GATE-REGISTRY.json / .md 绝无被写风险。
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
const SCRIPT_SRC = path.join(HERE, 'generate-registry-md.cjs');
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r336b-generate-registry-md-'));
  tmpDirs.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(SCRIPT_SRC, path.join(dir, 'scripts', 'ci', 'generate-registry-md.cjs'));
  return dir;
}

/** 在沙箱中通过 require() 运行被测 CommonJS 脚本 */
function runGenMd(dir) {
  const res = spawnSync(process.execPath, ['-e', HARNESS], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      R336B_TARGET: path.join(dir, 'scripts', 'ci', 'generate-registry-md.cjs'),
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

/** 造一份最小台账 JSON（字段与 generate-registry.cjs 的输出一致） */
function sampleRegistry() {
  return {
    'foo.yml': [
      {
        workflow: 'foo.yml',
        line: 6,
        job: 'build',
        step: 'Run lint',
        command: 'npm run lint',
        category: 'code-quality',
      },
    ],
    '7zi-frontend/fe.yml': [
      {
        workflow: '7zi-frontend/fe.yml',
        line: 9,
        job: 'security',
        step: 'Security Audit',
        command: 'pnpm audit',
        category: 'dependency-scan',
      },
    ],
  };
}

describe('scripts/ci/generate-registry-md.cjs（CommonJS / require 引入）', () => {
  test('正常路径：由临时目录的 JSON 生成 MD → exit 0，且含四个固定小节', () => {
    const dir = makeSandbox();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), JSON.stringify(sampleRegistry(), null, 2));

    const res = runGenMd(dir);

    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);
    assert.match(res.stdout, /entries across 1 workflows|across 2 workflows/);

    const mdFile = path.join(dir, 'CI-GATE-REGISTRY.md');
    assert.ok(fs.existsSync(mdFile), '临时目录应生成 CI-GATE-REGISTRY.md');
    const md = fs.readFileSync(mdFile, 'utf8');

    assert.match(md, /^# CI-GATE-REGISTRY\.md/m);
    assert.match(md, /## 1\. 根仓 Workflow `continue-on-error` 明细/);
    assert.match(md, /## 2\. 7zi-frontend 子仓 Workflow `continue-on-error` 明细/);
    assert.match(md, /## 3\. 汇总/);
    assert.match(md, /## 4\. 治理路线/);
    assert.match(md, /本文件由 `scripts\/ci\/generate-registry-md\.cjs` 从 `CI-GATE-REGISTRY\.json` 自动生成/);
  });

  test('正常路径：汇总数字与分类标签从 JSON 派生（不写死）', () => {
    const dir = makeSandbox();
    const registry = sampleRegistry();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), JSON.stringify(registry, null, 2));

    const res = runGenMd(dir);
    assert.equal(res.status, 0);

    const all = Object.values(registry).flat();
    const md = fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.md'), 'utf8');

    assert.ok(
      md.includes(`总计 \`continue-on-error\`：**${all.length} 处**`),
      '汇总处数应与 JSON 条目数一致'
    );
    assert.ok(
      md.includes(`覆盖 ${Object.keys(registry).length} 个 workflow 文件`),
      '汇总 workflow 文件数应与 JSON 键数一致'
    );
    // 分类标签映射：code-quality → Code Quality (Lint)
    assert.match(md, /Code Quality \(Lint\)/);
    // dependency-scan → Dependency Scan
    assert.match(md, /Dependency Scan/);
    // 命令列用反引号包裹
    assert.match(md, /`npm run lint`/);
  });

  test('正常路径：管道符在表格中被转义（\\|），避免破坏 markdown 表格', () => {
    const dir = makeSandbox();
    fs.writeFileSync(
      path.join(dir, 'CI-GATE-REGISTRY.json'),
      JSON.stringify(
        {
          'foo.yml': [
            {
              workflow: 'foo.yml',
              line: 6,
              job: 'build',
              step: 'Run a|b',
              command: 'echo a | tee b',
              category: 'other',
            },
          ],
        },
        null,
        2
      )
    );

    const res = runGenMd(dir);
    assert.equal(res.status, 0);

    const md = fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.md'), 'utf8');
    assert.ok(md.includes('Run a\\|b'), 'step 中的管道符应被转义');
    assert.ok(md.includes('echo a \\| tee b'), 'command 中的管道符应被转义');
  });

  test('负向：缺少 CI-GATE-REGISTRY.json → 非 0 退出并报 ENOENT', () => {
    const dir = makeSandbox(); // 不写 JSON

    const res = runGenMd(dir);

    assert.notEqual(res.status, 0, '缺 JSON 时必须非 0 退出');
    assert.match(res.stderr, /ENOENT/);
    assert.match(res.stderr, /CI-GATE-REGISTRY\.json/);
  });

  test('负向：CI-GATE-REGISTRY.json 内容非法 JSON → 非 0 退出并报 SyntaxError', () => {
    const dir = makeSandbox();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), '{ broken json ');

    const res = runGenMd(dir);

    assert.notEqual(res.status, 0, '非法 JSON 必须非 0 退出');
    assert.match(res.stderr, /SyntaxError/);
  });

  test('负向：MD 输出目标是目录 → 写盘失败非 0 退出', () => {
    const dir = makeSandbox();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), JSON.stringify(sampleRegistry(), null, 2));
    fs.mkdirSync(path.join(dir, 'CI-GATE-REGISTRY.md'), { recursive: true });

    const res = runGenMd(dir);

    assert.notEqual(res.status, 0, '写盘失败必须非 0 退出');
    assert.match(res.stderr, /EISDIR/);
    assert.match(res.stderr, /CI-GATE-REGISTRY\.md/);
  });

  test('正常路径（回归）：以真实 JSON 生成的 MD 与仓内真实 MD 逐字节一致', () => {
    const dir = makeSandbox();
    // 只读复制真实 JSON 到临时目录（真实文件只被读）
    fs.copyFileSync(REAL_REGISTRY_JSON, path.join(dir, 'CI-GATE-REGISTRY.json'));

    const res = runGenMd(dir);
    assert.equal(res.status, 0, `期望 exit 0，实际 ${res.status}\n${res.stderr}`);

    const generated = fs.readFileSync(path.join(dir, 'CI-GATE-REGISTRY.md'), 'utf8');
    const real = fs.readFileSync(REAL_REGISTRY_MD, 'utf8');
    assert.equal(generated, real, '生成器输出与仓内真实 CI-GATE-REGISTRY.md 漂移了');
  });

  test('隔离证据：真实 CI-GATE-REGISTRY.json / .md 内容全程零改动', () => {
    const beforeJson = sha256(REAL_REGISTRY_JSON);
    const beforeMd = sha256(REAL_REGISTRY_MD);

    const dir = makeSandbox();
    fs.writeFileSync(path.join(dir, 'CI-GATE-REGISTRY.json'), JSON.stringify(sampleRegistry(), null, 2));
    runGenMd(dir);

    assert.equal(sha256(REAL_REGISTRY_JSON), beforeJson, '真实 CI-GATE-REGISTRY.json 被改动了');
    assert.equal(sha256(REAL_REGISTRY_MD), beforeMd, '真实 CI-GATE-REGISTRY.md 被改动了');
  });
});
