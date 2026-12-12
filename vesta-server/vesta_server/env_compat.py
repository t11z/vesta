"""Environment names that changed, and the ones vesta no longer reads.

:func:`adopt_renamed_env` runs once, from the package's ``__init__``, before any
module reads the environment: each setting in :data:`RENAMED` whose new name is
unset is copied across, so the rest of the server reads only the new name. When
both are set the new value wins. Each case is remembered and logged by
:func:`log_notices` once logging is configured.

``KENNY_*`` variables are not read at all. :func:`retired_variables` names any
that are still set so the server can refuse to start with them, rather than run
on defaults the operator never chose.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping, MutableMapping

#: Prefix of the pre-rename variables, read by nothing.
RETIRED_PREFIX = "KENNY_"
PREFIX = "VESTA_"

#: Settings whose key changed, old -> new. Read here for the environment and
#: by ``config.Settings.load`` for a stored dashboard override.
RENAMED: dict[str, str] = {
    "VESTA_DISCORD_MAX_TURNS_PER_TICKET": "VESTA_TICKET_MAX_TURNS",
}

#: ``(level, message)`` pairs collected by :func:`adopt_renamed_env`.
_notices: list[tuple[int, str]] = []


def adopt_renamed_env(environ: MutableMapping[str, str]) -> list[tuple[int, str]]:
    """Copy each renamed variable to its unset new name; return the notices."""

    notices: list[tuple[int, str]] = []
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


def retired_variables(environ: Mapping[str, str]) -> list[str]:
    """Every ``KENNY_*`` variable still set, sorted."""

    return sorted(k for k in environ if k.startswith(RETIRED_PREFIX))


def retired_message(names: list[str]) -> str:
    """Why the server will not start with ``names`` set, and what to do instead."""

    renames = ", ".join(f"{n} -> {PREFIX}{n[len(RETIRED_PREFIX):]}" for n in names)
    return (
        "KENNY_* variables are no longer read; rename them and start again: " + renames
    )


def log_notices(logger: logging.Logger) -> None:
    """Log what :func:`adopt_renamed_env` found, once."""

    while _notices:
        level, message = _notices.pop(0)
        logger.log(level, message)
