"""Regression: rollover (SO -> GM) + historical-column driven pending sites.

Covers:
  * dynamic T35 active column detection (nothing hard-coded to GM);
  * the active event's qualification guarantees are already inside liveTotal and must
    NOT be treated as ``locked`` or as a pending deduction site;
  * historical-column driven pending list: matched calendar events + discontinued
    columns still inside the two-year window (Saudi Arabia Masters in the synthetic
    fixture: high-prize ranking event that vanished from the calendar, pure deduction);
  * next-season preview = historical season-1 columns LEFT JOIN next calendar:
    discontinued (停办 · 纯扣无补), tentative (待确认到期) and matched columns are kept;
  * points-reset detection, baseTotal >= 0, carry-over override season scoping;
  * what-if: active event only adds the difference; discontinued events ignore
    assumptions (no invented prize points);
  * coverage warning when a non-zero historical column is not accounted for.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from snooker_tracker import build, catalog, parse, reconcile, simulate
from snooker_tracker.fetch import Fetcher, FetchError
from tests import fixture_factory as ff

TODAY = "2027-01-02"
REMAINING = ["welsh-open", "saudi-arabia-masters", "world-championship"]
EXPIRED = ["scottish-open"]


def _reconcile(t42_html: str | None = None, overrides=None, season: int | None = 2026,
               remaining: list[str] | None = None, expired: list[str] | None = EXPIRED):
    t35 = parse.parse_provisional(ff.t35_rollover_html())
    t42 = parse.parse_rank_list(t42_html or ff.t42_rollover_html(), "provisionalmoneyseedings")
    prev = parse.parse_rank_list(ff.t42_prev_rollover_html(), "provisionalmoneyseedings")
    t31 = parse.parse_official(ff.t31_rollover_html())
    return reconcile.reconcile_players(
        t35, t42, prev, t31, remaining_slugs=REMAINING if remaining is None else remaining,
        active_slug="german-masters", overrides=ff.ROLL_OVERRIDES if overrides is None else overrides,
        season=season, expired_slugs=expired,
    )


def _args(fx: Path, out: Path, failed: Path) -> list[str]:
    return [
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(failed),
        "--today", TODAY, "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ]


def _build(tmp_path: Path):
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    out = tmp_path / "data"
    rc = build.main(_args(fx, out, tmp_path / "failed"))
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
    assert checks["historical_columns_covered"]
    assert all(checks.values())
    cov = res["historicalCoverage"]
    assert cov["ok"] is True and cov["uncovered"] == []
    assert cov["pending"] == REMAINING and cov["expired"] == ["scottish-open"]
    # the active event is never a defending / locked site
    alpha = res["players"][101]
    assert "german-masters" not in alpha["rawDefending"] and "german-masters" not in alpha["locked"]
    # pending sites include the discontinued historical column (Saudi Arabia Masters)
    assert alpha["defendingTotal"] == 103000  # Welsh 2000 + Saudi 100000 + World Championship 1000
    assert alpha["rawDefending"]["saudi-arabia-masters"]["points"] == 100000
    assert alpha["rawDefending"]["saudi-arabia-masters"]["kind"] == "points"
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
    assert beta["defendingTotal"] == 1000  # Welsh 2025 defending only (Saudi blank, WC 2025 was 0)
    assert beta["locked"]["welsh-open"] == 3600 and beta["locked"]["world-championship"] == 0
    assert beta["locked"]["saudi-arabia-masters"] == 0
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
    # discontinued Saudi column still counts for Zeta
    assert zeta["rawDefending"]["saudi-arabia-masters"]["points"] == 10000
    assert zeta["defendingTotal"] == 13000 and zeta["reconStatus"] == "ok"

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


def test_historical_columns_covered_flags_dropped_discontinued_column():
    """If a non-zero historical column is not active / pending / expired it must be flagged."""
    res = _reconcile(remaining=["welsh-open", "world-championship"])
    check = next(c for c in res["checks"] if c["name"] == "historical_columns_covered")
    assert check["ok"] is False and "saudi-arabia-masters" in check["detail"]
    cov = res["historicalCoverage"]
    assert cov["ok"] is False
    assert cov["uncovered"] == [{
        "eventSlug": "saudi-arabia-masters", "code": "SAM", "nameEn": "Saudi Arabia Masters",
        "dateLabel": "10-16 Mar 2025", "players": 2, "points": 110000,
    }]
    assert res["ok"] is False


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
    assert r["summary"]["remainingEventCount"] == 3 and r["summary"]["stillInRound"] is None

    # current-season pending columns: Welsh (matched), Saudi (discontinued), WC (matched)
    assert [e["slug"] for e in r["events"]] == ["welsh-open", "saudi-arabia-masters", "world-championship"]
    wo, sam, wc = r["events"]
    assert wo["status"] == "upcoming" and wo["discontinued"] is False and wo["estimated"] is False
    assert wo["cutoffDate"] == "2027-02-08" and wo["lockedPlayers"] == 1 and wo["lockedTotal"] == 3600
    assert sam["status"] == "unmatched" and sam["discontinued"] is True and sam["estimated"] is True
    assert sam["badgeZh"] == "停办 · 纯扣无补"
    assert sam["nameZh"] == "沙特大师赛" and sam["shortZh"] == "沙特赛" and sam["code"] == "SAM"
    assert sam["start"] == "2027-03-10" and sam["end"] == "2027-03-16" and sam["cutoffDate"] == "2027-03-16"
    assert sam["originalDatesLabel"] == "10-16 Mar 2025"
    assert sam["deducts"]["labelZh"] == "2025 沙特大师赛"
    assert sam["prizeTable"] == [] and sam["prizeWinner"] is None and sam["lockedTotal"] == 0
    assert "停办" in sam["noteZh"] and "只扣" in sam["noteZh"]
    assert wc["status"] == "upcoming" and wc["cutoffDate"] == "2027-04-17" and wc["lockedTotal"] == 0

    by = {p["id"]: p for p in r["players"]}
    assert by[101]["liveTotal"] == 213000 and by[101]["defendingTotal"] == 103000 and by[101]["floorTotal"] == 110000
    assert by[101]["baseTotal"] == 110000 and by[101]["currentEvent"]["points"] == 0
    assert by[101]["defending"] == [
        {"points": 2000, "kind": "points"},
        {"points": 100000, "kind": "points"},
        {"points": 1000, "kind": "points"},
    ]
    assert by[102]["liveTotal"] == 58000 and by[102]["lockedGuaranteed"] == 3600 and by[102]["floorTotal"] == 60600
    assert by[102]["baseTotal"] == 57000 and by[102]["currentEvent"]["points"] == 5400
    assert by[103]["pointsReset"] is True and by[103]["defending"][0]["kind"] == "reset"
    assert by[103]["defending"][0]["oldPoints"] == 2000 and by[103]["baseTotal"] == 30000
    assert by[106]["liveTotal"] == 50000 and by[106]["defendingTotal"] == 13000 and by[106]["baseTotal"] == 37000
    assert by[106]["locked"][0]["points"] == 0 and by[106]["defending"][2]["kind"] == "prize_only"
    assert by[104]["defendingTotal"] == 50000 and by[104]["baseTotal"] == 25000
    assert all(p["baseTotal"] >= 0 for p in r["players"])

    rec = meta["reconciliation"]
    assert rec["ok"] is True and rec["groups"]["all"] == {"checked": 6, "ok": 6, "mismatchCount": 0, "maxAbsDiff": 0}
    assert rec["activeEvent"]["slug"] == "german-masters"
    assert rec["pointsResetPlayers"] == [103]
    assert rec["historicalCoverage"]["ok"] is True
    assert rec["historicalCoverage"]["pending"] == REMAINING
    assert rec["historicalCoverage"]["expired"] == ["scottish-open"]
    assert rec["remainingSlugs"] == REMAINING
    assert meta["stats"]["remainingEvents"] == 3 and meta["stats"]["discontinuedEvents"] == 1
    assert meta["stats"]["rankingEventsRemaining"] == 3
    assert meta["stats"]["nextSeasonEvents"] == 6 and meta["stats"]["nextSeasonDiscontinued"] == 1
    assert meta["stats"]["nextSeasonRenamed"] == 1
    assert meta["dataSource"]["buildMode"] == "offline-fixtures"
    assert len(meta["dataSource"]["docs"]) == 9

    # next-season matrix: historical 2025/26 columns LEFT JOIN the 2027/28 calendar
    ns = r["nextSeason"]
    assert [e["slug"] for e in ns["events"]] == [
        "saudi-arabia-masters", "british-open", "xian-grand-prix", "col-mo", "german-masters", "world-championship",
    ]
    ns_sam, ns_bo, ns_xgp, ns_mo, ns_gm, ns_wc = ns["events"]
    # Saudi Arabia Masters: explicitly registered discontinued -> 停办 · 纯扣无补
    assert ns_sam["discontinued"] is True and ns_sam["renamed"] is False
    assert ns_sam["status"] == "unmatched" and ns_sam["estimated"] is True
    assert ns_sam["badgeZh"] == "停办 · 纯扣无补" and ns_sam["cutoffDate"] == "2027-08-16"
    assert ns_sam["nameZh"] == "沙特大师赛" and ns_sam["start"] == "2027-08-08" and ns_sam["end"] == "2027-08-16"
    assert ns_sam["deducts"]["labelZh"] == "2025 沙特大师赛" and ns_sam["originalDatesLabel"] == "8-16 Aug 2025"
    assert "中国公开赛" in ns_sam["noteZh"] and "停办" in ns_sam["noteZh"]
    # British Open: published on the 2027/28 calendar -> matched normally
    assert ns_bo["status"] == "upcoming" and ns_bo["discontinued"] is False and ns_bo["estimated"] is False
    assert ns_bo["cutoffDate"] == "2027-08-30" and ns_bo["deducts"]["labelZh"] == "2025 英国公开赛"
    # Xi'an Grand Prix: relocated/renamed to Shenzhen Open (successor still on the current
    # calendar, not yet published for 2027/28) -> 更名续办（深圳公开赛）, NOT discontinued
    assert ns_xgp["status"] == "unmatched" and ns_xgp["discontinued"] is False and ns_xgp["renamed"] is True
    assert ns_xgp["estimated"] is True and ns_xgp["badgeZh"] == "更名续办（深圳公开赛）"
    assert ns_xgp["nameZh"] == "西安大奖赛" and ns_xgp["deducts"]["labelZh"] == "2025 西安大奖赛"
    assert ns_xgp["start"] == "2027-09-28" and ns_xgp["end"] == "2027-10-04" and ns_xgp["cutoffDate"] == "2027-10-04"
    assert ns_xgp["successor"]["slug"] == "shenzhen-open" and ns_xgp["successor"]["nameZh"] == "深圳公开赛"
    assert ns_xgp["successor"]["currentStart"] == "2026-09-28" and ns_xgp["successor"]["currentEnd"] == "2026-10-04"
    assert "待 2027/28 赛历确认" in ns_xgp["noteZh"]
    # Unknown / unregistered event: NEVER auto-labelled 停办 — stays tentative
    assert ns_mo["slug"] == "col-mo" and ns_mo["status"] == "unmatched"
    assert ns_mo["discontinued"] is False and ns_mo["renamed"] is False and ns_mo["estimated"] is True
    assert ns_mo["badgeZh"] == "待确认到期" and ns_mo["cutoffDate"] == "2027-11-05"
    assert "EVENT_DISCONTINUED" in ns_mo["noteZh"]
    # German Masters / World Championship: still on the current calendar, next season not published yet
    assert ns_gm["status"] == "unmatched" and ns_gm["discontinued"] is False and ns_gm["badgeZh"] == "待确认到期"
    assert ns_gm["cutoffDate"] == "2028-02-01" and ns_wc["cutoffDate"] == "2028-05-04"
    assert [e["cutoffDate"] for e in ns["events"]] == sorted(e["cutoffDate"] for e in ns["events"])
    # historical defending points survive the left join (incl. discontinued / renamed columns)
    assert by[101]["nextDefending"] == [
        {"points": 100000, "kind": "points"}, {"points": 0, "kind": "zero"}, {"points": 0, "kind": "zero"},
        {"points": 0, "kind": "blank"}, {"points": 30000, "kind": "points"}, {"points": 20000, "kind": "points"},
    ]
    assert by[102]["nextDefending"] == [
        {"points": 50000, "kind": "points"}, {"points": 3000, "kind": "points"}, {"points": 0, "kind": "zero"},
        {"points": 0, "kind": "blank"}, {"points": 5400, "kind": "points"}, {"points": 8000, "kind": "points"},
    ]
    assert by[106]["nextDefending"][0]["kind"] == "blank"
    assert by[106]["nextDefending"][2] == {"points": 20000, "kind": "points"}   # XGP (renamed)
    assert by[106]["nextDefending"][3] == {"points": 1500, "kind": "points"}    # unregistered tentative column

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
    wo_s = next(e for e in s["remaining"] if e["slug"] == "welsh-open")
    assert wo_s["defendingPlayersCount"] == 3  # Alpha 2000, Beta 1000, Zeta 3000 (Gamma reset excluded)
    assert all(e["countsForRanking"] is False for e in s["remaining"] if e["type"] == "invitational")
    assert all(e["status"] == "finished" for e in s["finished"])


def test_rollover_whatif_active_remaining_and_discontinued(tmp_path):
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

    # a remaining matched event: live drops the season-2 defending points, floor drops the locked guarantee
    wo = next(e for e in r["events"] if e["slug"] == "welsh-open")
    champ_wo = next(st["points"] for st in wo["prizeTable"] if st["key"] == "champion")
    res2 = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "remaining", "eventSlug": "welsh-open", "playerId": 102, "newPoints": champ_wo},
    ])
    b2 = res2[102]
    assert b2["liveDelta"] == champ_wo - 1000      # live still contained the Welsh 2025 defending
    assert b2["floorDelta"] == champ_wo - 3600     # floor already contained the locked Welsh 2027 guarantee

    # discontinued event: assumptions are ignored — pure deduction, never invented prize points
    sam_idx = next(i for i, e in enumerate(r["events"]) if e["slug"] == "saudi-arabia-masters")
    assert r["events"][sam_idx]["prizeTable"] == []
    res3 = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "remaining", "eventSlug": "saudi-arabia-masters", "playerId": 101, "newPoints": 500000},
        {"scope": "remaining", "eventSlug": "saudi-arabia-masters", "playerId": 102, "newPoints": 500000},
    ])
    for pid in (101, 102):
        assert res3[pid]["liveDelta"] == 0 and res3[pid]["floorDelta"] == 0
        assert res3[pid]["liveTotal"] == next(p["liveTotal"] for p in r["players"] if p["id"] == pid)
    # ...but the deduction itself still happens through the matrix nodes / defending array
    alpha_row = next(p for p in r["players"] if p["id"] == 101)
    assert alpha_row["defending"][sam_idx]["points"] == 100000
    assert alpha_row["defendingTotal"] == sum(d["points"] for d in alpha_row["defending"])
    # node projection invariant: total after node k = live + sum_{j<k}(locked_j - defending_j)
    locked_j = [l["points"] for l in alpha_row["locked"]]
    def_j = [d["points"] for d in alpha_row["defending"]]
    totals = [alpha_row["liveTotal"]]
    for j in range(len(r["events"])):
        totals.append(totals[-1] + locked_j[j] - def_j[j])
    assert totals[-1] == alpha_row["floorTotal"]  # season end == template 42


def test_rollover_mismatch_blocks_publish_and_keeps_evidence(tmp_path):
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "template42.html").write_text(ff.t42_rollover_html(tamper=(106, 1000)), encoding="utf-8")
    out = tmp_path / "data"
    out.mkdir()
    (out / "rankings.json").write_text('{"sentinel": true}', encoding="utf-8")
    failed = tmp_path / "failed"
    rc = build.main(_args(fx, out, failed))
    assert rc == 3
    assert (out / "rankings.json").read_text(encoding="utf-8") == '{"sentinel": true}'
    meta = json.loads((failed / "meta.json").read_text(encoding="utf-8"))
    m = meta["reconciliation"]["mismatches"][0]
    assert m["playerId"] == 106 and m["diff"] == 1000
    assert m["defendingTotal"] == 13000 and m["lockedGuaranteed"] == 0
    assert m["defendingSites"] == [
        {"eventSlug": "welsh-open", "points": 3000, "kind": "points"},
        {"eventSlug": "saudi-arabia-masters", "points": 10000, "kind": "points"},
    ]
    failure = json.loads((failed / "failure.json").read_text(encoding="utf-8"))
    assert failure["reason"] == "reconciliation_mismatch"


def test_uncovered_historical_column_warns_and_writes_meta(tmp_path, monkeypatch, capsys):
    """End-to-end: if the planner drops a non-zero historical column, build warns + keeps meta evidence."""
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    orig = build.plan_remaining_events

    def broken(*a, **k):
        plan = orig(*a, **k)
        plan["pending"] = [p for p in plan["pending"] if p["key"] != "saudi-arabia-masters"]
        plan["remaining_slugs"] = [s for s in plan["remaining_slugs"] if s != "saudi-arabia-masters"]
        return plan

    monkeypatch.setattr(build, "plan_remaining_events", broken)
    out = tmp_path / "data"
    failed = tmp_path / "failed"
    rc = build.main(_args(fx, out, failed))
    assert rc == 3
    err = capsys.readouterr().err
    assert "[RECONCILE-WARN]" in err and "saudi-arabia-masters" in err
    meta = json.loads((failed / "meta.json").read_text(encoding="utf-8"))
    cov = meta["reconciliation"]["historicalCoverage"]
    assert cov["ok"] is False
    assert cov["uncovered"][0]["eventSlug"] == "saudi-arabia-masters"
    assert cov["uncovered"][0]["points"] == 110000 and cov["uncovered"][0]["players"] == 2
    check = next(c for c in meta["reconciliation"]["checks"] if c["name"] == "historical_columns_covered")
    assert check["ok"] is False


def test_catalog_renamed_and_discontinued_registries():
    """Renamed/relocated events (XGP -> Shenzhen Open) are separated from discontinued ones (SAM)."""
    assert catalog.successor_slug("xian-grand-prix") == "shenzhen-open"
    assert catalog.event_slug("Shenzhen Open") == "shenzhen-open"
    assert catalog.EVENT_CATALOG["shenzhen-open"]["nameZh"] == "深圳公开赛"
    # SAM is explicitly discontinued, XGP is NOT
    sam_note = catalog.discontinued_reason("saudi-arabia-masters")
    assert sam_note and "中国公开赛" in sam_note and "替代" in sam_note
    assert catalog.discontinued_reason("xian-grand-prix") is None
    # "Saudi Arabia Masters" must not suffix-match the invitational "masters"
    assert catalog.event_slug("Saudi Arabia Masters") == "saudi-arabia-masters"
    assert catalog.event_slug("Xi'an Grand Prix") == "xian-grand-prix"
    assert catalog.event_slug("Xi\u2019an Grand Prix") == "xian-grand-prix"


def test_next_season_folds_renamed_column_into_published_successor(tmp_path):
    """When the 2027/28 calendar publishes the successor (Shenzhen Open), the 2025/26 XGP
    column folds into that matched event instead of staying a separate renamed column."""
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "calendar_s2027.html").write_text(ff.calendar_rollover_s2027_html(include_shenzhen=True), encoding="utf-8")
    out = tmp_path / "data"
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    r = json.loads((out / "rankings.json").read_text(encoding="utf-8"))
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    ns = r["nextSeason"]
    slugs = [e["slug"] for e in ns["events"]]
    assert "xian-grand-prix" not in slugs
    assert "shenzhen-open" in slugs and slugs.count("shenzhen-open") == 1
    assert slugs == ["saudi-arabia-masters", "british-open", "shenzhen-open", "col-mo", "german-masters", "world-championship"]
    ev = ns["events"][slugs.index("shenzhen-open")]
    assert ev["status"] == "upcoming" and ev["discontinued"] is False and ev["estimated"] is False
    assert ev["renamed"] is True and ev["renamedFrom"]["slug"] == "xian-grand-prix" and ev["renamedFrom"]["nameZh"] == "西安大奖赛"
    assert ev["nameZh"] == "深圳公开赛" and ev["start"] == "2027-09-27" and ev["cutoffDate"] == "2027-09-27"
    assert ev["deducts"]["labelZh"] == "2025 西安大奖赛"
    assert "更名续办" in ev["noteZh"]
    by = {p["id"]: p for p in r["players"]}
    idx = slugs.index("shenzhen-open")
    assert by[106]["nextDefending"][idx] == {"points": 20000, "kind": "points"}   # Zeta: 2025 XGP points folded in
    assert by[101]["nextDefending"][idx] == {"points": 0, "kind": "zero"}
    assert meta["stats"]["nextSeasonRenamed"] == 1 and meta["stats"]["nextSeasonDiscontinued"] == 1


def test_prev1_eos_missing_degrades_without_blocking(tmp_path):
    """Transient failure of template=42&season=S-1 must not block or break the £0 reconciliation.

    The late-season historical columns for the next-season preview simply disappear from
    that preview; current-season reconciliation / historical coverage stay green.
    """
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "t42_s2025.html").unlink()
    out = tmp_path / "data"
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert meta["reconciliation"]["historicalCoverage"]["ok"] is True
    assert any("prev1 end-of-season" in n for n in meta["dataSource"]["notes"])
    r = json.loads((out / "rankings.json").read_text(encoding="utf-8"))
    slugs = [e["slug"] for e in r["nextSeason"]["events"]]
    # early-season snapshot (t43) still supplies SAM / BO / XGP / tentative col-mo
    assert slugs == ["saudi-arabia-masters", "british-open", "xian-grand-prix", "col-mo"]
    assert "german-masters" not in slugs and "world-championship" not in slugs


def test_fetcher_cache_fallback_on_transient_failure(tmp_path, monkeypatch):
    """Optional historical pages fall back to the last successful cache on a flaky fetch."""
    f = Fetcher(cache_dir=tmp_path, offline_dir=None)
    (tmp_path / "prev1_end_of_season.html").write_text("<html>cached copy</html>", encoding="utf-8")

    def boom(url: str):
        raise FetchError("HTTP 503 transient")

    monkeypatch.setattr(f, "_download", boom)
    with pytest.raises(FetchError):
        f.get("prev1_end_of_season", "https://example.invalid/x")
    doc = f.get("prev1_end_of_season", "https://example.invalid/x", allow_cache_fallback=True)
    assert doc.from_cache is True
    assert doc.read_html() == "<html>cached copy</html>"
    assert doc.meta().get("fromCache") is True
    # nothing cached yet -> still raises
    with pytest.raises(FetchError):
        f.get("never_fetched", "https://example.invalid/y", allow_cache_fallback=True)


def test_official_window_rollover_values_and_whatif(tmp_path):
    """Official (template=31) window before the upcoming active event: no cut-off applied yet."""
    _, _, docs = _build(tmp_path)
    r = docs["rankings"]
    ce = r["currentEvent"]
    by = {p["id"]: p for p in r["players"]}
    alpha, beta, gamma = by[101], by[102], by[103]
    # Alpha: official 228,000 = live 213,000 + activeDefending 15,000 - activeLocked 0
    assert alpha["officialTotal"] == 228000 and alpha["liveTotal"] == 213000
    assert alpha["activeDefending"] == 15000 and alpha["activeDefendingKind"] == "points" and alpha["activeLocked"] == 0
    # Beta: official 55,100, live 58,000 (GM25 defending 2,500; GM27 qualifying guarantee 5,400 already in live)
    assert beta["officialTotal"] == 55100 and beta["liveTotal"] == 58000
    assert beta["activeDefending"] == 2500 and beta["activeLocked"] == 5400
    # reset player: activeDefending 0 (old points out of the rolling total)
    assert gamma["pointsReset"] is True and gamma["activeDefending"] == 0 and gamma["activeDefendingKind"] == "reset"
    for p in r["players"]:
        assert p["officialTotal"] - p["activeDefending"] + p["activeLocked"] == p["liveTotal"], p["nameEn"]
    champ_gm = next(st["points"] for st in ce["prizeTable"] if st["key"] == "champion")
    off = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": "german-masters", "playerId": 102, "newPoints": champ_gm}], mode="official")[102]
    tmp = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": "german-masters", "playerId": 102, "newPoints": champ_gm}])[102]
    assert off["liveTotal"] == tmp["liveTotal"] == 58000 + champ_gm - 5400
    assert off["floorTotal"] == tmp["floorTotal"] == 60600 + champ_gm - 5400
    assert off["liveDelta"] == champ_gm - 2500      # official baseline: subtract activeDefending
    assert off["floorDelta"] == champ_gm - 5400     # subtract activeLocked
    assert tmp["liveDelta"] == champ_gm - 5400 and tmp["floorDelta"] == champ_gm - 5400
    # no-assumption official baseline reproduces officialRank / officialTotal
    base = simulate.apply_assumptions(r["players"], r["events"], ce, [], mode="official")
    for p in r["players"]:
        assert base[p["id"]]["liveTotal"] == p["officialTotal"]
        assert base[p["id"]]["liveRank"] == p["officialRank"]
    # discontinued / renamed unmatched columns stay ignored in official mode too
    res = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "remaining", "eventSlug": "saudi-arabia-masters", "playerId": 101, "newPoints": 500000}], mode="official")[101]
    assert res["liveDelta"] == 0 and res["floorDelta"] == 0
