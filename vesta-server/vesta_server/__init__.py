"""vesta-server: MCP endpoint, agent tunnel, telemetry store, and operator dashboard.

See ../docs/protocol.md for the wire contract and ../ARCHITECTURE.md for the architecture.
"""

import os

from .env_compat import adopt_renamed_env

# Before anything reads the environment: renamed settings are read under their new name.
adopt_renamed_env(os.environ)

PROTOCOL_VERSION = "0.25"

# The release image stamps its real version into VESTA_SERVER_VERSION at build time
# (release.yml passes the git tag as a docker build-arg, mirroring how the agent
# binary version is led by the release tag). Outside a release build
# (local dev, `pip install -e .`) this falls back to a dev marker instead of a
# hardcoded release number that would silently go stale.
__version__ = os.environ.get("VESTA_SERVER_VERSION", "").strip() or "0.0.0-dev"
