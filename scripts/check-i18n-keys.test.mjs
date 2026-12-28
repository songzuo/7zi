/**
 * R333-B 自测：scripts/check-i18n-keys.mjs
 *
 * 风格沿用 scripts/check-numeric-parse.test.mjs / scripts/openapi-sync.test.mjs：
 * 仅 node:test + node:assert/strict，零新增依赖。
 *
 * 隔离方案（与 openapi-sync.test.mjs 同款）：
 *   被测脚本的仓库根由脚本自身位置推导
 *       const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
 *   没有路径参数可覆盖，因此测试把脚本**原样复制**到 <tmp>/scripts/ 下，
 *   脚本推导出的 ROOT 即变成 <tmp>；再在 <tmp> 下造最小的 src/i18n/messages/en.json、
 *   src/components/*.tsx 与 .github/i18n-missing-baseline.json。
 *   真实仓库零影响，脚本本体零改动。
 *
 * 覆盖：
 *   - 正向：key 在 en.json 中存在 → exit 0
 *   - 负向：key 缺失且不在基线 → exit 1 且报告能定位到文件 + key 名
 *   - 分支：基线已登记的缺失不再报错（既有技术债豁免）
 *   - 分支：--all 打印全量缺失；--update 写基线
 *   - 分支：根 namespace（无参 useTranslations）与命名空间 namespace
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_SCRIPT = path.join(HERE, 'check-i18n-keys.mjs');

/**
 * 造一个最小仓库 fixture：复制脚本 + 写入给定文件。
 * files 的键是相对 <tmp> 的路径，值是文件内容。
 */
function makeRepo(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r333b-i18n-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.copyFileSync(SOURCE_SCRIPT, path.join(dir, 'scripts', 'check-i18n-keys.mjs'));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

function runCli(args, cwd) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(cwd, 'scripts', 'check-i18n-keys.mjs'), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { code: 0, stdout, stderr: '' };
  } catch (e) {
    return { code: e.status ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' };
  }
}

const COMPONENT = `import { useTranslations } from 'next-intl';

export function Hello() {
  const t = useTranslations('common');
  return <span>{t('hello')}</span>;
}
`;

const COMPONENT_MISSING = `import { useTranslations } from 'next-intl';

export function Hello() {
  const t = useTranslations('common');
  return <span>{t('missingKey')}</span>;
}
`;

// ---------- 正向：key 存在 → exit 0 ----------
test('CLI: i18n key 在 en.json 中存在 → exit 0 且报告「没有新增缺失 key」', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Hello.tsx': COMPONENT,
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `期望 exit 0，实际 ${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stdout, /没有新增缺失 key/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 负向：key 缺失且不在基线 → exit 1 + 定位 ----------
test('CLI: 负向 —— 新增缺失 key 不在基线 → exit 1，报告能定位到文件与 key 名', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Hello.tsx': COMPONENT_MISSING,
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\nstdout=${r.stdout}\nstderr=${r.stderr}`);
    assert.match(r.stderr, /src\/components\/Hello\.tsx/, '报告必须能定位到具体文件');
    assert.match(r.stderr, /missingKey/, '报告必须能定位到具体 key 名');
    assert.match(r.stderr, /新增\s*1\s*处缺失 key/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：基线豁免 ----------
test('CLI: 分支 —— 基线已登记的缺失视为既有技术债 → exit 0（不误报）', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Hello.tsx': COMPONENT_MISSING,
    '.github/i18n-missing-baseline.json': JSON.stringify({
      _comment: 'test',
      count: 1,
      entries: ['src/components/Hello.tsx|missingKey'],
    }),
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `基线内缺失不应报错，实际 ${r.code}\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /没有新增缺失 key/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--all 打印全量缺失（含基线内条目） ----------
test('CLI: 分支 —— --all 打印全量缺失条目（含基线已登记的），但不判失败', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Hello.tsx': COMPONENT_MISSING,
    '.github/i18n-missing-baseline.json': JSON.stringify({
      _comment: 'test',
      count: 1,
      entries: ['src/components/Hello.tsx|missingKey'],
    }),
  });
  try {
    const r = runCli(['--all'], root);
    assert.equal(r.code, 0, `--all 不判失败，实际 ${r.code}`);
    assert.match(r.stdout, /src\/components\/Hello\.tsx/);
    assert.match(r.stdout, /missingKey/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：--update 写基线，写完再跑即转绿 ----------
test('CLI: 分支 —— --update 把当前缺失写入基线，随后普通模式转绿', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Hello.tsx': COMPONENT_MISSING,
    // 脚本 --update 直接 writeFileSync 到 .github/ 下，目录需已存在（真实仓库恒存在）
    '.github/.keep': '',
  });
  try {
    const r1 = runCli(['--update'], root);
    assert.equal(r1.code, 0, `--update 应 exit 0，实际 ${r1.code}\n${r1.stderr}`);
    const baselinePath = path.join(root, '.github', 'i18n-missing-baseline.json');
    assert.ok(fs.existsSync(baselinePath), '--update 必须写出基线文件');
    const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
    assert.ok(Array.isArray(baseline.entries));
    assert.ok(
      baseline.entries.includes('src/components/Hello.tsx|missingKey'),
      `基线应包含缺失条目，实际 ${JSON.stringify(baseline.entries)}`,
    );
    const r2 = runCli([], root);
    assert.equal(r2.code, 0, `写入基线后应转绿，实际 ${r2.code}\n${r2.stdout}${r2.stderr}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：根 namespace（无参 getTranslations） ----------
test('CLI: 分支 —— 根 namespace 的缺失 key 同样被检出并可定位', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ hello: 'Hello' }),
    'src/components/Root.tsx': `import { getTranslations } from 'next-intl';

export async function Root() {
  const t = await getTranslations();
  return <span>{t('goneKey')}</span>;
}
`,
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 1, `期望 exit 1，实际 ${r.code}\n${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /src\/components\/Root\.tsx/);
    assert.match(r.stderr, /goneKey/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------- 分支：无 i18n 调用的文件不参与扫描 ----------
test('CLI: 分支 —— 不含 useTranslations/getTranslations 的文件被跳过，不产生误报', () => {
  const root = makeRepo({
    'src/i18n/messages/en.json': JSON.stringify({ common: { hello: 'Hello' } }),
    'src/components/Plain.tsx': `export function Plain() {
  const label = t('neverSeen');
  return <span>{label}</span>;
}
`,
  });
  try {
    const r = runCli([], root);
    assert.equal(r.code, 0, `无 i18n 调用的文件不应报错，实际 ${r.code}\n${r.stdout}${r.stderr}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
