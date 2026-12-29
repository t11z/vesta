"""Outbound operator notifications: ntfy and a generic JSON webhook.

Alert delivery is best-effort by design: a dead or slow
notification target must never stall or kill the evaluation loop, so every
``send`` swallows and logs transport errors. With no channel configured, alert
evaluation still runs and records history, it just pushes nothing.

Which channels exist is *resolved per dispatch*, not captured at startup.
:class:`NotifierProvider` reads the three channel keys
(``VESTA_NTFY_URL``, ``VESTA_NTFY_TOKEN``, ``VESTA_WEBHOOK_URL``) through :class:`~vesta_server.config.Settings`
when one is wired — which resolves DB override > env var > default itself — and
falls back to reading the environment directly when it is not, so a server
constructed without a settings layer behaves exactly as it did before. The
built channels are memoised against the resolved values, so the common case
(nothing changed) costs one dict lookup per key and no object construction.

*Whether* a notification interrupts anyone is its ``route``:
``push`` goes to the human channels now, ``daily`` waits for the daily
summary, ``record`` stays in history and the ticket queue. The human channel
(ntfy) receives ``push`` only; the generic webhook is a machine integration
point and receives every route, labelled, to filter for itself.

``client_factory`` is injected so tests can supply an ``httpx.MockTransport``
(same pattern as ``webfilter.ExternalListCache``).
"""

from __future__ import annotations

import base64
import logging
import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Protocol

import httpx

logger = logging.getLogger("vesta.notify")

_SEND_TIMEOUT_S = 15.0

#: Every value ``Notification.route`` may take.
ROUTES: tuple[str, ...] = ("push", "daily", "record")

ClientFactory = Callable[[], httpx.AsyncClient]


@dataclass
class Notification:
    """One operator-facing message, channel-agnostic."""

    title: str
    body: str
    priority: str = "default"  # ntfy scale: "low" | "default" | "high" | "urgent"
    tags: list[str] = field(default_factory=list)
    agent_id: str | None = None
    kind: str = "alert"  # "alert" | "recovery" | "change" | "digest" | "test" | "steward"
    # -- structured discriminator for auto-ticket rules (ticket_rules.py) ------
    # ``kind`` says whether this is a genuine alert vs. a recovery/change/digest;
    # ``event_type``/``sections`` say *which* alert, so an operator rule can name
    # it without parsing the free-text ``body``. Both default to empty so every
    # existing construction site (and every notifier that ignores them) keeps
    # working unchanged -- an empty ``event_type`` matches no rule and falls
    # through to the coded default in ``ticket_rules.decide``.
    event_type: str = ""  # "health" | "offline" | "disk_forecast" | "hardware_forecast" | "change" | "digest"
    # section name -> the severity this notification is about ("warn"/"crit"),
    # or "" for a producer with no severity axis (e.g. an inventory change).
    # Empty dict means "no per-section subject": the notification is about
    # the host rather than any section of it (offline, digest).
    sections: dict[str, str] = field(default_factory=dict)
    # Who this interrupts: "push" reaches the human channels now,
    # "daily" is held for the daily summary, "record" only lands in history and
    # the ticket queue. Routing decides interruption; ticket_rules decides work.
    route: str = "push"
    # ``body`` rendered as markdown with links (the digest preview shows it);
    # empty means only ``body`` exists.
    markdown: str = ""


class Notifier(Protocol):
    """A delivery channel for :class:`Notification`."""

    name: str

    async def send(self, notification: Notification) -> str | None:
        """Deliver ``notification``; never raises.

        Returns ``None`` on delivery, or a short reason it failed — which only
        a caller that reports back to a person (the dashboard's test send)
        looks at; alert delivery stays best-effort either way.
        """
        ...


class _HttpNotifier:
    """Shared httpx plumbing for the concrete channels."""

    name = "http"

    def __init__(self, url: str, *, client_factory: ClientFactory | None = None) -> None:
        self._url = url
        self._client_factory = client_factory

    def _make_client(self) -> httpx.AsyncClient:
        if self._client_factory is not None:
            return self._client_factory()
        return httpx.AsyncClient()

    async def _post(self, **kwargs: object) -> str | None:
        error, _resp = await self._request("POST", self._url, **kwargs)
        return error

    async def _request(
        self, method: str, url: str, **kwargs: object
    ) -> tuple[str | None, httpx.Response | None]:
        try:
            async with self._make_client() as client:
                resp = await client.request(method, url, timeout=_SEND_TIMEOUT_S, **kwargs)
            if resp.status_code >= 400:
                logger.warning("%s notify returned %s", self.name, resp.status_code)
                return f"HTTP {resp.status_code}", resp
        except Exception as exc:  # noqa: BLE001 - delivery is best-effort
            logger.warning("%s notify failed: %s", self.name, exc)
            return str(exc) or type(exc).__name__, None
        return None, resp


def _header_text(value: str) -> str:
    """``value`` as an HTTP header can carry it, on one line.

    Titles hold text from hosts and from the health rules ("97°C", an umlaut, a
    truncation "…"), while ``httpx`` only sends ASCII header text and refuses line
    breaks. Anything but printable ASCII is sent as an RFC 2047 encoded word,
    which ntfy decodes.
    """

    text = " ".join(value.split())
    if text.isascii() and text.isprintable():
        return text
    encoded = base64.b64encode(text.encode("utf-8")).decode("ascii")
    return f"=?UTF-8?B?{encoded}?="


class NtfyNotifier(_HttpNotifier):
    """POST to an ntfy topic URL (https://ntfy.sh/<topic> or self-hosted)."""

    name = "ntfy"

    def __init__(
        self,
        url: str,
        token: str | None = None,
        *,
        client_factory: ClientFactory | None = None,
    ) -> None:
        super().__init__(url, client_factory=client_factory)
        self._token = token

    async def send(self, notification: Notification) -> str | None:
        headers = {
            "Title": _header_text(notification.title),
            "Priority": notification.priority,
        }
        if notification.tags:
            headers["Tags"] = ",".join(notification.tags)
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        return await self._post(content=notification.body.encode("utf-8"), headers=headers)


class WebhookNotifier(_HttpNotifier):
    """POST a JSON payload to a generic operator-configured webhook URL."""

    name = "webhook"
    # A machine consumer: it gets every route, labelled, and filters itself.
    receives_all_routes = True

    async def send(self, notification: Notification) -> str | None:
        return await self._post(
            json={
                "kind": notification.kind,
                "route": notification.route,
                "title": notification.title,
                "body": notification.body,
                "priority": notification.priority,
                "tags": notification.tags,
                "agent_id": notification.agent_id,
                "event_type": notification.event_type,
                "sections": notification.sections,
                "at": datetime.now(timezone.utc).isoformat(),
            }
        )


def public_link_base() -> str:
    """The dashboard origin a link in a chat message may point at, or ``""``.

    Only an explicitly configured ``VESTA_PUBLIC_URL`` counts: the localhost
    fallback ``urls.public_base_url`` uses for development is a dead link on
    the phone that reads the message.
    """

    return os.environ.get("VESTA_PUBLIC_URL", "").strip().rstrip("/")


# -- channel configuration -----------------------------------------

# The three keys that decide which channels exist, in catalog order. Each is a
# ``live`` setting in ``config.CATALOG`` and each is ``sensitive`` there: a
# webhook or ntfy topic URL is bearer-equivalent, so it is never serialised
# back out of the settings API.
CHANNEL_KEYS: tuple[str, ...] = (
    "VESTA_NTFY_URL",
    "VESTA_NTFY_TOKEN",
    "VESTA_WEBHOOK_URL",
)


class SettingsReader(Protocol):
    """The one method this module needs from :class:`~vesta_server.config.Settings`."""

    def get(self, key: str) -> Any: ...


@dataclass(frozen=True)
class ChannelConfig:
    """The resolved channel values — also the memoisation key for the provider."""

    ntfy_url: str = ""
    ntfy_token: str = ""
    webhook_url: str = ""


def _channel_value(key: str, settings: SettingsReader | None, env: Mapping[str, str]) -> str:
    """Resolve one channel key: settings when wired, else the environment.

    A wired ``Settings`` is authoritative and already layers DB override > env
    var > default, so its answer is used verbatim — including an empty one.
    That is what makes clearing a field in the dashboard actually turn a
    channel off instead of silently falling back to whatever the environment
    still holds. ``env`` is consulted only when there is no settings layer at
    all (direct construction, tests) or when the lookup fails.
    """

    if settings is not None:
        try:
            value = settings.get(key)
        except Exception:  # noqa: BLE001 - an unknown key must not kill delivery
            logger.warning("settings lookup for %s failed; reading the environment", key)
        else:
            return "" if value is None else str(value).strip()
    return (env.get(key) or "").strip()


def resolve_channels(
    *,
    settings: SettingsReader | None = None,
    env: Mapping[str, str] | None = None,
) -> ChannelConfig:
    """Read the three channel keys into an immutable, comparable snapshot."""

    env_map = env if env is not None else os.environ
    return ChannelConfig(*(_channel_value(key, settings, env_map) for key in CHANNEL_KEYS))


def build_notifiers(
    config: ChannelConfig, *, client_factory: ClientFactory | None = None
) -> list[Notifier]:
    """Construct the channels a :class:`ChannelConfig` describes (possibly none)."""

    notifiers: list[Notifier] = []
    if config.ntfy_url:
        notifiers.append(
            NtfyNotifier(
                config.ntfy_url, config.ntfy_token or None, client_factory=client_factory
            )
        )
    if config.webhook_url:
        notifiers.append(WebhookNotifier(config.webhook_url, client_factory=client_factory))
    return notifiers


# POSSIBLY DEAD: no production caller remains — main.py wires NotifierProvider
# instead. Only tests call this directly.
def load_notifiers(
    *,
    settings: SettingsReader | None = None,
    env: Mapping[str, str] | None = None,
    client_factory: ClientFactory | None = None,
) -> list[Notifier]:
    """Build the configured channels once (possibly empty).

    One-shot convenience over :func:`resolve_channels` + :func:`build_notifiers`.
    Called with no arguments it reads the environment directly. The alert loop uses :class:`NotifierProvider` instead — a list
    built here is frozen at the moment of the call and would not see a later
    settings change.
    """

    return build_notifiers(
        resolve_channels(settings=settings, env=env), client_factory=client_factory
    )


class NotifierProvider:
    """Resolves the delivery channels on every call, memoised on their values.

    Handed to :class:`~vesta_server.alerting.AlertEngine` instead of a list, so
    a channel the operator adds, changes or clears from the dashboard applies
    to the very next dispatch — no restart, no re-composition. Construction is
    skipped whenever the resolved :class:`ChannelConfig` is unchanged, so the
    steady-state cost per alert is three settings lookups (dict reads) and a
    dataclass comparison.

    Not thread-safe and does not need to be: the server is a single process on
    one event loop, and ``current()`` never awaits.
    """

    def __init__(
        self,
        *,
        settings: SettingsReader | None = None,
        env: Mapping[str, str] | None = None,
        client_factory: ClientFactory | None = None,
    ) -> None:
        self._settings = settings
        self._env = env
        self._client_factory = client_factory
        self._config: ChannelConfig | None = None
        self._notifiers: list[Notifier] = []

    def current(self) -> list[Notifier]:
        """The channels configured right now (possibly none)."""

        try:
            config = resolve_channels(settings=self._settings, env=self._env)
        except Exception:  # noqa: BLE001 - delivery stays best-effort
            logger.exception("resolving the alert channels failed; keeping the last known set")
            return list(self._notifiers)
        if config != self._config:
            self._config = config
            self._notifiers = build_notifiers(config, client_factory=self._client_factory)
            logger.info(
                "alert delivery channels: %s",
                ", ".join(n.name for n in self._notifiers) or "none configured",
            )
        return list(self._notifiers)

    def __call__(self) -> list[Notifier]:
        return self.current()
