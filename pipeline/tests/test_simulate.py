"""What-If simulation rules: in-progress delta (no double counting), locked guarantees, ranks."""

from snooker_tracker import simulate


def test_baseline_without_assumptions_reproduces_published_ranks(built_docs):
    r = built_docs["rankings"]
    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"], [])
    for p in r["players"]:
        assert res[p["id"]]["liveRank"] == p["provisionalRank"]
        assert res[p["id"]]["floorRank"] == p["floorRank"]
        assert res[p["id"]]["liveTotal"] == p["liveTotal"]
        assert res[p["id"]]["floorTotal"] == p["floorTotal"]
        assert res[p["id"]]["liveDelta"] == 0 and res[p["id"]]["floorDelta"] == 0


def test_in_progress_final_adds_only_the_difference(built_docs):
    """Beta already has £45,000 guaranteed; winning the final adds £55,000, not £100,000."""
    r = built_docs["rankings"]
    final = r["currentEvent"]["pendingMatches"][0]
    assert final["winnerPrize"] == 100000 and final["currentPoints"]["player2"] == 45000
    assert final["winDelta"]["player2"] == 55000

    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"],
                                     [{"scope": "current", "eventSlug": "scottish-open", "playerId": 102, "newPoints": 100000}])
    beta = res[102]
    assert beta["liveDelta"] == 55000        # 100,000 - 45,000 already counted
    assert beta["floorDelta"] == 55000
    assert beta["liveTotal"] == 105000 and beta["liveRank"] == 1
    assert beta["floorTotal"] == 107900 and beta["floorRank"] == 1
    # the loser (Alpha) keeps their guaranteed money untouched
    assert res[101]["liveDelta"] == 0 and res[101]["liveRank"] == 2


def test_locked_guarantee_is_not_double_counted_in_floor(built_docs):
    r = built_docs["rankings"]
    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"],
                                     [{"scope": "remaining", "eventSlug": "german-masters", "playerId": 102, "newPoints": 100000}])
    beta = res[102]
    # live: 50,000 + 100,000 - 2,500 defending = 147,500
    # floor: 52,900 + 100,000 - 5,400 already-locked guarantee = 147,500
    assert beta["liveTotal"] == 147500 and beta["floorTotal"] == 147500
    assert beta["liveRank"] == 1 and beta["floorRank"] == 1


def test_remaining_event_drops_defending_points_from_live(built_docs):
    r = built_docs["rankings"]
    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"],
                                     [{"scope": "remaining", "eventSlug": "german-masters", "playerId": 106, "newPoints": 100000}])
    zeta = res[106]
    assert zeta["liveTotal"] == 40000 + 100000 - 3000
    assert zeta["floorTotal"] == 37000 + 100000
    assert zeta["liveRank"] == 1 and zeta["floorRank"] == 1
    # an early exit (0 points) simply drops the defending points from the live total
    res0 = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"],
                                      [{"scope": "remaining", "eventSlug": "german-masters", "playerId": 101, "newPoints": 0}])
    alpha = res0[101]
    assert alpha["liveTotal"] == 100000 - 15000
    assert alpha["floorTotal"] == 84000        # floor already excluded defending points


def test_current_match_scenarios_use_delta(built_docs):
    r = built_docs["rankings"]
    sc = simulate.current_match_scenarios(r["currentEvent"])
    assert len(sc) == 2
    by_pid = {s["playerId"]: s for s in sc}
    assert by_pid[102]["delta"] == 55000 and by_pid[102]["newPoints"] == 100000
    assert by_pid[101]["delta"] == 100000 - 10000   # synthetic Alpha only has £10,000 counted
    assert all(s["scope"] == "current" and s["eventSlug"] == "scottish-open" for s in sc)


def test_later_assumption_replaces_earlier_one(built_docs):
    r = built_docs["rankings"]
    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"], [
        {"scope": "remaining", "eventSlug": "world-championship", "playerId": 104, "newPoints": 500000},
        {"scope": "remaining", "eventSlug": "world-championship", "playerId": 104, "newPoints": 0},
    ])
    delta = res[104]
    # Delta's baseline live total still contains the 50,000 synthetic carry-over; an early exit (0 pts) drops it.
    assert delta["liveTotal"] == 70000 - 50000
    assert delta["floorTotal"] == 20000
    assert delta["liveRankDelta"] < 0


def test_locked_player_wins_event_delta_and_identity(built_docs):
    """Beta has locked £5,400 for GM (already in floor) and £2,500 defending (still in live).
    Winning GM (champion £100,000) must add: live +£97,500, floor +£94,600 — no double count, no gap.
    """
    r = built_docs["rankings"]
    res = simulate.apply_assumptions(r["players"], r["events"], r["currentEvent"],
                                     [{"scope": "remaining", "eventSlug": "german-masters", "playerId": 102, "newPoints": 100000}])
    beta = res[102]
    p = next(x for x in r["players"] if x["id"] == 102)
    assert p["defending"][0]["points"] == 2500 and p["locked"][0]["points"] == 5400
    assert beta["liveDelta"] == 100000 - 2500          # live still contained the 2,500 defending
    assert beta["floorDelta"] == 100000 - 5400         # floor already contained the 5,400 locked guarantee
    assert beta["liveTotal"] == p["liveTotal"] + 97500
    assert beta["floorTotal"] == p["floorTotal"] + 94600
    # after the simulated cut-off the £0 identity still holds on the remaining events
    def_rest = p["defendingTotal"] - 2500
    locked_rest = p["lockedGuaranteed"] - 5400
    assert beta["liveTotal"] - def_rest + locked_rest == beta["floorTotal"]


def test_official_mode_baseline_and_active_event(built_docs):
    """Official window (template=31) baseline = officialTotal/officialRank; the active cut-off
    is still pending so an active-event assumption applies (newPoints - activeDefending) to the
    live side and (newPoints - activeLocked) to the season-end floor — same final totals as
    the temporary mode, different baseline numbers.
    """
    r = built_docs["rankings"]
    ce = r["currentEvent"]
    base_off = simulate.apply_assumptions(r["players"], r["events"], ce, [], mode="official")
    base_tmp = simulate.apply_assumptions(r["players"], r["events"], ce, [])
    for p in r["players"]:
        o = base_off[p["id"]]
        assert o["liveTotal"] == p["officialTotal"] and o["liveRank"] == p["officialRank"]
        assert o["floorTotal"] == p["floorTotal"] and o["floorRank"] == p["floorRank"]
        assert o["liveDelta"] == 0 and o["floorDelta"] == 0
        assert base_tmp[p["id"]]["liveTotal"] == p["liveTotal"]
        assert p["officialTotal"] - p["activeDefending"] + p["activeLocked"] == p["liveTotal"]
    beta = next(p for p in r["players"] if p["id"] == 102)
    # synthetic Beta: official £10,000, active SO defending £5,000, active SO counted £45,000 -> live £50,000
    assert beta["officialTotal"] == 10000 and beta["activeDefending"] == 5000 and beta["activeLocked"] == 45000
    off = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": ce["slug"], "playerId": 102, "newPoints": 100000}], mode="official")[102]
    tmp = simulate.apply_assumptions(r["players"], r["events"], ce, [
        {"scope": "current", "eventSlug": ce["slug"], "playerId": 102, "newPoints": 100000}])[102]
    assert off["liveTotal"] == tmp["liveTotal"] == 105000
    assert off["floorTotal"] == tmp["floorTotal"] == 107900
    assert off["liveDelta"] == 100000 - 5000 and off["floorDelta"] == 100000 - 45000
    assert tmp["liveDelta"] == 55000 and tmp["floorDelta"] == 55000
    assert off["liveRankDelta"] == beta["officialRank"] - off["liveRank"]
