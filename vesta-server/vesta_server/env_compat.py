"""Read pre-rename environment variables under their current names.

``KENNY_*`` variables are read as their ``VESTA_*`` names, and the individual
settings in :data:`RENAMED` as their new key.

Runs once, from the package's ``__init__``, before any module reads the
environment: every ``KENNY_<NAME>`` whose ``VESTA_<NAME>`` is unset is copied
across, so the rest of the server reads only ``VESTA_*``. When both are set the
``VESTA_*`` value wins. Each case is remembered and logged by :func:`log_notices`
once logging is configured, naming the variable the operator should set instead.

The fallback ends with release 3.0.0.
"""

from __future__ import annotations

import logging
from collections.abc import MutableMapping

LEGACY_PREFIX = "KENNY_"
PREFIX = "VESTA_"

#: Settings whose key changed, old -> new. Read here for the environment and
#: by ``config.Settings.load`` for a stored dashboard override.
RENAMED: dict[str, str] = {
    "VESTA_DISCORD_MAX_TURNS_PER_TICKET": "VESTA_TICKET_MAX_TURNS",
}

#: ``(level, message)`` pairs collected by :func:`adopt_legacy_env`.
_notices: list[tuple[int, str]] = []


def adopt_legacy_env(environ: MutableMapping[str, str]) -> list[tuple[int, str]]:
    """Copy each ``KENNY_*`` variable to its unset ``VESTA_*`` name; return the notices."""

    notices: list[tuple[int, str]] = []
    for legacy in sorted(k for k in list(environ) if k.startswith(LEGACY_PREFIX)):
        current = PREFIX + legacy[len(LEGACY_PREFIX):]
        if current not in environ:
            environ[current] = environ[legacy]
            notices.append(
                (logging.WARNING, f"{legacy} is deprecated and is read as {current}; set {current} instead")
            )
        elif environ[current] != environ[legacy]:
            notices.append(
                (logging.WARNING, f"{legacy} and {current} are both set and differ; using {current}")
            )
    for old, new in RENAMED.items():
        if old not in environ:
            continue
        if new not in environ:
            environ[new] = environ[old]
            notices.append((logging.WARNING, f"{old} was renamed; read as {new}, set {new} instead"))
        elif environ[new] != environ[old]:
            notices.append((logging.WARNING, f"{old} and {new} are both set and differ; using {new}"))
    _notices.extend(notices)
    return notices


def log_notices(logger: logging.Logger) -> None:
    """Log what :func:`adopt_legacy_env` found, once."""

    while _notices:
        level, message = _notices.pop(0)
        logger.log(level, message)
