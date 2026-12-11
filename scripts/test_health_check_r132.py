"""Standalone tests for scripts/health_check.py (R132).

Pure-function logic only: injected usage_fn/connect_fn/environ, tmp paths.
No disk-full/network dependency. Run: python3 scripts/test_health_check_r132.py
Exit 0 = all pass.
"""
import collections
import importlib.util
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("health_check", os.path.join(HERE, "health_check.py"))
hc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hc)

passed, failed = [], []

def check(name, cond, extra=""):
    (passed if cond else failed).append(name)
    print(("PASS " if cond else "FAIL ") + name + (f" :: {extra}" if extra and not cond else ""))

Usage = collections.namedtuple("Usage", ["total", "used", "free"])

# --- check_path_exists ---
with tempfile.TemporaryDirectory() as d:
    check("path_exists: existing dir ok", hc.check_path_exists(d)["ok"] is True)
    check("path_exists: existing file ok", hc.check_path_exists(os.path.join(d, "f"))["ok"] is False)  # not created
    f = os.path.join(d, "f"); open(f, "w").close()
    check("path_exists: existing file ok2", hc.check_path_exists(f)["ok"] is True)
    check("path_exists: missing not ok", hc.check_path_exists(os.path.join(d, "nope"))["ok"] is False)
check("path_exists: empty path", hc.check_path_exists("")["ok"] is False and "empty" in hc.check_path_exists("")["detail"])
check("path_exists: result shape", set(hc.check_path_exists("/")) == {"name", "ok", "detail"})

# --- check_disk_free (injected usage_fn) ---
r = hc.check_disk_free("/", min_free_bytes=100, usage_fn=lambda p: Usage(1000, 0, 500))
check("disk_free: enough free", r["ok"] is True and "free=500" in r["detail"])
r = hc.check_disk_free("/", min_free_bytes=1000, usage_fn=lambda p: Usage(1000, 0, 500))
check("disk_free: insufficient free", r["ok"] is False)
r = hc.check_disk_free("/nonexistent/deep/path", min_free_bytes=0, usage_fn=lambda p: Usage(1, 0, 1))
check("disk_free: falls back to ancestor '/'", r["ok"] is True and "path=/" in r["detail"], r["detail"])
def _boom(p): raise OSError("disk gone")
r = hc.check_disk_free("/", usage_fn=_boom)
check("disk_free: OSError -> fail not raise", r["ok"] is False and "disk gone" in r["detail"])

# --- check_tcp_connectable (injected connect_fn) ---
class FakeConn:
    def __init__(self): self.closed = False
    def close(self): self.closed = True
fake = FakeConn()
r = hc.check_tcp_connectable("example.test", 443, connect_fn=lambda addr, timeout=None: fake)
check("tcp: connect ok + conn closed", r["ok"] is True and fake.closed)
check("tcp: invalid port 0", hc.check_tcp_connectable("h", 0, connect_fn=lambda *a, **k: fake)["ok"] is False)
check("tcp: invalid port 65536", hc.check_tcp_connectable("h", 65536, connect_fn=lambda *a, **k: fake)["ok"] is False)
check("tcp: empty host", hc.check_tcp_connectable("", 80, connect_fn=lambda *a, **k: fake)["ok"] is False)
def _refused(addr, timeout=None): raise OSError("refused")
check("tcp: refused -> fail", hc.check_tcp_connectable("h", 80, connect_fn=_refused)["ok"] is False)

# --- check_required_env ---
check("env: all present", hc.check_required_env(["A", "B"], {"A": "1", "B": "2"})["ok"] is True)
r = hc.check_required_env(["A", "C"], {"A": "1"})
check("env: missing reported", r["ok"] is False and r["detail"] == "missing=C")
check("env: empty value counts missing", hc.check_required_env(["A"], {"A": ""})["ok"] is False)
check("env: empty names ok", hc.check_required_env([], {})["ok"] is True)

# --- run_checks / is_healthy ---
def good(): return hc._result("good", True)
def bad(): return hc._result("bad", False, "nope")
def boom(): raise RuntimeError("kaboom")
rep = hc.run_checks([good, bad, boom])
check("run_checks: raising check contained", rep["checks"][2]["name"] == "boom" and rep["checks"][2]["ok"] is False and "kaboom" in rep["checks"][2]["detail"])
check("run_checks: aggregate ok=false if any fail", rep["ok"] is False)
check("run_checks: all good -> ok", hc.run_checks([good])["ok"] is True)
check("run_checks: empty -> ok (vacuous)", hc.run_checks([])["ok"] is True)
check("is_healthy: true only if report ok & all checks ok", is_ok := hc.is_healthy(hc.run_checks([good])) is True and hc.is_healthy(rep) is False and hc.is_healthy({"ok": True, "checks": [{"ok": False}]}) is False)

print(f"\n{len(passed)} passed, {len(failed)} failed: {failed or 'ALL OK'}")
sys.exit(1 if failed else 0)
