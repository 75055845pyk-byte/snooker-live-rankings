"""End-to-end build tests on synthetic fixtures: outputs, schema validation, safety gates."""

import json
from pathlib import Path

import jsonschema

from snooker_tracker import build

from . import fixture_factory as ff

PAIRS = [
    ("rankings.json", "rankings.schema.json"),
    ("one_year.json", "one_year.schema.json"),
    ("schedule.json", "schedule.schema.json"),
    ("meta.json", "meta.schema.json"),
    ("invitationals.json", "invitationals.schema.json"),
    ("draws.json", "draws.schema.json"),
    ("matches.json", "matches.schema.json"),
    ("odds.json", "odds.schema.json"),
]


def _validate_dir(directory: Path, schema_dir: Path) -> None:
    for data_name, schema_name in PAIRS:
        schema = json.loads((schema_dir / schema_name).read_text(encoding="utf-8"))
        doc = json.loads((directory / data_name).read_text(encoding="utf-8"))
        errs = list(jsonschema.Draft202012Validator(schema).iter_errors(doc))
        assert not errs, f"{data_name}: {[e.message for e in errs[:3]]}"


def test_offline_build_outputs_are_schema_valid(built, schema):
    _validate_dir(built, build.config.SCHEMAS_DIR)


def test_rankings_document(built_docs):
    r = built_docs["rankings"]
    assert r["season"]["code"] == 2026 and r["snapshot"]["generatedAtUtc"] == "2026-12-20T09:18:00Z"
    assert [e["slug"] for e in r["events"]] == ["german-masters", "world-championship"]
    assert r["events"][0]["deducts"] == {
        "eventId": 8002, "code": "GM", "season": 2024, "seasonLabel": "2024/25",
        "nameEn": "German Masters", "nameZh": "德国大师赛",
        "dateLabelEn": "27 Jan - 2 Feb 2025", "editionYear": 2025, "labelZh": "2025 德国大师赛",
    }
    assert r["events"][0]["lockedPlayers"] == 1 and r["events"][0]["lockedTotal"] == 5400
    # current event & pending final
    ce = r["currentEvent"]
    assert ce["id"] == 9001 and ce["slug"] == "scottish-open"
    assert ce["inProgress"] is True and ce["code"] == "SO"
    m = ce["pendingMatches"][0]
    assert m["player1"]["nameEn"] == "Alpha One" and m["player2"]["nameEn"] == "Beta Two"
    assert m["scheduledBeijing"] == "2026-12-16 21:00"
    assert m["currentPoints"] == {"player1": 10000, "player2": 45000}
    assert m["winDelta"] == {"player1": 90000, "player2": 55000}
    by = {p["id"]: p for p in r["players"]}
    assert by[101]["nameEn"] == "Alpha One" and by[101]["hasZh"] is True and by[101]["nameZh"] == "阿尔法"
    assert by[101]["pinyin"] == "aerfa" and by[101]["flag"] == "gb-eng"
    # official window fields (template=31) + active cut-off components for the dual-mode switch
    assert r["officialUpdatedAt"] == "2026-12-13T01:10:00Z" and r["officialNote"] == "Updated after the Autumn Championship"
    assert r["snapshot"]["officialUpdatedAt"] == r["officialUpdatedAt"]
    assert by[101]["officialTotal"] == 95000 and by[101]["officialChange"] == 0 and by[101]["officialRank"] == 1
    assert by[101]["activeDefending"] == 5000 and by[101]["activeLocked"] == 10000
    for p in r["players"]:
        assert p["officialTotal"] - p["activeDefending"] + p["activeLocked"] == p["liveTotal"], p["nameEn"]
    # next-season preview: calendar events LEFT JOIN the historical season-1 columns
    assert by[102]["nextDefending"] == [
        {"points": 11000, "kind": "points"},
        {"points": 5400, "kind": "points"},
        {"points": 8000, "kind": "points"},
    ]
    assert by[103]["pointsReset"] is True and by[103]["defending"][0]["kind"] == "reset"
    assert by[105]["defending"][0]["kind"] == "prize_only"
    assert by[101]["floorTotal"] == 84000 and by[101]["baseTotal"] == 84000
    assert by[102]["floorTotal"] == 52900 and by[102]["lockedGuaranteed"] == 5400 and by[102]["baseTotal"] == 47500
    assert by[102]["floorRank"] == 2 and by[102]["floorRankDelta"] == 1
    # next season preview: British Open matched to the calendar, GM/WC = unmatched (tentative)
    ns = r["nextSeason"]
    assert ns["season"]["code"] == 2027
    assert [e["slug"] for e in ns["events"]] == ["british-open", "german-masters", "world-championship"]
    assert ns["events"][0]["status"] == "upcoming" and ns["events"][0]["discontinued"] is False
    assert ns["events"][0]["deducts"]["labelZh"] == "2025 英国公开赛"
    for e in ns["events"][1:]:
        assert e["status"] == "unmatched" and e["discontinued"] is False and e["estimated"] is True
        assert e["badgeZh"] == "待确认到期" and e["cutoffDate"].startswith("2028-")
    # current-season upcoming events carry the new status fields
    assert all(e["status"] == "upcoming" and e["discontinued"] is False and e["estimated"] is False for e in r["events"])
    assert [e["cutoffDate"] for e in r["events"]] == [e["start"] for e in r["events"]]


def test_one_year_document(built_docs):
    oy = built_docs["one_year"]
    assert len(oy["players"]) == 34
    assert oy["cutLines"]["wgp"] == {
        "rank": 32, "lineTotal": 3000,
        "inside": {"id": 232, "nameEn": "Player 32", "nameZh": None, "rank": 32, "total": 3000},
        "outside": {"id": 233, "nameEn": "Player 33", "nameZh": None, "rank": 33, "total": 2000},
        "gap": 1000,
    }
    assert oy["cutLines"]["pc"]["gap"] == 1000 and oy["cutLines"]["pc"]["lineTotal"] == 19000
    assert oy["cutLines"]["tc"]["gap"] == 1000 and oy["cutLines"]["tc"]["lineTotal"] == 23000
    assert oy["players"][0]["insideCutoff"] is True and oy["players"][-1]["insideCutoff"] is False
    assert oy["players"][0]["points"][0] == 34000
    assert [e["nameZh"] for e in oy["events"]][:1] == ["英国公开赛"]


def test_schedule_separates_ranking_and_invitational(built_docs):
    s = built_docs["schedule"]
    assert [e["nameZh"] for e in s["current"]] == ["苏格兰公开赛"]
    assert s["current"][0]["type"] == "ranking" and s["current"][0]["status"] == "in_progress"
    remaining = {e["nameEn"]: e for e in s["remaining"]}
    inv = remaining["Masters"]
    assert inv["type"] == "invitational" and inv["countsForRanking"] is False
    assert "不计/不扣" in inv["tagZh"] and inv["deducts"] is None
    gm = remaining["German Masters"]
    assert gm["type"] == "ranking" and gm["countsForRanking"] is True
    assert gm["deducts"]["labelZh"] == "2025 德国大师赛" and gm["defendingPlayersCount"] == 3
    wc = remaining["World Championship"]
    assert [q["nameEn"] for q in wc["qualifiers"]] == ["World Championship Qualifiers"]
    assert all(e["countsForRanking"] is False for e in s["remaining"] if e["type"] == "invitational")
    # invitational never leaks into the ranking / deduction tables
    r = built_docs["rankings"]
    assert all(e["slug"] not in ("masters",) for e in r["events"])
    assert s["nextSeason"]["events"][0]["nameZh"] == "英国公开赛"
    # earlier main-tour events are listed as finished (not as upcoming / current)
    fin = {e["nameEn"]: e for e in s["finished"]}
    assert fin["Autumn Championship"]["status"] == "finished" and fin["Autumn Championship"]["countsForRanking"] is True
    assert all(e["slug"] != "autumn-championship" for e in s["remaining"] + s["current"])


def test_meta_document(built_docs):
    m = built_docs["meta"]
    rec = m["reconciliation"]
    assert rec["ok"] is True and rec["groups"]["all"] == {"checked": 6, "ok": 6, "mismatchCount": 0, "maxAbsDiff": 0}
    assert rec["pointsResetPlayers"] == [103]
    assert [o["playerId"] for o in rec["overridesApplied"]] == [104]
    check_names = {c["name"]: c["ok"] for c in rec["checks"]}
    assert check_names["official_window_identity"] is True and check_names["official_total_identity"] is True
    assert m["dataSource"]["mode"] == "html" and m["dataSource"]["buildMode"] == "offline-fixtures"
    assert m["dataSource"]["attribution"] == "Data source: snooker.org"
    assert len(m["dataSource"]["docs"]) == 10
    assert rec["historicalCoverage"]["ok"] is True and rec["historicalCoverage"]["uncovered"] == []
    assert m["apiAdapter"]["configured"] is False and m["apiAdapter"]["status"] == "not_configured"
    assert m["stats"]["players"] == 6 and m["stats"]["rankingEventsRemaining"] == 2
    assert m["stats"]["nextSeasonEvents"] == 3 and m["stats"]["nextSeasonDiscontinued"] == 0
    assert m["names"]["zhMapped"] == 2 and "Gamma Three" in m["names"]["fallbackEnglish"]
    assert "Beta Two" not in m["names"]["fallbackEnglish"]


def test_reconciliation_mismatch_blocks_publish_and_keeps_previous_snapshot(tmp_path):
    fx = tmp_path / "fx"
    ff.write_fixture_set(fx, tamper_floor=(106, 1000))
    out = tmp_path / "data"
    out.mkdir()
    sentinel = '{"sentinel": "last good snapshot"}'
    (out / "rankings.json").write_text(sentinel, encoding="utf-8")
    failed = tmp_path / "failed"

    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out),
        "--failed-dir", str(failed), "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6", "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 3
    # previous good data untouched
    assert (out / "rankings.json").read_text(encoding="utf-8") == sentinel
    assert not (out / "meta.json").exists()
    # staged output keeps the mismatch details in meta.json (+ a failure.json marker for CI artifacts)
    meta = json.loads((failed / "meta.json").read_text(encoding="utf-8"))
    m = meta["reconciliation"]["mismatches"][0]
    assert meta["reconciliation"]["ok"] is False
    assert (m["playerId"], m["diff"], m["floorTotal"], m["expectedFloor"]) == (106, 1000, 38000, 37000)
    assert m["defendingSites"] == [{"eventSlug": "german-masters", "points": 3000, "kind": "points"}]
    failure = json.loads((failed / "failure.json").read_text(encoding="utf-8"))
    assert failure["reason"] == "reconciliation_mismatch" and failure["mismatchCount"] == 1


def test_allow_mismatch_publishes_with_warning_flag(tmp_path, schema):
    fx = tmp_path / "fx"
    ff.write_fixture_set(fx, tamper_floor=(106, 1000))
    out = tmp_path / "data"
    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out),
        "--failed-dir", str(tmp_path / "failed"), "--today", "2026-12-14", "--allow-mismatch", "--min-players", "6", "--min-one-year", "6", "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 0
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is False and meta["reconciliation"]["mismatchCount"] == 1
    assert meta["reconciliation"]["mismatches"][0]["diff"] == 1000
    _validate_dir(out, build.config.SCHEMAS_DIR)


def test_garbage_fetch_never_overwrites_data(tmp_path):
    fx = tmp_path / "fx"
    fx.mkdir()
    (fx / "template35.html").write_text("<html><title>Provisional Rankings 2026/2027</title><body>oops</body></html>", encoding="utf-8")
    out = tmp_path / "data"
    out.mkdir()
    (out / "rankings.json").write_text('{"keep": true}', encoding="utf-8")
    rc = build.main(["--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(tmp_path / "failed"), "--today", "2026-12-14"])
    assert rc == 2
    assert (out / "rankings.json").read_text(encoding="utf-8") == '{"keep": true}'
    # failed builds always leave evidence for the CI artifact upload
    failure = json.loads((tmp_path / "failed" / "failure.json").read_text(encoding="utf-8"))
    assert failure["reason"] in ("fetch_failed", "parse_failed", "integrity_gate")


def test_history_is_compact_and_deduplicated(built):
    hist = json.loads((built / "history.json").read_text(encoding="utf-8"))
    assert len(hist["snapshots"]) == 1
    snap = hist["snapshots"][0]
    assert snap["generatedAtUtc"] == "2026-12-20T09:18:00Z" and len(snap["players"]) == 6
    assert snap["players"][0] == [101, 1, 100000]


def test_invalid_overrides_missing_season_blocks_build(tmp_path):
    fx = tmp_path / "fx"
    ff.write_fixture_set(fx)
    (fx / "overrides.json").write_text(
        '{ "carryoverDeductions": { "104": { "world-championship": { "points": 50000 } } } }', encoding="utf-8")
    out = tmp_path / "data"
    out.mkdir()
    (out / "rankings.json").write_text('{"keep": true}', encoding="utf-8")
    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out),
        "--failed-dir", str(tmp_path / "failed"), "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 2
    assert (out / "rankings.json").read_text(encoding="utf-8") == '{"keep": true}'
    failure = json.loads((tmp_path / "failed" / "failure.json").read_text(encoding="utf-8"))
    assert failure["reason"] == "invalid_overrides" and "season" in failure["detail"]


def test_history_dedupes_identical_rankings_and_appends_real_changes(tmp_path):
    def rk(gen, top_total):
        return {"snapshot": {"generatedAtUtc": gen}, "season": {"code": 2026},
                "players": [{"id": 1, "provisionalRank": 1, "liveTotal": top_total}]}

    hist = {"schemaVersion": 1, "snapshots": []}
    hp = tmp_path / "history.json"
    prev = build.update_history(hp, hist, rk("2026-12-20T09:18:00Z", 100), append_mode=True)
    assert len(hist["snapshots"]) == 1 and prev is None
    # same numbers, newer generatedAt -> tail refreshed in place, no duplicate snapshot
    prev = build.update_history(hp, hist, rk("2026-12-20T10:17:00Z", 100), append_mode=True)
    assert len(hist["snapshots"]) == 1 and hist["snapshots"][0]["generatedAtUtc"] == "2026-12-20T10:17:00Z" and prev is None
    # real change -> appended, previous snapshot returned as "prev"
    prev = build.update_history(hp, hist, rk("2026-12-20T11:17:00Z", 155), append_mode=True)
    assert len(hist["snapshots"]) == 2 and prev["players"][0][2] == 100
    # unchanged again -> still two distinct snapshots; prev points at the last distinct one
    prev = build.update_history(hp, hist, rk("2026-12-20T12:17:00Z", 155), append_mode=True)
    assert len(hist["snapshots"]) == 2 and hist["snapshots"][-1]["generatedAtUtc"] == "2026-12-20T12:17:00Z"
    assert prev["players"][0][2] == 100
