#!/usr/bin/env python3
"""轻量冒烟测试 (2026-12-12) — 零依赖，不访问网络/密钥，不修改业务文件。

检查:
 1. 根目录关键文件与 package.json test 脚本存在且可解析
 2. vitest 配置存在
 3. scripts/*.py 全部可编译；health_check.py 核心纯函数行为
 4. scripts/*.mjs|*.js 全部通过 `node --check`
 5. scripts/*.sh 通过 `bash -n`
 6. scripts/dev-task-health-summary.mjs --json 可运行并输出合法字段
运行: python3 tests/smoke-20261212.py ; 退出码 0=全过, 1=有失败
"""
import json, py_compile, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FAIL, PASS, WARN = [], [], []
# 2026-12-12 (R196-A) 已修复并纳入硬门禁:
#   - scripts/fix-ja-i18n.py: 清除 <minimax:tool_call> 残片, 改为深度合并 + 校验, 现参与 FAIL/PASS 判定
#   - scripts/analyze-docker-context.mjs: 首行 Shell 风格 # 注释改为合法 JS 注释块, 现参与 FAIL/PASS 判定
# 保留该集合仅为兼容旧报告格式; 若新文件加入, 会立即 FAIL 而非降级 WARN。
KNOWN_BROKEN: set[str] = set()

def check(name, fn):
    try:
        fn(); PASS.append(name); print(f"PASS {name}")
    except Exception as e:
        FAIL.append((name, str(e))); print(f"FAIL {name}: {e}")

def expect(cond, msg):
    if not cond: raise AssertionError(msg)

def t_package():
    d = json.loads((ROOT/"package.json").read_text())
    for k in ("test","test:run","test:e2e","build","lint","type-check"):
        expect(k in d["scripts"], f"missing script {k}")
    expect((ROOT/"vitest.config.mts").exists(), "vitest.config.mts missing")
    expect((ROOT/"tests/setup.ts").exists(), "tests/setup.ts missing")

def t_py_compile():
    files = sorted((ROOT/"scripts").glob("*.py"))
    expect(files, "no scripts/*.py")
    for f in files:
        try:
            py_compile.compile(str(f), doraise=True)
        except Exception as e:
            if f.name in KNOWN_BROKEN:
                WARN.append(f.name); print(f"WARN(known-broken) {f.name}: {str(e)[:140]}"); continue
            raise
    # R196-A: fix-ja-i18n.py 已修复, 除编译外还要能真正运行(--check 只读校验)
    fixer = ROOT/"scripts/fix-ja-i18n.py"
    expect(fixer.exists(), "scripts/fix-ja-i18n.py missing")
    r = subprocess.run([sys.executable, str(fixer), "--check"], cwd=ROOT, capture_output=True, text=True, timeout=60)
    expect(r.returncode == 0, f"fix-ja-i18n.py --check failed: {(r.stderr or r.stdout).strip()[:300]}")

def t_health_check():
    sys.path.insert(0, str(ROOT/"scripts"))
    import health_check as h
    assert h.check_path_exists(str(ROOT))["ok"]
    assert not h.check_path_exists("")["ok"]
    assert not h.check_path_exists(str(ROOT/"__no_such_20261212__"))["ok"]
    # 磁盘: 注入 fake usage_fn
    class U: free = 100
    assert h.check_disk_free("/", min_free_bytes=50, usage_fn=lambda p: U())["ok"]
    assert not h.check_disk_free("/", min_free_bytes=200, usage_fn=lambda p: U())["ok"]
    # TCP: 非法目标应失败不抛异常; 合法注入
    assert not h.check_tcp_connectable("", 0)["ok"]
    class C:
        def close(self): pass
    assert h.check_tcp_connectable("127.0.0.1", 80, connect_fn=lambda a, timeout=2: C())["ok"]

def t_node_check():
    if not shutil.which("node"): raise RuntimeError("node missing")
    files = sorted(list((ROOT/"scripts").glob("*.mjs")) + list((ROOT/"scripts").glob("*.js")))
    expect(files, "no js/mjs scripts")
    for f in files:
        r = subprocess.run(["node","--check",str(f)], capture_output=True, text=True, timeout=30)
        if r.returncode != 0 and f.name in KNOWN_BROKEN:
            WARN.append(f.name); print(f"WARN(known-broken) {f.name}: {(r.stderr.strip().splitlines() or [''])[0][:140]}"); continue
        expect(r.returncode==0, f"{f.name}: {r.stderr.strip()[:300]}")
    # R196-A: analyze-docker-context.mjs 已修复, 实际运行一次确认不抛错
    adc = ROOT/"scripts/analyze-docker-context.mjs"
    expect(adc.exists(), "scripts/analyze-docker-context.mjs missing")
    r = subprocess.run(["node", str(adc)], cwd=ROOT, capture_output=True, text=True, timeout=180)
    expect(r.returncode == 0, f"analyze-docker-context.mjs runtime error: {r.stderr.strip()[:300]}")
    expect("Docker Build Context Analysis" in r.stdout, "analyze-docker-context.mjs unexpected output")

def t_sh_syntax():
    files = sorted((ROOT/"scripts").glob("*.sh"))
    expect(files, "no sh scripts")
    for f in files:
        r = subprocess.run(["bash","-n",str(f)], capture_output=True, text=True, timeout=30)
        expect(r.returncode==0, f"{f.name}: {r.stderr.strip()[:300]}")

def t_dev_summary_json():
    script = ROOT/"scripts/dev-task-health-summary.mjs"
    if not script.exists(): return  # 脚本不存在则跳过(计pass说明)
    r = subprocess.run(["node",str(script),"--json"], cwd=ROOT, capture_output=True, text=True, timeout=60)
    expect(r.returncode==0, r.stderr[:300])
    d = json.loads(r.stdout)
    expect(isinstance(d, dict) and d, "empty json output")

if __name__ == "__main__":
    for name, fn in [("package+vitest config",t_package),("py compile scripts/*.py",t_py_compile),
                     ("health_check pure fns",t_health_check),("node --check scripts/*.mjs|js",t_node_check),
                     ("bash -n scripts/*.sh",t_sh_syntax),("dev-task-health-summary --json",t_dev_summary_json)]:
        check(name, fn)
    print(f"\n{len(PASS)} passed, {len(FAIL)} failed, {len(WARN)} known-broken warnings: {WARN}")
    sys.exit(1 if FAIL else 0)
