"""Unit tests for the api.snooker.org data source mapping, caching and graceful degradation."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from snooker_tracker import api_client, build
from snooker_tracker.api_client import ApiClient, ApiUnavailable
from snooker_tracker.sources.api_source import ApiSource, names_compatible


class FakeClock:
    def __init__(self) -> None:
        self.now = 1_800_000_000.0
        self.sleeps: list[float] = []

    def time(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.sleeps.append(round(float(seconds), 6))
        self.now += float(seconds)


def _client(tmp_path: Path, clock: FakeClock, transport) -> ApiClient:
    c = ApiClient(requested_by="unit-test-app", cache_dir=tmp_path / "api-cache",
                  clock=clock.time, sleep=clock.sleep)
    c._transport = transport  # type: ignore[method-assign]
    return c


def _write_prev(tmp_path: Path) -> None:
    (tmp_path / "rankings.json").write_text(json.dumps({
        "season": {"code": 2026, "label": "2026/27"},
        "currentEvent": {"slug": "german-masters"},
        "events": [{"slug": "welsh-open"}, {"slug": "world-open"}],
        "players": [
            {"id": 1, "nameEn": "Alpha One", "country": "England", "isNewcomer": True,
             "activeDefending": 20, "activeDefendingKind": "points",
             "defending": [{"points": 100, "kind": "points"}, {"points": 0, "kind": "reset", "oldPoints": 50}]},
            {"id": 2, "nameEn": "Beta Two", "country": "China", "isNewcomer": False,
             "activeDefending": 0, "activeDefendingKind": "reset",
             "defending": [{"points": 0, "kind": "blank"}, {"points": 0, "kind": "blank"}]},
            {"id": 3, "nameEn": "Gamma Three", "country": "Wales", "isNewcomer": False,
             "activeDefending": 0, "activeDefendingKind": "blank",
             "defending": [{"points": 0, "kind": "carryover", "note": "special"}, {"points": 0, "kind": "blank"}]},
        ],
        "nextSeason": {"events": [
            {"id": 3001, "slug": "british-open", "nameEn": "British Open", "code": "BO"},
            {"id": 3002, "slug": "welsh-open", "nameEn": "Welsh Open", "code": "WO"},
        ]},
    }), encoding="utf-8")
    (tmp_path / "rankings.json").write_text((tmp_path / "rankings.json").read_text(encoding="utf-8").replace(
        '"nextSeason": {"events": [',
        '"nextSeason": {"events": [',
    ), encoding="utf-8")
    # nextDefending lives on each player in the published snapshot
    doc = json.loads((tmp_path / "rankings.json").read_text(encoding="utf-8"))
    for i, p in enumerate(doc["players"]):
        p["nextDefending"] = [
            {"points": 10 * (i + 1), "kind": "points"},
            {"points": 0, "kind": "blank"},
        ]
    (tmp_path / "rankings.json").write_text(json.dumps(doc), encoding="utf-8")
    (tmp_path / "meta.json").write_text(json.dumps({
        "prevColumns": {
            "german-masters": {"colIndex": 1, "code": "GM", "nameEn": "German Masters", "dateLabel": "27 Jan - 2 Feb 2025", "eventId": 1838},
            "welsh-open": {"colIndex": 2, "code": "WO", "nameEn": "Welsh Open", "dateLabel": "10-16 Feb 2025", "eventId": 1992},
            "world-open": {"colIndex": 3, "code": "WOO", "nameEn": "World Open", "dateLabel": "23 Feb - 1 Mar 2025", "eventId": 1842},
        }
    }), encoding="utf-8")
    (tmp_path / "one_year.json").write_text(json.dumps({
        "season": {"code": 2026},
        "events": [{"eventId": 5001}, {"eventId": 5002}],
        "players": [
            {"id": 1, "points": [100, None], "championCols": [0]},
            {"id": 2, "points": [0, 25], "championCols": []},
        ],
    }), encoding="utf-8")


def test_names_compatible_tolerates_diacritics_and_initial_shortnames():
    assert names_compatible("Michał Szubarczyk", "Michal Szubarczyk")
    assert names_compatible("T Tirapongpaiboon", "Thanawat Tirapongpaiboon")
    assert not names_compatible("Newcomer X", "Somebody Else")
    assert not names_compatible("Mark Williams", "Mark J Williams")


def test_calendar_filter_and_status(tmp_path):
    clock = FakeClock()
    client = _client(tmp_path, clock, lambda url, timeout: (200, b"[]"))
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    payload = [
        {"ID": 1, "Name": "Main Ranking", "Type": "Ranking", "Stage": "F", "Main": 1, "StartDate": "2026-12-20", "EndDate": "2026-12-26", "ValueType": "MR"},
        {"ID": 2, "Name": "CL Rank Stage", "Type": "Ranking", "Stage": "Q", "Main": 1, "StartDate": "2026-06-01", "EndDate": "2026-06-02", "ValueType": "CLR"},
        {"ID": 3, "Name": "Main Qualifiers", "Type": "Qualifying", "Stage": " Q", "Main": 1, "StartDate": "2026-12-01", "EndDate": "2026-12-03", "ValueType": "MR"},
        {"ID": 4, "Name": "CL Group 1", "Type": "Invitational", "Stage": " Q", "Main": 5, "StartDate": "2026-12-21", "EndDate": "2026-12-22", "ValueType": "CL"},
        {"ID": 5, "Name": "CL Winners Group", "Type": "Invitational", "Stage": "F", "Main": 5, "StartDate": "2027-01-22", "EndDate": "2027-01-23", "ValueType": "CL"},
        {"ID": 6, "Name": "Other", "Type": "Team", "Stage": "F", "Main": 6, "StartDate": "2027-01-01", "EndDate": "2027-01-02", "ValueType": ""},
    ]
    cal = src._calendar_doc(payload, 2026)
    ids = [e["id"] for e in cal["events"]]
    assert ids == [3, 1, 4, 5]  # sorted by start date; ranking sub-stage + non-main types excluded
    by_id = {e["id"]: e for e in cal["events"]}
    assert by_id[4]["status"] == "former" and by_id[3]["status"] == "former"
    assert by_id[1]["status"] == "current" and by_id[5]["status"] == "upcoming"


def test_t6_event_matches_skipped_when_signature_unchanged(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 200, b'[{"ID": 1, "EventID": 100, "Round": 7, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Status": 0}]'

    client = _client(tmp_path, clock, transport)
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    cal_event = {"id": 100, "name": "Event", "type": "Ranking", "start": "2026-12-20", "end": "2026-12-26",
                 "_api": {"NumUpcoming": 2, "NumActive": 0, "NumResults": 3}}
    calendar = {"events": [cal_event]}
    first = src._event_matches_raw(cal_event, calendar)
    second = src._event_matches_raw(cal_event, calendar)
    assert len(first) == len(second) == 1 and len(calls) == 1  # unchanged signature → no second request
    cal_event["_api"]["NumResults"] = 4
    third = src._event_matches_raw(cal_event, calendar)
    assert len(third) == 1 and len(calls) == 2
    # empty future event: never requested
    empty = {"id": 101, "name": "Empty", "type": "Invitational", "start": "2027-02-01", "end": "2027-02-02",
             "_api": {"NumUpcoming": 0, "NumActive": 0, "NumResults": 0}}
    assert src._event_matches_raw(empty, {"events": [empty]}) is None
    assert len(calls) == 2


def test_completed_event_matches_are_served_from_cache_forever(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 200, b'[{"ID": 1, "EventID": 200, "Round": 15, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Status": 3, "Score1": 3, "Score2": 1, "WinnerID": 1}]'

    client = _client(tmp_path, clock, transport)
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    ev = {"id": 200, "name": "Done", "type": "Ranking", "start": "2026-12-01", "end": "2026-12-07",
          "_api": {"NumUpcoming": 0, "NumActive": 0, "NumResults": 5}}
    src._event_matches_raw(ev, {"events": [ev]})
    # a fresh ApiSource (new process / next CI run) with the same cache dir skips the request
    src2 = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    rows = src2._event_matches_raw(ev, {"events": [ev]})
    assert rows and len(calls) == 1
    # a changed signature on a finalized event still skips (已完赛且已缓存直接跳过)
    ev["_api"]["NumResults"] = 99
    src2._event_matches_raw(ev, {"events": [ev]})
    assert len(calls) == 1


def test_event_points_current_prefers_cache_for_ended_events(tmp_path):
    clock = FakeClock()
    calls = []
    client = _client(tmp_path, clock, lambda url, timeout: (calls.append(url), (200, b"[]"))[1])
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    query = "t=21&e=300"
    client.raw_path(query).parent.mkdir(parents=True, exist_ok=True)
    client.raw_path(query).write_text(json.dumps([{"Player": 1, "Points": 100}, {"Player": 2, "Points": 0}]), encoding="utf-8")
    ev = {"id": 300, "name": "Old", "type": "Ranking", "start": "2026-11-01", "end": "2026-11-07",
          "_api": {"NumUpcoming": 0, "NumActive": 0, "NumResults": 10}}
    pts = src._event_points_current(ev, {"events": [ev]}, query, is_active=False, ended=True, bootstrap_map=None)
    assert pts == {1: 100, 2: 0} and calls == []
    # active event is refreshed over the network (and persisted to the raw cache)
    calls.clear()
    client._transport = lambda url, timeout: (calls.append(url), (200, b'[{"Player": 1, "Points": 5400}]'))[1]  # type: ignore[method-assign]
    ev_active = {"id": 301, "name": "Live", "type": "Ranking", "start": "2026-12-20", "end": "2026-12-30",
                 "_api": {"NumUpcoming": 1, "NumActive": 0, "NumResults": 0}}
    pts2 = src._event_points_current(ev_active, {"events": [ev_active]}, "t=21&e=301", is_active=True, ended=False, bootstrap_map=None)
    assert pts2 == {1: 5400} and len(calls) == 1


def test_bootstrap_prev2_and_prev1_from_previous_snapshot(tmp_path):
    _write_prev(tmp_path)
    clock = FakeClock()
    client = _client(tmp_path, clock, lambda url, timeout: (200, b"[]"))
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    src.players = {}
    prev2_events = [
        {"ID": 1838, "Name": "German Masters", "StartDate": "2025-01-27", "EndDate": "2025-02-02", "ValueType": "GM"},
        {"ID": 1992, "Name": "Welsh Open", "StartDate": "2025-02-10", "EndDate": "2025-02-16", "ValueType": "WO"},
        {"ID": 1842, "Name": "World Open", "StartDate": "2025-02-23", "EndDate": "2025-03-01", "ValueType": "WOO"},
    ]
    doc = src._bootstrap_prev2(2026, "german-masters", prev2_events)
    assert doc is not None
    headers = [e["nameEn"] for e in doc["events"]]
    assert headers == ["German Masters", "Welsh Open", "World Open"]
    rows = {r["pid"]: r for r in doc["rows"]}
    alpha = {c["eventId"]: c for c in rows[1]["cells"]}
    assert alpha[1838]["value"] == 20 and alpha[1838]["kind"] == "points"
    assert alpha[1992]["value"] == 100 and alpha[1992]["kind"] == "points"
    assert alpha[1842]["value"] == 50 and alpha[1842]["kind"] == "points"  # reset oldPoints restored
    beta = {c["eventId"]: c for c in rows[2]["cells"]}
    assert beta[1838]["kind"] == "reset" and beta[1992]["kind"] == "blank"
    gamma = {c["eventId"]: c for c in rows[3]["cells"]}
    assert gamma[1992]["value"] == 0 and gamma[1992]["kind"] == "blank"  # carryover re-applied from overrides.json

    prev1_events = [
        {"ID": 2182, "Name": "British Open", "StartDate": "2025-09-22", "EndDate": "2025-09-28", "ValueType": "BO"},
        {"ID": 2205, "Name": "Welsh Open", "StartDate": "2026-02-23", "EndDate": "2026-03-01", "ValueType": "WO"},
    ]
    doc1 = src._bootstrap_prev1(2026, prev1_events)
    assert doc1 is not None
    assert [e["nameEn"] for e in doc1["events"]] == ["British Open", "Welsh Open"]
    rows1 = {r["pid"]: r for r in doc1["rows"]}
    c1 = {c["eventId"]: c for c in rows1[1]["cells"]}
    assert c1[2182]["value"] == 10 and c1[2182]["kind"] == "points"
    assert c1[2205]["kind"] == "blank"
    c2 = {c["eventId"]: c for c in rows1[2]["cells"]}
    assert c2[2182]["value"] == 20 and c2[2182]["kind"] == "points"


def test_event_doc_rounds_bestof_placeholders_and_walks(tmp_path):
    clock = FakeClock()
    client = _client(tmp_path, clock, lambda url, timeout: (200, b"[]"))
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    src.players = {
        1: {"ID": 1, "FullName": "Alpha One", "Nationality": "England", "HighestRanking": 3},
        2: {"ID": 2, "FullName": "Beta Two", "Nationality": "China", "HighestRanking": 5},
        3: {"ID": 3, "FullName": "Gamma Three", "Nationality": "Wales", "HighestRanking": 9},
        376: {"ID": 376, "FullName": "TBD", "Nationality": "", "HighestRanking": 0},
    }
    matches = [
        # Final: winner, scheduled UTC
        {"ID": 1, "EventID": 10, "Round": 15, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Score1": 10, "Score2": 6, "Status": 3, "WinnerID": 1, "ScheduledDate": "2027-01-17T13:00:00Z"},
        # Semifinal: on break (Status 2) → live
        {"ID": 2, "EventID": 10, "Round": 14, "Number": 1, "Player1ID": 1, "Player2ID": 376, "Score1": 1, "Score2": 1, "Status": 2, "WinnerID": 0, "ScheduledDate": "2027-01-16T19:00:00Z"},
        {"ID": 3, "EventID": 10, "Round": 14, "Number": 2, "Player1ID": 2, "Player2ID": 3, "Score1": 0, "Score2": 0, "Status": 0, "WinnerID": 0, "ScheduledDate": "2027-01-16T13:00:00Z"},
        # Round 1: walkover (winner unresolved, next round prefill promotes it), date-only schedule ignored
        {"ID": 4, "EventID": 10, "Round": 7, "Number": 1, "Player1ID": 2, "Player2ID": 3, "Score1": 0, "Score2": 0, "Status": 3, "WinnerID": 3, "Walkover2": True, "ScheduledDate": "2027-01-15"},
        {"ID": 5, "EventID": 10, "Round": 7, "Number": 2, "Player1ID": 1, "Player2ID": 376, "Score1": 0, "Score2": 0, "Status": 0, "WinnerID": 0, "ScheduledDate": "2027-01-15"},
    ]
    round_index = {
        7: {"BestOf": 9, "Last": 64, "Money": 3600, "SeedPoints": 0},
        14: {"BestOf": 11, "Last": None, "Money": 21000, "SeedPoints": 0},
        15: {"BestOf": 19, "Last": None, "Money": 45000, "SeedPoints": 0},
        17: {"Money": 100000},
    }
    doc = src._build_event_doc("Test Open", 10, matches, round_index)
    names = [r["name"] for r in doc["main"]]
    assert names == ["Round 1", "Semifinals", "Final"]
    r1, sf, fin = doc["main"]
    assert r1["bestOf"] == 9 and r1["last"] == 64
    assert r1["matches"][0]["status"] == "walkover" and r1["matches"][0]["winnerPid"] is None
    assert r1["matches"][0]["scheduledUtc"] is None  # date-only never becomes a fake UTC time
    assert r1["matches"][0]["score1"] is None and r1["matches"][0]["score2"] is None
    assert r1["matches"][1]["placeholder2"] is True and r1["matches"][1]["player2"] is None
    assert sf["bestOf"] == 11 and sf["matches"][0]["status"] == "live"  # Status 2 = on break → live
    assert sf["matches"][1]["status"] == "pending"
    assert fin["bestOf"] == 19 and fin["winnerPrize"] == 100000 and fin["runnerUpPrize"] == 45000
    assert fin["matches"][0]["winnerPid"] == 1 and fin["matches"][0]["score1"] == 10

    still_in = src._still_in_set(matches)
    assert 1 in still_in and 3 in still_in  # pending/live/walkover winner
    assert 2 not in still_in  # lost the walkover / final
    assert 376 not in still_in


def test_fixture_doc_dedupes_and_maps_status_and_bestof(tmp_path):
    clock = FakeClock()
    client = _client(tmp_path, clock, lambda url, timeout: (200, b"[]"))
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    src.players = {
        1: {"ID": 1, "FullName": "Alpha One", "Nationality": "England"},
        2: {"ID": 2, "FullName": "Beta Two", "Nationality": "China"},
    }
    rows = [
        {"ID": 11, "EventID": 2794, "Round": 19, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Score1": 2, "Score2": 1, "Status": 1, "WinnerID": 0, "ScheduledDate": "2026-12-22T11:00:00Z"},
        {"ID": 12, "EventID": 2794, "Round": 19, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Score1": 3, "Score2": 1, "Status": 3, "WinnerID": 1, "ScheduledDate": "2026-12-22T11:00:00Z"},
        {"ID": 13, "EventID": 2794, "Round": 15, "Number": 1, "Player1ID": 1, "Player2ID": 2, "Score1": 0, "Score2": 0, "Status": 0, "WinnerID": 0, "ScheduledDate": "2026-12-22T19:00:00Z"},
    ]
    rindex = {19: {"BestOf": 5, "Last": None, "Money": 0}, 15: {"BestOf": 5, "Last": None, "Money": 0}}
    doc = src._fixture_doc("Championship League - Group 1", rows, rindex)
    assert len(doc["matches"]) == 2  # same (Round, Number, pair) deduped, most advanced kept
    grp = next(m for m in doc["matches"] if m["round"] == "Grp A")
    assert grp["status"] == "completed" and grp["score1"] == 3 and grp["winnerPid"] == 1
    assert grp["bestOf"] == 5
    fin = next(m for m in doc["matches"] if m["round"] == "Final")
    assert fin["status"] == "pending" and fin["bestOf"] == 5


def test_missing_requested_by_build_exits_nonzero_and_keeps_old_data(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv("SNOOKER_ORG_X_REQUESTED_BY", raising=False)
    monkeypatch.delenv("SNOOKER_API_REQUESTED_BY", raising=False)
    out = tmp_path / "data"
    out.mkdir()
    sentinel = {"schemaVersion": 1, "sentinel": "old"}
    (out / "rankings.json").write_text(json.dumps(sentinel), encoding="utf-8")
    failed = tmp_path / "failed"
    rc = build.main([
        "--source", "api", "--out", str(out), "--failed-dir", str(failed),
        "--env-file", str(tmp_path / "missing.env"), "--cache", str(tmp_path / "cache"),
        "--today", "2026-12-24",
    ])
    assert rc == 2
    assert json.loads((out / "rankings.json").read_text(encoding="utf-8")) == sentinel
    assert (failed / "failure.json").exists()
    assert "api_not_configured" in (failed / "failure.json").read_text(encoding="utf-8")
    err = capsys.readouterr().err
    assert "SNOOKER_ORG_X_REQUESTED_BY" in err
    assert "X-Requested-By" in err


def test_api_outage_preserves_old_data_and_exits_zero(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("SNOOKER_ORG_X_REQUESTED_BY", "unit-test-secret-value")
    out = tmp_path / "data"
    out.mkdir()
    old_docs = {}
    for name in ("rankings.json", "one_year.json", "schedule.json", "meta.json", "history.json",
                 "invitationals.json", "draws.json", "matches.json", "odds.json"):
        old_docs[name] = {"schemaVersion": 1, "sentinel": name}
        (out / name).write_text(json.dumps(old_docs[name]), encoding="utf-8")

    def fail(self, query, expect=None, max_attempts=None):
        raise ApiUnavailable(f"simulated outage for {query}")

    monkeypatch.setattr(api_client.ApiClient, "_request_json", fail)
    rc = build.main([
        "--source", "api", "--out", str(out), "--failed-dir", str(tmp_path / "failed"),
        "--env-file", str(tmp_path / "missing.env"), "--cache", str(tmp_path / "cache"),
        "--today", "2026-12-24",
    ])
    assert rc == 0
    for name, doc in old_docs.items():
        assert json.loads((out / name).read_text(encoding="utf-8")) == doc  # untouched
    captured = capsys.readouterr()
    assert "keeping previous published data" in captured.err
    assert "unit-test-secret-value" not in captured.out and "unit-test-secret-value" not in captured.err


def test_is_career_high_guard_for_zero_null_missing_highest_ranking(tmp_path):
    clock = FakeClock()
    client = _client(tmp_path, clock, lambda url, timeout: (200, b"[]"))
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    src.players = {
        1: {"ID": 1, "FullName": "Zero Highest", "Nationality": "England", "HighestRanking": 0},
        2: {"ID": 2, "FullName": "Missing Highest", "Nationality": "England"},
        3: {"ID": 3, "FullName": "Null Highest", "Nationality": "Wales", "HighestRanking": None},
        4: {"ID": 4, "FullName": "Real Highest", "Nationality": "Scotland", "HighestRanking": 5},
    }
    projected = [{"PlayerID": pid, "Position": pid, "Sum": 1000 - pid * 10} for pid in (1, 2, 3, 4)]
    official = [{"PlayerID": pid, "Position": pid, "Sum": 1000 - pid * 10} for pid in (1, 2, 3, 4)]
    active_cal = {"id": 10, "name": "Test Open", "start": "2026-12-20", "end": "2026-12-26",
                  "_api": {"ValueType": "TO"}}
    doc = src._build_provisional({}, active_cal, 2026, projected, official, None, {}, set(), set())
    rows = {r["pid"]: r for r in doc["rows"]}
    assert rows[1]["highestCareer"] is None and rows[1]["star"] is False
    assert rows[2]["highestCareer"] is None and rows[2]["star"] is False
    assert rows[3]["highestCareer"] is None and rows[3]["star"] is False
    assert rows[4]["highestCareer"] == 5 and rows[4]["star"] is True  # rank 4 < HighestRanking 5


def test_ended_events_never_trigger_historical_t21_network_requests(tmp_path):
    clock = FakeClock()
    calls = []

    def transport(url, timeout):
        calls.append(url)
        return 200, b"[]"

    client = _client(tmp_path, clock, transport)
    src = ApiSource(cache_dir=tmp_path / "api-cache", prev_data_dir=tmp_path, today="2026-12-24", client=client)
    old_ev = {"id": 999, "name": "Historic", "type": "Ranking", "start": "2024-01-01", "end": "2024-01-07",
              "_api": {"NumUpcoming": 0, "NumActive": 0, "NumResults": 10}}
    assert src._event_points_current(old_ev, {"events": [old_ev]}, "t=21&e=999", is_active=False,
                                     ended=True, bootstrap_map=None) is None
    assert calls == []
    # the no-prev-snapshot fallback for season-2 only reads the raw cache and never hits the network
    src.players = {1: {"ID": 1, "FullName": "Alpha One", "Nationality": "England"}}
    cal_prev2 = {"events": [
        {"id": 1838, "name": "German Masters", "type": "Ranking", "start": "2025-01-27", "end": "2025-02-02",
         "_api": {"ID": 1838, "Main": 1838, "Type": "Ranking", "Stage": "F", "ValueType": "GM"}},
    ]}
    src._build_prev2_from_api(2026, "german-masters", cal_prev2, [{"PlayerID": 1, "Position": 1, "Sum": 10}])
    assert calls == []
