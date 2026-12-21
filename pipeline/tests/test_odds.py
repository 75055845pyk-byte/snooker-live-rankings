"""Tests for optional pre-match reference odds (OddsPapi, sport 24; default-off)."""

from __future__ import annotations

import json
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path

from snooker_tracker import build, odds
from tests import fixture_factory as ff

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _matches_doc() -> dict:
    return {
        "events": [
            {"id": 2794, "seriesKey": "championship-league", "eventSlug": "championship-league"},
            {"id": 2560, "seriesKey": "masters", "eventSlug": "masters"},
        ],
        "matches": [
            {
                "id": "2794:M1", "matchKey": "2794:546:2758:2026-12-21T11:00:00Z",
                "eventId": 2794, "eventSlug": "championship-league", "seriesKey": "championship-league",
                "scheduledUtc": "2026-12-21T11:00:00Z",
                "player1": {"id": 546, "nameEn": "Gary Wilson", "nameZh": "加里·威尔逊"},
                "player2": {"id": 2758, "nameEn": "Stan Moody", "nameZh": "斯坦·穆迪"},
            },
            {
                "id": "2560:R1-4", "matchKey": "2560:12:1:2027-01-11T13:00:00Z",
                "eventId": 2560, "eventSlug": "masters", "seriesKey": "masters",
                "scheduledUtc": "2027-01-11T13:00:00Z",
                "player1": {"id": 12, "nameEn": "Judd Trump", "nameZh": "贾德·特鲁姆普"},
                "player2": {"id": 1, "nameEn": "Mark J Williams", "nameZh": "马克·威廉姆斯"},
            },
        ],
    }


PREMATCH_PAYLOAD = {
    "data": [
        {
            "id": "fx-1", "startTime": "2026-12-21T11:00:00Z",
            "home": "Gary Wilson", "away": "Stan Moody",
            "odds": {"home": 1.65, "away": 2.2}, "updatedAt": "2026-12-21T08:45:00Z",
        },
        {
            "id": "fx-2", "startTime": "2027-01-11T13:00:00Z",
            "home": "Mark J Williams", "away": "Judd Trump",  # reversed listing -> odds swapped
            "bookmakers": [{
                "name": "ref-book",
                "markets": [{"key": "h2h", "outcomes": [{"name": "home", "price": 3.4}, {"name": "away", "price": 1.32}]}],
            }],
        },
    ]
}

OUTRIGHTS_PAYLOAD = {
    "data": [
        {"event": "masters", "outcomes": [{"name": "Judd Trump", "price": 5.5}, {"name": "Mark J Williams", "price": 15.0}]},
        {"event": "german-masters", "outcomes": [{"name": "Gary Wilson", "price": 41.0}]},  # not a key event here -> ignored
    ]
}


def test_no_key_is_default_off_and_silent(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("ODDSPAPI_API_KEY", raising=False)

    def boom(url, headers, timeout):
        raise AssertionError("transport must not be called without ODDSPAPI_API_KEY")

    doc = odds.build_odds(_matches_doc(), {"built_at_iso": "2026-12-21T08:50:00Z"}, cache_dir=tmp_path, transport=boom)
    assert doc["enabled"] is False and doc["sportId"] == 24
    assert doc["matches"] == [] and doc["outrights"] == []
    assert doc["requestsUsedToday"] == 0 and doc["updatedAtUtc"] is None
    assert not (tmp_path / "odds_guard.json").exists()
    out = capsys.readouterr()
    assert out.out == "" and out.err == ""


def test_key_enabled_maps_odds_outrights_with_daily_guard(tmp_path):
    calls = []

    def transport(url, headers, timeout):
        calls.append((url, dict(headers)))
        if "/sports/24/odds" in url:
            return 200, json.dumps(PREMATCH_PAYLOAD).encode("utf-8")
        if "/sports/24/outrights" in url:
            return 200, json.dumps(OUTRIGHTS_PAYLOAD).encode("utf-8")
        return 404, b""

    now = datetime(2026, 12, 21, 8, 50, tzinfo=timezone.utc)
    ctx = {"built_at_iso": "2026-12-21T08:50:00Z"}
    BASE = "https://api.example.invalid/v1"
    doc = odds.build_odds(_matches_doc(), ctx, cache_dir=tmp_path, transport=transport, api_key="test-key",
                          now=now, daily_limit=2, base_url=BASE)
    assert doc["enabled"] is True and doc["requestsUsedToday"] == 2 and doc["dailyLimit"] == 2
    assert doc["updatedAtUtc"] == "2026-12-21T08:50:00Z" and doc["noteZh"] is None
    assert len(calls) == 2
    assert "/sports/24/odds?" in calls[0][0] and "oddsFormat=decimal" in calls[0][0] and "market=h2h" in calls[0][0]
    assert "/sports/24/outrights?" in calls[1][0]
    assert all("test-key" not in url for url, _ in calls)
    assert calls[0][1].get("X-API-Key") == "test-key"
    by_key = {m["matchKey"]: m for m in doc["matches"]}
    assert set(by_key) == {"2794:546:2758:2026-12-21T11:00:00Z", "2560:12:1:2027-01-11T13:00:00Z"}
    assert (by_key["2794:546:2758:2026-12-21T11:00:00Z"]["player1Odds"], by_key["2794:546:2758:2026-12-21T11:00:00Z"]["player2Odds"]) == (1.65, 2.2)
    # reversed fixture listing swaps odds back to our player1/player2 order
    assert (by_key["2560:12:1:2027-01-11T13:00:00Z"]["player1Odds"], by_key["2560:12:1:2027-01-11T13:00:00Z"]["player2Odds"]) == (1.32, 3.4)
    outrights = {(o["eventSlug"], o["playerId"]): o["odds"] for o in doc["outrights"]}
    assert outrights == {("masters", 12): 5.5, ("masters", 1): 15.0}
    assert all(o["fetchedAtUtc"] == "2026-12-21T08:50:00Z" for o in doc["matches"])
    guard = json.loads((tmp_path / "odds_guard.json").read_text(encoding="utf-8"))
    assert guard == {"date": "2026-12-21", "count": 2}

    # daily cap reached: same day makes no further HTTP requests
    doc2 = odds.build_odds(_matches_doc(), ctx, cache_dir=tmp_path, transport=transport, api_key="test-key",
                           now=now, daily_limit=2, base_url=BASE)
    assert len(calls) == 2 and doc2["requestsUsedToday"] == 2 and doc2["matches"] == []

    # next UTC day: guard resets and fetches again
    doc3 = odds.build_odds(_matches_doc(), ctx, cache_dir=tmp_path, transport=transport, api_key="test-key",
                           now=now + timedelta(days=1), daily_limit=2, base_url=BASE)
    assert len(calls) == 4 and doc3["requestsUsedToday"] == 2 and len(doc3["matches"]) == 2


def test_request_failures_are_silent_and_do_not_raise(tmp_path, capsys):
    calls = []

    def failing(url, headers, timeout):
        calls.append(url)
        raise OSError("synthetic network down")

    now = datetime(2026, 12, 21, 8, 50, tzinfo=timezone.utc)
    doc = odds.build_odds(_matches_doc(), {"built_at_iso": "2026-12-21T08:50:00Z"}, cache_dir=tmp_path,
                          transport=failing, api_key="test-key", now=now, daily_limit=8,
                          base_url="https://odds.example.invalid/v1")
    assert len(calls) == 2  # both requests attempted, both failed silently
    assert doc["enabled"] is True and doc["matches"] == [] and doc["outrights"] == []
    assert doc["requestsUsedToday"] == 2 and doc["updatedAtUtc"] is None and doc["noteZh"] is None
    out = capsys.readouterr()
    assert out.out == "" and out.err == ""

    # malformed JSON / HTTP 500 also degrade silently
    def bad_json(url, headers, timeout):
        return 200, b"not json"
    doc2 = odds.build_odds(_matches_doc(), {"built_at_iso": "2026-12-21T09:00:00Z"}, cache_dir=tmp_path / "g2",
                           transport=bad_json, api_key="test-key", now=now, daily_limit=8,
                           base_url="https://odds.example.invalid/v1")
    assert doc2["enabled"] is True and doc2["matches"] == [] and doc2["outrights"] == []
    out2 = capsys.readouterr()
    assert out2.out == "" and out2.err == ""


def test_daily_limit_default_stays_below_monthly_free_tier():
    assert odds.DEFAULT_DAILY_LIMIT == 8
    assert odds.DEFAULT_DAILY_LIMIT * 31 <= 250  # 4 runs/day x 2 requests <= 250/month free tier


def test_build_without_key_writes_empty_valid_odds(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("ODDSPAPI_API_KEY", raising=False)
    fx = tmp_path / "fx"
    ff.write_fixture_set(fx)
    out = tmp_path / "data"
    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(tmp_path / "failed"),
        "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 0
    err = capsys.readouterr().err
    assert "oddspapi" not in err.lower() and "odds build failed" not in err
    d = json.loads((out / "odds.json").read_text(encoding="utf-8"))
    assert d["enabled"] is False and d["matches"] == [] and d["outrights"] == [] and d["requestsUsedToday"] == 0
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert build.validate_outputs(out) == []
