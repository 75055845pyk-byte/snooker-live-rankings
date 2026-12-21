"""Official API adapter skeleton: config, 401/403 handling, pluggable transport."""

import pytest

from snooker_tracker.sources import ApiAdapterIncomplete, ApiNotConfigured, ApiSource, ApiUnavailable


def test_not_configured_by_default():
    src = ApiSource(requested_by="")
    assert src.configured() is False
    probe = src.probe(2026)
    assert probe["status"] == "not_configured" and probe["reachable"] is None
    assert probe["headerEnv"] == "SNOOKER_API_REQUESTED_BY"
    with pytest.raises(ApiNotConfigured):
        src.collect(fetcher=None)


def test_headers_carry_requested_by_when_configured():
    src = ApiSource(requested_by="my-app/1.0 (contact@example.invalid)")
    h = src.headers()
    assert h["X-Requested-By"] == "my-app/1.0 (contact@example.invalid)"
    assert "User-Agent" in h


def test_401_is_reported_as_unavailable_without_crashing():
    seen = {}

    def transport(url, headers, timeout):
        seen["url"] = url
        seen["headers"] = headers
        return 401, b"HTTP Error 401.5 - Unauthorized"

    src = ApiSource(requested_by="app", transport=transport)
    probe = src.probe(2026)
    assert probe["configured"] is True and probe["reachable"] is False
    assert probe["status"] == "unavailable" and "401" in probe["lastError"]
    assert seen["url"].startswith("https://api.snooker.org/?")
    assert seen["headers"]["X-Requested-By"] == "app"
    with pytest.raises(ApiUnavailable):
        src.collect(fetcher=None)


def test_403_is_reported_as_unavailable():
    src = ApiSource(requested_by="app", transport=lambda url, headers, timeout: (403, b""))
    assert src.probe(2026)["reachable"] is False
    with pytest.raises(ApiUnavailable):
        src.fetch_money_rankings(2026)


def test_reachable_payload_reports_mapping_pending():
    def transport(url, headers, timeout):
        return 200, b'[{"ID": 1, "Name": "Scottish Open"}]'

    src = ApiSource(requested_by="app", transport=transport)
    probe = src.probe(2026)
    assert probe["reachable"] is True and probe["status"] == "reachable"
    with pytest.raises(ApiAdapterIncomplete):
        src.collect(fetcher=None)


def test_endpoint_builders():
    urls = []

    def transport(url, headers, timeout):
        urls.append(url)
        return 200, b"[]"

    src = ApiSource(requested_by="app", transport=transport)
    src.fetch_events(2026)
    src.fetch_matches(2756)
    src.fetch_money_rankings(2026)
    assert urls == [
        "https://api.snooker.org/?t=5&s=2026&tr=main",
        "https://api.snooker.org/?t=6&e=2756",
        "https://api.snooker.org/?rt=MoneyRankings&s=2026",
    ]


def test_build_falls_back_to_html_when_api_source_requested(tmp_path, fixtures_dir):
    from snooker_tracker import build

    out = tmp_path / "data"
    rc = build.main([
        "--offline", "--source", "api", "--fixtures", str(fixtures_dir), "--out", str(out),
        "--failed-dir", str(tmp_path / "failed"), "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6", "--overrides", str(fixtures_dir / "overrides.json"), "--players-zh", str(fixtures_dir / "players_zh.json"),
    ])
    assert rc == 0
    meta = (out / "meta.json").read_text(encoding="utf-8")
    assert '"mode": "html"' in meta
    assert "falling back to html" in meta
