"""Reading a JSON request body whose values the server can store and send back."""

from __future__ import annotations

import json
from typing import Any

from starlette.requests import Request


async def read_json(request: Request) -> Any:
    """The request's JSON body, or ``ValueError`` if it is not usable JSON.

    Python's parser accepts two things that neither a response nor SQLite can carry:
    a non-finite number (``NaN``, ``Infinity``, ``1e999``) and a lone surrogate
    (``"\\ud800"``). Serializing the body the way a response is serialized refuses
    both, so a route answers them like any other malformed body.
    """

    data = await request.json()
    json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8")
    return data
