"""Official snooker.org JSON API adapter (pluggable; opt-in).

Endpoints documented by snooker.org (https://api.snooker.org/):
    ?t=5&s=<season>&tr=main      events of a season
    ?t=6&e=<event_id>            matches / results of an event
    ?rt=MoneyRankings&s=<season> money ranking list

Every request must carry an approved ``X-Requested-By`` header. Contact
webmaster@snooker.org to register your application before enabling automated
access. Without it the API answers HTTP 401/403 (observed on 2026-12-20).

This adapter implements transport, auth header handling, probing and endpoint
helpers. Turning raw API payloads into our normalised tables (template 35/42/43
equivalents) needs a real approved payload to validate field names — until then
``collect()`` raises ``ApiAdapterIncomplete`` and the builder falls back to the
HTML source, which is the reference implementation for the £0 reconciliation.
"""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from typing import Any, Callable

from .. import config
from ..fetch import Fetcher
from .base import (
    ApiAdapterIncomplete,
    ApiNotConfigured,
    ApiUnavailable,
    DataSource,
    SourceBundle,
)

Transport = Callable[[str, dict[str, str], float], tuple[int, bytes]]


def _default_transport(url: str, headers: dict[str, str], timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(getattr(resp, "status", 200)), resp.read()
    except urllib.error.HTTPError as exc:
        return int(exc.code), exc.read() or b""
    except urllib.error.URLError as exc:
        raise ApiUnavailable(f"API network error for {url}: {exc.reason}") from exc
    except TimeoutError as exc:
        raise ApiUnavailable(f"API timeout for {url}") from exc


class ApiSource(DataSource):
    name = "api"

    def __init__(
        self,
        requested_by: str | None = None,
        timeout: float = config.REQUEST_TIMEOUT,
        transport: Transport | None = None,
        season_hint: int = 2026,
    ):
        self.requested_by = (requested_by if requested_by is not None else config.API_REQUESTED_BY).strip()
        self.timeout = timeout
        self.transport = transport or _default_transport
        self.season_hint = season_hint
        self._last_request: float | None = None

    # -- plumbing -----------------------------------------------------------
    def configured(self) -> bool:
        return bool(self.requested_by)

    def headers(self) -> dict[str, str]:
        h = {
            "User-Agent": config.USER_AGENT,
            "Accept": "application/json",
        }
        if self.requested_by:
            h["X-Requested-By"] = self.requested_by
        return h

    def _url(self, query: str) -> str:
        return f"{config.SNOOKER_API_URL}?{query}"

    def _get_json(self, query: str) -> Any:
        if not self.configured():
            raise ApiNotConfigured(
                f"official API requires an approved X-Requested-By header; set {config.API_REQUESTED_BY_ENV} "
                "(apply via webmaster@snooker.org)"
            )
        if self._last_request is not None:
            elapsed = time.monotonic() - self._last_request
            if elapsed < config.MIN_REQUEST_INTERVAL:
                time.sleep(config.MIN_REQUEST_INTERVAL - elapsed)
        url = self._url(query)
        try:
            status, body = self.transport(url, self.headers(), self.timeout)
        finally:
            self._last_request = time.monotonic()
        if status in (401, 403):
            raise ApiUnavailable(f"HTTP {status}: X-Requested-By was rejected for {url}")
        if status != 200:
            raise ApiUnavailable(f"HTTP {status} for {url}")
        try:
            return json.loads(body.decode("utf-8", errors="replace"))
        except json.JSONDecodeError as exc:
            raise ApiUnavailable(f"Non-JSON response from {url}: {exc}") from exc

    # -- endpoints ----------------------------------------------------------
    def fetch_events(self, season: int) -> Any:
        return self._get_json(f"t=5&s={season}&tr=main")

    def fetch_matches(self, event_id: int) -> Any:
        return self._get_json(f"t=6&e={event_id}")

    def fetch_money_rankings(self, season: int) -> Any:
        return self._get_json(f"rt=MoneyRankings&s={season}")

    # -- adapter entry points ------------------------------------------------
    def probe(self, season: int | None = None) -> dict[str, Any]:
        """Check configuration / reachability for meta.json (never raises)."""
        info: dict[str, Any] = {
            "configured": self.configured(),
            "headerEnv": config.API_REQUESTED_BY_ENV,
            "reachable": None,
            "status": "not_configured",
            "lastError": None,
            "endpoints": [
                "?t=5&s=<season>&tr=main",
                "?t=6&e=<event_id>",
                "?rt=MoneyRankings&s=<season>",
            ],
        }
        if not self.configured():
            return info
        try:
            payload = self.fetch_events(season or self.season_hint)
            info["reachable"] = True
            info["status"] = "reachable"
            info["eventsPayloadType"] = type(payload).__name__
        except (ApiUnavailable, ApiNotConfigured) as exc:
            info["reachable"] = False
            info["status"] = "unavailable"
            info["lastError"] = str(exc)
        return info

    def collect(self, fetcher: Fetcher) -> SourceBundle:
        """Normalise API payloads into a SourceBundle.

        Not enabled yet: the HTML pages remain the reference implementation for
        the live provisional / end-of-season / one-year tables and the £0
        reconciliation. Calling this either explains the missing configuration,
        reports the API rejection, or reports that mapping is still pending.
        """
        if not self.configured():
            raise ApiNotConfigured(
                f"official API adapter is not configured; export {config.API_REQUESTED_BY_ENV} "
                "with a value approved by webmaster@snooker.org, or use the default --source html"
            )
        events = self.fetch_events(self.season_hint)  # raises ApiUnavailable on 401/403/network
        raise ApiAdapterIncomplete(
            "api.snooker.org responded, but the JSON->normalised mapping has not been validated against an "
            f"approved payload yet (events payload type: {type(events).__name__}). "
            "Keep --source html for production data; extend ApiSource.collect() once approved access is granted."
        )
