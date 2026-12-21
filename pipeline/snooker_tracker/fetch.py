"""Polite HTTP fetcher with caching, rate limiting and offline-fixture mode."""

from __future__ import annotations

import hashlib
import os
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from . import config
from .parse import generated_at


class FetchError(RuntimeError):
    """Raised when a live request fails or returns an unusable response."""


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def beijing_iso(dt: datetime) -> str:
    from datetime import timedelta
    bj = dt.astimezone(timezone.utc) + timedelta(hours=8)
    return bj.strftime("%Y-%m-%dT%H:%M:%S+08:00")


@dataclass
class FetchedDoc:
    key: str
    url: str
    path: Path
    fetched_at_utc: str
    bytes_len: int
    sha256: str
    generated_at_utc: str | None
    from_offline: bool = False
    from_cache: bool = False

    def read_bytes(self) -> bytes:
        return self.path.read_bytes()

    def read_html(self) -> str:
        return self.read_bytes().decode("utf-8", errors="replace")

    def meta(self) -> dict:
        out = {
            "key": self.key,
            "url": self.url,
            "fetchedAtUtc": self.fetched_at_utc,
            "generatedAtUtc": self.generated_at_utc,
            "bytes": self.bytes_len,
            "sha256": self.sha256,
        }
        if self.from_cache:
            out["fromCache"] = True
        return out


@dataclass
class Fetcher:
    """Fetches URLs into a cache directory; in offline mode reads local fixtures instead.

    Proxy: urllib honours HTTP_PROXY / HTTPS_PROXY / ALL_PROXY from the environment,
    so users behind Clash & co. only need to export those variables.
    """

    cache_dir: Path = config.DEFAULT_CACHE_DIR
    offline_dir: Path | None = None
    offline_names: dict[str, str] = field(default_factory=dict)
    min_interval: float = config.MIN_REQUEST_INTERVAL
    timeout: float = config.REQUEST_TIMEOUT
    user_agent: str = config.USER_AGENT
    _last_request: float | None = field(default=None, repr=False)

    # -- offline ------------------------------------------------------------
    def offline_path(self, key: str) -> Path:
        assert self.offline_dir is not None
        name = self.offline_names.get(key, f"{key}.html")
        return self.offline_dir / name

    def _load_offline(self, key: str, url: str) -> FetchedDoc:
        path = self.offline_path(key)
        if not path.exists():
            raise FetchError(f"offline fixture missing for {key!r}: {path}")
        raw = path.read_bytes()
        mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
        return FetchedDoc(
            key=key, url=url, path=path, fetched_at_utc=iso_z(mtime),
            bytes_len=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
            generated_at_utc=generated_at(raw), from_offline=True,
        )

    # -- live ---------------------------------------------------------------
    def _wait(self) -> None:
        if self._last_request is not None:
            elapsed = time.monotonic() - self._last_request
            if elapsed < self.min_interval:
                time.sleep(self.min_interval - elapsed)

    def _download(self, url: str) -> bytes:
        self._wait()
        req = urllib.request.Request(url, headers={
            "User-Agent": self.user_agent,
            "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
            "Accept-Language": "en-GB,en;q=0.8",
        })
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read()
                status = getattr(resp, "status", 200)
        except urllib.error.HTTPError as exc:
            raise FetchError(f"HTTP {exc.code} for {url}") from exc
        except urllib.error.URLError as exc:
            raise FetchError(
                f"Network error for {url}: {exc.reason}. "
                "If you are behind a proxy (e.g. Clash without TUN), export HTTP_PROXY/HTTPS_PROXY."
            ) from exc
        except TimeoutError as exc:
            raise FetchError(f"Timeout for {url}") from exc
        finally:
            self._last_request = time.monotonic()
        if status != 200:
            raise FetchError(f"HTTP {status} for {url}")
        if not raw:
            raise FetchError(f"Empty response for {url}")
        return raw

    def get(self, key: str, url: str, allow_cache_fallback: bool = False) -> FetchedDoc:
        """Fetch a document into the cache.

        With ``allow_cache_fallback`` (used for optional historical pages) a transient
        download failure falls back to the last successful cache file instead of raising,
        so a brief snooker.org hiccup cannot block or distort the live refresh.
        """
        if self.offline_dir is not None:
            return self._load_offline(key, url)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        path = self.cache_dir / f"{key}.html"
        try:
            raw = self._download(url)
        except FetchError:
            if allow_cache_fallback and path.exists():
                raw = path.read_bytes()
                now = utc_now()
                return FetchedDoc(
                    key=key, url=url, path=path, fetched_at_utc=iso_z(now),
                    bytes_len=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
                    generated_at_utc=generated_at(raw), from_cache=True,
                )
            raise
        path.write_bytes(raw)
        now = utc_now()
        return FetchedDoc(
            key=key, url=url, path=path, fetched_at_utc=iso_z(now),
            bytes_len=len(raw), sha256=hashlib.sha256(raw).hexdigest(),
            generated_at_utc=generated_at(raw), from_offline=False,
        )


def proxy_status() -> dict:
    """Report whether terminal proxy variables are set (never prints credentials)."""
    keys = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")
    return {k: bool(os.environ.get(k)) for k in keys}
