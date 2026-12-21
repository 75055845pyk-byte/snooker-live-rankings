"""Regression: Scottish Open finishes -> template=35 active column rolls over to German Masters.

Protects against the failure mode of the first live Actions refresh (run 50713133741):
  * the active event is detected dynamically from the T35 header (nothing hard-coded to GM);
  * the active event's qualification guarantees are already inside liveTotal and must NOT
    be treated as ``locked`` or as a pending deduction site;
  * only ranking events strictly after the active column are pending deduction sites
    (their locked guarantees from T42 still count);
  * points-reset players are still detected when the active column's two-years-ago points
    are involved, and baseTotal never goes negative;
  * what-if deltas for the active event subtract the already-counted points from both
    live and floor (Beta £5,400 -> champion +£94,600 on both, Ding Junhui style).
"""

from __future__ import annotations

import json
from pathlib import Path

from snooker_tracker import build, parse, reconcile, simulate
from tests import fixture_factory as ff

TODAY = "2027-01-02"
REMAINING = ["welsh-open", "world-championship"]


def _reconcile(t42_html: str | None = None, overrides=None, season: int | None = 2026):
    t35 = parse.parse_provisional(ff.t35_rollover_html())
    t42 = parse.parse_rank_list(t42_html or ff.t42_rollover_html(), "provisionalmoneyseedings")
    prev = parse.parse_rank_list(ff.t42_prev_rollover_html(), "provisionalmoneyseedings")
    t31 = parse.parse_official(ff.t31_rollover_html())
    return reconcile.reconcile_players(
        t35, t42, prev, t31, remaining_slugs=REMAINING, active_slug="german-masters",
        overrides=ff.ROLL_OVERRIDES if overrides is None else overrides, season=season,
    )


def _build(tmp_path: Path):
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    out = tmp_path / "data"
    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(tmp_path / "failed"),
        "--today", TODAY, "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 0
    docs = {
        name: json.loads((out / f"{name}.json").read_text(encoding="utf-8"))
        for name in ("rankings", "one_year", "schedule", "meta", "history")
    }
    return fx, out, docs


def test_active_event_is_detected_from_t35_header():
    res = _reconcile()
    assert res["ok"] is True and res["mismatches"] == []
    assert res["activeEvent"]["slug"] == "german-masters" and res["activeEvent"]["code"] == "GM"
    assert res["remainingSlugs"] == REMAINING
    assert res["groups"]["all"] == {"checked": 6, "ok": 6, "mismatchCount": 0, "maxAbsDiff": 0}
    checks = {c["name"]: c["ok"] for c in res["checks"]}
    assert checks["t35_active_column_mapped"] and checks["live_cutoff_identity"]
    assert all(checks.values())
    # the active event is never a defending / locked site
    alpha = res["players"][101]
    assert "german-masters" not in alpha["rawDefending"] and "german-masters" not in alpha["locked"]
    assert alpha["defendingTotal"] == 3000  # Welsh 2000 + World Championship 1000
    assert alpha["currentEvent"] == {
        "slug": "german-masters", "points": 0, "pointsValue": 0, "kind": "zero",
        "stillIn": True, "champion": False, "deductedPrev": 15000, "netChange": -15000,
    }


def test_active_qualification_guarantee_is_in_live_not_locked():
    res = _reconcile()
    beta = res["players"][102]
    # live already contains the £5,400 GM qualifying guarantee and dropped the £2,500 GM 2025 points
    assert beta["currentEvent"]["points"] == 5400 and beta["currentEvent"]["deductedPrev"] == 2500
    assert beta["currentEvent"]["netChange"] == 2900
    assert beta["defendingTotal"] == 1000  # Welsh 2025 defending only (WC 2025 was 0)
    assert beta["locked"]["welsh-open"] == 3600 and beta["locked"]["world-championship"] == 0
    assert beta["lockedGuaranteed"] == 3600  # only events AFTER the active column can be locked
    assert 58000 - beta["defendingTotal"] + beta["lockedGuaranteed"] == 60600


def test_reset_and_zero_star_survive_the_rollover():
    res = _reconcile()
    gamma = res["players"][103]
    assert gamma["pointsReset"] is True and gamma["reconStatus"] == "ok"
    assert gamma["defendingTotal"] == 0
    assert gamma["rawDefending"]["welsh-open"]["kind"] == "reset"
    assert gamma["rawDefending"]["welsh-open"]["oldPoints"] == 2000
    assert gamma["currentEvent"]["deductedPrev"] == 0 and gamma["currentEvent"]["netChange"] == 0
    assert res["pointsResetPlayers"] == [103]

    zeta = res["players"][106]
    # 0* (prize money only) on the remaining World Championship column: no deduction
    wc = zeta["rawDefending"]["world-championship"]
    assert wc["kind"] == "prize_only" and wc["points"] == 0
    # 0* guarantee on T42 for the remaining Welsh Open: never a locked guarantee
    assert zeta["locked"]["welsh-open"] == 0
    assert zeta["defendingTotal"] == 3000 and zeta["reconStatus"] == "ok"

    eps = res["players"][105]
    assert eps["defendingTotal"] == 0 and eps["lockedGuaranteed"] == 0 and eps["reconStatus"] == "ok"


def test_carryover_override_is_still_season_scoped_after_rollover():
    res = _reconcile()
    delta = res["players"][104]
    assert delta["defendingTotal"] == 50000
    assert delta["rawDefending"]["world-championship"]["kind"] == "carryover"
    assert [o["playerId"] for o in res["overridesApplied"]] == [104]
    res_2027 = _reconcile(season=2027)
    assert res_2027["players"][104]["defendingTotal"] == 0
    assert next(m for m in res_2027["mismatches"] if m["playerId"] == 104)["diff"] == -50000


def test_rollover_build_publishes_valid_docs(tmp_path):
    fx, out, docs = _build(tmp_path)
    r, s, meta = docs["rankings"], docs["schedule"], docs["meta"]
    assert build.validate_outputs(out) == []

    ce = r["currentEvent"]
    assert ce["slug"] == "german-masters" and ce["nameZh"] == "德国大师赛"
    assert ce["inProgress"] is False and ce["pendingMatches"] == [] and ce["round"] is None
    assert ce["id"] == ff.EV_GM and ce["start"] == "2027-01-25" and ce["end"] == "2027-01-31"
    assert ce["stillInPlayerIds"] == [101, 102]
    assert ce["deductedFrom"]["labelZh"] == "2025 德国大师赛"
    assert r["summary"]["remainingEventCount"] == 2 and r["summary"]["stillInRound"] is None

    assert [e["slug"] for e in r["events"]] == ["welsh-open", "world-championship"]
    assert r["events"][0]["lockedPlayers"] == 1 and r["events"][0]["lockedTotal"] == 3600
    assert r["events"][1]["lockedPlayers"] == 0 and r["events"][1]["lockedTotal"] == 0

    by = {p["id"]: p for p in r["players"]}
    assert by[101]["liveTotal"] == 113000 and by[101]["defendingTotal"] == 3000 and by[101]["floorTotal"] == 110000
    assert by[101]["baseTotal"] == 110000 and by[101]["currentEvent"]["points"] == 0
    assert by[102]["liveTotal"] == 58000 and by[102]["lockedGuaranteed"] == 3600 and by[102]["floorTotal"] == 60600
    assert by[102]["baseTotal"] == 57000 and by[102]["currentEvent"]["points"] == 5400
    assert by[103]["pointsReset"] is True and by[103]["defending"][0]["kind"] == "reset"
    assert by[103]["defending"][0]["oldPoints"] == 2000 and by[103]["baseTotal"] == 30000
    assert by[106]["locked"][0]["points"] == 0 and by[106]["defending"][1]["kind"] == "prize_only"
    assert by[104]["defendingTotal"] == 50000 and by[104]["baseTotal"] == 25000
    assert all(p["baseTotal"] >= 0 for p in r["players"])

    rec = meta["reconciliation"]
    assert rec["ok"] is True and rec["groups"]["all"] == {"checked": 6, "ok": 6, "mismatchCount": 0, "maxAbsDiff": 0}
    assert rec["activeEvent"]["slug"] == "german-masters"
    assert rec["pointsResetPlayers"] == [103]
    assert meta["stats"]["remainingEvents"] == 2 and meta["stats"]["rankingEventsRemaining"] == 3
    assert len(meta["dataSource"]["docs"]) == 8
    assert meta["dataSource"]["buildMode"] == "offline-fixtures"

    # schedule: Scottish Open moved to finished, German Masters highlighted as the next stop
    assert s["current"] == []
    assert all(e["slug"] != "scottish-open" for e in s["remaining"])
    fin = {e["slug"]: e for e in s["finished"]}
    assert fin["scottish-open"]["status"] == "finished" and fin["scottish-open"]["countsForRanking"] is True
    assert fin["scottish-open"]["tagZh"].startswith("已完赛")
    assert [e["start"] for e in s["finished"]] == sorted((e["start"] for e in s["finished"]), reverse=True)
    gm = next(e for e in s["remaining"] if e["slug"] == "german-masters")
    assert gm["isNext"] is True and "下一站" in gm["tagZh"]
    assert gm["deducts"]["labelZh"] == "2025 德国大师赛" and gm["defendingPlayersCount"] == 3
    assert [e for e in s["remaining"] if e.get("isNext")] == [gm]
    wo = next(e for e in s["remaining"] if e["slug"] == "welsh-open")
    assert wo["defendingPlayersCount"] == 3  # Alpha 2000, Beta 1000, Zeta 3000 (Gamma reset excluded)
    assert all(e["countsForRanking"] is False for e in s["remaining"] if e["type"] == "invitational")
    assert all(e["status"] == "finished" for e in s["finished"])


def test_rollover_whatif_active_and_remaining(tmp_path):
    _, _, docs = _build(tmp_path)
    r = docs["rankings"]
    ce = r["currentEvent"]
    champ_gm = next(st["points"] for st in ce["prizeTable"] if st["key"] == "champion")

    res = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": "german-masters", "playerId": 102, "newPoints": champ_gm},
        {"scope": "current", "eventSlug": "german-masters", "playerId": 101, "newPoints": champ_gm},
    ])
    beta = res[102]
    # Ding-style rule: £5,400 already counted in live & floor -> only the difference is added to both
    assert beta["liveDelta"] == champ_gm - 5400 and beta["floorDelta"] == champ_gm - 5400
    assert beta["liveTotal"] == 58000 + champ_gm - 5400
    assert beta["floorTotal"] == 60600 + champ_gm - 5400
    assert beta["liveTotal"] - 1000 + 3600 == beta["floorTotal"]  # £0 identity survives the what-if
    alpha = res[101]
    assert alpha["liveDelta"] == champ_gm and alpha["floorDelta"] == champ_gm

    # a remaining event: live drops the season-2 defending points, floor drops the locked guarantee
    wo = next(e for e in r["events"] if e["slug"] == "welsh-open")
    champ_wo = next(st["points"] for st in wo["prizeTable"] if st["key"] == "champion")
    res2 = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "remaining", "eventSlug": "welsh-open", "playerId": 102, "newPoints": champ_wo},
    ])
    b2 = res2[102]
    assert b2["liveDelta"] == champ_wo - 1000      # live still contained the Welsh 2025 defending
    assert b2["floorDelta"] == champ_wo - 3600     # floor already contained the locked Welsh 2027 guarantee
    # after the simulated Welsh Open cut-off only the World Championship remains (0 defending, 0 locked)
    assert b2["liveTotal"] == b2["floorTotal"]


def test_rollover_mismatch_blocks_publish_and_keeps_evidence(tmp_path):
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "template42.html").write_text(ff.t42_rollover_html(tamper=(106, 1000)), encoding="utf-8")
    out = tmp_path / "data"
    out.mkdir()
    (out / "rankings.json").write_text('{"sentinel": true}', encoding="utf-8")
    failed = tmp_path / "failed"
    rc = build.main([
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(failed),
        "--today", TODAY, "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ])
    assert rc == 3
    assert (out / "rankings.json").read_text(encoding="utf-8") == '{"sentinel": true}'
    meta = json.loads((failed / "meta.json").read_text(encoding="utf-8"))
    m = meta["reconciliation"]["mismatches"][0]
    assert m["playerId"] == 106 and m["diff"] == 1000
    assert m["defendingTotal"] == 3000 and m["lockedGuaranteed"] == 0
    assert m["defendingSites"] == [{"eventSlug": "welsh-open", "points": 3000, "kind": "points"}]
    failure = json.loads((failed / "failure.json").read_text(encoding="utf-8"))
    assert failure["reason"] == "reconciliation_mismatch"
