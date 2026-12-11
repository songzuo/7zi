#!/usr/bin/env python3
"""项目健康检查 / 状态汇总脚本（仅标准库，只读，不改动核心逻辑）。

用法示例:
    python3 scripts/health_summary.py [--workspace DIR] [--json] [--port 3000] [--timeout 3]
退出码: 0=健康或仅WARN, 1=存在FAIL项, 2=参数/脚本自身错误。
"""
from __future__ import annotations
import argparse, json, os, platform, shutil, socket, subprocess, sys, time
from pathlib import Path

def run(cmd, cwd=None, timeout=10):
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, (r.stdout or "").strip(), (r.stderr or "").strip()
    except Exception as e:
        return None, "", str(e)

def pct(used, total): return round(used * 100 / total, 1) if total else 0.0

def _check_cpu():
    try:
        u = os.getloadavg()
        cpus = max(1, os.cpu_count() or 1)
        return ("cpu-load", "OK" if u[0] / cpus < 0.9 else "WARN",
                f"loadavg={u[0]:.2f}/{u[1]:.2f}/{u[2]:.2f} cpu={os.cpu_count()}")
    except Exception as e:
        return ("cpu-load", "WARN", str(e))

def _check_disk(ws, disk_warn, disk_fail):
    try:
        d = shutil.disk_usage(ws if ws.exists() else "/")
        p = pct(d.used, d.total)
        st = "FAIL" if p >= disk_fail else "WARN" if p >= disk_warn else "OK"
        return ("disk", st, f"{p}% used ({d.used//2**30}G/{d.total//2**30}G), free {d.free//2**30}G")
    except Exception as e:
        return ("disk", "FAIL", str(e))

def _check_memory():
    try:
        info = {}
        for line in Path("/proc/meminfo").read_text().splitlines():
            k, v = line.split(":", 1); info[k] = int(v.split()[0])
        total, avail = info.get("MemTotal", 0), info.get("MemAvailable", 0)
        p = pct(total - avail, total)
        return ("memory", "WARN" if p >= 90 else "OK", f"{p}% used ({(total-avail)//1024}M/{total//1024}M)")
    except Exception:
        try:
            import resource
            return ("memory", "OK", f"maxrss={resource.getrusage(resource.RUSAGE_SELF).ru_maxrss//1024}M (self)")
        except Exception as e:
            return ("memory", "WARN", str(e))

def _check_git(ws, notes):
    """只读 git status；有未提交改动时追加提示到 notes。"""
    if not (ws / ".git").exists():
        return ("git", "WARN", "not a git repo")
    rc, out, _ = run(["git", "-C", str(ws), "status", "--short"])
    if rc != 0:
        return ("git", "WARN", "git status failed")
    n = len(out.splitlines()) if out else 0
    branch_rc, branch, _ = run(["git", "-C", str(ws), "rev-parse", "--abbrev-ref", "HEAD"])
    if n:
        notes.append(f"未提交改动 {n} 项（脚本不处理，仅提示）:\n" + "\n".join(out.splitlines()[:15]))
    return ("git", "WARN" if n else "OK", f"branch={branch or '?'} dirty_files={n}")

def main():
    ap = argparse.ArgumentParser(description="workspace health summary")
    ap.add_argument("--workspace", default=str(Path(__file__).resolve().parent.parent))
    ap.add_argument("--json", action="store_true", help="输出 JSON")
    ap.add_argument("--port", type=int, default=None, help="额外探测 TCP 端口，如 3000")
    ap.add_argument("--timeout", type=float, default=3.0, help="端口探测超时秒数")
    ap.add_argument("--disk-warn", type=float, default=85.0)
    ap.add_argument("--disk-fail", type=float, default=95.0)
    a = ap.parse_args()

    ws = Path(a.workspace)
    checks, notes = [], []
    def add(name, status, detail=""):
        checks.append({"name": name, "status": status, "detail": detail})

    add(*_check_cpu())
    add(*_check_disk(ws, a.disk_warn, a.disk_fail))
    add(*_check_memory())  # /proc/meminfo 优先，失败回退 resource

    # 工作区关键文件（只读存在性）
    for name in ["package.json", "README.md", ".gitignore"]:
        present = (ws / name).is_file()
        add(f"file:{name}", "OK" if present else "WARN", "present" if present else "MISSING")

    add(*_check_git(ws, notes))  # 只读 status，不做任何写操作

    # 运行时版本
    for tool, cmd in [("python3", [sys.executable, "--version"]), ("node", ["node", "--version"])]:
        rc, out, _ = run(cmd)
        add(f"runtime:{tool}", "OK" if rc == 0 else "WARN", out or "not found")

    # 可选端口探测
    if a.port:
        try:
            with socket.create_connection(("127.0.0.1", a.port), timeout=a.timeout):
                add(f"port:{a.port}", "OK", "listening")
        except Exception as e:
            add(f"port:{a.port}", "WARN", f"not reachable: {e}")

    # 工作区规模速览（只数顶层，不递归大目录）
    try:
        top = [p for p in ws.iterdir() if p.name not in {".git", "node_modules", ".next"}]
        files = sum(1 for p in top if p.is_file()); dirs = sum(1 for p in top if p.is_dir())
        notes.append(f"顶层条目: {files} 文件 / {dirs} 目录（已排除 .git/node_modules/.next 计数口径外）")
    except Exception:
        pass

    overall = "FAIL" if any(c["status"] == "FAIL" for c in checks) else \
              "WARN" if any(c["status"] == "WARN" for c in checks) else "OK"
    result = {
        "time": time.strftime("%Y-%m-%d %H:%M:%S %z"),
        "host": socket.gethostname(), "platform": platform.platform(),
        "workspace": str(ws), "overall": overall, "checks": checks, "notes": notes,
    }

    if a.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(f"=== Health Summary [{overall}] {result['time']} ===")
        print(f"host={result['host']}  workspace={ws}\nplatform={result['platform']}")
        for c in checks:
            print(f"[{c['status']:4}] {c['name']:20} {c['detail']}")
        for n in notes:
            print(f"\n-- note --\n{n}")
        print(f"\nsummary: OK={sum(c['status']=='OK' for c in checks)} "
              f"WARN={sum(c['status']=='WARN' for c in checks)} "
              f"FAIL={sum(c['status']=='FAIL' for c in checks)} -> overall {overall}")
    return 1 if overall == "FAIL" else 0

if __name__ == "__main__":
    sys.exit(main())
