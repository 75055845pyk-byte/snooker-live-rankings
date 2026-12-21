"""What-If simulation rules (mirrors src/lib/simulate.ts in the frontend).

Rules that matter (and are unit-tested):

* In-progress event: the guaranteed money already counted (e.g. £45,000 runner-up
  guarantee for both finalists) is part of liveTotal AND floorTotal.  Assuming a
  player wins the final only adds ``winnerPrize - currentPoints`` (e.g. £55,000),
  never the full winner prize again.
* Remaining events: the live total still contains two-years-ago defending points,
  while the season-end floor has already dropped them.  Assuming a new result for
  event E therefore changes:
      live'  = live  + newPoints - defending[E]      (defending is dropped)
      floor' = floor + newPoints - counted[E]        (counted = already locked guarantee)
* Ranks are sequential 1..N by value desc, ties broken by the baseline rank so
  that an empty assumption list reproduces the published ranking exactly.
"""

from __future__ import annotations

from typing import Any


def compute_ranks(values: dict[int, int], tiebreak: dict[int, int]) -> dict[int, int]:
    order = sorted(values.keys(), key=lambda pid: (-values[pid], tiebreak.get(pid, 10**9), pid))
    return {pid: i + 1 for i, pid in enumerate(order)}


def apply_assumptions(
    players: list[dict[str, Any]],
    events: list[dict[str, Any]],
    current_event: dict[str, Any] | None,
    assumptions: list[dict[str, Any]],
    mode: str = "temporary",
) -> dict[int, dict[str, Any]]:
    """Evaluate what-if assumptions.

    Each assumption: {"scope": "current"|"remaining", "eventSlug": str,
                      "playerId": int, "newPoints": int}
    Later assumptions for the same (scope, eventSlug, playerId) replace earlier ones.
    Discontinued / unmatched historical columns are pure deduction sites: assumptions on
    them are ignored (no new-event prize points can be earned there).

    ``mode`` selects the baseline window:
      * ``temporary`` (default, template=35 next-cut-off preview): liveTotal / provisionalRank.
      * ``official`` (template=31 official list): officialTotal / officialRank; the active
        cut-off is still pending, so assuming a result on the active event applies
        (newPoints - activeDefending) to the live side and (newPoints - activeLocked) to the
        season-end floor; remaining events behave exactly as in temporary mode.
    """
    if mode == "official":
        return _apply_official(players, events, current_event, assumptions)
    ev_index = {e["slug"]: i for i, e in enumerate(events)}
    baseline = {p["id"]: p for p in players}

    live = {p["id"]: p["liveTotal"] for p in players}
    floor = {p["id"]: p["floorTotal"] for p in players}

    # latest assumption wins per (scope, slug, pid)
    latest: dict[tuple[str, str, int], int] = {}
    for a in assumptions:
        key = (a.get("scope", "remaining"), a["eventSlug"], int(a["playerId"]))
        latest[key] = int(a["newPoints"])

    for (scope, slug, pid), new_points in latest.items():
        p = baseline.get(pid)
        if p is None:
            continue
        if scope == "current":
            cur = p["currentEvent"]
            included_live = int(cur.get("points") or 0)
            included_floor = int(cur.get("points") or 0)
            live[pid] += new_points - included_live
            floor[pid] += new_points - included_floor
        else:
            idx = ev_index.get(slug)
            if idx is None:
                continue
            ev = events[idx]
            if ev.get("discontinued") or ev.get("status", "upcoming") != "upcoming":
                continue
            included_live = int(p["defending"][idx]["points"])
            included_floor = int(p["locked"][idx]["points"])
            live[pid] += new_points - included_live
            floor[pid] += new_points - included_floor

    live_ranks = compute_ranks(live, {p["id"]: p["provisionalRank"] for p in players})
    floor_ranks = compute_ranks(floor, {p["id"]: p["floorRank"] for p in players})

    out: dict[int, dict[str, Any]] = {}
    for pid, p in baseline.items():
        out[pid] = {
            "liveTotal": live[pid],
            "floorTotal": floor[pid],
            "liveRank": live_ranks[pid],
            "floorRank": floor_ranks[pid],
            "liveDelta": live[pid] - p["liveTotal"],
            "floorDelta": floor[pid] - p["floorTotal"],
            "liveRankDelta": p["provisionalRank"] - live_ranks[pid],
            "floorRankDelta": p["floorRank"] - floor_ranks[pid],
        }
    return out


def _apply_official(
    players: list[dict[str, Any]],
    events: list[dict[str, Any]],
    current_event: dict[str, Any] | None,
    assumptions: list[dict[str, Any]],
) -> dict[int, dict[str, Any]]:
    """Official-window (template=31) simulation: the active cut-off is still pending."""
    active_slug = current_event["slug"] if current_event else None
    eff: list[dict[str, Any]] = []
    if current_event is not None:
        eff.append({"slug": active_slug, "status": "upcoming", "discontinued": False, "current": True})
    for e in events:
        eff.append({
            "slug": e["slug"], "status": e.get("status", "upcoming"),
            "discontinued": bool(e.get("discontinued")), "current": False,
        })
    idx_by_slug = {e["slug"]: i for i, e in enumerate(eff)}
    offset = 1 if current_event is not None else 0
    baseline = {p["id"]: p for p in players}
    live = {p["id"]: (p["officialTotal"] if p.get("officialTotal") is not None else p["liveTotal"]) for p in players}
    floor = {p["id"]: p["floorTotal"] for p in players}
    live_base = dict(live)

    latest: dict[tuple[str, str, int], int] = {}
    for a in assumptions:
        key = (a.get("scope", "remaining"), a["eventSlug"], int(a["playerId"]))
        latest[key] = int(a["newPoints"])

    for (scope, slug, pid), new_points in latest.items():
        p = baseline.get(pid)
        if p is None:
            continue
        target = active_slug if (scope == "current" and active_slug) else slug
        idx = idx_by_slug.get(target)
        if idx is None:
            continue
        ev = eff[idx]
        if ev["current"]:
            defending = int(p.get("activeDefending") or 0)
            locked = int(p.get("activeLocked") or 0)
        else:
            if ev["discontinued"] or ev["status"] != "upcoming":
                continue
            j = idx - offset
            defending = int(p["defending"][j]["points"])
            locked = int(p["locked"][j]["points"])
        live[pid] += new_points - defending
        floor[pid] += new_points - locked

    live_ranks = compute_ranks(live, {p["id"]: (p.get("officialRank") or p["provisionalRank"]) for p in players})
    floor_ranks = compute_ranks(floor, {p["id"]: p["floorRank"] for p in players})
    out: dict[int, dict[str, Any]] = {}
    for pid, p in baseline.items():
        base_rank = p.get("officialRank") or p["provisionalRank"]
        out[pid] = {
            "liveTotal": live[pid],
            "floorTotal": floor[pid],
            "liveRank": live_ranks[pid],
            "floorRank": floor_ranks[pid],
            "liveDelta": live[pid] - live_base[pid],
            "floorDelta": floor[pid] - p["floorTotal"],
            "liveRankDelta": base_rank - live_ranks[pid],
            "floorRankDelta": p["floorRank"] - floor_ranks[pid],
        }
    return out


def current_match_scenarios(current_event: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Turn pending matches of the in-progress event into ready-to-use assumptions."""
    out: list[dict[str, Any]] = []
    if not current_event:
        return out
    for m in current_event.get("pendingMatches", []):
        for side, other in (("player1", "player2"), ("player2", "player1")):
            winner = m[side]
            key = "player1" if side == "player1" else "player2"
            out.append({
                "id": f"{current_event['slug']}:{m['round']}:{winner['id']}",
                "scope": "current",
                "eventSlug": current_event["slug"],
                "eventNameZh": current_event["nameZh"],
                "roundZh": m["roundZh"],
                "playerId": winner["id"],
                "playerNameZh": winner.get("nameZh") or winner["nameEn"],
                "loserId": m[other]["id"],
                "newPoints": int(m["winnerPrize"]),
                "delta": int(m["winDelta"][key]),
                "deltaLive": int(m["winDelta"][key]),
                "deltaFloor": int(m["winDelta"][key]),
            })
    return out
