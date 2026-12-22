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
    ("invitationals", "invitationals.schema.json"),
    ("draws", "draws.schema.json"),
    ("matches", "matches.schema.json"),
    ("odds", "odds.schema.json"),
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
    # new official-window identity check included in the reconciliation checks
    check_map = {c["name"]: c["ok"] for c in rec["checks"]}
    assert check_map["official_window_identity"] is True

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


def test_official_window_identity_and_dual_mode_values(docs):
    """「当前正式 (template=31)」口径自检与双模式数值：
    officialTotal - activeDefending + activeLocked == liveTotal（含重置球员）；
    凯伦·威尔逊 正式 £846,350（未扣 GM25 £100,000）、丁俊晖 正式 £321,600（未加 GM27 £5,400）；
    切到下站临时后分别回落到 £746,350 / £327,000。
    """
    r = docs["rankings"]
    meta = docs["meta"]
    assert r["officialUpdatedAt"] and r["officialUpdatedAt"].endswith("Z")
    assert r["officialNote"] == "Updated after the Scottish Open"
    assert meta["officialUpdatedAt"] == r["officialUpdatedAt"] and meta["officialNote"] == r["officialNote"]
    assert r["snapshot"]["officialListUpdatedAfter"]["nameEn"] == "Scottish Open"
    by = {p["id"]: p for p in r["players"]}
    for p in r["players"]:
        assert p["officialTotal"] is not None and p["officialChange"] is not None
        assert p["officialTotal"] - p["activeDefending"] + p["activeLocked"] == p["liveTotal"], p["nameEn"]
        assert p["activeLocked"] == (p["currentEvent"]["points"] or 0)
        assert p["activeDefending"] == p["currentEvent"]["deductedPrev"]
    # 凯伦·威尔逊：正式榜尚未扣 GM25 £100,000
    kyren = by[39]
    assert kyren["nameEn"] == "Kyren Wilson"
    assert kyren["officialTotal"] == 846350 and kyren["liveTotal"] == 746350
    assert kyren["activeDefending"] == 100000 and kyren["activeLocked"] == 0
    assert kyren["officialRank"] == 8 and kyren["provisionalRank"] == 9
    # 丁俊晖：正式榜尚未加 GM27 £5,400 资格赛保底
    ding = by[224]
    assert ding["nameEn"] == "Ding Junhui"
    assert ding["officialTotal"] == 321600 and ding["liveTotal"] == 327000
    assert ding["activeDefending"] == 0 and ding["activeLocked"] == 5400
    # 榜首吴宜泽：正式 £1,395,900 → 临时 £1,382,700（扣 GM25 £13,200）
    wu = by[2469]
    assert wu["officialTotal"] == 1395900 and wu["liveTotal"] == 1382700 and wu["activeDefending"] == 13200
    # 重置球员同样兼容正式口径恒等式（activeDefending 记 0）
    reset_pids = set(meta["reconciliation"]["pointsResetPlayers"])
    assert reset_pids
    for pid in reset_pids:
        assert by[pid]["activeDefending"] == 0
        assert by[pid]["officialTotal"] + by[pid]["activeLocked"] == by[pid]["liveTotal"]
    # What-If: official baseline + active event assumption == temporary result
    ce = r["currentEvent"]
    champ = next(s["points"] for s in ce["prizeTable"] if s["key"] == "champion")
    for pid in (224, 39, 2469):
        p = by[pid]
        off = simulate.apply_assumptions(r["players"], r["events"], ce, [
            {"scope": "current", "eventSlug": ce["slug"], "playerId": pid, "newPoints": champ}
        ], mode="official")[pid]
        tmp = simulate.apply_assumptions(r["players"], r["events"], ce, [
            {"scope": "current", "eventSlug": ce["slug"], "playerId": pid, "newPoints": champ}
        ])[pid]
        assert off["liveTotal"] == tmp["liveTotal"] and off["floorTotal"] == tmp["floorTotal"], p["nameEn"]
        assert off["liveDelta"] == champ - p["activeDefending"]
        assert off["floorDelta"] == champ - p["activeLocked"]
    baseline_off = simulate.apply_assumptions(r["players"], r["events"], ce, [], mode="official")
    for p in r["players"]:
        assert baseline_off[p["id"]]["liveTotal"] == p["officialTotal"]
        assert baseline_off[p["id"]]["liveRank"] == p["officialRank"]
        assert baseline_off[p["id"]]["liveDelta"] == 0


def test_invitationals_snapshot(docs):
    """三大赛 / 邀请赛专区快照：严格隔离于积分；大师赛签表、亮灯表、冠军联赛、荣誉榜。"""
    d = docs["invitationals"]
    assert "不计入世界排名积分" in d["disclaimerZh"] and d["errorZh"] is None
    tc = d["tripleCrown"]
    ev = {e["key"]: e for e in tc["events"]}
    # 英锦赛 2026 已完赛：特鲁姆普 10-6 吴宜泽
    assert ev["uk"]["status"] == "completed"
    assert ev["uk"]["winner"]["nameEn"] == "Judd Trump" and ev["uk"]["runnerUp"]["nameEn"] == "Wu Yize"
    assert ev["uk"]["score"] in ("10-6", "10–6")
    # 大师赛 2027 签表（snooker.org event=2560）
    m = ev["masters"]
    assert m["status"] in ("upcoming", "in_progress") and m["parsed"] is True
    assert m["start"] == "2027-01-10" and m["end"] == "2027-01-17"
    assert m["prizePool"] == 1015000 and m["prizeWinner"] == 350000
    assert "11 局 6 胜" in m["formatZh"] and "19 局 10 胜" in m["formatZh"]
    rounds = {r["name"]: r for r in m["rounds"]}
    assert [r["name"] for r in m["rounds"]] == ["Round 1", "Quarterfinals", "Semifinals", "Final"]
    assert len(rounds["Round 1"]["matches"]) == 8 and rounds["Round 1"]["bestOf"] == 11
    assert len(rounds["Quarterfinals"]["matches"]) == 4 and rounds["Quarterfinals"]["bestOf"] == 11
    assert len(rounds["Semifinals"]["matches"]) == 2 and rounds["Semifinals"]["bestOf"] == 11
    assert len(rounds["Final"]["matches"]) == 1 and rounds["Final"]["bestOf"] == 19
    assert len(m["fieldIds"]) == 16
    first = rounds["Round 1"]["matches"][0]
    assert first["player1"]["nameEn"] == "Kyren Wilson" and first["player1"]["nameZh"] == "凯伦·威尔逊"
    assert first["player2"]["nameEn"] == "Ronnie O'Sullivan" and first["scheduledBeijing"]
    assert first["tbd"] is False and first["status"] == "pending"
    # 未开赛的 1/4 决赛：源站预填的种子占位名（A / B）不得被当成已晋级选手
    qf = rounds["Quarterfinals"]["matches"]
    assert [x["slot"] for x in qf] == ["QF1", "QF2", "QF3", "QF4"]
    for x in qf:
        assert x["tbd"] is True and x["status"] == "pending"
        assert x["player1"] is None and x["player2"] is None
        assert x["winnerId"] is None and x["score1"] is None and x["score2"] is None
        assert x["player1Label"].endswith("胜者") and x["player2Label"].endswith("胜者")
    assert [(x["player1Label"], x["player2Label"], x["feeds"], x["half"], x["scheduledBeijing"]) for x in qf] == [
        ("威尔逊 / 奥沙利文 胜者", "墨菲 / 艾伦 胜者", ["R1-1", "R1-2"], "upper", "2027-01-16 03:00"),
        ("罗伯逊 / 韦克林 胜者", "特鲁姆普 / 威廉姆斯 胜者", ["R1-3", "R1-4"], "upper", "2027-01-15 21:00"),
        ("赵心童 / 肖国栋 胜者", "塞尔比 / 霍金斯 胜者", ["R1-5", "R1-6"], "lower", "2027-01-14 21:00"),
        ("希金斯 / 常冰玉 胜者", "吴宜泽 / 卡特 胜者", ["R1-7", "R1-8"], "lower", "2027-01-15 03:00"),
    ]
    # 半决赛 2 场 + 决赛 1 场均为结构化待定卡片（来源 To be decided，槽位与时间已绑定）
    sf = rounds["Semifinals"]["matches"]
    assert [(x["slot"], x["player1Label"], x["player2Label"], x["feeds"], x["half"], x["scheduledBeijing"]) for x in sf] == [
        ("SF1", "QF1 胜者", "QF2 胜者", ["QF1", "QF2"], "upper", "2027-01-17 03:00"),
        ("SF2", "QF3 胜者", "QF4 胜者", ["QF3", "QF4"], "lower", "2027-01-16 21:00"),
    ]
    assert all(x["tbd"] is True and x["player1"] is None and x["player2"] is None for x in sf)
    fin = rounds["Final"]["matches"][0]
    assert fin["slot"] == "F1" and fin["tbd"] is True and fin["player1"] is None and fin["player2"] is None
    assert fin["player1Label"] == "SF1 胜者" and fin["player2Label"] == "SF2 胜者"
    assert fin["feeds"] == ["SF1", "SF2"] and fin["scheduledBeijing"] == "2027-01-17 21:00"
    assert m["winner"] is None
    assert ev["world"]["start"] == "2027-04-17" and ev["world"]["end"] == "2027-05-03"
    # 大满贯亮灯表：16 人；奥沙利文 23 满贯；凯伦缺英锦、赵心童缺大师均「差 1 冠听牌」
    players = {p["nameEn"]: p for p in tc["players"]}
    assert len(players) == 16
    ron = players["Ronnie O'Sullivan"]
    assert ron["status"] == "grand_slam" and ron["total"] == 23
    assert ron["counts"] == {"uk": 8, "masters": 8, "world": 7}
    kyren = players["Kyren Wilson"]
    assert kyren["status"] == "one_away" and kyren["missing"] == ["uk"] and kyren["counts"] == {"uk": 0, "masters": 1, "world": 1}
    zhao = players["Zhao Xintong"]
    assert zhao["status"] == "one_away" and zhao["missing"] == ["masters"] and zhao["counts"]["world"] == 1
    allen = players["Mark Allen"]
    assert allen["status"] == "one_away" and allen["missing"] == ["world"]
    mjw = players["Mark J Williams"]
    assert mjw["status"] == "grand_slam" and mjw["total"] == 7 and mjw["counts"] == {"uk": 2, "masters": 2, "world": 3}
    # 已满贯名单
    gs = {g["nameEn"]: g["total"] for g in tc["grandSlam"]}
    assert gs["Ronnie O'Sullivan"] == 23 and gs["Stephen Hendry"] == 18 and gs["Steve Davis"] == 15
    assert gs["Mark Selby"] == 10 and gs["John Higgins"] == 9 and gs["Mark J Williams"] == 7
    # 已完赛邀请赛荣誉榜：上海大师赛 / 冠中冠
    honours = {h["slug"]: h for h in d["invitationals"]["honours"]}
    sh = honours["shanghai-masters"]
    assert sh["status"] == "completed" and sh["winner"]["nameEn"] == "Judd Trump" and sh["score"] == "11-6"
    assert sh["runnerUp"]["nameEn"] == "Kyren Wilson" and sh["prizeWinner"] == 210000
    coc = honours["champion-of-champions"]
    assert coc["status"] == "completed" and coc["winner"]["nameEn"] == "Kyren Wilson" and coc["score"] == "10-8"
    assert coc["runnerUp"]["nameEn"] == "Chris Wakelin" and coc["prizeWinner"] == 150000
    # 冠军联赛邀请赛版：8 个阶段（第 1–7 组 + 冠军组）
    cl = d["invitationals"]["championshipLeague"]
    assert len(cl["stages"]) == 8
    assert cl["stages"][0]["stageZh"] == "第 1 组" and cl["stages"][-1]["stageZh"] == "冠军组"
    assert all(s["sourceUrl"].startswith("https://www.snooker.org/") for s in cl["stages"])


def test_draws_snapshot(docs):
    """下一站签表树（可选 data/draws.json）：2027 德国大师赛完整 8 轮 127 场 / 128 人。"""
    if "draws" not in docs:
        pytest.skip("data/draws.json not built yet")
    d = docs["draws"]
    assert d["mode"] == "bracket" and d["parsed"] is True and d["errorZh"] is None and d["randomDraw"] is False
    ev = d["event"]
    assert ev["id"] == 2763 and ev["slug"] == "german-masters"
    assert ev["nameZh"] == "德国大师赛" and ev["start"] == "2027-01-25" and ev["end"] == "2027-01-31"
    assert ev["sourceUrl"] == "https://www.snooker.org/res/index.asp?event=2763"
    assert ev["pageGeneratedAt"] == "2026-11-27T15:47:00Z"
    assert d["fieldSize"] == 128 and d["roundCount"] == 8
    assert [r["name"] for r in d["rounds"]] == [
        "Qual Round 1", "Qual Round 2", "Round 1", "Round 2", "Round 3", "Quarterfinals", "Semifinals", "Final",
    ]
    assert [len(r["matches"]) for r in d["rounds"]] == [32, 32, 32, 16, 8, 4, 2, 1]
    assert [r["last"] for r in d["rounds"]] == [128, 96, 64, 32, 16, None, None, None]
    rounds = {r["name"]: r for r in d["rounds"]}
    # halves/eighths split symmetrically (Q1/Q2 one-feeder chains inherit the R1 half)
    assert [sum(1 for m in r["matches"] if m["half"] == "upper") for r in d["rounds"][:-1]] == [16, 16, 16, 8, 4, 2, 1]
    assert d["rounds"][-1]["matches"][0]["half"] is None

    # stage map covers every prize-table stage (incl. discontinued 0* seed-first-round-exit)
    assert d["stageMap"] == {
        "champion": {"roundOrder": 7, "outcome": "win"},
        "runnerUp": {"roundOrder": 7, "outcome": "lose"},
        "sf": {"roundOrder": 6, "outcome": "lose"},
        "qf": {"roundOrder": 5, "outcome": "lose"},
        "l16": {"roundOrder": 4, "outcome": "lose"},
        "l32": {"roundOrder": 3, "outcome": "lose"},
        "l64": {"roundOrder": 2, "outcome": "lose"},
        "l64_seed": {"roundOrder": 2, "outcome": "lose"},
        "l96": {"roundOrder": 1, "outcome": "lose"},
        "l128": {"roundOrder": 0, "outcome": "lose"},
    }

    players = {p["id"]: p for p in d["players"]}
    assert len(players) == 128 and len({p["id"] for p in d["players"]}) == 128
    assert sum(1 for p in d["players"] if p["entryRoundOrder"] == 0) == 64
    assert sum(1 for p in d["players"] if p["entryRoundOrder"] == 1) == 32
    assert sum(1 for p in d["players"] if p["entryRoundOrder"] == 2) == 32
    # qualified rounds completed 32/32; R1: 15 completed + 1 walkover resolved + 16 pending
    assert all(m["status"] == "completed" for r in d["rounds"][:2] for m in r["matches"])
    r1 = rounds["Round 1"]["matches"]
    assert sum(1 for m in r1 if m["status"] == "completed") == 16
    assert sum(1 for m in r1 if m["status"] == "pending") == 16
    # Judd Trump vs Martin O'Donnell is a held-over pending Round 1 match
    m1 = r1[0]
    assert m1["slot"] == "R1-1" and m1["status"] == "pending" and m1["tbd"] is False
    assert m1["player1"]["nameEn"] == "Judd Trump" and m1["player2"]["nameEn"] == "Martin O'Donnell"
    assert m1["feeds"] == [None, "Q2-1"] and m1["half"] == "upper"
    assert players[12]["entrySlot"] == "R1-1" and players[12]["status"] == "active"
    # w/o row: David Gilbert advanced, Stephen Maguire is locked out at Round 1
    m26 = next(m for m in r1 if m["slot"] == "R1-26")
    assert m26["walkover"] is True and m26["status"] == "completed" and m26["winnerId"] == 118
    assert players[118]["status"] == "active" and players[118]["completedWins"] == 2
    assert players[2]["status"] == "eliminated" and players[2]["exitRoundName"] == "Round 1"
    # Round 2: source placeholder pair "Trump / O'Donnell" must NOT advance anyone
    r2 = {m["slot"]: m for m in rounds["Round 2"]["matches"]}
    assert r2["R2-1"]["tbd"] is True and r2["R2-1"]["player1"] is None
    assert r2["R2-1"]["player1Label"] == "特鲁姆普 / 奥唐纳 胜者"
    assert r2["R2-1"]["placeholderText1"] == "Trump / O'Donnell"
    assert r2["R2-1"]["player2"]["nameEn"] == "Yuan Sijun"  # completed R1-2 winner advanced
    assert r2["R2-1"]["feeds"] == ["R1-1", "R1-2"]
    assert r2["R2-13"]["player2"]["nameEn"] == "David Gilbert"
    # later rounds stay structured TBD cards with slot labels
    assert all(m["tbd"] is True and m["player1"] is None and m["player2"] is None for m in rounds["Round 3"]["matches"])
    assert rounds["Quarterfinals"]["matches"][0]["player1Label"] == "R3-1 胜者"
    assert rounds["Semifinals"]["matches"][0]["feeds"] == ["QF1", "QF2"]
    f1 = rounds["Final"]["matches"][0]
    assert f1["slot"] == "F1" and f1["tbd"] is True and f1["feeds"] == ["SF1", "SF2"]
    assert f1["player1Label"] == "SF1 胜者" and f1["player2Label"] == "SF2 胜者"
    assert players[2469]["status"] == "active" and players[2469]["entrySlot"] == "R1-32"


def test_matches_and_odds_snapshot(docs):
    """赛程首页具体对阵（data/matches.json）+ 默认关闭的赔率文档（data/odds.json）。

    不变量驱动（refresh-safe）：允许完赛比分增长 / 活跃赛事切换，但字段契约、排序、去重、
    胜者一致性与降级形态必须始终成立，避免定时刷新后快照断言阻断提交。
    """
    m = docs["matches"]
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", m["today"])
    assert m["provider"]
    ms = m["matches"]
    if m["errorZh"] is not None or not m["events"]:
        # 可选文档优雅降级为空文档，不得阻断排名刷新
        assert m["events"] == [] and ms == []
    else:
        ev_ids = [e["id"] for e in m["events"]]
        assert len(ev_ids) == len(set(ev_ids))
        for e in m["events"]:
            ev_ms = [x for x in ms if x["eventId"] == e["id"]]
            assert e["matchCount"] == len(ev_ms) > 0
            assert e["status"] in ("in_progress", "today_start", "upcoming", "completed")
            if e["status"] == "upcoming":
                assert all(x["status"] == "pending" for x in ev_ms)
            if e["status"] == "completed":
                assert all(x["status"] == "completed" for x in ev_ms)
            if any(x["status"] == "live" for x in ev_ms):
                assert e["status"] == "in_progress"  # live 局分 -> 赛事必为进行中
        # 按赛事分组输出；组内：无开球时间的 live 置顶，有开球时间的场次按时间升序，无开球时间的完赛场排在组末
        rank = {eid: i for i, eid in enumerate(ev_ids)}
        assert [rank[x["eventId"]] for x in ms] == sorted(rank[x["eventId"]] for x in ms)
        for eid in ev_ids:
            ev_ms = [x for x in ms if x["eventId"] == eid]
            leading_live = [x for x in ev_ms if not x["scheduledUtc"] and x["status"] == "live"]
            timed = [x for x in ev_ms if x["scheduledUtc"]]
            trailing = [x for x in ev_ms if not x["scheduledUtc"] and x["status"] == "completed"]
            assert ev_ms == leading_live + timed + trailing
            assert [x["scheduledUtc"] for x in timed] == sorted(x["scheduledUtc"] for x in timed)
            assert all(x["scheduledBeijing"] is None and x["dateBeijing"] is None and x["timeBeijing"] is None
                       for x in leading_live + trailing)
            # 同一赛事同一轮次内同一对球员不得重复（赛事页/模板24/template21 去重合并）
            pairs = [(x["round"], frozenset((x["player1"]["id"], x["player2"]["id"]))) for x in ev_ms]
            assert len(pairs) == len(set(pairs))
        for x in ms:
            assert x["player1"]["id"] != x["player2"]["id"]
            assert x["status"] in ("pending", "live", "completed")
            if x["scheduledUtc"]:
                assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", x["scheduledUtc"])
                assert x["scheduledBeijing"] and x["dateBeijing"] == x["scheduledBeijing"][:10]
                assert x["timeBeijing"] == x["scheduledBeijing"][11:16]
            else:
                assert x["status"] in ("completed", "live")
            if x["status"] == "pending":
                assert x["score1"] is None and x["score2"] is None and x["winnerId"] is None
                assert x["scheduledUtc"] is not None
            if x["status"] == "live":
                assert x["winnerId"] is None
                assert x["score1"] is not None and x["score2"] is not None
            if x["status"] == "completed" and x["score1"] is not None and x["score2"] is not None and x["score1"] != x["score2"]:
                assert x["winnerId"] == (x["player1"]["id"] if x["score1"] > x["score2"] else x["player2"]["id"])
            if x["status"] == "completed" and x["winnerId"] is not None:
                assert x["winnerId"] in (x["player1"]["id"], x["player2"]["id"])
            if x["seriesKey"] == "masters":
                assert x["roundZh"] == "16 强" and x["bestOf"] == 11 and x["badgeZh"] == "三大赛"
        # 冠军联赛小组阶段（若仍在活跃窗口）：完赛/进行中比分保留，轮次/赛制标签沿用 template=24 的 A 组 · BO5
        cl = next((e for e in m["events"] if e["id"] == 2794), None)
        if cl is not None:
            cl_ms = [x for x in ms if x["eventId"] == 2794]
            assert cl["stageZh"] == "第 1 组" and cl["badgeZh"] == "邀请" and cl["status"] in ("in_progress", "completed")
            assert all(x["roundZh"] == "A 组" and x["bestOf"] == 5 and x["seriesKey"] == "championship-league" for x in cl_ms)
            assert any(x["status"] == "completed" and x["score1"] is not None and x["winnerId"] is not None for x in cl_ms)

    o = docs["odds"]
    assert o["provider"] == "oddspapi" and o["sportId"] == 24
    assert o["enabled"] is False and o["matches"] == [] and o["outrights"] == []
    assert o["requestsUsedToday"] == 0 and o["updatedAtUtc"] is None
    assert o["dailyLimit"] == 8 and o["dailyLimit"] * 31 <= 250
