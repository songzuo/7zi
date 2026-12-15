"""Flask API exposing the greeting utility.

Run with::

    python -m src.api.greet

Then::

    curl -X GET http://127.0.0.1:5000/api/greet \
        -H 'Content-Type: application/json' -d '{"name": "Alice"}'
    # {"greeting": "Hello, Alice!"}
"""

from __future__ import annotations

import sys
from pathlib import Path

# Allow running as ``python src/api/greet.py`` from the repo root.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from flask import Flask, Response, jsonify, request  # noqa: E402

from src.utils.greet import greet  # noqa: E402

app: Flask = Flask(__name__)


@app.get("/api/greet")
def greet_endpoint() -> tuple[Response, int]:
    """GET /api/greet — accept JSON body ``{"name": "<str>"}``.

    ``name`` may also be supplied as a ``?name=`` query parameter
    (GET bodies are often dropped by clients/proxies). Defaults to
    ``"World"`` when omitted.
    """
    raw_data = request.get_json(silent=True)
    data: dict = raw_data if isinstance(raw_data, dict) else {}
    body_name = data.get("name")
    # Only string names are valid; non-string body values (number/list/bool/…)
    # fall through to the query parameter instead of being str()-coerced into
    # greetings like "Hello, ['A']!". Blank strings likewise fall through.
    candidates = [body_name, request.args.get("name")]
    name: str = next(
        (c for c in candidates if isinstance(c, str) and c.strip()), ""
    )
    return jsonify(greeting=greet(name)), 200


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True)
