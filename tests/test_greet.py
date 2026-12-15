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
