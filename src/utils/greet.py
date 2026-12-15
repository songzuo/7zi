"""Greeting utility.

Provides a simple, typed `greet` helper used by the ``/api/greet``
endpoint. Kept dependency-free so it can be imported anywhere.
"""

from __future__ import annotations


def greet(name: str) -> str:
    """Return a greeting for *name*.

    Args:
        name: The name to greet. Surrounding whitespace is stripped;
            an empty/whitespace-only name falls back to ``"World"``.

    Returns:
        A greeting string, e.g. ``"Hello, Alice!"``.
    """
    cleaned: str = name.strip() if isinstance(name, str) else ""
    display: str = cleaned or "World"
    return f"Hello, {display}!"
