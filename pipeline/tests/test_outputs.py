"""Validate the committed data/*.json snapshot.

These checks are structural + invariant based on purpose: they must keep passing
after the live pipeline refreshes data/ (e.g. when an in-progress final ends and
totals change).  Concrete 2026-12-20 numbers are covered by the synthetic
fixture tests (test_build / test_reconcile / test_simulate).
"""

import re
from datetime import datetime, timedelta

import jsonschema
import pytest

from snooker_tracker import simulate


@pytest.fixture(scope="module")
def docs(real_data):
    if "rankings" not in real_data:
        pytest.skip("data/*.json not built yet")
    return real_data


@pytest.mark.parametrize("data_name,schema_name", [
    ("rankings", "rankings.schema.json"),
    ("one_year", "one_year.schema.json"),
    ("schedule", "schedule.schema.json"),
    ("meta", "meta.schema.json"),
])
def test_outputs_match_json_schema(docs, schema, data_name, schema_name):
    errs = list(jsonschema.Draft202012Validator(schema(schema_name)).iter_errors(docs[data_name]))
    assert errs == [], [e.message for e in errs[:3]]


def test_real_data_reconciles_to_zero(docs):
    meta, rankings = docs["meta"], docs["rankings"]
    rec = meta["reconciliation"]
    players = rankings["players"]
    n = len(players)
    assert n >= 64
    assert rec["ok"] is True
    assert rec["tolerance"] == 0 and rec["mismatchCount"] == 0 and rec["mismatches"] == []
    for key, limit in (("top20", 20), ("top64", 64), ("all", None)):
        g = rec["groups"][key]
        assert g["mismatchCount"] == 0 and g["maxAbsDiff"] == 0 and g["ok"] == g["checked"]
        assert g["checked"] == (min(limit, n) if limit else n)
    assert all(c["ok"] for c in rec["checks"]), [c["name"] for c in rec["checks"] if not c["ok"]]
    cov = rec["historicalCoverage"]
    assert cov["ok"] is True and cov["uncovered"] == []
    assert cov["active"] == rankings["currentEvent"]["slug"]
    assert cov["pending"] == meta["reconciliation"]["remainingSlugs"]
    assert cov["expired"]

    events = rankings["events"]
    assert len(events) >= 1
    for p in players:
        # the core £0 identity, re-verified from the published rows themselves
        assert p["liveTotal"] - p["defendingTotal"] + p["lockedGuaranteed"] == p["floorTotal"], p["nameEn"]
        assert sum(d["points"] for d in p["defending"]) == p["defendingTotal"]
        assert sum(l["points"] for l in p["locked"]) == p["lockedGuaranteed"]
        assert len(p["defending"]) == len(p["locked"]) == len(events)
        assert len(p["nextDefending"]) == len(rankings["nextSeason"]["events"])
        assert p["baseTotal"] == p["liveTotal"] - p["defendingTotal"]
        assert p["floorRankDelta"] == p["provisionalRank"] - p["floorRank"]
        # live cut-off identity: points change equals current-event net change
        ce = p["currentEvent"]
        assert p["liveChange"] == ce["netChange"] == (ce["points"] or 0) - ce["deductedPrev"]
        for d in p["defending"]:
            if d["kind"] in ("prize_only", "reset", "blank"):
                assert d["points"] == 0


def test_real_snapshot_structure(docs):
    r, oy, sch, meta = docs["rankings"], docs["one_year"], docs["schedule"], docs["meta"]
    players = r["players"]
    n = len(players)

    # season label matches code, e.g. 2026 -> "2026/27"
    assert r["season"]["label"].startswith(str(r["season"]["code"]) + "/")
    assert r["attribution"] == "Data source: snooker.org"

    # events: date/cut-off ordered, unique slugs, each maps to its two-years-prior edition;
    # historical columns not on the calendar stay as discontinued / unmatched pure-deduction sites
    events = r["events"]
    assert [e["cutoffDate"] for e in events] == sorted(e["cutoffDate"] for e in events)
    assert len({e["slug"] for e in events}) == len(events)
    for e in events:
        assert e["status"] in ("upcoming", "unmatched") and e["datesLabel"] and e["nameZh"]
        assert e["deducts"] and e["deducts"]["labelZh"] and e["deducts"]["season"] == r["season"]["code"] - 2
        if e["discontinued"]:
            assert e["status"] == "unmatched" and e["estimated"] is True and e["renamed"] is False
            assert e["badgeZh"] == "停办 · 纯扣无补" and e["noteZh"]
            assert e["prizeTable"] == [] and e["lockedTotal"] == 0
        elif e["status"] == "unmatched" and e["renamed"]:
            assert e["estimated"] is True and e["discontinued"] is False
            assert e["badgeZh"] and e["badgeZh"].startswith("更名续办（") and e["successor"]
        elif e["status"] == "unmatched":
            assert e["estimated"] is True and e["badgeZh"] == "待确认到期" and e["renamed"] is False
        else:
            assert e["estimated"] is False and e["badgeZh"] is None and e["discontinued"] is False
            assert len(e["prizeTable"]) >= 1
            if e["renamed"]:
                assert e["renamedFrom"] and e["renamedFrom"]["slug"]
    ns = r["nextSeason"]
    assert ns["season"]["code"] == r["season"]["code"] + 1
    # next-season preview: historical season-1 columns LEFT JOIN next-season calendar
    assert [e["cutoffDate"] for e in ns["events"]] == sorted(e["cutoffDate"] for e in ns["events"])
    assert len({e["slug"] for e in ns["events"]}) == len(ns["events"])
    for e in ns["events"]:
        assert e["nameZh"] and e["datesLabel"] and e["cutoffDate"]
        assert e["status"] in ("upcoming", "unmatched")
        assert e["deducts"] and e["deducts"]["season"] == ns["season"]["code"] - 2
        if e["discontinued"]:
            assert e["status"] == "unmatched" and e["estimated"] is True and e["renamed"] is False
            assert e["badgeZh"] == "停办 · 纯扣无补"
        elif e["status"] == "unmatched" and e["renamed"]:
            assert e["estimated"] is True and e["discontinued"] is False
            assert e["badgeZh"] and e["badgeZh"].startswith("更名续办（") and e["successor"]
        elif e["status"] == "unmatched":
            assert e["estimated"] is True and e["badgeZh"] == "待确认到期" and e["renamed"] is False
        else:
            assert e["discontinued"] is False and e["estimated"] is False and e["badgeZh"] is None
            if e["renamed"]:
                assert e["renamedFrom"] and e["renamedFrom"]["slug"]

    # players: sequential provisional ranks, floor/base ranks are permutations
    assert [p["provisionalRank"] for p in players] == list(range(1, n + 1))
    assert sorted(p["floorRank"] for p in players) == list(range(1, n + 1))
    assert sorted(p["baseRank"] for p in players) == list(range(1, n + 1))
    assert [p["liveTotal"] for p in players] == sorted((p["liveTotal"] for p in players), reverse=True)
    mapped = [p for p in players if p["hasZh"]]
    assert len(mapped) >= n - 5  # zh mapping covers nearly everyone; fallback allowed
    assert all(p["pinyin"] and p["initials"] for p in mapped)
    assert all(p["nameEn"] and len(p["flag"]) >= 2 for p in players)
    ids = {p["id"] for p in players}

    # in-progress / active event: every pending / live match keeps the no-double-count delta rule
    ce = r["currentEvent"]
    if ce is not None:
        assert ce["slug"] and ce["nameZh"] and ce["start"] and ce["end"]
        assert isinstance(ce["inProgress"], bool)
        assert set(ce["stillInPlayerIds"]) <= ids
        for p in players:
            if p["id"] in ce["stillInPlayerIds"]:
                assert p["currentEvent"]["stillIn"] is True
        for m in ce["pendingMatches"]:
            assert m["player1"]["id"] in ids and m["player2"]["id"] in ids
            assert m["winnerPrize"] >= m["loserPrize"] > 0
            for side in ("player1", "player2"):
                assert m["winDelta"][side] == m["winnerPrize"] - m["currentPoints"][side]
                assert m["winDelta"][side] >= 0
            if m.get("inProgress"):
                assert m["score1"] is not None and m["score2"] is not None
        # while a match is still undecided both players remain in the still-in list
        for m in ce["pendingMatches"]:
            assert m["player1"]["id"] in ce["stillInPlayerIds"]
            assert m["player2"]["id"] in ce["stillInPlayerIds"]

    # one-year list & cut lines
    assert [c["key"] for c in oy["cutoffs"]] == ["tc", "pc", "wgp"]
    assert [c["rank"] for c in oy["cutoffs"]] == [12, 16, 32]
    oy_players = oy["players"]
    assert len(oy_players) >= 64
    assert [p["rank"] for p in oy_players] == sorted(p["rank"] for p in oy_players)
    inside = [p for p in oy_players if p["rank"] <= 32]
    assert sum(1 for p in oy_players if p["insideCutoff"]) == len(inside)
    assert all(p["insideCutoff"] for p in inside)
    assert all(not p["insideCutoff"] for p in oy_players if p["rank"] > 32)
    for p in oy_players:
        assert len(p["points"]) == len(oy["events"])
        assert p["total"] == sum(v for v in p["points"] if v)
    for key in ("tc", "pc", "wgp"):
        line = oy["cutLines"][key]
        ins, outs = line["inside"], line["outside"]
        assert ins and outs and ins["rank"] <= line["rank"] < outs["rank"]
        assert line["lineTotal"] == ins["total"]
        assert line["gap"] == ins["total"] - outs["total"]

    # schedule: ranking and invitational events strictly separated
    assert sch["attribution"] == "Data source: snooker.org"
    assert all(e["countsForRanking"] for e in sch["current"] if e["type"] == "ranking")
    assert sch["remaining"], "remaining schedule should not be empty"
    assert [e["start"] for e in sch["remaining"]] == sorted(e["start"] for e in sch["remaining"])
    ranking = [e for e in sch["remaining"] if e["type"] == "ranking"]
    inv = [e for e in sch["remaining"] if e["type"] == "invitational"]
    assert len(ranking) + len(inv) == len(sch["remaining"]) and len(ranking) >= 1
    for e in ranking:
        assert e["countsForRanking"] is True and "排名赛" in e["tagZh"]
        assert e["deducts"] is None or e["deducts"]["labelZh"]
        for q in e.get("qualifiers", []):
            assert q["nameZh"] and q["start"] <= q["end"]
    for e in inv:
        assert e["countsForRanking"] is False and "不计/不扣" in e["tagZh"]
        assert e.get("deducts") is None and e["typeLabelZh"] == "邀请赛"
    # the active T35 event (when not in progress) is highlighted as the next ranking stop
    nexts = [e for e in ranking if e.get("isNext")]
    assert len(nexts) <= 1
    if ce is not None and not ce["inProgress"]:
        assert nexts and nexts[0]["slug"] == ce["slug"], (ce["slug"], [e["slug"] for e in nexts])
        assert "下一站" in nexts[0]["tagZh"]
    # finished events are reported separately (e.g. the Scottish Open right after its final)
    assert isinstance(sch.get("finished"), list) and sch["finished"]
    assert all(e["status"] == "finished" for e in sch["finished"])
    assert [e["start"] for e in sch["finished"]] == sorted((e["start"] for e in sch["finished"]), reverse=True)
    for e in sch["finished"]:
        assert e["type"] in ("ranking", "invitational") and "已完赛" in e["tagZh"]
        assert e["countsForRanking"] == (e["type"] == "ranking")
    for e in sch["nextSeason"]["events"]:
        assert e["type"] in ("ranking", "invitational")

    # meta consistency
    gen = meta["snapshot"]["generatedAtUtc"]
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", gen)
    expect_bj = (datetime.strptime(gen, "%Y-%m-%dT%H:%M:%SZ") + timedelta(hours=8)).strftime("%Y-%m-%dT%H:%M:%S+08:00")
    assert meta["snapshot"]["generatedAtBeijing"] == expect_bj
    assert meta["snapshot"]["generatedAtBeijing"] == r["snapshot"]["generatedAtBeijing"]
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", meta["updatedAtUtc"])
    assert meta["dataSource"]["attribution"] == "Data source: snooker.org"
    assert meta["dataSource"]["mode"] in ("html", "api")
    assert len(meta["dataSource"]["docs"]) >= 5
    for d in meta["dataSource"]["docs"]:
        assert d["url"].startswith("http") and d["bytes"] > 0 and len(d["sha256"]) == 64
    assert meta["stats"]["players"] == n
    assert meta["stats"]["remainingEvents"] == len(events)
    assert meta["stats"]["oneYearPlayers"] == len(oy_players)
    assert meta["names"]["zhMapped"] == len(mapped)


def test_whatif_active_event_rule_on_real_snapshot(docs):
    """T35 活跃列（进行中或下一站）的已计入积分同时存在于实时总分与赛季末底盘：
    模拟该站夺冠只补差额（champion − 已计入），实时与底盘同步 +差额。
    例如德国大师赛阶段丁俊晖已带 £5,400 资格赛保底 → 夺冠实时/底盘均 +£94,600。
    """
    r = docs["rankings"]
    ce = r["currentEvent"]
    assert ce is not None and isinstance(ce["inProgress"], bool)
    champion = next((s["points"] for s in (ce.get("prizeTable") or []) if s["key"] == "champion"), None)
    if not champion:
        pytest.skip("active event has no champion prize table")
    included = [p for p in r["players"] if (p["currentEvent"]["points"] or 0) > 0]
    assert included, "expected players with points already counted in the active column"
    res = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": ce["slug"], "playerId": p["id"], "newPoints": champion}
        for p in included
    ])
    for p in included:
        s = res[p["id"]]
        counted = p["currentEvent"]["points"] or 0
        assert s["liveDelta"] == champion - counted, p["nameEn"]
        assert s["floorDelta"] == champion - counted, p["nameEn"]
        # the £0 identity still holds after the simulated active-event result
        assert s["liveTotal"] - p["defendingTotal"] + p["lockedGuaranteed"] == s["floorTotal"], p["nameEn"]
    ding = next((p for p in included if p["id"] == 224), None)
    if ding is not None and ding["currentEvent"]["points"] == 5400 and ce["slug"] == "german-masters":
        assert champion == 100000
        assert res[ding["id"]]["liveDelta"] == champion - 5400
        assert res[ding["id"]]["floorDelta"] == champion - 5400


def test_whatif_remaining_event_locked_rule_on_real_snapshot(docs):
    """后续待扣站（尚未成为 T35 活跃列、资格赛保底已进 T42）：
    实时含两年前待扣、底盘已含锁定保底 → 夺冠实时 +(champion − defending)、底盘 +(champion − locked)，
    模拟该站结算后 £0 恒等式仍成立。"""
    r = docs["rankings"]
    ce = r["currentEvent"]
    events, players = r["events"], r["players"]
    checked = 0
    for idx, ev in enumerate(events):
        champion = next((s["points"] for s in ev["prizeTable"] if s["key"] == "champion"), None)
        if not champion:
            continue
        locked_players = [p for p in players if p["locked"][idx]["points"] > 0]
        if not locked_players:
            continue
        checked += len(locked_players)
        res = simulate.apply_assumptions(players, events, ce, [
            {"scope": "remaining", "eventSlug": ev["slug"], "playerId": p["id"], "newPoints": champion}
            for p in locked_players
        ])
        for p in locked_players:
            s = res[p["id"]]
            locked = p["locked"][idx]["points"]
            defending = p["defending"][idx]["points"]
            assert s["liveDelta"] == champion - defending, (ev["slug"], p["nameEn"])
            assert s["floorDelta"] == champion - locked, (ev["slug"], p["nameEn"])
            # the £0 identity still holds after the simulated cut-off
            def_rest = p["defendingTotal"] - defending
            locked_rest = p["lockedGuaranteed"] - locked
            assert s["liveTotal"] - def_rest + locked_rest == s["floorTotal"], (ev["slug"], p["nameEn"])
            assert s["liveTotal"] - s["floorTotal"] == def_rest - locked_rest
    if checked == 0:
        # outside the window where a future event already has locked guarantees this is expected
        assert all(e["lockedTotal"] == 0 for e in events)


def test_next_season_discontinued_and_renamed_columns(docs):
    """下一赛季参考矩阵必须区分三类历史列：
    * 停办（Saudi Arabia Masters）：`停办 · 纯扣无补`，按原结束日 + 2 年 ~2027-08-16 预估到期；
    * 迁址更名续办（Xi'an Grand Prix → Shenzhen Open）：`更名续办（深圳公开赛）`，非停办，
      按更名后当前赛季档期 (+1 年) 预估 ~2027-09-28 ~ 2027-10-04，待 2027/28 赛历确认；
    * 未公布（当前赛季仍在赛历）：`待确认到期`；已公布（2027/28 赛历）：正常匹配 upcoming。
    """
    r = docs["rankings"]
    meta = docs["meta"]
    ns = r["nextSeason"]
    by_slug = {e["slug"]: (i, e) for i, e in enumerate(ns["events"])}

    # --- Saudi Arabia Masters: explicitly discontinued ---
    idx, sam = by_slug["saudi-arabia-masters"]
    assert sam["status"] == "unmatched" and sam["discontinued"] is True and sam["renamed"] is False
    assert sam["estimated"] is True and sam["badgeZh"] == "停办 · 纯扣无补"
    assert sam["nameZh"] == "沙特大师赛" and sam["cutoffDate"] == "2027-08-16"
    assert "~预估到期" in sam["datesLabel"] and sam["originalDatesLabel"] and sam["deducts"]["labelZh"]
    assert "中国公开赛" in sam["noteZh"] and "停办" in sam["noteZh"]
    sam_vals = [p["nextDefending"][idx]["points"] for p in r["players"]]
    assert max(sam_vals) == 500000 and sum(1 for v in sam_vals if v > 0) >= 20

    # --- Xi'an Grand Prix: relocated/renamed to Shenzhen Open (NOT discontinued) ---
    idx, xgp = by_slug["xian-grand-prix"]
    assert xgp["status"] == "unmatched" and xgp["discontinued"] is False and xgp["renamed"] is True
    assert xgp["estimated"] is True and xgp["badgeZh"] == "更名续办（深圳公开赛）"
    assert xgp["nameZh"] == "西安大奖赛" and xgp["shortZh"] == "西安赛"
    assert xgp["originalDatesLabel"] == "7-13 Oct 2025" and xgp["deducts"]["labelZh"] == "2025 西安大奖赛"
    assert xgp["start"] == "2027-09-28" and xgp["end"] == "2027-10-04" and xgp["cutoffDate"] == "2027-10-04"
    succ = xgp["successor"]
    assert succ["slug"] == "shenzhen-open" and succ["nameZh"] == "深圳公开赛" and succ["nameEn"] == "Shenzhen Open"
    assert succ["currentStart"] == "2026-09-28" and succ["currentEnd"] == "2026-10-04"
    assert "待 2027/28 赛历确认" in xgp["noteZh"] and "深圳公开赛" in xgp["noteZh"]
    xgp_vals = [p["nextDefending"][idx]["points"] for p in r["players"]]
    assert max(xgp_vals) == 177000 and sum(1 for v in xgp_vals if v > 0) >= 20
    # Shenzhen Open is in the current 2026/27 calendar, not yet published for 2027/28
    assert "shenzhen-open" not in by_slug

    # --- published 2027/28 calendar events are matched normally ---
    upcoming = [e for e in ns["events"] if e["status"] == "upcoming"]
    assert upcoming and all(not e["discontinued"] and not e["estimated"] and not e["renamed"] for e in upcoming)
    assert {"british-open", "northern-ireland-open", "uk-championship"} <= {e["slug"] for e in upcoming}
    # --- unmatched tentative (still on the 2026/27 calendar, next season not published yet) ---
    tentative = [e for e in ns["events"] if e["status"] == "unmatched" and not e["discontinued"] and not e["renamed"]]
    assert tentative and all(e["badgeZh"] == "待确认到期" for e in tentative)
    # order: cut-off dates ascending
    cutoffs = [e["cutoffDate"] for e in ns["events"]]
    assert cutoffs == sorted(cutoffs)
    # meta stats reflect the split
    assert meta["stats"]["nextSeasonEvents"] == len(ns["events"])
    assert meta["stats"]["nextSeasonDiscontinued"] == 1
    assert meta["stats"]["nextSeasonRenamed"] == 1
