"""Operator authentication for the MCP endpoint, dashboard API, and web UI.

Multi-user: every HTTP request is resolved to a :class:`Principal`
(a user id, role, and host scope) and stashed on ``scope["kenny_principal"]`` so
the API routes and MCP tools can enforce role/scope. Credentials resolve in this
order:

1. ``Authorization: Bearer <pat>`` — a per-user **personal access token** (how
   Claude reaches ``/mcp``).
2. A session cookie carrying an opaque **session id** (how the browser logs in).
3. **Back-compat:** the legacy shared ``VESTA_OPERATOR_TOKEN`` /
   ``VESTA_OPERATOR_TOKENS`` — accepted as a synthetic *superuser* so an existing
   single-token install (and Claude's existing config) keeps working across the
   upgrade with no manual steps. Deprecated.

Agents authenticate separately with their own per-agent token on ``/agent/ws``;
that WebSocket path is intentionally **not** gated here.
"""

from __future__ import annotations

import hmac
import logging
import os
import time
from dataclasses import dataclass, field
from http.cookies import CookieError, SimpleCookie
from typing import TYPE_CHECKING

from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response
from starlette.routing import Route

from . import security
from .urls import mcp_resource_url, public_base_url
from .userstore import _DEFAULT_SESSION_TTL_SECS

if TYPE_CHECKING:
    from .oauthstore import OAuthStore
    from .registry import AgentRegistry
    from .userstore import UserStore

logger = logging.getLogger("vesta.auth")

COOKIE_NAME = "vesta_op"
_DEV_OPERATOR_TOKEN = "dev-operator-token"


# -- principal ----------------------------------------------------------------


@dataclass(frozen=True)
class Principal:
    """The authenticated caller for one request.

    ``hosts`` is only meaningful for the ``user`` role (the set of agents that
    user may see/operate on); operators and superusers are unrestricted. The
    synthetic env-token principal (``is_env_token``) is a superuser with no user
    row, kept for back-compat during the single-token → accounts migration.
    """

    user_id: int | None
    username: str
    role: str
    hosts: frozenset[str] = field(default_factory=frozenset)
    email: str | None = None
    session_id: str | None = None
    pat_id: str | None = None
    oauth_token_id: str | None = None
    oauth_client_id: str | None = None
    # POSSIBLY DEAD: set on the env-token principal but never read by any
    # caller — kept rather than removed since it is the one marker that lets
    # future code distinguish the back-compat superuser from a real account.
    is_env_token: bool = False

    @property
    def scoped(self) -> bool:
        """Whether this principal is limited to an explicit host set."""

        return self.role == "user"

    @property
    def active_key(self) -> str | None:
        """Per-caller key for the registry's active-agent slot."""

        if self.session_id:
            return f"s:{self.session_id}"
        if self.pat_id:
            return f"p:{self.pat_id}"
        if self.oauth_token_id:
            return f"o:{self.oauth_token_id}"
        return None

    def at_least(self, minimum: str) -> bool:
        return security.role_at_least(self.role, minimum)

    def may_see(self, agent_id: str) -> bool:
        """Whether this principal may see/target ``agent_id``."""

        return (not self.scoped) or (agent_id in self.hosts)


def _env_principal() -> Principal:
    """The back-compat superuser resolved from the shared operator token."""

    return Principal(
        user_id=None,
        username="operator",
        role="superuser",
        is_env_token=True,
    )


def load_operator_token() -> str:
    """Primary operator token (``VESTA_OPERATOR_TOKEN``) or insecure dev fallback.

    Kept for callers that want a single canonical token (e.g. tests). Additional
    accepted tokens live in :func:`load_operator_tokens`.
    """

    token = os.environ.get("VESTA_OPERATOR_TOKEN", "").strip()
    if token:
        return token
    if os.environ.get("VESTA_OPERATOR_TOKENS", "").strip():
        # Only the comma-separated set is configured; use its first member.
        return load_operator_tokens()[0]
    logger.warning(
        "VESTA_OPERATOR_TOKEN is not set; using an INSECURE dev operator token. "
        "Set VESTA_OPERATOR_TOKEN (and serve over wss/https) before any non-local use."
    )
    return _DEV_OPERATOR_TOKEN


def load_operator_tokens() -> list[str]:
    """All accepted operator tokens.

    Combines ``VESTA_OPERATOR_TOKEN`` (single) with the optional
    ``VESTA_OPERATOR_TOKENS`` comma-separated list. Falls back to the insecure
    dev token (with a warning) when neither is set.
    """

    tokens: list[str] = []
    single = os.environ.get("VESTA_OPERATOR_TOKEN", "").strip()
    if single:
        tokens.append(single)
    raw = os.environ.get("VESTA_OPERATOR_TOKENS", "").strip()
    for part in raw.split(","):
        part = part.strip()
        if part and part not in tokens:
            tokens.append(part)
    if tokens:
        return tokens
    logger.warning(
        "No operator token configured (VESTA_OPERATOR_TOKEN/VESTA_OPERATOR_TOKENS); "
        "using an INSECURE dev operator token. Set one (and serve over wss/https) "
        "before any non-local use."
    )
    return [_DEV_OPERATOR_TOKEN]


def _token_valid(provided: str | None, expected: str | list[str]) -> bool:
    """Constant-time check of ``provided`` against one or many accepted tokens.

    Always compares against every candidate (no short-circuit) so timing does
    not leak which token, if any, matched.
    """

    if not provided:
        return False
    candidates = [expected] if isinstance(expected, str) else expected
    matched = False
    for candidate in candidates:
        # As bytes: compare_digest refuses non-ASCII text, and ``provided`` is untrusted.
        if hmac.compare_digest(provided.encode("utf-8"), candidate.encode("utf-8")):
            matched = True
    return matched


def _bearer_from_headers(scope: dict) -> str | None:
    for key, value in scope.get("headers", []):
        if key == b"authorization":
            raw = value.decode("latin-1")
            if raw.lower().startswith("bearer "):
                return raw[7:].strip()
    return None


def _cookie_token(scope: dict, cookie_name: str) -> str | None:
    for key, value in scope.get("headers", []):
        if key == b"cookie":
            jar: SimpleCookie = SimpleCookie()
            try:
                jar.load(value.decode("latin-1"))
            except CookieError:
                # A malformed `Cookie` header (e.g. a bare "=") is attacker/
                # client controlled and arrives on every request before
                # `_is_public` is even checked -- treat it the same as "no
                # cookie" rather than let it 500 the request.
                continue
            morsel = jar.get(cookie_name)
            if morsel is not None:
                return morsel.value
    return None


def _is_public(path: str) -> bool:
    """Paths reachable without any authentication.

    ``/setup`` bootstraps the first account (its handler is a no-op once a user
    exists). ``/d/*`` are nonce-gated agent-distribution downloads. ``/assets/*``
    are non-sensitive brand assets (logo, favicon) needed by the login
    page. ``/api/agents/<id>/enroll`` is gated by the agent's own one-time
    enrollment token (verified in the handler), so it bypasses the operator gate
    like ``/agent/ws`` does.

    The OAuth endpoints (``/.well-known/oauth-*``, ``/authorize``, ``/token``,
    ``/register``, ``/revoke``) are the handshake by which a client *obtains* a
    credential, so they must be reachable without one; ``/authorize`` resolves the
    session cookie itself and redirects to ``/login`` when signed out.
    """

    return (
        path in ("/login", "/logout", "/setup")
        or path in _OAUTH_PUBLIC_PATHS
        or path.startswith("/.well-known/oauth-")
        or path.startswith("/d/")
        or path.startswith("/assets/")
        or _is_enroll(path)
    )


_OAUTH_PUBLIC_PATHS = frozenset(
    {"/authorize", "/authorize/consent", "/token", "/register", "/revoke"}
)


def _is_enroll(path: str) -> bool:
    """True for ``/api/agents/<id>/enroll`` (agent-token authed, not operator)."""

    return (
        path.startswith("/api/agents/")
        and path.endswith("/enroll")
        and path.count("/") == 4
    )


def _is_api_or_mcp(path: str) -> bool:
    return path.startswith("/api") or path.startswith("/mcp")


class OperatorAuthMiddleware:
    """Pure-ASGI gate that also resolves the request's :class:`Principal`.

    Websocket (``/agent/ws``) and lifespan scopes pass through untouched — agents
    authenticate with their own token. For HTTP requests it resolves a principal
    (PAT, session, or legacy shared token) and attaches it to
    ``scope["kenny_principal"]``; unauthenticated API/MCP requests get ``401`` and
    UI requests are redirected to ``/login``. On success the request passes
    through unbuffered, so MCP streaming/SSE is preserved.
    """

    def __init__(
        self,
        app,
        *,
        token: str | list[str],
        user_store: "UserStore | None" = None,
        oauth_store: "OAuthStore | None" = None,
        cookie_name: str = COOKIE_NAME,
    ) -> None:
        self.app = app
        # Accept a single token or a list; both flow through `_token_valid`.
        self.token = token
        self.user_store = user_store
        self.oauth_store = oauth_store
        self.cookie_name = cookie_name

    async def _principal_from_row(
        self,
        row,
        *,
        session_id: str | None = None,
        pat_token: str | None = None,
        oauth_token: str | None = None,
        oauth_client_id: str | None = None,
    ) -> Principal:
        role = row["role"]
        hosts: frozenset[str] = frozenset()
        if role == "user" and self.user_store is not None:
            hosts = frozenset(await self.user_store.get_user_hosts(row["id"]))
        return Principal(
            user_id=row["id"],
            username=row["username"],
            role=role,
            hosts=hosts,
            email=row["email"],
            session_id=session_id,
            pat_id=security.sha256_hex(pat_token) if pat_token else None,
            oauth_token_id=security.sha256_hex(oauth_token) if oauth_token else None,
            oauth_client_id=oauth_client_id,
        )

    async def _resolve_oauth_bearer(self, bearer: str) -> Principal | None:
        """Resolve an OAuth access token to its account principal, or ``None``.

        The token must be known, unexpired, unrevoked *and* audience-bound to this
        server's MCP resource URL (RFC 8707): vesta must only accept tokens issued
        specifically for it. The account's role/host scope becomes the principal's,
        so the same RBAC as PATs applies.
        """

        if self.oauth_store is None or self.user_store is None:
            return None
        row = await self.oauth_store.resolve_access_token(bearer)
        if row is None:
            return None
        expected = mcp_resource_url()
        if row["resource"] != expected:
            # A known, unexpired token bound to a different audience than this
            # server currently advertises — almost always a VESTA_PUBLIC_URL
            # mismatch (scheme/host/trailing slash). Log it so the operator can see
            # why an authorized client still fails to connect, instead of a silent
            # 401 (the token value itself is never logged).
            logger.warning(
                "oauth: rejecting token bound to resource %r; this server expects %r "
                "(check VESTA_PUBLIC_URL)",
                row["resource"],
                expected,
            )
            return None
        account = await self.user_store.get_enabled_row(row["user_id"])
        if account is None:
            return None
        return await self._principal_from_row(
            account, oauth_token=bearer, oauth_client_id=row["client_id"]
        )

    async def _resolve_principal(self, scope: dict) -> Principal | None:
        bearer = _bearer_from_headers(scope)
        if bearer:
            if self.user_store is not None:
                row = await self.user_store.resolve_pat(bearer)
                if row is not None:
                    return await self._principal_from_row(row, pat_token=bearer)
            oauth_principal = await self._resolve_oauth_bearer(bearer)
            if oauth_principal is not None:
                return oauth_principal
            if _token_valid(bearer, self.token):
                return _env_principal()
            return None
        cookie = _cookie_token(scope, self.cookie_name)
        if cookie:
            if self.user_store is not None:
                row = await self.user_store.resolve_session(cookie)
                if row is not None:
                    return await self._principal_from_row(row, session_id=cookie)
            # Legacy cookie that carried the shared token (from before accounts existed).
            if _token_valid(cookie, self.token):
                return _env_principal()
        return None

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        principal = await self._resolve_principal(scope)
        if principal is not None:
            scope["kenny_principal"] = principal
            await self.app(scope, receive, send)
            return

        if _is_public(path):
            await self.app(scope, receive, send)
            return

        if _is_api_or_mcp(path):
            # RFC 9728: point MCP clients at the protected-resource metadata so
            # they can discover the authorization server and start the OAuth flow.
            # Plain API callers keep the bare Bearer challenge.
            if path.startswith("/mcp"):
                prm = f'{public_base_url()}/.well-known/oauth-protected-resource'
                www_auth = f'Bearer resource_metadata="{prm}"'
            else:
                www_auth = "Bearer"
            response: Response = JSONResponse(
                {"error": "unauthorized", "detail": "authentication required"},
                status_code=401,
                headers={"WWW-Authenticate": www_auth},
            )
        else:
            response = RedirectResponse(url="/login", status_code=302)
        await response(scope, receive, send)


# -- login / setup pages ------------------------------------------------------

_PAGE_STYLE = """
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet"
  href="https://fonts.googleapis.com/css2?family=Sora:wght@300;400&family=Hanken+Grotesk:wght@400;500&family=IBM+Plex+Mono:wght@400;500&display=swap" />
<style>
  /* Deep Field, dark, tint K: the console's own tokens, inlined as hex because
     this page is served before the app's stylesheet is reachable. The webfonts
     are the console's three; every stack keeps a system fallback so an
     air-gapped deployment still renders a correct, if plainer, page. */
  :root {{ --void:#040811; --surface:#0a1120; --glass:#ffffff0d; --line:#d3deee33;
    --line-strong:#d3deee73; --ink:#f2f5fa; --ink-soft:#c3ccdb; --muted:#9aa7bd;
    --accent:#f1ae6b; --on-accent:#061022; --alert:#ff6b57; --ok:#7fe3c4;
    color-scheme:dark; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; min-height:100vh; display:grid; place-items:center; padding:48px 24px;
    font-family:'Hanken Grotesk', ui-sans-serif, system-ui, 'Segoe UI', sans-serif;
    font-size:15px; line-height:1.5; color:var(--ink);
    background:
      radial-gradient(900px 520px at 50% -10%, color-mix(in srgb, var(--accent) 16%, transparent), transparent 70%),
      var(--void);
    -webkit-font-smoothing:antialiased; }}
  .shell {{ position:relative; z-index:1; width:min(380px, 100%); }}
  /* The Deep Field core scene (``deepfield-scene.js`` on three.js) fills the
     viewport behind the form. Without WebGL or the scripts the radial glow of
     the scene element stays, which is the system's own fallback. */
  .ts-scene {{ position:fixed; inset:0; overflow:hidden; z-index:0;
    background:radial-gradient(closest-side, color-mix(in srgb, var(--accent) 16%, var(--void)),
      color-mix(in srgb, var(--accent) 5%, var(--void)) 55%, transparent), var(--void); }}
  /* On a wide screen the form moves left and the core sits right of it, in
     full view; below 960px the core stays centred behind the glass form. */
  @media (min-width:960px) {{
    body.has-scene {{ place-items:center start; padding-left:max(48px, 9vw); background:var(--void); }}
    .ts-scene {{ left:28%; }}
  }}
  .ts-scene canvas {{ position:absolute; inset:0; width:100%; height:100%; display:block; }}
  .ts-scene + .shell form {{ background:color-mix(in srgb, var(--surface) 72%, transparent);
    -webkit-backdrop-filter:blur(14px); backdrop-filter:blur(14px); }}
  .brand {{ display:flex; align-items:center; gap:12px; margin-bottom:28px; color:var(--accent); }}
  .brand img {{ flex:none; }}
  .brand .name {{ font-family:'Sora', ui-sans-serif, system-ui, sans-serif; font-weight:300;
    font-size:28px; line-height:1; color:var(--ink); }}
  .brand .sub {{ font-family:'IBM Plex Mono', ui-monospace, monospace; font-size:11px;
    letter-spacing:0.12em; text-transform:uppercase; color:var(--muted); margin-top:4px; }}
  form {{ background:var(--surface); border:1px solid var(--line); border-radius:20px;
    padding:28px; text-align:left; }}
  /* Each label and its input share a .field wrapper. Password managers read the
     text beside a field as its label; without the wrapper the next field's label
     ("2FA code") reads as the password field's own, and Bitwarden then skips the
     password field as a one-time-code input. */
  .field {{ margin-top:18px; }}
  .field:first-of-type {{ margin-top:0; }}
  label {{ font-family:'IBM Plex Mono', ui-monospace, monospace; font-size:11px;
    letter-spacing:0.12em; text-transform:uppercase; color:var(--muted);
    display:block; margin:0 0 6px; }}
  label .opt {{ text-transform:none; letter-spacing:0; }}
  input {{ width:100%; height:44px; padding:0 12px; border:1px solid var(--line-strong);
    border-radius:12px; background:var(--void); color:var(--ink); font:inherit; font-size:15px;
    transition:border-color 120ms ease; }}
  input::placeholder {{ color:var(--muted); opacity:1; }}
  input:focus {{ outline:none; border-color:var(--ink); }}
  button {{ margin-top:24px; width:100%; height:44px; border-radius:999px; border:1px solid var(--accent);
    background:var(--accent); color:var(--on-accent); font:inherit; font-size:15px; font-weight:500;
    cursor:pointer; transition:background 120ms ease, border-color 120ms ease; }}
  button:hover {{ background:color-mix(in srgb, var(--accent) 86%, var(--ink)); }}
  /* The secondary decision (Deny on the consent page): an outlined pill. */
  button.ghost {{ margin-top:10px; background:transparent; color:var(--ink);
    border-color:var(--line-strong); }}
  button.ghost:hover {{ background:transparent; border-color:var(--ink); }}
  .err {{ color:var(--alert); margin:14px 0 0; font-size:14px; }}
  .muted {{ color:var(--ink-soft); font-size:14px; margin-top:14px; }}
  .foot {{ font-family:'IBM Plex Mono', ui-monospace, monospace; font-size:11px;
    color:var(--muted); margin-top:18px; text-align:center; }}
  @media (prefers-reduced-motion:reduce) {{ input, button {{ transition:none; }} }}
</style>
"""

# The Deep Field mark, filled with ``currentColor`` so the accent comes from the
# wrapper: the same drawing as the console's sidebar (``Monogram``), so the
# sign-in page and the app it opens read as one object.
_MARK_SVG = (
    '<svg viewBox="0 0 64 64" width="36" height="36" fill="currentColor" aria-hidden="true">'
    '<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="M32 32L32.0 31.9L31.9 31.7L31.8 31.3L31.8 30.7L31.8 30.1L31.9 29.2L32.2 28.3L32.5 27.4L33.1 26.4L33.8 25.4L34.6 24.4L35.6 23.6L36.7 22.9L37.9 22.3L39.1 21.9L40.4 21.8L41.7 21.8L42.9 22.1L44.0 22.5L45.0 23.2L45.8 24.0L46.4 25.0L46.8 26.1L46.9 27.2L46.8 28.4L46.5 29.5L46.0 30.6L45.2 31.7L44.3 32.6L43.2 33.3L42.1 33.9L40.8 34.4L39.6 34.6L38.3 34.7L37.1 34.6L36.0 34.4L35.0 34.1L34.1 33.8L33.4 33.3L32.9 32.9L32.4 32.6L32.2 32.3L32.0 32.1ZM32 32L32.0 31.9L31.8 31.7L31.6 31.4L31.1 31.1L30.6 30.7L29.9 30.2L29.0 29.9L28.0 29.6L26.9 29.4L25.7 29.3L24.4 29.4L23.2 29.6L21.9 30.1L20.8 30.7L19.7 31.4L18.8 32.3L18.0 33.4L17.5 34.5L17.2 35.6L17.1 36.8L17.2 37.9L17.6 39.0L18.2 40.0L19.0 40.8L20.0 41.5L21.1 41.9L22.3 42.2L23.6 42.2L24.9 42.1L26.1 41.7L27.3 41.1L28.4 40.4L29.4 39.6L30.2 38.6L30.9 37.6L31.5 36.6L31.8 35.7L32.1 34.8L32.2 33.9L32.2 33.3L32.2 32.7L32.1 32.3L32.0 32.1ZM32 32L31.9 31.9L31.8 31.5L31.7 30.8L31.6 29.8L31.7 28.6L31.9 27.2L32.3 25.6L33.0 23.9L33.9 22.1L35.1 20.4L36.6 18.8L38.3 17.3L40.2 16.0L42.3 15.1L44.5 14.4L46.7 14.1L48.9 14.2L51.0 14.6L53.0 15.4L54.7 16.6L56.1 18.0L57.2 19.7L57.8 21.6L58.1 23.6L58.0 25.7L57.4 27.7L56.5 29.6L55.2 31.4L53.5 33.0L51.7 34.3L49.6 35.4L47.5 36.1L45.2 36.6L43.0 36.7L40.9 36.6L39.0 36.2L37.2 35.7L35.7 35.1L34.5 34.4L33.5 33.6L32.8 33.0L32.3 32.5L32.1 32.1ZM32 32L31.9 31.9L31.7 31.5L31.2 31.0L30.5 30.4L29.5 29.6L28.3 28.9L26.8 28.3L25.0 27.8L23.1 27.4L21.0 27.3L18.8 27.4L16.5 27.9L14.4 28.6L12.3 29.7L10.5 31.0L8.8 32.6L7.5 34.4L6.6 36.3L6.0 38.3L5.9 40.4L6.2 42.4L6.8 44.3L7.9 46.0L9.3 47.4L11.0 48.6L13.0 49.4L15.1 49.8L17.3 49.9L19.5 49.6L21.7 48.9L23.8 48.0L25.7 46.7L27.4 45.2L28.9 43.6L30.1 41.9L31.0 40.1L31.7 38.4L32.1 36.8L32.3 35.4L32.4 34.2L32.3 33.2L32.2 32.5L32.1 32.1Z"></path>'
    '<path d="M27.7 24.7L16.4 5.2A31 31 0 0 1 20.5 3.2L28.8 24.1A8.5 8.5 0 0 0 27.7 24.7ZM36.3 39.3L47.6 58.8A31 31 0 0 1 43.5 60.8L35.2 39.9A8.5 8.5 0 0 0 36.3 39.3Z"></path>'
    '<circle cx="32" cy="32" r="5"></circle>'
    "</svg>"
)

_LOGIN_HTML = (
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>vesta — sign in</title>
<link rel="icon" type="image/svg+xml" href="/assets/vesta-favicon.svg" />
"""
    + _PAGE_STYLE
    + """</head>
<body class="has-scene">
 <div class="ts-scene" data-scene="core" data-theme="dark" data-tint="k" aria-hidden="true"></div>
 <div class="shell">
  <div class="brand">"""
    + _MARK_SVG
    + """
    <div><div class="name">vesta</div><div class="sub">Sign in</div></div>
  </div>
  <form method="post" action="/login">
    <div class="field">
      <label for="username">Username</label>
      <input id="username" type="text" name="username" placeholder="username" autofocus
        autocomplete="username" />
    </div>
    <div class="field">
      <label for="password">Password</label>
      <input id="password" type="password" name="password" placeholder="password"
        autocomplete="current-password" />
    </div>
    <div class="field">
      <label for="totp">2FA code <span class="opt">(if enabled)</span></label>
      <input id="totp" type="text" name="totp" placeholder="123456" inputmode="numeric"
        autocomplete="one-time-code" />
    </div>
    {next_field}
    <button type="submit">Sign in</button>
    {msg}
  </form>
  <div class="foot">Session ends {ttl} after sign-in</div>
 </div>
 <script src="/assets/three.min.js" defer></script>
 <script src="/assets/deepfield-scene.js" defer></script>
</body></html>"""
)


def _safe_next(raw: str | None) -> str:
    """Sanitize a ``next`` redirect target to a safe in-app path.

    Only a relative path that begins the OAuth authorize flow is allowed;
    absolute URLs and protocol-relative ``//host`` values are rejected so the
    login form can never be turned into an open redirect.
    """

    if not raw:
        return ""
    if raw.startswith("/authorize") and not raw.startswith("//"):
        return raw
    return ""


def _ttl_human(secs: int) -> str:
    """Render a TTL in whatever whole unit fits it cleanly, e.g. ``"7 days"``.

    ``VESTA_SESSION_TTL_SECS`` is free-form seconds, so the footer copy has to
    cope with a value that is not a whole number of days (an operator could set
    it to an hour for testing) without printing something like "0 days".
    """

    for unit_secs, name in ((86400, "day"), (3600, "hour"), (60, "minute")):
        if secs % unit_secs == 0:
            n = secs // unit_secs
            return f"{n} {name}" + ("" if n == 1 else "s")
    return f"{secs} seconds"


def _login_page(msg: str = "", next_val: str = "") -> str:
    """Render the login page, carrying a validated ``next`` target through POST."""

    from html import escape

    field = (
        f'<input type="hidden" name="next" value="{escape(next_val)}" />'
        if next_val
        else ""
    )
    return _LOGIN_HTML.format(
        msg=msg, next_field=field, ttl=_ttl_human(_session_ttl_secs())
    )

_SETUP_HTML = (
    """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>vesta — first-run setup</title>
<link rel="icon" type="image/svg+xml" href="/assets/vesta-favicon.svg" />
"""
    + _PAGE_STYLE
    + """</head>
<body>
 <div class="shell">
  <div class="brand">"""
    + _MARK_SVG
    + """
    <div><div class="name">vesta</div><div class="sub">Create administrator</div></div>
  </div>
  <form method="post" action="/setup">
    <p class="muted" style="margin-top:0">
      This is the first account on this server. It becomes the superuser.
    </p>
    <div class="field">
      <label for="username">Username</label>
      <input id="username" type="text" name="username" placeholder="username" autofocus
        autocomplete="username" />
    </div>
    <div class="field">
      <label for="password">Password</label>
      <input id="password" type="password" name="password" placeholder="password"
        autocomplete="new-password" />
    </div>
    <div class="field">
      <label for="email">Email <span class="opt">(optional)</span></label>
      <input id="email" type="email" name="email" placeholder="you@example.com"
        autocomplete="email" />
    </div>
    <button type="submit">Create &amp; sign in</button>
    {msg}
  </form>
 </div>
</body></html>"""
)


def _tls_enabled() -> bool:
    """Whether the deployment is behind TLS (set the ``secure`` cookie flag)."""

    return os.environ.get("VESTA_TLS", "").strip() in ("1", "true", "True", "yes")


def _session_ttl_secs() -> int:
    raw = os.environ.get("VESTA_SESSION_TTL_SECS", "").strip()
    if not raw:
        return _DEFAULT_SESSION_TTL_SECS
    try:
        return max(60, int(raw))
    except ValueError:
        return _DEFAULT_SESSION_TTL_SECS


class LoginRateLimiter:
    """In-memory per-IP login throttle (dev-grade, like ``ShareLinks``/``CallLog``).

    ``/login`` is unauthenticated by design, so without a limiter passwords can be
    brute-forced online (CWE-307). After ``max_attempts`` consecutive failures
    from one client IP, that IP is locked out for ``lockout_secs``; a successful
    login clears its counter. Bounds are read from the environment at construction
    so a deployment can tune them.
    """

    def __init__(
        self,
        *,
        max_attempts: int | None = None,
        lockout_secs: float | None = None,
        clock=time.monotonic,
    ) -> None:
        self.max_attempts = (
            max_attempts
            if max_attempts is not None
            else int(os.environ.get("VESTA_LOGIN_MAX_ATTEMPTS", "5"))
        )
        self.lockout_secs = (
            lockout_secs
            if lockout_secs is not None
            else float(os.environ.get("VESTA_LOGIN_LOCKOUT_SECS", "60"))
        )
        self._clock = clock
        self._fails: dict[str, int] = {}
        self._locked_until: dict[str, float] = {}

    def retry_after(self, ip: str) -> float | None:
        """Seconds the IP must wait, or ``None`` if it may attempt now."""

        until = self._locked_until.get(ip)
        if until is None:
            return None
        remaining = until - self._clock()
        if remaining <= 0:
            self._locked_until.pop(ip, None)
            self._fails.pop(ip, None)
            return None
        return remaining

    def record_failure(self, ip: str) -> None:
        self._fails[ip] = self._fails.get(ip, 0) + 1
        if self._fails[ip] >= self.max_attempts:
            self._locked_until[ip] = self._clock() + self.lockout_secs

    def reset(self, ip: str) -> None:
        self._fails.pop(ip, None)
        self._locked_until.pop(ip, None)


def _set_session_cookie(resp: Response, cookie_name: str, sid: str) -> None:
    resp.set_cookie(
        cookie_name,
        sid,
        httponly=True,
        samesite="lax",
        secure=_tls_enabled(),
        path="/",
        max_age=_session_ttl_secs(),
    )


def build_auth_routes(
    token: str | list[str],
    *,
    user_store: "UserStore | None" = None,
    cookie_name: str = COOKIE_NAME,
    registry: "AgentRegistry | None" = None,
) -> list[Route]:
    """Login / setup / logout routes (public; the middleware exempts them).

    ``registry`` is optional so a test can build these routes alone; when it is
    supplied, logging out also releases the caller's active-agent slot.
    """

    limiter = LoginRateLimiter()

    async def login(request: Request) -> Response:
        if request.method == "POST":
            ip = request.client.host if request.client else "unknown"
            form = await request.form()
            username = str(form.get("username", "")).strip()
            password = str(form.get("password", ""))
            totp = str(form.get("totp", "")).strip()
            # Carry a validated OAuth ``next`` target through the POST so a signed-out
            # /authorize request resumes after login.
            next_val = _safe_next(str(form.get("next", "")))

            # Throttle per (client IP, username): behind a shared NAT (a whole
            # family on one public IP) one member's failures must not lock out the
            # others (CWE-307). The real client IP requires uvicorn proxy-header
            # trust in production (see main.run / VESTA_FORWARDED_ALLOW_IPS).
            limiter_key = f"{ip}|{username}"
            retry = limiter.retry_after(limiter_key)
            if retry is not None:
                resp = HTMLResponse(
                    _login_page(
                        msg='<p class="err">Too many attempts. Try again later.</p>',
                        next_val=next_val,
                    ),
                    status_code=429,
                )
                resp.headers["Retry-After"] = str(int(retry) + 1)
                return resp

            row = None
            if user_store is not None:
                row = await user_store.verify_login(username, password)
            if row is not None:
                secret = row["totp_secret"]
                if secret and not security.verify_totp(secret, totp):
                    limiter.record_failure(limiter_key)
                    logger.warning("failed 2FA for %s from %s", username, ip)
                    return HTMLResponse(
                        _login_page(
                            msg='<p class="err">Invalid 2FA code.</p>',
                            next_val=next_val,
                        ),
                        status_code=401,
                    )
                limiter.reset(limiter_key)
                sid = await user_store.create_session(
                    row["id"],
                    ttl_secs=_session_ttl_secs(),
                    ip=ip,
                    user_agent=request.headers.get("user-agent"),
                )
                resp = RedirectResponse(url=next_val or "/", status_code=303)
                _set_session_cookie(resp, cookie_name, sid)
                return resp
            limiter.record_failure(limiter_key)
            logger.warning("failed login for %r from %s", username, ip)
            return HTMLResponse(
                _login_page(
                    msg='<p class="err">Invalid credentials.</p>', next_val=next_val
                ),
                status_code=401,
            )

        # GET: first-run installs have no accounts yet → send to setup.
        if user_store is not None and await user_store.count_users() == 0:
            return RedirectResponse(url="/setup", status_code=302)
        return HTMLResponse(_login_page(next_val=_safe_next(request.query_params.get("next"))))

    async def setup(request: Request) -> Response:
        # Only usable to bootstrap the very first (superuser) account.
        if user_store is None:
            return RedirectResponse(url="/login", status_code=302)
        if await user_store.count_users() > 0:
            if request.method == "POST":
                return JSONResponse(
                    {"error": "already_configured"}, status_code=409
                )
            return RedirectResponse(url="/login", status_code=302)

        if request.method == "POST":
            form = await request.form()
            username = str(form.get("username", "")).strip()
            password = str(form.get("password", ""))
            email = str(form.get("email", "")).strip() or None
            if not username or not password:
                return HTMLResponse(
                    _SETUP_HTML.format(
                        msg='<p class="err">Username and password are required.</p>'
                    ),
                    status_code=400,
                )
            user = await user_store.create_user(
                username, password, "superuser", email=email
            )
            sid = await user_store.create_session(
                user["id"],
                ttl_secs=_session_ttl_secs(),
                ip=request.client.host if request.client else None,
                user_agent=request.headers.get("user-agent"),
            )
            resp = RedirectResponse(url="/", status_code=303)
            _set_session_cookie(resp, cookie_name, sid)
            logger.info("first-run setup created superuser %r", username)
            return resp

        return HTMLResponse(_SETUP_HTML.format(msg=""))

    async def logout(request: Request) -> Response:
        if user_store is not None:
            sid = request.cookies.get(cookie_name)
            if sid:
                await user_store.delete_session(sid)
                # Release the per-caller active-agent selection keyed on this
                # session (``Principal.active_key``). Without it the
                # registry keeps a slot for a session that no longer exists —
                # the same leak the credential-rotation paths close, and what
                # ``AgentRegistry.clear``'s own docstring means by "on logout".
                if registry is not None:
                    registry.clear(f"s:{sid}")
        resp = RedirectResponse(url="/login", status_code=303)
        resp.delete_cookie(cookie_name, path="/")
        return resp

    return [
        Route("/login", login, methods=["GET", "POST"]),
        Route("/setup", setup, methods=["GET", "POST"]),
        Route("/logout", logout),
    ]
