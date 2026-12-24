"""Unit tests for the official api.snooker.org client (throttle, retries, secrets, cache)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from snooker_tracker import api_client
from snooker_tracker.api_client import (
    HARD_MIN_INTERVAL,
    ApiAuthError,
    ApiClient,
    ApiNotConfigured,
    ApiResponseError,
    ApiUnavailable,
    Throttle,
)


class FakeClock:
    def __init__(self, start: float = 1_800_000_000.0):
        self.now = start
        self.sleeps: list[float] = []

    def time(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(round(float(seconds), 6))
        self.now += float(seconds)


def make_client(tmp_path: Path, clock: FakeClock, **kwargs) -> ApiClient:
    return ApiClient(
        requested_by=kwargs.pop("requested_by", "unit-test-app/1.0 (contact@example.invalid)"),
        cache_dir=tmp_path / "api-cache",
        clock=clock.time,
        sleep=clock.sleep,
        **kwargs,
    )


def test_missing_requested_by_raises_without_sending_request(tmp_path, monkeypatch):
    monkeypatch.delenv("SNOOKER_ORG_X_REQUESTED_BY", raising=False)
    monkeypatch.delenv("SNOOKER_API_REQUESTED_BY", raising=False)
    clock = FakeClock()
    client = ApiClient(requested_by="", cache_dir=tmp_path / "cache", clock=clock.time, sleep=clock.sleep)
    called = []

    def transport(url, timeout):
        called.append(url)
        return 200, b"[]"

    client._transport = transport  # type: ignore[method-assign]
    assert client.configured() is False
    with pytest.raises(ApiNotConfigured) as exc:
        client.fetch("t=20", expect=list)
    assert "SNOOKER_ORG_X_REQUESTED_BY" in str(exc.value)
    assert called == []
    assert clock.sleeps == []


def test_throttle_is_globally_serialised_at_least_32s_across_instances(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 200, b'[{"ok": 1}]'

    client1 = make_client(tmp_path, clock)
    client1._transport = transport  # type: ignore[method-assign]
    assert client1.fetch("t=20", expect=list) == [{"ok": 1}]
    assert clock.sleeps == []  # first request ever → no wait

    client1.fetch("t=5&s=2026&tr=main", expect=list)
    assert clock.sleeps == [32.0]

    # a second client instance sharing the cache directory must honour the persisted timestamp
    clock.sleeps.clear()
    client2 = make_client(tmp_path, clock)
    client2._transport = transport  # type: ignore[method-assign]
    client2.fetch("t=14&tr=main", expect=list)
    assert clock.sleeps == [32.0]
    assert len(calls) == 3

    state = json.loads((tmp_path / "api-cache" / "_throttle.json").read_text(encoding="utf-8"))
    assert state["lastRequestAtEpoch"] > 0


def test_min_interval_cannot_be_configured_below_32s(tmp_path):
    thr = Throttle(state_path=tmp_path / "state.json", min_interval=1.0)
    assert thr.min_interval == HARD_MIN_INTERVAL == 32.0
    client = make_client(tmp_path, FakeClock(), min_interval=5.0)
    assert client._throttle.min_interval == 32.0


def test_429_and_5xx_retry_with_exponential_backoff_then_succeed(tmp_path):
    clock = FakeClock()
    statuses = [429, 500, 200]
    seen = []

    def transport(url, timeout):
        seen.append(url)
        status = statuses[len(seen) - 1]
        return status, b'[{"CurrentSeason": 2026}]' if status == 200 else b"busy"

    client = make_client(tmp_path, clock, max_attempts=3, retry_base=32.0)
    client._transport = transport  # type: ignore[method-assign]
    out = client.fetch("t=20", expect=list)
    assert out == [{"CurrentSeason": 2026}]
    assert len(seen) == 3
    # 32 s retry backoff + 64 s second backoff; throttle waits are already satisfied by the clock advance
    assert clock.sleeps == [32.0, 64.0]
    # raw cache written with metadata (no headers/credentials)
    raw = (tmp_path / "api-cache" / "raw" / "t=20.json").read_text(encoding="utf-8")
    meta = (tmp_path / "api-cache" / "raw" / "t=20.meta.json").read_text(encoding="utf-8")
    assert "CurrentSeason" in raw and "X-Requested-By" not in meta and "unit-test-app" not in meta


def test_retry_budget_is_finite_and_reports_sanitised_error(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 503, b"unavailable"

    client = make_client(tmp_path, clock, max_attempts=3, retry_base=32.0)
    client._transport = transport  # type: ignore[method-assign]
    with pytest.raises(ApiUnavailable) as exc:
        client.fetch("t=6&e=2756", expect=list)
    assert len(calls) == 3
    assert clock.sleeps == [32.0, 64.0]
    msg = str(exc.value)
    assert "HTTP 503" in msg
    assert "unit-test-app" not in msg  # header value never leaks into errors


def test_401_403_are_auth_errors_without_retry_or_secret_leak(tmp_path, capsys):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 401, b"unauthorized"

    client = make_client(tmp_path, clock)
    client._transport = transport  # type: ignore[method-assign]
    with pytest.raises(ApiAuthError) as exc:
        client.fetch("rt=MoneyRankings&s=2026", expect=list)
    assert len(calls) == 1 and clock.sleeps == []
    assert "401" in str(exc.value) and "unit-test-app" not in str(exc.value)
    captured = capsys.readouterr()
    assert "unit-test-app" not in captured.out and "unit-test-app" not in captured.err


def test_request_header_is_injected(tmp_path):
    clock = FakeClock()
    captured = {}

    def transport(url, timeout):
        # inspect headers through the real _headers() helper (transport signature stays urllib-like)
        captured["headers"] = client._headers()
        return 200, b"[]"

    client = make_client(tmp_path, clock, requested_by="my-approved-app/2.0")
    client._transport = transport  # type: ignore[method-assign]
    client.fetch("t=5&s=2026&tr=main", expect=list)
    assert captured["headers"]["X-Requested-By"] == "my-approved-app/2.0"
    assert "User-Agent" in captured["headers"]
    # value must not be persisted anywhere in the raw cache / state files
    for path in (tmp_path / "api-cache").rglob("*"):
        if path.is_file():
            assert "my-approved-app/2.0" not in path.read_text(encoding="utf-8", errors="replace")


def test_cache_ttl_avoids_extra_requests(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 200, b"[1, 2, 3]"

    client = make_client(tmp_path, clock)
    client._transport = transport  # type: ignore[method-assign]
    assert client.fetch("t=10&st=p&s=2026", expect=list, ttl=3600) == [1, 2, 3]
    assert client.fetch("t=10&st=p&s=2026", expect=list, ttl=3600) == [1, 2, 3]
    assert len(calls) == 1
    clock.now += 3601
    client.fetch("t=10&st=p&s=2026", expect=list, ttl=3600)
    assert len(calls) == 2


def test_invalid_json_and_wrong_shape_are_reported(tmp_path):
    clock = FakeClock()
    client = make_client(tmp_path, clock)
    client._transport = lambda url, timeout: (200, b"not json")  # type: ignore[method-assign]
    with pytest.raises(ApiResponseError):
        client.fetch("t=20", expect=list)
    client._transport = lambda url, timeout: (200, b'"just a string"')  # type: ignore[method-assign]
    with pytest.raises(ApiResponseError):
        client.fetch("t=20", expect=list)


def test_empty_body_is_rejected(tmp_path):
    clock = FakeClock()
    client = make_client(tmp_path, clock)
    client._transport = lambda url, timeout: (200, b"")  # type: ignore[method-assign]
    with pytest.raises(ApiResponseError):
        client.fetch("t=20", expect=list)


def test_load_local_env_sets_missing_vars_only(tmp_path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text("# comment\nEXPORTED_KEY=dummy-a\nexport LOCAL_TEST_KEY='dummy-b'\n", encoding="utf-8")
    monkeypatch.delenv("LOCAL_TEST_KEY", raising=False)
    monkeypatch.setenv("EXPORTED_KEY", "keep-me")
    api_client.load_local_env(env_file)
    import os

    assert os.environ["LOCAL_TEST_KEY"] == "dummy-b"
    assert os.environ["EXPORTED_KEY"] == "keep-me"
    monkeypatch.delenv("LOCAL_TEST_KEY", raising=False)
    monkeypatch.delenv("EXPORTED_KEY", raising=False)
