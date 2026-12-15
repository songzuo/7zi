"""Unit tests for :func:`src.utils.greet.greet`.

Cover the happy path, whitespace handling, fallback for
empty/whitespace-only names, and non-string inputs.
"""

import re
import sys
from pathlib import Path

import pytest

# Make the repo root importable regardless of how pytest is invoked.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from src.utils.greet import greet  # noqa: E402


def test_greet_happy_path():
    """greet("Alice") returns exactly "Hello, Alice!"."""
    assert greet("Alice") == "Hello, Alice!"


def test_greet_format():
    """Return value matches the ``Hello, <name>!`` format."""
    result = greet("Bob")
    assert isinstance(result, str)
    assert re.fullmatch(r"Hello, .+!", result)
    assert result == "Hello, Bob!"


def test_greet_strips_surrounding_whitespace():
    """Leading/trailing whitespace around a name is stripped."""
    assert greet("  Alice  ") == "Hello, Alice!"


def test_greet_empty_string_falls_back_to_world():
    """An empty name falls back to greeting "World"."""
    assert greet("") == "Hello, World!"


def test_greet_whitespace_only_falls_back_to_world():
    """A whitespace-only name falls back to greeting "World"."""
    assert greet("   ") == "Hello, World!"
    assert greet("\t\n ") == "Hello, World!"


@pytest.mark.parametrize(
    "bad_input",
    [None, 123, 0, 3.14, True, ["Alice"], {"name": "Alice"}, b"Alice"],
)
def test_greet_non_string_input_falls_back_to_world(bad_input):
    """Non-string input does not raise; it falls back to "World".

    The implementation guards with ``isinstance(name, str)`` and treats
    anything else like an empty name, so greet(<non-str>) == "Hello, World!".
    """
    assert greet(bad_input) == "Hello, World!"  # type: ignore[arg-type]


def test_greet_preserves_inner_content():
    """Names with inner spaces/unicode are preserved verbatim."""
    assert greet("Mary Jane") == "Hello, Mary Jane!"
    assert greet("世界") == "Hello, 世界!"


# --- Endpoint tests (src.api.greet) -----------------------------------
# Regression: non-dict JSON bodies used to crash with AttributeError
# (500), and non-string ``name`` values were str()-coerced into
# greetings like "Hello, ['A']!" instead of falling back.

from src.api.greet import app as flask_app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    return flask_app.test_client()


@pytest.mark.parametrize(
    "body",
    [
        ["Alice"],
        "Alice",
        123,
        True,
    ],
)
def test_greet_endpoint_non_dict_body_does_not_500(client, body):
    resp = client.get("/api/greet", json=body)
    assert resp.status_code == 200
    assert resp.get_json() == {"greeting": "Hello, World!"}


@pytest.mark.parametrize("bad_name", [123, 0, 3.14, True, ["A"], {"name": "A"}])
def test_greet_endpoint_non_string_name_falls_back(client, bad_name):
    resp = client.get("/api/greet", json={"name": bad_name})
    assert resp.status_code == 200
    assert resp.get_json() == {"greeting": "Hello, World!"}


def test_greet_endpoint_non_string_body_name_uses_query(client):
    resp = client.get("/api/greet?name=Bob", json={"name": 123})
    assert resp.status_code == 200
    assert resp.get_json() == {"greeting": "Hello, Bob!"}


def test_greet_endpoint_blank_body_name_uses_query(client):
    resp = client.get("/api/greet?name=Bob", json={"name": "   "})
    assert resp.status_code == 200
    assert resp.get_json() == {"greeting": "Hello, Bob!"}


def test_greet_endpoint_valid_body_and_query_still_work(client):
    resp = client.get("/api/greet", json={"name": "Alice"})
    assert resp.get_json() == {"greeting": "Hello, Alice!"}
    resp = client.get("/api/greet?name=Carol")
    assert resp.get_json() == {"greeting": "Hello, Carol!"}
    resp = client.get("/api/greet")
    assert resp.get_json() == {"greeting": "Hello, World!"}
