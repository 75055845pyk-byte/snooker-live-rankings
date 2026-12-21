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

    # events: date-ordered, unique slugs, each maps to its two-years-prior edition
    events = r["events"]
    assert [e["start"] for e in events] == sorted(e["start"] for e in events)
    assert len({e["slug"] for e in events}) == len(events)
    for e in events:
        assert e["status"] == "upcoming" and e["datesLabel"] and e["nameZh"]
        assert e["deducts"] and e["deducts"]["labelZh"] and e["deducts"]["season"] == r["season"]["code"] - 2
        assert len(e["prizeTable"]) >= 1
    ns = r["nextSeason"]
    assert ns["season"]["code"] == r["season"]["code"] + 1
    for e in ns["events"]:
        assert e["nameZh"] and e["datesLabel"]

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

    # in-progress event: every pending / live match keeps the no-double-count delta rule
    ce = r["currentEvent"]
    if ce is not None:
        assert ce["slug"] and ce["nameZh"] and ce["start"] and ce["end"]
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


def test_whatif_locked_guarantee_rule_on_real_snapshot(docs):
    """丁俊晖型（已锁定 £5,400 资格赛保底）德国大师赛夺冠：
    实时总分 +£(100,000 − GM25 待扣)，赛季末底盘 +£(100,000 − 5,400) = +£94,600（不重复扣、不漏加）。
    """
    r = docs["rankings"]
    events, players = r["events"], r["players"]
    gm_idx = next(i for i, e in enumerate(events) if e["slug"] == "german-masters")
    gm = events[gm_idx]
    champion = next(s["points"] for s in gm["prizeTable"] if s["key"] == "champion")
    locked_players = [p for p in players if p["locked"][gm_idx]["points"] > 0]
    assert locked_players, "expected players with a locked German Masters guarantee"
    res = simulate.apply_assumptions(players, events, r["currentEvent"], [
        {"scope": "remaining", "eventSlug": "german-masters", "playerId": p["id"], "newPoints": champion}
        for p in locked_players
    ])
    for p in locked_players:
        s = res[p["id"]]
        locked = p["locked"][gm_idx]["points"]
        defending = p["defending"][gm_idx]["points"]
        assert s["liveDelta"] == champion - defending, p["nameEn"]
        assert s["floorDelta"] == champion - locked, p["nameEn"]
        assert s["floorTotal"] == p["floorTotal"] + champion - locked
        # the £0 identity still holds after the simulated cut-off
        def_rest = p["defendingTotal"] - defending
        locked_rest = p["lockedGuaranteed"] - locked
        assert s["liveTotal"] - def_rest + locked_rest == s["floorTotal"], p["nameEn"]
        # the locked guarantee is never counted twice nor left out
        assert s["liveTotal"] - s["floorTotal"] == def_rest - locked_rest
    ding = next((p for p in locked_players if p["id"] == 224), None)
    if ding is not None and ding["locked"][gm_idx]["points"] == 5400:
        s = res[ding["id"]]
        assert s["floorDelta"] == champion - 5400
        assert s["liveDelta"] == champion - ding["defending"][gm_idx]["points"]
