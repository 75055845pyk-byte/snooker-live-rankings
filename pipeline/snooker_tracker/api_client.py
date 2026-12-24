"""Official api.snooker.org client: auth header, persistent throttling, retries, raw cache.

Compliance notes (see README):
  * every live request must carry ``X-Requested-By`` (env ``SNOOKER_ORG_X_REQUESTED_BY``);
    the value is never logged, printed or written into cached/metadata files;
  * real HTTP requests are globally serialised with a hard minimum interval of 32 seconds
    (persisted timestamp + file lock in the cache directory, so separate steps/processes
    sharing the cache directory cannot exceed 2 req/min);
  * 429 / 5xx / network failures retry a limited number of times with exponential
    backoff; the raw JSON cache is an intermediate artefact only (gitignored locally,
    actions/cache in CI) and must never be published.
"""

from __future__ import annotations

import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from . import config

# Hard compliance floor: snooker.org allows at most 2 requests per minute.
HARD_MIN_INTERVAL = 32.0
DEFAULT_TIMEOUT = 30.0
DEFAULT_MAX_ATTEMPTS = 3
DEFAULT_RETRY_BASE = 32.0


class ApiError(RuntimeError):
    """Base class for API client failures (messages never contain the header value)."""


class ApiNotConfigured(ApiError):
    pass


class ApiUnavailable(ApiError):
    pass


class ApiResponseError(ApiError):
    pass


class ApiAuthError(ApiUnavailable):
    pass


def utc_iso(ts: float | None = None) -> str:
    dt = datetime.fromtimestamp(ts if ts is not None else time.time(), tz=timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def sanitize_query(query: str) -> str:
    """Whitelist-ish query string used for cache keys / logs (never includes secrets)."""
    parsed = urllib.parse.parse_qsl(query, keep_blank_values=True)
    safe = "&".join(f"{k}={v}" for k, v in parsed if k and k.isalnum())
    return safe or "root"


def _cache_key(query: str) -> str:
    safe = sanitize_query(query)
    slug = "".join(ch if ch.isalnum() or ch in "=-&" else "_" for ch in safe)
    if len(slug) <= 80:
        return slug.replace("&", "__")
    return hashlib.sha256(safe.encode("utf-8")).hexdigest()[:24]


@contextmanager
def _file_lock(lock_path: Path):
    """Cross-process exclusive lock (best effort on Windows via msvcrt)."""
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    fh = open(lock_path, "a+b")
    try:
        if os.name == "nt":
            import msvcrt

            fh.seek(0)
            if fh.tell() == 0:
                try:
                    fh.write(b"0")
                    fh.flush()
                except OSError:
                    pass
            deadline = time.monotonic() + 600
            while True:
                try:
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)
                    break
                except OSError:
                    if time.monotonic() > deadline:
                        raise ApiError(f"could not acquire API lock {lock_path}")
                    time.sleep(0.1)
            try:
                yield
            finally:
                try:
                    fh.seek(0)
                    msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
                except OSError:
                    pass
        else:
            import fcntl

            fcntl.flock(fh.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
    finally:
        fh.close()


@dataclass
class Throttle:
    """Global serialised rate limit persisted on disk (survives swaps/restarts)."""

    state_path: Path
    min_interval: float = HARD_MIN_INTERVAL
    clock: Callable[[], float] = time.time
    sleep: Callable[[float], None] = time.sleep

    def __post_init__(self) -> None:
        # Never allow configuration to go below the 2 req/min floor.
        self.min_interval = max(HARD_MIN_INTERVAL, float(self.min_interval))

    def _read_last(self) -> float | None:
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
            val = float(data.get("lastRequestAtEpoch", 0))
            return val if val > 0 else None
        except (OSError, ValueError, TypeError):
            return None

    def _write_last(self, ts: float) -> None:
        self.state_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.state_path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"lastRequestAtEpoch": ts, "lastRequestAtUtc": utc_iso(ts)}), encoding="utf-8")
        tmp.replace(self.state_path)

    def wait(self) -> float:
        """Block until at least ``min_interval`` seconds after the previous request."""
        lock_path = self.state_path.with_suffix(".lock")
        waited = 0.0
        with _file_lock(lock_path):
            last = self._read_last()
            now = self.clock()
            if last is not None:
                elapsed = now - last
                # Guard against a clock set backwards in the future.
                if elapsed < 0:
                    delay = self.min_interval
                else:
                    delay = max(0.0, self.min_interval - elapsed)
                if delay > 0:
                    self.sleep(delay)
                    waited = delay
                    now = self.clock()
            self._write_last(now)
        return waited

    def mark_request(self) -> None:
        """Record a request timestamp (called after the HTTP attempt finishes)."""
        with _file_lock(self.state_path.with_suffix(".lock")):
            self._write_last(self.clock())


@dataclass
class ApiClient:
    """Thin JSON client for https://api.snooker.org/."""

    requested_by: str | None = None
    cache_dir: Path = field(default_factory=lambda: config.API_CACHE_DIR)
    timeout: float = DEFAULT_TIMEOUT
    min_interval: float = HARD_MIN_INTERVAL
    max_attempts: int = DEFAULT_MAX_ATTEMPTS
    retry_base: float = DEFAULT_RETRY_BASE
    user_agent: str = config.USER_AGENT
    clock: Callable[[], float] = time.time
    sleep: Callable[[float], None] = time.sleep
    opener: Callable[..., Any] | None = None
    _throttle: Throttle = field(init=False, repr=False)

    def __post_init__(self) -> None:
        value = self.requested_by
        if value is None:
            value = os.environ.get(config.API_REQUESTED_BY_ENV, "")
        self.requested_by = (value or "").strip()
        self.cache_dir = Path(self.cache_dir)
        self._throttle = Throttle(
            state_path=self.cache_dir / "_throttle.json",
            min_interval=self.min_interval,
            clock=self.clock,
            sleep=self.sleep,
        )

    # -- config / headers ---------------------------------------------------
    def configured(self) -> bool:
        return bool(self.requested_by)

    def _headers(self) -> dict[str, str]:
        headers = {
            "User-Agent": self.user_agent,
            "Accept": "application/json",
        }
        if self.requested_by:
            headers["X-Requested-By"] = self.requested_by
        return headers

    @staticmethod
    def _url(query: str) -> str:
        return f"{config.SNOOKER_API_URL}?{query}"

    def _require_config(self) -> None:
        if not self.configured():
            raise ApiNotConfigured(
                f"official API requires an approved X-Requested-By header; set {config.API_REQUESTED_BY_ENV} "
                "(apply via webmaster@snooker.org). No request was sent."
            )

    # -- cache --------------------------------------------------------------
    def raw_path(self, query: str) -> Path:
        return self.cache_dir / "raw" / f"{_cache_key(query)}.json"

    def meta_path(self, query: str) -> Path:
        return self.cache_dir / "raw" / f"{_cache_key(query)}.meta.json"

    def cache_meta(self, query: str) -> dict[str, Any] | None:
        try:
            return json.loads(self.meta_path(query).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def cache_age(self, query: str) -> float | None:
        meta = self.cache_meta(query)
        if not meta:
            return None
        try:
            return max(0.0, self.clock() - float(meta["fetchedAtEpoch"]))
        except (KeyError, TypeError, ValueError):
            return None

    def read_cached(self, query: str) -> Any | None:
        path = self.raw_path(query)
        if not path.exists():
            return None
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None

    def _save_raw(self, query: str, body: bytes, parsed: Any) -> None:
        path = self.raw_path(query)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(body)
        tmp.replace(path)
        now = self.clock()
        meta = {
            "query": sanitize_query(query),
            "fetchedAtEpoch": now,
            "fetchedAtUtc": utc_iso(now),
            "bytes": len(body),
            "sha256": hashlib.sha256(body).hexdigest(),
            "kind": "list" if isinstance(parsed, list) else type(parsed).__name__,
            "items": len(parsed) if isinstance(parsed, (list, dict)) else None,
        }
        meta_path = self.meta_path(query)
        meta_tmp = meta_path.with_suffix(".tmp")
        meta_tmp.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
        meta_tmp.replace(meta_path)

    # -- transport ----------------------------------------------------------
    def _transport(self, url: str, timeout: float) -> tuple[int, bytes]:
        req = urllib.request.Request(url, headers=self._headers())
        opener = self.opener or urllib.request.urlopen
        try:
            with opener(req, timeout=timeout) as resp:
                return int(getattr(resp, "status", 200)), resp.read()
        except urllib.error.HTTPError as exc:
            try:
                body = exc.read() or b""
            except Exception:  # noqa: BLE001
                body = b""
            return int(exc.code), body
        except urllib.error.URLError as exc:
            raise ApiUnavailable(f"API network error: {exc.reason}") from exc
        except (TimeoutError, OSError) as exc:
            raise ApiUnavailable(f"API connection error: {type(exc).__name__}") from exc

    def _request_json(
        self,
        query: str,
        expect: type | tuple[type, ...] | None = None,
        max_attempts: int | None = None,
    ) -> Any:
        self._require_config()
        url = self._url(query)
        safe = sanitize_query(query)
        last_error: str | None = None
        attempts = max(1, int(max_attempts if max_attempts is not None else self.max_attempts))
        for attempt in range(1, attempts + 1):
            self._throttle.wait()
            status: int | None = None
            body = b""
            try:
                status, body = self._transport(url, self.timeout)
            except ApiUnavailable as exc:
                last_error = f"{exc} ({safe})"
            finally:
                self._throttle.mark_request()

            if status is not None:
                if status == 200:
                    if not body:
                        raise ApiResponseError(f"empty response body for {safe}")
                    try:
                        parsed = json.loads(body.decode("utf-8", errors="replace"))
                    except ValueError as exc:
                        raise ApiResponseError(f"non-JSON response from {safe}: {exc}") from exc
                    if expect is not None and not isinstance(parsed, expect):
                        raise ApiResponseError(
                            f"unexpected JSON shape from {safe}: {type(parsed).__name__}"
                        )
                    self._save_raw(query, body, parsed)
                    return parsed
                if status in (401, 403):
                    raise ApiAuthError(
                        f"HTTP {status}: X-Requested-By was rejected for {safe}"
                    )
                if status == 429 or 500 <= status <= 599:
                    last_error = f"HTTP {status} for {safe}"
                else:
                    raise ApiUnavailable(f"HTTP {status} for {safe}")

            if attempt < attempts:
                delay = min(300.0, self.retry_base * (2 ** (attempt - 1)))
                print(
                    f"[WARN] api.snooker.org {query.split('&')[0]} attempt {attempt}/{attempts} failed "
                    f"({last_error}); retrying in {delay:.0f}s",
                    file=sys.stderr,
                )
                self.sleep(delay)
                # the next attempt's throttle wait still enforces the 32 s floor
        raise ApiUnavailable(f"API unavailable after {attempts} attempts: {last_error}")

    # -- public fetch -------------------------------------------------------
    def fetch(
        self,
        query: str,
        *,
        expect: type | tuple[type, ...] | None = None,
        ttl: float | None = None,
        force: bool = False,
        max_attempts: int | None = None,
    ) -> Any:
        """Return JSON for ``query``.

        ``ttl`` (seconds) reuses the raw cache without issuing a request; ``force`` always
        goes to the network. Cache hits never count as requests and never touch the
        throttle timestamp.
        """
        if not force and ttl is not None:
            age = self.cache_age(query)
            if age is not None and age < ttl:
                cached = self.read_cached(query)
                if cached is not None:
                    if expect is not None and not isinstance(cached, expect):
                        raise ApiResponseError(f"cached JSON shape mismatch for {sanitize_query(query)}")
                    return cached
        return self._request_json(query, expect=expect, max_attempts=max_attempts)

    def doc_meta(self, query: str) -> dict[str, Any] | None:
        """Safe metadata for meta.json docs[] (never contains headers/credentials)."""
        meta = self.cache_meta(query)
        if not meta:
            return None
        return {
            "key": sanitize_query(query),
            "url": self._url(query),
            "fetchedAtUtc": meta.get("fetchedAtUtc"),
            "generatedAtUtc": meta.get("fetchedAtUtc"),
            "bytes": int(meta.get("bytes") or 0),
            "sha256": meta.get("sha256") or "",
        }


def load_local_env(path: Path | None = None) -> None:
    """Load KEY=VALUE pairs from the repo-root .env without overriding existing env vars.

    Values are never printed. Missing/unreadable file is a silent no-op.
    """
    target = Path(path) if path is not None else (config.PROJECT_ROOT / ".env")
    try:
        text = target.read_text(encoding="utf-8")
    except OSError:
        return
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        key, _, value = line.partition("=")
        key = key.strip()
        if not key:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key not in os.environ or not os.environ.get(key):
            os.environ[key] = value
