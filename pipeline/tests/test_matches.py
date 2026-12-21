"""Tests for data/matches.json: template=24 parser, builders, phase and fallbacks."""

from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

from snooker_tracker import build, matches, parse
from tests import fixture_factory as ff

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _args(fx: Path, out: Path, failed: Path) -> list[str]:
    return [
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(failed),
        "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ]


def _mini_rankings():
    return {
        "season": {"code": 2026, "label": "2026/27"},
        "players": [
            {"id": 101, "nameEn": "Alpha One", "nameZh": "阿尔法", "flag": "gb-eng"},
            {"id": 102, "nameEn": "Beta Two", "nameZh": "贝塔", "flag": "cn"},
            {"id": 103, "nameEn": "Gamma Three", "nameZh": "伽马", "flag": "gb-sct"},
            {"id": 104, "nameEn": "Delta Four", "nameZh": "德尔塔", "flag": "gb-wls"},
        ],
    }


def test_template24_parser_reads_fixtures_format_and_statuses():
    doc = parse.parse_schedule_matches(ff.schedule_matches_html())
    assert doc["generatedAt"] == "2026-12-21T08:19:00Z"
    assert "Upcoming Matches" in doc["title"]
    assert "Championship League - Group 1" in doc["info"]
    ms = doc["matches"]
    assert len(ms) == 4
    assert all(m["round"] == "Grp A" and m["bestOf"] == 5 for m in ms)
    assert [(m["player1"]["name"], m["player2"]["name"]) for m in ms] == [
        ("Alpha One", "Beta Two"), ("Gamma Three", "Delta Four"),
        ("Alpha One", "Gamma Three"), ("Beta Two", "Delta Four"),
    ]
    # pending / live / completed / pending
    assert [m["status"] for m in ms] == ["pending", "live", "completed", "pending"]
    assert (ms[1]["score1"], ms[1]["score2"]) == (2, 1) and ms[1]["winnerPid"] is None
    assert (ms[2]["score1"], ms[2]["score2"]) == (3, 1) and ms[2]["winnerPid"] == 101
    assert [m["scheduledUtc"] for m in ms] == [
        "2026-12-21T11:00:00Z", "2026-12-21T12:30:00Z", "2026-12-21T14:00:00Z", "2026-12-22T11:00:00Z",
    ]


def test_event_phase_distinguishes_today_start_vs_in_progress():
    now = datetime(2026, 12, 21, 8, 30, tzinfo=timezone.utc)
    today_bj = "2026-12-21"
    ev = {"start": "2026-12-21", "end": "2026-12-22"}
    # today, first match not started yet -> 今日开赛
    assert matches.event_phase(ev, [{"status": "pending", "scheduledUtc": "2026-12-21T11:00:00Z"}], now, today_bj) == "today_start"
    # today, first match start time already passed (still pending in source) -> 进行中
    assert matches.event_phase(ev, [{"status": "pending", "scheduledUtc": "2026-12-21T08:00:00Z"}], now, today_bj) == "in_progress"
    # live score / completed result -> 进行中
    assert matches.event_phase(ev, [{"status": "live", "scheduledUtc": "2026-12-21T11:00:00Z"}], now, today_bj) == "in_progress"
    assert matches.event_phase(ev, [{"status": "completed", "scheduledUtc": "2026-12-21T07:00:00Z"}], now, today_bj) == "in_progress"
    # future event -> 未开赛
    assert matches.event_phase({"start": "2027-01-10", "end": "2027-01-17"}, [{"status": "pending", "scheduledUtc": "2027-01-10T13:00:00Z"}], now, today_bj) == "upcoming"
    # today without any concrete match info -> still 今日开赛, never falsely 进行中
    assert matches.event_phase(ev, [], now, today_bj) == "today_start"
    # past event with all results completed -> completed
    assert matches.event_phase({"start": "2026-12-10", "end": "2026-12-16"}, [{"status": "completed", "scheduledUtc": "2026-12-14T13:00:00Z"}], now, today_bj) == "completed"


def test_build_matches_merges_template24_masters_and_german_draws():
    parsed_cl = parse.parse_schedule_matches(ff.schedule_matches_html())
    bundle = SimpleNamespace(season=2026, match_events={"2794": parsed_cl})
    schedule_doc = {
        "current": [{
            "id": 2794, "slug": "championship-league", "nameEn": "Championship League - Group 1",
            "nameZh": "冠军联赛（邀请赛版）第 1 组", "type": "invitational", "countsForRanking": False,
            "start": "2026-12-21", "end": "2026-12-22", "venue": "Mattioli Arena", "city": "Leicester", "countryZh": "英格兰",
        }],
        "remaining": [], "finished": [],
    }
    invitationals_doc = {
        "tripleCrown": {"events": [{
            "key": "masters", "eventId": 2560, "nameEn": "Masters", "nameZh": "大师赛", "start": "2027-01-10", "end": "2027-01-17",
            "venue": "Alexandra Palace", "city": "London", "countryZh": "英格兰", "sourceUrl": "https://www.snooker.org/res/index.asp?event=2560",
            "pageGeneratedAt": "2026-12-09T21:27:00Z", "status": "upcoming",
            "rounds": [{
                "name": "Round 1", "nameZh": "16 强（首轮）", "bestOf": 11,
                "matches": [
                    {"slot": "R1-1", "status": "pending", "scheduledUtc": "2027-01-13T19:00:00Z", "scheduledBeijing": "2027-01-14 03:00",
                     "score1": None, "score2": None, "winnerId": None,
                     "player1": {"id": 101, "nameEn": "Alpha One", "nameZh": "阿尔法", "flag": "gb-eng", "seed": 1},
                     "player2": {"id": 102, "nameEn": "Beta Two", "nameZh": "贝塔", "flag": "cn", "seed": 16}},
                    {"slot": "QF1", "status": "pending", "scheduledUtc": None, "player1": None, "player2": None},  # TBD ignored
                ],
            }],
        }]},
    }
    draws_doc = {
        "mode": "bracket", "parsed": True,
        "event": {"id": 2763, "slug": "german-masters", "nameEn": "German Masters", "nameZh": "德国大师赛",
                  "start": "2027-01-25", "end": "2027-01-31", "venue": "Tempodrom", "city": "Berlin", "countryZh": "德国",
                  "sourceUrl": "https://www.snooker.org/res/index.asp?event=2763", "pageGeneratedAt": "2026-11-27T15:47:00Z"},
        "rounds": [
            {"name": "Qual Round 1", "bestOf": None, "matches": [
                {"slot": "Q1-1", "status": "completed", "scheduledUtc": None, "winnerId": 103, "score1": 5, "score2": 1,
                 "player1": {"id": 103, "nameEn": "Gamma Three", "nameZh": "伽马", "flag": "gb-sct", "seed": 50},
                 "player2": {"id": 104, "nameEn": "Delta Four", "nameZh": "德尔塔", "flag": "gb-wls", "seed": 60}},
            ]},
            {"name": "Round 1", "nameZh": "64 强轮", "bestOf": 9, "matches": [
                {"slot": "R1-1", "status": "pending", "scheduledUtc": "2027-01-25T14:00:00Z", "score1": None, "score2": None, "winnerId": None,
                 "player1": {"id": 101, "nameEn": "Alpha One", "nameZh": "阿尔法", "flag": "gb-eng", "seed": 1},
                 "player2": {"id": 102, "nameEn": "Beta Two", "nameZh": "贝塔", "flag": "cn", "seed": 57}},
                {"slot": "R1-2", "status": "pending", "scheduledUtc": "2027-01-25T19:00:00Z", "score1": None, "score2": None, "winnerId": None,
                 "player1": {"id": 103, "nameEn": "Gamma Three", "nameZh": "伽马", "flag": "gb-sct", "seed": 13},
                 "player2": {"id": 104, "nameEn": "Delta Four", "nameZh": "德尔塔", "flag": "gb-wls", "seed": 63}},
            ]},
        ],
    }
    ctx = {"built_at_iso": "2026-12-21T08:30:00Z"}
    doc = matches.build_matches(bundle, _mini_rankings(), schedule_doc, invitationals_doc, draws_doc, ctx)
    assert doc["today"] == "2026-12-21" and doc["generatedAtUtc"] == "2026-12-21T08:30:00Z"
    # synthetic CL page contains a live and a completed match -> 进行中
    assert [(e["id"], e["seriesKey"], e["stageZh"], e["badgeZh"], e["matchCount"], e["status"]) for e in doc["events"]] == [
        (2794, "championship-league", "第 1 组", "邀请", 4, "in_progress"),
        (2560, "masters", None, "三大赛", 1, "upcoming"),
        (2763, "german-masters", None, "排名", 2, "upcoming"),
    ]
    ms = doc["matches"]
    assert len(ms) == 7  # 4 CL + 1 Masters (TBD skipped) + 2 German held-over (qualifier without time skipped)
    assert [m["scheduledUtc"] for m in ms] == sorted(m["scheduledUtc"] for m in ms)
    # CL first match: mapped Chinese names, A组, BO5, Beijing kickoff time
    first = ms[0]
    assert first["eventShortZh"] == "冠军联赛" and first["stageZh"] == "第 1 组" and first["roundZh"] == "A 组"
    assert first["bestOf"] == 5 and first["scheduledBeijing"] == "2026-12-21 19:00" and first["dateBeijing"] == "2026-12-21"
    assert first["timeBeijing"] == "19:00" and first["status"] == "pending"
    assert first["player1"]["nameZh"] == "阿尔法" and first["player2"]["nameZh"] == "贝塔"
    assert first["matchKey"] == "2794:101:102:2026-12-21T11:00:00Z"
    live = next(m for m in ms if m["status"] == "live")
    assert (live["score1"], live["score2"]) == (2, 1)
    done = next(m for m in ms if m["status"] == "completed")
    assert done["winnerId"] == 101 and (done["score1"], done["score2"]) == (3, 1)
    masters_m = next(m for m in ms if m["seriesKey"] == "masters")
    assert masters_m["roundZh"] == "16 强" and masters_m["bestOf"] == 11 and masters_m["badgeZh"] == "三大赛"
    german = [m for m in ms if m["seriesKey"] == "german-masters"]
    assert len(german) == 2 and all(m["roundZh"] == "64 强" and m["bestOf"] == 9 and m["badgeZh"] == "排名" for m in german)
    assert german[0]["scheduledBeijing"] == "2027-01-25 22:00"


def test_html_source_fetches_template24_page_for_active_event(tmp_path):
    fx = tmp_path / "fx"
    shutil.copytree(FIXTURES, fx)
    (fx / "match_event9001.html").write_text(ff.schedule_matches_html(), encoding="utf-8")
    out = tmp_path / "data"
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    d = json.loads((out / "matches.json").read_text(encoding="utf-8"))
    assert d["provider"].startswith("snooker-org-html-template24")
    # template=24 page for the active Scottish Open (event 9001): 4 synthetic fixtures mapped to rankings names
    sc = [m for m in d["matches"] if m["eventSlug"] == "scottish-open"]
    assert len(sc) == 4 and sc[0]["player1"]["nameZh"] == "阿尔法" and sc[0]["roundZh"] == "A 组"
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert any(doc["key"] == "match_event_9001" for doc in meta["dataSource"]["docs"])
    assert build.validate_outputs(out) == []


def test_matches_failure_never_blocks_build(tmp_path, monkeypatch, capsys):
    fx = tmp_path / "fx"
    ff.write_fixture_set(fx)
    out = tmp_path / "data"
    monkeypatch.setattr(build, "build_matches", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("synthetic matches explosion")))
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    assert "matches build failed" in capsys.readouterr().err
    d = json.loads((out / "matches.json").read_text(encoding="utf-8"))
    assert d["events"] == [] and d["matches"] == [] and "synthetic matches explosion" in d["errorZh"]
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert build.validate_outputs(out) == []


def test_match_providers_and_api_reservation():
    hp = matches.HTML_MATCH_PROVIDER
    # snooker.org only honours template before event (event-first triggers 307 -> noasp)
    assert hp.url(2794) == "https://www.snooker.org/res/index.asp?template=24&event=2794"
    assert hp.cache_key(2794) == "match_event_2794" and hp.offline_name(2794) == "match_event2794.html"
    api = matches.ApiMatchesProvider()
    assert api.templates == (6, 7, 14, 15) and "t=6" in api.url(2794)
    try:
        api.parse(b"{}", 2794)
        raise AssertionError("api adapter is reserved and should not parse yet")
    except NotImplementedError:
        pass
    # active/near-term event selection (window = 2 days)
    cal = {"events": [
        {"id": 1, "name": "Done", "type": "Ranking", "start": "2026-12-10", "end": "2026-12-16", "status": "former", "seq": 1},
        {"id": 2, "name": "Active", "type": "Ranking", "start": "2026-12-21", "end": "2026-12-22", "status": "current", "seq": 2},
        {"id": 3, "name": "Near", "type": "Invitational", "start": "2026-12-23", "end": "2026-12-23", "status": "upcoming", "seq": 3},
        {"id": 4, "name": "Far", "type": "Ranking", "start": "2027-01-10", "end": "2027-01-17", "status": "upcoming", "seq": 4},
        {"id": 5, "name": "Qual", "type": "Qualifying", "start": "2026-12-21", "end": "2026-12-21", "status": "current", "seq": 5},
    ]}
    assert [e["id"] for e in matches.pick_match_events(cal, "2026-12-21")] == [2, 3]
