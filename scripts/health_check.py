"""Simple, dependency-free health-check helpers.

Each check returns a dict: {"name": str, "ok": bool, "detail": str}.
`run_checks` aggregates them; `is_healthy` is True only if all pass.
Functions are intentionally small and injectable (path / usage_fn /
connect_fn) so they can be unit-tested without touching the real disk
or network.
"""
from __future__ import annotations

import os
import shutil
import socket
from typing import Callable, Iterable, Optional


def _result(name: str, ok: bool, detail: str = "") -> dict:
    return {"name": name, "ok": bool(ok), "detail": detail}


def check_path_exists(path: str) -> dict:
    """OK iff `path` exists (file or directory)."""
    if not path:
        return _result("path_exists", False, "empty path")
    return _result("path_exists", os.path.exists(path), path)


def check_disk_free(path: str = "/", min_free_bytes: int = 0,
                    usage_fn: Callable = shutil.disk_usage) -> dict:
    """OK iff free space at `path` (or its nearest existing ancestor) >= threshold."""
    probe = path
    while probe and not os.path.exists(probe):
        probe = os.path.dirname(probe)
    if not probe:
        return _result("disk_free", False, f"no existing ancestor for {path!r}")
    try:
        usage = usage_fn(probe)
    except (OSError, ValueError) as exc:
        return _result("disk_free", False, str(exc))
    free = usage.free
    return _result("disk_free", free >= min_free_bytes,
                   f"free={free} min={min_free_bytes} path={probe}")


def check_tcp_connectable(host: str, port: int, timeout: float = 2.0,
                          connect_fn: Callable = socket.create_connection) -> dict:
    """OK iff a TCP connection to host:port can be established."""
    name = "tcp_connectable"
    if not host or not (0 < port < 65536):
        return _result(name, False, f"invalid target {host!r}:{port!r}")
    try:
        conn = connect_fn((host, port), timeout=timeout)
    except (OSError, ValueError) as exc:
        return _result(name, False, str(exc))
    try:
        return _result(name, True, f"{host}:{port}")
    finally:
        try:
            conn.close()
        except Exception:
            pass


def check_required_env(names: Iterable[str],
                       environ: Optional[dict] = None) -> dict:
    """OK iff every named env var is present and non-empty."""
    env = os.environ if environ is None else environ
    missing = [n for n in names if not env.get(n)]
    return _result("required_env", not missing,
                   "missing=" + ",".join(missing) if missing else "all present")


def run_checks(checks: Iterable[Callable[[], dict]]) -> dict:
    """Run zero-arg check callables; a raising check becomes a failed result."""
    results = []
    for check in checks:
        try:
            results.append(check())
        except Exception as exc:  # never let one bad check crash the suite
            name = getattr(check, "__name__", "unknown")
            results.append(_result(name, False, f"raised: {exc}"))
    return {"ok": all(r["ok"] for r in results), "checks": results}


def is_healthy(report: dict) -> bool:
    return bool(report.get("ok")) and all(
        c.get("ok") for c in report.get("checks", []))


if __name__ == "__main__":
    import json
    import sys

    report = run_checks([
        lambda: check_path_exists(sys.argv[1] if len(sys.argv) > 1 else "/"),
        lambda: check_disk_free("/"),
    ])
    print(json.dumps(report, ensure_ascii=False, indent=2))
    sys.exit(0 if is_healthy(report) else 1)
