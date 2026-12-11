"""Tests for scripts/health_check.py (stdlib unittest, no pytest needed).

Run:  python3 -m unittest tests.test_health_check -v
  or: python3 -m unittest discover -s tests -p 'test_health_check.py' -v
All disk/network access is faked or pointed at temp dirs — hermetic.
"""
import os
import sys
import tempfile
import unittest
from collections import namedtuple
from unittest import mock

sys.path.insert(
    0, os.path.join(os.path.dirname(__file__), "..", "scripts"))
import health_check as hc  # noqa: E402

Usage = namedtuple("Usage", ["total", "used", "free"])


class TestCheckPathExists(unittest.TestCase):
    def test_existing_file_ok(self):
        with tempfile.NamedTemporaryFile() as f:
            r = hc.check_path_exists(f.name)
        self.assertTrue(r["ok"])
        self.assertEqual(r["name"], "path_exists")

    def test_missing_path_not_ok(self):
        r = hc.check_path_exists("/nonexistent/definitely-not-here-xyz")
        self.assertFalse(r["ok"])

    def test_empty_path_not_ok(self):
        self.assertFalse(hc.check_path_exists("")["ok"])


class TestCheckDiskFree(unittest.TestCase):
    def test_ok_when_free_above_threshold(self):
        r = hc.check_disk_free("/", min_free_bytes=100,
                               usage_fn=lambda p: Usage(1000, 0, 900))
        self.assertTrue(r["ok"])

    def test_not_ok_when_free_below_threshold(self):
        r = hc.check_disk_free("/", min_free_bytes=100,
                               usage_fn=lambda p: Usage(1000, 990, 10))
        self.assertFalse(r["ok"])
        self.assertIn("free=10", r["detail"])

    def test_exact_threshold_is_ok(self):
        r = hc.check_disk_free("/", min_free_bytes=500,
                               usage_fn=lambda p: Usage(1000, 500, 500))
        self.assertTrue(r["ok"])

    def test_usage_error_is_failure_not_exception(self):
        def boom(p):
            raise OSError("nope")
        self.assertFalse(hc.check_disk_free("/", usage_fn=boom)["ok"])

    def test_real_tmpdir_passes_default_threshold(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertTrue(hc.check_disk_free(d)["ok"])


class TestCheckTcpConnectable(unittest.TestCase):
    def test_ok_when_connect_succeeds_and_closes(self):
        fake = mock.MagicMock()
        r = hc.check_tcp_connectable("example.test", 443,
                                     connect_fn=lambda a, timeout=None: fake)
        self.assertTrue(r["ok"])
        fake.close.assert_called_once()

    def test_not_ok_when_connect_refused(self):
        def refuse(addr, timeout=None):
            raise OSError("connection refused")
        r = hc.check_tcp_connectable("example.test", 443, connect_fn=refuse)
        self.assertFalse(r["ok"])
        self.assertIn("refused", r["detail"])

    def test_invalid_port_not_ok_without_connecting(self):
        connect = mock.MagicMock()
        for port in (0, -1, 65536):
            r = hc.check_tcp_connectable("h", port, connect_fn=connect)
            self.assertFalse(r["ok"])
        connect.assert_not_called()

    def test_empty_host_not_ok(self):
        self.assertFalse(hc.check_tcp_connectable("", 80)["ok"])

    def test_close_error_does_not_turn_success_into_failure(self):
        fake = mock.MagicMock()
        fake.close.side_effect = RuntimeError("boom")
        r = hc.check_tcp_connectable("h", 80,
                                     connect_fn=lambda a, timeout=None: fake)
        self.assertTrue(r["ok"])


class TestCheckRequiredEnv(unittest.TestCase):
    def test_all_present_ok(self):
        r = hc.check_required_env(["A", "B"], environ={"A": "1", "B": "2"})
        self.assertTrue(r["ok"])

    def test_missing_and_empty_reported(self):
        r = hc.check_required_env(["A", "B", "C"],
                                  environ={"A": "1", "B": ""})
        self.assertFalse(r["ok"])
        self.assertIn("B", r["detail"])
        self.assertIn("C", r["detail"])

    def test_no_requirements_ok(self):
        self.assertTrue(hc.check_required_env([], environ={})["ok"])


class TestRunChecks(unittest.TestCase):
    def test_all_pass(self):
        report = hc.run_checks([
            lambda: hc.check_path_exists(__file__),
            lambda: hc.check_required_env([], environ={}),
        ])
        self.assertTrue(report["ok"])
        self.assertTrue(hc.is_healthy(report))
        self.assertEqual(len(report["checks"]), 2)

    def test_one_failure_makes_report_not_ok(self):
        report = hc.run_checks([
            lambda: hc.check_path_exists(__file__),
            lambda: hc.check_path_exists("/nope-xyz"),
        ])
        self.assertFalse(report["ok"])
        self.assertFalse(hc.is_healthy(report))

    def test_raising_check_becomes_failed_result_not_crash(self):
        def exploding():
            raise RuntimeError("kaboom")
        report = hc.run_checks([exploding])
        self.assertFalse(report["ok"])
        self.assertIn("kaboom", report["checks"][0]["detail"])
        self.assertEqual(report["checks"][0]["name"], "exploding")

    def test_empty_check_list_is_healthy(self):
        report = hc.run_checks([])
        self.assertTrue(report["ok"])
        self.assertTrue(hc.is_healthy(report))


if __name__ == "__main__":
    unittest.main()
