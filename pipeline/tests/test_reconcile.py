"""Reconciliation rule tests: £0 identity, points reset, carry-over override, 0* rule."""

from pathlib import Path

from snooker_tracker import parse, reconcile
from tests import fixture_factory as ff

REMAINING = ["german-masters", "world-championship"]
OVERRIDES = {"carryoverDeductions": {"104": {"world-championship": {"season": 2026, "points": 50000, "note": "carry-over"}}}}


def _docs(t42_html: str | None = None):
    t35 = parse.parse_provisional(ff.t35_html())
    t42 = parse.parse_rank_list(t42_html or ff.t42_html(), "provisionalmoneyseedings")
    prev = parse.parse_rank_list(ff.t42_prev_html(), "provisionalmoneyseedings")
    t31 = parse.parse_official(ff.t31_html())
    return t35, t42, prev, t31


def _run(t42_html: str | None = None, overrides=OVERRIDES, season: int | None = 2026):
    t35, t42, prev, t31 = _docs(t42_html)
    return reconcile.reconcile_players(
        t35, t42, prev, t31, remaining_slugs=REMAINING, current_slug="scottish-open", overrides=overrides, season=season,
    )


def test_zero_tolerance_identity_holds_for_every_player():
    res = _run()
    assert res["ok"] is True
    assert res["mismatches"] == []
    assert res["groups"]["all"] == {"checked": 6, "ok": 6, "mismatchCount": 0, "maxAbsDiff": 0}
    assert res["groups"]["top20"]["ok"] == 6
    # the supporting identities must hold too
    names = {c["name"]: c["ok"] for c in res["checks"]}
    assert names["official_total_identity"] and names["official_rank_identity"]
    assert names["live_cutoff_identity"] and names["player_sets_match"]
    assert all(names.values())


def test_defending_points_are_two_years_ago_values():
    res = _run()
    alpha = res["players"][101]
    assert alpha["defendingTotal"] == 16000
    assert [v["points"] for v in alpha["rawDefending"].values()] == [15000, 1000]
    assert alpha["rawDefending"]["german-masters"]["kind"] == "points"
    assert alpha["lockedGuaranteed"] == 0
    beta = res["players"][102]
    assert beta["defendingTotal"] == 2500
    assert beta["lockedGuaranteed"] == 5400
    assert beta["locked"]["german-masters"] == 5400
    assert beta["lockedStatus"]["german-masters"] == "still_in"


def test_points_reset_player_has_no_deduction():
    res = _run()
    gamma = res["players"][103]
    assert gamma["pointsReset"] is True
    assert gamma["defendingTotal"] == 0
    assert gamma["reconStatus"] == "ok"
    assert gamma["rawDefending"]["german-masters"]["kind"] == "reset"
    assert gamma["rawDefending"]["german-masters"]["oldPoints"] == 4000
    assert res["pointsResetPlayers"] == [103]


def test_carryover_override_closes_the_gap():
    res = _run()
    delta = res["players"][104]
    assert delta["defendingTotal"] == 50000
    assert delta["rawDefending"]["world-championship"]["kind"] == "carryover"
    assert [o["playerId"] for o in res["overridesApplied"]] == [104]
    assert res["overridesApplied"][0]["season"] == 2026


def test_carryover_override_is_scoped_to_its_season():
    """A special case declared for 2026 must never leak into 2027/28 reconciliation."""
    res_other = _run(season=2027)
    delta = res_other["players"][104]
    assert delta["defendingTotal"] == 0 and res_other["overridesApplied"] == []
    m = next(x for x in res_other["mismatches"] if x["playerId"] == 104)
    assert m["diff"] == -50000
    # without any season context the override is inert as well
    res_none = _run(season=None)
    assert res_none["players"][104]["defendingTotal"] == 0
    # the same override with a different declared season is ignored too
    ov_2025 = {"carryoverDeductions": {"104": {"world-championship": {"season": 2025, "points": 50000}}}}
    res_old = _run(overrides=ov_2025, season=2026)
    assert res_old["players"][104]["defendingTotal"] == 0


def test_validate_overrides_requires_season_and_points():
    assert reconcile.validate_overrides(OVERRIDES) == []
    bad = {"carryoverDeductions": {"104": {"world-championship": {"points": 50000}}, "105": {"welsh-open": {"season": 2026, "points": 0}}, "x": {"a": {"season": 2026, "points": 1}}}}
    problems = reconcile.validate_overrides(bad)
    assert any("104.world-championship" in m and "season" in m for m in problems)
    assert any("not a snooker.org player id" in m for m in problems)
    assert any("positive integer" in m for m in problems)


def test_seeded_first_round_loss_0_star_never_deducts():
    res = _run()
    eps = res["players"][105]
    gm = eps["rawDefending"]["german-masters"]
    assert gm["kind"] == "prize_only" and gm["points"] == 0
    assert eps["defendingTotal"] == 0
    assert eps["reconStatus"] == "ok"


def test_mismatch_reports_player_sites_and_exact_amounts():
    # tamper: Zeta Six's floor total is £1,000 higher than the identity predicts
    res = _run(ff.t42_html(tamper=(106, 1000)))
    assert res["ok"] is False
    assert len(res["mismatches"]) == 1
    m = res["mismatches"][0]
    assert m["playerId"] == 106 and m["name"] == "Zeta Six"
    assert m["liveTotal"] == 40000 and m["defendingTotal"] == 3000 and m["lockedGuaranteed"] == 0
    assert m["expectedFloor"] == 37000 and m["floorTotal"] == 38000 and m["diff"] == 1000
    assert m["defendingSites"] == [{"eventSlug": "german-masters", "points": 3000, "kind": "points"}]
    assert res["groups"]["all"]["mismatchCount"] == 1 and res["groups"]["all"]["ok"] == 5
    assert res["groups"]["all"]["maxAbsDiff"] == 1000


def test_off_by_one_pound_is_still_a_mismatch():
    res = _run(ff.t42_html(tamper=(101, 1)))
    assert res["ok"] is False
    m = next(x for x in res["mismatches"] if x["playerId"] == 101)
    assert m["diff"] == 1 and m["defendingSites"][0]["points"] == 15000


def test_structural_mismatch_in_player_sets():
    t35 = parse.parse_provisional(ff.t35_html())
    t42 = parse.parse_rank_list(ff.t42_html(), "provisionalmoneyseedings")
    prev = parse.parse_rank_list(ff.t42_prev_html(), "provisionalmoneyseedings")
    t31 = parse.parse_official(ff.t31_html())
    t42["rows"] = [r for r in t42["rows"] if r["pid"] != 105]
    res = reconcile.reconcile_players(t35, t42, prev, t31, remaining_slugs=REMAINING, current_slug="scottish-open", overrides=OVERRIDES, season=2026)
    assert res["ok"] is False
    check = next(c for c in res["checks"] if c["name"] == "player_sets_match")
    assert check["ok"] is False


def test_compute_ranks_breaks_ties_by_baseline_order():
    ranks = reconcile.compute_ranks({1: 100, 2: 100, 3: 50}, {1: 5, 2: 2, 3: 1})
    assert ranks == {2: 1, 1: 2, 3: 3}
