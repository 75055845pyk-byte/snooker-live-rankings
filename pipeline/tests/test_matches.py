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
    # live outranks completed results
    assert matches.event_phase(ev, [{"status": "completed"}, {"status": "live"}], now, "2026-12-22") == "in_progress"
    # yesterday 12 completed + today 9 pending (no live, before today's first kickoff) -> 进行中, never 今日开赛
    mixed = [{"status": "completed", "scheduledUtc": None}] * 12 + [{"status": "pending", "scheduledUtc": "2026-12-22T11:00:00Z"}] * 9
    assert matches.event_phase({"start": "2026-12-21", "end": "2026-12-22"}, mixed,
                               datetime(2026, 12, 22, 1, 0, tzinfo=timezone.utc), "2026-12-22") == "in_progress"
    # future event -> 未开赛
    assert matches.event_phase({"start": "2027-01-10", "end": "2027-01-17"}, [{"status": "pending", "scheduledUtc": "2027-01-10T13:00:00Z"}], now, today_bj) == "upcoming"
    # today without any concrete match info -> still 今日开赛, never falsely 进行中
    assert matches.event_phase(ev, [], now, today_bj) == "today_start"
    # all completed: still 进行中 while the calendar day is current, 已完赛 once the end date has passed
    assert matches.event_phase({"start": "2026-12-22", "end": "2026-12-22"}, [{"status": "completed", "scheduledUtc": None}], now, "2026-12-22") == "in_progress"
    assert matches.event_phase({"start": "2026-12-10", "end": "2026-12-16"}, [{"status": "completed", "scheduledUtc": "2026-12-14T13:00:00Z"}], now, today_bj) == "completed"


def test_event_page_parser_reads_tbody_group_results_and_upcoming():
    doc = parse.parse_event(ff.cl_event_page_html())
    assert doc["generatedAt"] == "2026-12-22T05:19:00Z"
    assert [r["name"] for r in doc["main"]] == ["Final", "Semifinals", "Group"]
    rounds = {r["name"]: r for r in doc["main"]}
    assert rounds["Final"]["bestOf"] == 5 and len(rounds["Final"]["matches"]) == 1
    assert rounds["Final"]["matches"][0]["player1"] is None  # TBD placeholder, not a concrete fixture
    grp = rounds["Group"]["matches"]
    assert len(grp) == 5  # tbody.leaguetable standings skipped; plain tbody match rows parsed
    assert [m["status"] for m in grp] == ["completed", "completed", "pending", "pending", "completed"]
    first = grp[0]
    assert (first["player1"]["name"], first["score1"], first["score2"]) == ("Beta Two", 3, 2)
    assert first["winnerPid"] == 102 and first["scheduledUtc"] is None
    assert grp[2]["scheduledUtc"] == "2026-12-22T11:00:00Z" and grp[2]["status"] == "pending"
    assert grp[4]["winnerPid"] == 102 and grp[4]["scheduledUtc"] is None


def _cl_template_doc() -> dict:
    """Simulated template=24 upcoming page for the synthetic CL event page (9 remaining style)."""
    A = {"pid": 101, "name": "Alpha One", "seed": None, "countryClass": "eng"}
    B = {"pid": 102, "name": "Beta Two", "seed": None, "countryClass": "cn"}
    C = {"pid": 103, "name": "Gamma Three", "seed": None, "countryClass": "sco"}
    D = {"pid": 104, "name": "Delta Four", "seed": None, "countryClass": "wal"}

    def row(p1, p2, sched):
        return {"round": "Grp A", "bestOf": 5, "player1": p1, "player2": p2, "score1": None, "score2": None,
                "status": "pending", "winnerPid": None, "scheduledUtc": sched, "walkover": False, "unfinished": False}

    return {"generatedAt": "2026-12-22T05:10:00Z", "title": "Upcoming Matches", "info": "", "matches": [
        row(B, A, "2026-12-21T11:00:00Z"),   # overlaps page #1 (completed) with flipped order
        row(A, C, "2026-12-22T11:00:00Z"),   # overlaps page #3 (pending)
        row(C, D, "2026-12-22T12:30:00Z"),   # overlaps page #2 (page says completed -> page wins)
        row(D, B, "2026-12-22T12:30:00Z"),   # overlaps page #4 (pending) with flipped order
        row(A, D, "2026-12-22T14:00:00Z"),   # template-only fixture still kept
    ]}


def test_merge_event_matches_dedupes_completed_and_upcoming():
    page = parse.parse_event(ff.cl_event_page_html())
    merged = matches.merge_event_matches(_cl_template_doc(), page)
    assert len(merged) == 6  # 5 page rows + 1 template-only; every overlapping pair de-duplicated
    pairs = [frozenset((m["player1"]["pid"], m["player2"]["pid"])) for m in merged]
    assert len(pairs) == len(set(pairs))
    assert all(m["round"] == "Grp A" and m["bestOf"] == 5 for m in merged)
    assert [(m["status"], m["score1"], m["score2"], m["winnerPid"], m["scheduledUtc"]) for m in merged] == [
        ("completed", 3, 2, 102, "2026-12-21T11:00:00Z"),
        ("completed", 3, 1, 103, "2026-12-22T12:30:00Z"),
        ("pending", None, None, None, "2026-12-22T11:00:00Z"),
        ("pending", None, None, None, "2026-12-22T12:30:00Z"),
        ("completed", 3, 0, 102, None),
        ("pending", None, None, None, "2026-12-22T14:00:00Z"),
    ]
    # event-page orientation / status wins on overlap; template-only row appended last
    assert merged[0]["player1"]["pid"] == 102 and merged[0]["player2"]["pid"] == 101
    assert merged[1]["status"] == "completed" and merged[1]["player1"]["pid"] == 103
    assert merged[3]["player1"]["pid"] == 102 and merged[3]["player2"]["pid"] == 104
    assert (merged[5]["player1"]["pid"], merged[5]["player2"]["pid"]) == (101, 104)


def test_merge_event_matches_graceful_without_results_or_pages():
    tmpl = _cl_template_doc()
    # event page missing/unavailable -> template=24 upcoming rows unchanged
    only_t = matches.merge_event_matches(tmpl, None)
    assert len(only_t) == 5 and all(m["status"] == "pending" and m["scheduledUtc"] for m in only_t)
    # event page with only TBD placeholder rows -> still template=24 rows
    tbd_only = {"main": [{"name": "Final", "bestOf": 5, "matches": [{"player1": None, "player2": None, "status": "pending", "scheduledUtc": None}]}]}
    assert len(matches.merge_event_matches(tmpl, tbd_only)) == 5
    # template=24 missing -> event page still yields completed scores + upcoming fixtures
    only_p = matches.merge_event_matches(None, parse.parse_event(ff.cl_event_page_html()))
    assert len(only_p) == 5
    assert [m["status"] for m in only_p] == ["completed", "completed", "pending", "pending", "completed"]
    assert only_p[4]["scheduledUtc"] is None
    # both missing / no concrete rows -> empty (frontend falls back to the station calendar)
    assert matches.merge_event_matches(None, None) == []
    assert matches.merge_event_matches({"matches": []}, {"main": [{"name": "Group", "matches": [{"player1": None, "player2": None, "status": "pending"}]}]}) == []


def test_build_matches_keeps_scores_orders_completed_last_and_phase():
    page = parse.parse_event(ff.cl_event_page_html())
    bundle = SimpleNamespace(season=2026, match_events={"2794": _cl_template_doc()}, match_event_pages={"2794": page})
    schedule_doc = {
        "current": [{
            "id": 2794, "slug": "championship-league", "nameEn": "Championship League - Group 1",
            "nameZh": "冠军联赛（邀请赛版）第 1 组", "type": "invitational", "countsForRanking": False,
            "start": "2026-12-21", "end": "2026-12-22", "venue": "Mattioli Arena", "city": "Leicester", "countryZh": "英格兰",
        }],
        "remaining": [], "finished": [],
    }
    doc = matches.build_matches(bundle, _mini_rankings(), schedule_doc, None, None, {"built_at_iso": "2026-12-22T06:00:00Z"})
    assert doc["today"] == "2026-12-22" and doc["errorZh"] is None
    assert doc["provider"] == "snooker-org-html-eventpage+template24+invitationals+draws"
    # 12 completed + 9 pending shape generalised: mixed completed/pending -> 进行中
    assert [(e["id"], e["stageZh"], e["matchCount"], e["status"]) for e in doc["events"]] == [(2794, "第 1 组", 6, "in_progress")]
    ms = doc["matches"]
    # timed rows kickoff-sorted first (id 1 = completed-with-time), undated completed id 5 last
    assert [m["id"] for m in ms] == ["2794:1", "2794:3", "2794:2", "2794:4", "2794:6", "2794:5"]
    assert all(m["roundZh"] == "A 组" and m["bestOf"] == 5 for m in ms)
    by_id = {m["id"]: m for m in ms}
    m1 = by_id["2794:1"]
    assert m1["status"] == "completed" and (m1["score1"], m1["score2"], m1["winnerId"]) == (3, 2, 102)
    assert m1["scheduledBeijing"] == "2026-12-21 19:00" and m1["dateBeijing"] == "2026-12-21"
    m5 = by_id["2794:5"]
    assert m5["status"] == "completed" and (m5["score1"], m5["score2"], m5["winnerId"]) == (3, 0, 102)
    assert m5["scheduledUtc"] is None and m5["scheduledBeijing"] is None and m5["dateBeijing"] is None and m5["timeBeijing"] is None
    m3 = by_id["2794:3"]
    assert m3["status"] == "pending" and m3["scheduledUtc"] == "2026-12-22T11:00:00Z" and m3["score1"] is None
    assert m3["scheduledBeijing"] == "2026-12-22 19:00" and m3["timeBeijing"] == "19:00"
    assert ms[-1]["id"] == "2794:5"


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
    assert d["provider"].startswith("snooker-org-html-eventpage+template24")
    # active Scottish Open (event 9001): main event page (already fetched as current_event, no
    # extra request) supplies Final pending + 2 completed semis; template=24 adds 4 fixtures
    sc = [m for m in d["matches"] if m["eventSlug"] == "scottish-open"]
    assert len(sc) == 7
    # event-page Final (pending, kickoff 2026-12-16 13:00Z) sorts before the template rows
    assert sc[0]["roundZh"] == "决赛" and sc[0]["player1"]["nameZh"] == "阿尔法" and sc[0]["status"] == "pending"
    tmpl_first = next(m for m in sc if m["roundZh"] == "A 组")
    assert tmpl_first["player1"]["nameZh"] == "阿尔法" and tmpl_first["timeBeijing"] == "19:00" and tmpl_first["bestOf"] == 5
    done_semis = [m for m in sc if m["status"] == "completed"]
    assert len(done_semis) == 3 and all(m["score1"] is not None and m["score2"] is not None and m["winnerId"] for m in done_semis)
    # completed semis from the event page have no kickoff time -> null time fields, ordered last
    undated = [m for m in sc if m["scheduledUtc"] is None]
    assert len(undated) == 2 and sc[-2:] == undated
    assert all(m["dateBeijing"] is None and m["timeBeijing"] is None for m in undated)
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    doc_keys = [doc["key"] for doc in meta["dataSource"]["docs"]]
    assert any(k == "match_event_9001" for k in doc_keys)
    assert "match_event_page_9001" not in doc_keys  # event page reused from current_event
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
    ep = matches.HTML_EVENT_PAGE_PROVIDER
    assert ep.url(2794) == "https://www.snooker.org/res/index.asp?event=2794"
    assert ep.cache_key(2794) == "match_event_page_2794" and ep.offline_name(2794) == "event2794.html"
    assert ep.parse(ff.cl_event_page_html(), 2794)["title"].startswith("Championship League - Group 1")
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
