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
    # expired list may be empty after the API migration: the 2024/25 per-event table
    # (?t=21) is not served by api.snooker.org (HTTP 500) and the previous aggregate
    # snapshot no longer stores already-expired columns; we never fabricate them
    assert isinstance(cov["expired"], list)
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
    assert isinstance(sch.get("remaining"), list)
    assert [e["start"] for e in sch["remaining"]] == sorted(e["start"] for e in sch["remaining"])
    ranking = [e for e in sch["remaining"] if e["type"] == "ranking"]
    inv = [e for e in sch["remaining"] if e["type"] == "invitational"]
    assert len(ranking) + len(inv) == len(sch["remaining"])
    if sch["remaining"]:
        assert len(ranking) >= 1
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
    if ce is not None and not ce["inProgress"] and sch["remaining"]:
        assert nexts and nexts[0]["slug"] == ce["slug"], (ce["slug"], [e["slug"] for e in nexts])
        assert "下一站" in nexts[0]["tagZh"]
    # finished events are reported separately; may be empty very early in a season
    assert isinstance(sch.get("finished"), list)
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
    if not included:
        pytest.skip("active event has no points counted yet (e.g. right after rollover before qualifiers)")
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
    """下一赛季参考矩阵的分类规则不变量（refresh-safe，不写死赛季/日期）：
    * 停办列：停办 · 纯扣无补，按原结束日 + 2 年预估到期；
    * 迁址更名续办列：更名续办（继任赛事），非停办；
    * 未公布列：待确认到期；已公布（下季赛历）列：正常匹配 upcoming。
    """
    r = docs["rankings"]
    meta = docs["meta"]
    ns = r["nextSeason"]
    by_slug = {e["slug"]: (i, e) for i, e in enumerate(ns["events"])}

    for e in ns["events"]:
        if e["discontinued"]:
            assert e["status"] == "unmatched" and e["estimated"] is True and e["renamed"] is False
            assert e["badgeZh"] == "停办 · 纯扣无补" and e["noteZh"]
            assert e["cutoffDate"] and "~预估到期" in e["datesLabel"]
        elif e["status"] == "unmatched" and e["renamed"]:
            assert e["estimated"] is True and e["discontinued"] is False
            assert e["badgeZh"] and e["badgeZh"].startswith("更名续办（") and e["successor"]
            assert e["cutoffDate"] and e["start"] <= e["end"]
        elif e["status"] == "unmatched":
            assert e["estimated"] is True and e["badgeZh"] == "待确认到期" and e["renamed"] is False
            assert e["cutoffDate"] and e["start"] <= e["end"]
        else:
            assert e["discontinued"] is False and e["estimated"] is False and e["badgeZh"] is None
            if e["renamed"]:
                assert e["renamedFrom"] and e["renamedFrom"]["slug"]

    # 静态登记在 EVENT_DISCONTINUED / EVENT_RENAMED 的历史列，只要仍留在下季参考矩阵就必须按对应规则分类
    if "saudi-arabia-masters" in by_slug:
        _, sam = by_slug["saudi-arabia-masters"]
        assert sam["status"] == "unmatched" and sam["discontinued"] is True and sam["renamed"] is False
        sam_vals = [p["nextDefending"][by_slug["saudi-arabia-masters"][0]]["points"] for p in r["players"]]
        assert sum(1 for v in sam_vals if v > 0) >= 1
    if "xian-grand-prix" in by_slug:
        _, xgp = by_slug["xian-grand-prix"]
        assert xgp["status"] == "unmatched" and xgp["discontinued"] is False and xgp["renamed"] is True
        assert xgp["successor"] and xgp["successor"]["slug"] == "shenzhen-open"
    # 若下一季赛历已公布继任赛事，则应并入该赛事列而不是留下散列
    if "shenzhen-open" in by_slug and "xian-grand-prix" not in by_slug:
        _, sz = by_slug["shenzhen-open"]
        assert sz["renamed"] is True and sz["renamedFrom"] and sz["renamedFrom"]["slug"] == "xian-grand-prix"

    # published calendar events are matched normally
    upcoming = [e for e in ns["events"] if e["status"] == "upcoming"]
    if upcoming:
        assert all(not e["discontinued"] and not e["estimated"] for e in upcoming)
    # order: cut-off dates ascending
    cutoffs = [e["cutoffDate"] for e in ns["events"]]
    assert cutoffs == sorted(cutoffs)
    # meta stats reflect the split
    assert meta["stats"]["nextSeasonEvents"] == len(ns["events"])
    assert meta["stats"]["nextSeasonDiscontinued"] == sum(1 for e in ns["events"] if e["discontinued"])
    assert meta["stats"]["nextSeasonRenamed"] == sum(1 for e in ns["events"] if e["renamed"])


def test_official_window_identity_and_dual_mode_values(docs):
    """双口径恒等式（refresh-safe，不写死具体积分/排名/赛事名）：
    officialTotal - activeDefending + activeLocked == liveTotal（含重置球员）；
    What-If 的 official 基线与 temporary 基线在 active event 假设下收敛到同一结果。
    """
    r = docs["rankings"]
    meta = docs["meta"]
    assert r["officialUpdatedAt"] and r["officialUpdatedAt"].endswith("Z")
    assert meta["officialUpdatedAt"] == r["officialUpdatedAt"] and meta["officialNote"] == r["officialNote"]
    if r["officialNote"]:
        assert r["officialNote"].startswith("Updated after ")
    after = r["snapshot"].get("officialListUpdatedAfter")
    if after is not None:
        assert after["nameEn"] and after["generatedAtUtc"] and after["generatedAtUtc"].endswith("Z")
        assert after["nameEn"] in r["officialNote"] or r["officialNote"] == f"Updated after the {after['nameEn']}"
    for p in r["players"]:
        assert p["officialTotal"] is not None and p["officialChange"] is not None
        assert p["officialTotal"] - p["activeDefending"] + p["activeLocked"] == p["liveTotal"], p["nameEn"]
        assert p["activeLocked"] == (p["currentEvent"]["points"] or 0)
        assert p["activeDefending"] == p["currentEvent"]["deductedPrev"]
        assert p["provisionalRank"] == p["officialRank"] - p["rankChange"]
        assert p["liveChange"] == p["liveTotal"] - p["officialTotal"]
    # 重置球员同样兼容正式口径恒等式（activeDefending 记 0）
    reset_pids = set(meta["reconciliation"]["pointsResetPlayers"])
    if reset_pids:
        by = {p["id"]: p for p in r["players"]}
        for pid in reset_pids:
            assert by[pid]["activeDefending"] == 0
            assert by[pid]["officialTotal"] + by[pid]["activeLocked"] == by[pid]["liveTotal"]
    # What-If: official baseline + active event assumption == temporary result
    ce = r["currentEvent"]
    if ce and ce.get("prizeTable"):
        champ = next((s["points"] for s in ce["prizeTable"] if s["key"] == "champion"), None)
        if champ:
            sample_ids = [p["id"] for p in r["players"][:5]] + sorted(reset_pids)[:2]
            for pid in dict.fromkeys(sample_ids):
                p = next(x for x in r["players"] if x["id"] == pid)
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
    """三大赛 / 邀请赛专区（refresh-safe）：严格隔离于积分；签表/荣誉按当前赛程阶段校验结构不变量。"""
    d = docs["invitationals"]
    assert "不计入世界排名积分" in d["disclaimerZh"] and d["errorZh"] is None
    tc = d["tripleCrown"]
    ev = {e["key"]: e for e in tc["events"]}
    # 英锦赛 2026 已完赛（静态荣誉配置）
    assert ev["uk"]["status"] == "completed"
    assert ev["uk"]["winner"]["nameEn"] == "Judd Trump" and ev["uk"]["runnerUp"]["nameEn"] == "Wu Yize"
    assert ev["uk"]["score"] in ("10-6", "10–6")
    # 大师赛签表（结构不变量：16 强 / 4 轮 / 局数赛制固定；随比赛推进 胜者与状态会变化）
    m = ev["masters"]
    assert m["status"] in ("upcoming", "in_progress", "completed")
    assert m["parsed"] is True
    assert m["start"] and m["end"] and m["start"] <= m["end"]
    assert m["prizePool"] and m["prizeWinner"]
    assert "11 局 6 胜" in m["formatZh"] and "19 局 10 胜" in m["formatZh"]
    rounds = {r["name"]: r for r in m["rounds"]}
    assert [r["name"] for r in m["rounds"]] == ["Round 1", "Quarterfinals", "Semifinals", "Final"]
    assert [len(rounds[n]["matches"]) for n in ("Round 1", "Quarterfinals", "Semifinals", "Final")] == [8, 4, 2, 1]
    assert [rounds[n]["bestOf"] for n in ("Round 1", "Quarterfinals", "Semifinals", "Final")] == [11, 11, 11, 19]
    assert len(m["fieldIds"]) == 16
    r1 = rounds["Round 1"]["matches"]
    assert len(r1) == 8 and all((not x["tbd"]) and x["player1"] and x["player2"] for x in r1)
    assert r1[0]["player1"]["nameEn"] and r1[0]["player2"]["nameEn"] and r1[0]["scheduledBeijing"]
    for rnd in m["rounds"]:
        for x in rnd["matches"]:
            assert x["status"] in ("pending", "live", "completed")
            if x["tbd"]:
                assert x["player1"] is None or x["player2"] is None
                for lbl in (x.get("player1Label"), x.get("player2Label")):
                    assert lbl and ("胜者" in lbl or "待定" in lbl)
            else:
                assert x["player1"] and x["player2"]
                if x["status"] == "completed":
                    assert x["winnerId"] in (x["player1"]["id"], x["player2"]["id"])
                    assert x["score1"] is not None and x["score2"] is not None
                if x["status"] == "pending":
                    assert x["winnerId"] is None
    if m["status"] == "upcoming":
        assert m["winner"] is None
    elif m["status"] == "completed":
        assert m["winner"] is not None and m["runnerUp"] is not None and m["score"]
    assert ev["world"]["start"] and ev["world"]["end"] and ev["world"]["start"] <= ev["world"]["end"]
    # 大满贯亮灯表：静态配置玩家集合（16 人）
    players = {p["nameEn"]: p for p in tc["players"]}
    assert len(players) >= 1
    if "Ronnie O'Sullivan" in players:
        ron = players["Ronnie O'Sullivan"]
        assert ron["status"] == "grand_slam" and ron["total"] == sum(ron["counts"].values())
    for p in tc["players"]:
        assert p["total"] == sum(p["counts"].values())
        assert p["status"] in ("grand_slam", "one_away", "two_away", "none")
        assert len(p["missing"]) + p["total"] >= 0 and all(k in ("uk", "masters", "world") for k in p["missing"])
    # 已完赛邀请赛荣誉榜：结构不变量（完赛、胜者/亚军/比分/冠军奖金）
    honours = {h["slug"]: h for h in d["invitationals"]["honours"]}
    assert isinstance(d["invitationals"]["honours"], list)
    for h in honours.values():
        assert h["status"] == "completed" and h["winner"] and h["runnerUp"]
        assert h["score"] and "-" in h["score"]
        assert h["prizeWinner"] and h["prizeWinner"] > 0
    # 冠军联赛邀请赛版：阶段列表按当前赛季日历动态；须包含小组阶段与冠军组（不写死 8 组）
    cl = d["invitationals"]["championshipLeague"]
    assert len(cl["stages"]) >= 2
    assert any(re.search(r"第\s*\d+\s*组", s["stageZh"]) for s in cl["stages"])
    assert any("冠军组" in s["stageZh"] for s in cl["stages"])
    for s in cl["stages"]:
        assert s["sourceUrl"].startswith("https://www.snooker.org/")
        assert s["status"] in ("upcoming", "in_progress", "completed")
        assert s["parsed"] in (True, False)


def test_draws_snapshot(docs):
    """下一站签表树（data/draws.json，refresh-safe 结构不变量）。

    具体赛事、轮次数与已完赛场次会随赛历滚切 / 比赛推进变化，因此这里只校验结构契约：
    bracket 模式下轮次/槽位/晋级关系合法，quota 模式下优雅降级为空签表。
    """
    if "draws" not in docs:
        pytest.skip("data/draws.json not built yet")
    d = docs["draws"]
    assert d["mode"] in ("bracket", "quota")
    assert d["attribution"] == "Data source: snooker.org"
    assert d["season"]["code"] >= 2000
    if d["mode"] == "quota":
        assert d["parsed"] is False and d["rounds"] == [] and d["players"] == []
        assert d["fieldSize"] == 0 and d["roundCount"] == 0
        return

    assert d["parsed"] is True and d["errorZh"] is None and d["randomDraw"] is False
    ev = d["event"]
    assert ev["id"] and ev["slug"] and ev["nameZh"] and ev["start"] and ev["end"] and ev["start"] <= ev["end"]
    assert (ev.get("sourceUrl") or "").startswith("https://www.snooker.org/")
    assert isinstance(ev.get("pageGeneratedAt"), str) and ev["pageGeneratedAt"].endswith("Z")
    rounds = d["rounds"]
    assert len(rounds) >= 2 and d["roundCount"] == len(rounds)
    assert all(r["name"] and r["matches"] for r in rounds)
    assert [r["order"] for r in rounds] == list(range(len(rounds)))
    slots = [m["slot"] for r in rounds for m in r["matches"]]
    assert len(slots) == len(set(slots)) > 0
    slot_set = set(slots)
    for idx, r in enumerate(rounds):
        if idx > 0:
            prev_n = len(rounds[idx - 1]["matches"])
            cur_n = len(r["matches"])
            assert prev_n in (cur_n, 2 * cur_n)  # single-feeder or two-feeder bracket
        for m in r["matches"]:
            assert m["round"] == r["name"]
            assert m["status"] in ("pending", "live", "completed", "walkover", "unknown")
            assert all(f is None or f in slot_set for f in m["feeds"])
            if m["tbd"]:
                assert m["player1"] is None or m["player2"] is None
                assert m["score1"] is None and m["score2"] is None
            else:
                assert m["player1"] and m["player2"]
                assert m["player1"]["id"] != m["player2"]["id"]
                if m["status"] == "completed":
                    assert m["winnerId"] in (m["player1"]["id"], m["player2"]["id"])
                    if not m.get("walkover"):
                        assert m["score1"] is not None and m["score2"] is not None
                if m["status"] == "pending":
                    assert m["winnerId"] is None
    assert len(rounds[-1]["matches"]) == 1
    players = d["players"]
    assert d["fieldSize"] == len(players) and len(players) >= 2
    assert len({p["id"] for p in players}) == len(players)
    assert all(p["entrySlot"] in slot_set for p in players)
    assert all(p["status"] in ("active", "eliminated", "champion") for p in players)
    assert all(p["nameEn"] and p["flag"] for p in players)
    stage_map = d["stageMap"]
    assert "champion" in stage_map and stage_map["champion"]["outcome"] == "win"
    assert "runnerUp" in stage_map and stage_map["runnerUp"]["outcome"] == "lose"
    for v in stage_map.values():
        assert v["outcome"] in ("win", "lose") and 0 <= v["roundOrder"] < len(rounds)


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
        # 冠军联赛小组阶段（若仍在活跃窗口）：完赛/进行中比分保留，轮次/赛制标签沿用
        # template=24 的 A 组 · BO5。小组收官后同一天会进入半决赛/决赛（真实选手落入对阵），
        # 因此只对小组赛行断言 A 组，淘汰赛行允许 半决赛/决赛 —— 这正是此前 3 次
        # Refresh data & deploy 在 2026-12-22 晚间~12-23 凌晨 pytest 失败并阻断刷新的根因。
        cl = next((e for e in m["events"] if e["id"] == 2794), None)
        if cl is not None:
            cl_ms = [x for x in ms if x["eventId"] == 2794]
            assert cl["stageZh"] == "第 1 组" and cl["badgeZh"] == "邀请" and cl["status"] in ("in_progress", "completed")
            assert all(x["bestOf"] == 5 and x["seriesKey"] == "championship-league" for x in cl_ms)
            for x in cl_ms:
                if x["round"] in ("Semifinals", "Final"):
                    assert x["roundZh"] in ("半决赛", "决赛")
                else:
                    assert x["roundZh"] == "A 组"
            assert any(x["status"] == "completed" and x["score1"] is not None and x["winnerId"] is not None for x in cl_ms)

    o = docs["odds"]
    assert o["provider"] == "oddspapi" and o["sportId"] == 24
    assert o["enabled"] is False and o["matches"] == [] and o["outrights"] == []
    assert o["requestsUsedToday"] == 0 and o["updatedAtUtc"] is None
    assert o["dailyLimit"] == 8 and o["dailyLimit"] * 31 <= 250
