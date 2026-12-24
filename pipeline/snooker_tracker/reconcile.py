"""Defending-points (two-years-ago) mapping and £0 reconciliation."""

from __future__ import annotations

from typing import Any

from .catalog import REMAINING_RANKING_SLUGS, event_slug


def _cell_points(cell: dict[str, Any] | None) -> int:
    if not cell:
        return 0
    if cell["kind"] in ("points", "zero", "prize_only"):
        return int(cell["value"] or 0)
    return 0


def _column_key(slug: str | None, header: dict[str, Any], idx: int) -> str:
    """Stable dict key for a rank-list column: catalog slug, or col-<code> for unknown events."""
    if slug:
        return slug
    code = (header.get("code") or "").strip()
    return f"col-{code.lower()}" if code and code != "..." else f"col-{idx}"


def map_prev_columns(prev_doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Map catalog slug (or col-<code> for unknown historical events) -> column info."""
    first_cells = prev_doc["rows"][0]["cells"] if prev_doc["rows"] else []
    out: dict[str, dict[str, Any]] = {}
    for idx, header in enumerate(prev_doc["events"]):
        if header["code"] == "..." or not header["nameEn"]:
            continue
        slug = event_slug(header["nameEn"])
        key = _column_key(slug, header, idx)
        cell = first_cells[idx] if idx < len(first_cells) else None
        out[key] = {
            "key": key,
            "slug": slug,
            "colIndex": idx,
            "code": header["code"],
            "nameEn": header["nameEn"],
            "dateLabel": header.get("dateLabel", ""),
            "eventId": cell.get("eventId") if cell else None,
        }
    return out


def map_current_columns(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Map catalog slug (or col-<code>) -> column info for a current-season list."""
    first_cells = doc["rows"][0]["cells"] if doc["rows"] else []
    out: dict[str, dict[str, Any]] = {}
    for idx, header in enumerate(doc["events"]):
        if header["code"] == "..." or not header["nameEn"]:
            continue
        slug = event_slug(header["nameEn"])
        key = _column_key(slug, header, idx)
        cell = first_cells[idx] if idx < len(first_cells) else None
        out[key] = {
            "key": key,
            "slug": slug,
            "colIndex": idx,
            "code": header["code"],
            "nameEn": header["nameEn"],
            "dateLabel": header.get("dateLabel", ""),
            "eventId": cell.get("eventId") if cell else None,
        }
    return out


def cell_for_event(row: dict[str, Any], event_id: int | None) -> dict[str, Any] | None:
    if event_id is None:
        return None
    for cell in row.get("cells", []):
        if cell.get("eventId") == event_id:
            return cell
    return None


def compute_ranks(values: dict[int, int], tiebreak: dict[int, int]) -> dict[int, int]:
    """Sequential ranks (1..N) by value desc, ties broken by tiebreak asc (snooker.org style)."""
    order = sorted(values.keys(), key=lambda pid: (-values[pid], tiebreak.get(pid, 10**9), pid))
    return {pid: i + 1 for i, pid in enumerate(order)}


def validate_overrides(overrides: dict[str, Any]) -> list[str]:
    """Static validation of overrides.json; returns a list of human-readable problems.

    Every carry-over entry must carry an explicit integer ``season`` scope (the
    season code, e.g. 2026 for 2026/27) so a special case can never leak into a
    later season by accident.
    """
    errors: list[str] = []
    if not isinstance(overrides, dict):
        return ["overrides must be a JSON object"]
    carry = overrides.get("carryoverDeductions", {})
    if not isinstance(carry, dict):
        return ["carryoverDeductions must be an object keyed by player id"]
    for pid, events in carry.items():
        if not str(pid).isdigit():
            errors.append(f"carryoverDeductions key {pid!r} is not a snooker.org player id")
            continue
        if not isinstance(events, dict):
            errors.append(f"carryoverDeductions.{pid} must map event slug -> override object")
            continue
        for slug, item in events.items():
            where = f"carryoverDeductions.{pid}.{slug}"
            if not isinstance(item, dict):
                errors.append(f"{where}: must be an object")
                continue
            season = item.get("season")
            if not isinstance(season, int) or isinstance(season, bool):
                errors.append(f"{where}: missing integer 'season' scope (e.g. 2026 means the 2026/27 season only)")
            points = item.get("points")
            if not isinstance(points, int) or isinstance(points, bool) or points <= 0:
                errors.append(f"{where}: 'points' must be a positive integer")
    return errors


def override_active(item: dict[str, Any], season: int | None) -> bool:
    """A carry-over override only applies inside the season it was declared for."""
    return season is not None and item.get("season") == season


def reconcile_players(
    t35: dict[str, Any],
    t42: dict[str, Any],
    t42_prev: dict[str, Any],
    t31: dict[str, Any] | None,
    remaining_slugs: list[str],
    active_slug: str | None = None,
    overrides: dict[str, Any] | None = None,
    season: int | None = None,
    expired_slugs: list[str] | None = None,
    renamed_aliases: dict[str, str] | None = None,
) -> dict[str, Any]:
    """Derive per-event defending points for every player and run the £0 checks.

    Rollover model (dynamic, driven by the T35 header): template=35 always shows exactly
    one event column — the *active* cut-off being applied right now (e.g. ``SO`` during
    the Scottish Open, ``GM`` right after the final).  For that active event snooker.org
    has already deducted the two-years-ago points from the live total AND already added
    the points earned / qualification guarantees of the current edition — so the active
    event must never be treated as "to be deducted" or "locked" again.  Only the ranking
    events strictly *after* the active column are pending deduction sites:

        liveTotal - defendingTotal(remaining events only)
                  + lockedGuaranteed(remaining events only) == floorTotal (template 42)

    Historical columns are driven, not calendar-driven: ``remaining_slugs`` may include
    historical columns whose event is no longer on the calendar (discontinued /
    "纯扣无补" columns), and the coverage check below flags any non-zero historical
    column that is neither active, nor pending, nor expired.

    Special cases handled deterministically from the data:
      * points reset (new tour card): floor == live + locked_remaining while upcoming
        events still show season-2 points on template 42 -> those old points are no
        longer part of the rolling total (their active-column prev deduction counts as 0).
      * carry-over deductions (e.g. an amateur World Championship win that was not on the
        season-2 list) are declared explicitly in overrides.json (season-scoped).
    """
    overrides = overrides or {}
    carryover: dict[str, dict[str, dict[str, Any]]] = {
        str(pid): {k: v for k, v in evs.items()} for pid, evs in overrides.get("carryoverDeductions", {}).items()
    }

    t35_events = t35.get("events") or []
    active_header = t35_events[0] if t35_events else {}
    if active_slug is None and active_header.get("nameEn"):
        active_slug = event_slug(active_header["nameEn"])

    prev_cols = map_prev_columns(t42_prev)
    cur_cols = map_current_columns(t42)

    # renamed / relocated events: expose the historical column under the successor's slug so
    # the normal identity / coverage logic treats it as a regular pending site
    renamed_aliases = dict(renamed_aliases or {})
    alias_covered: set[str] = set()
    for succ_key, hist_key in renamed_aliases.items():
        if hist_key in prev_cols and succ_key not in prev_cols:
            entry = dict(prev_cols[hist_key])
            entry["key"] = succ_key
            entry["renamedFrom"] = hist_key
            prev_cols[succ_key] = entry
            alias_covered.add(hist_key)

    rows35 = {r["pid"]: r for r in t35["rows"]}
    rows42 = {r["pid"]: r for r in t42["rows"]}
    rows42_prev = {r["pid"]: r for r in t42_prev["rows"]}
    rows31 = {r["pid"]: r for r in t31["rows"]} if t31 else {}

    # ---- structural checks -------------------------------------------------
    checks: list[dict[str, Any]] = []

    def add_check(name: str, ok: bool, detail: str = "") -> None:
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    set35, set42 = set(rows35), set(rows42)
    add_check(
        "t35_active_column_mapped", bool(active_slug and active_header.get("nameEn")),
        f"header={active_header.get('code')}/{active_header.get('nameEn')} slug={active_slug}",
    )
    add_check("player_sets_match", set35 == set42,
              f"t35={len(set35)} t42={len(set42)} only35={sorted(set35 - set42)} only42={sorted(set42 - set35)}")
    if rows31:
        add_check("official_player_sets_match", set35 == set(rows31),
                  f"t31={len(rows31)} only35={sorted(set35 - set(rows31))} only31={sorted(set(rows31) - set35)}")

    # remaining events must be resolvable in the season-2 end-of-season list
    missing_prev = [s for s in remaining_slugs if s not in prev_cols]
    add_check("remaining_events_mapped_to_prev_season", not missing_prev, f"missing={missing_prev}")

    # historical-column coverage: every historical ranking column that still carries
    # non-zero points must be accounted for as active / pending / expired.  A non-zero
    # column that is none of those would be silently dropped (e.g. a discontinued event
    # that is still inside the two-year window) — flag it loudly.
    expired_set = set(expired_slugs or [])
    pending_set = set(remaining_slugs)
    uncovered: list[dict[str, Any]] = []
    for key, col in prev_cols.items():
        if key == active_slug or key in pending_set or key in expired_set or key in alias_covered:
            continue
        eid = col.get("eventId")
        nz_players = 0
        nz_sum = 0
        for r in rows42_prev.values():
            cell = cell_for_event(r, eid) if eid is not None else None
            if cell and cell["kind"] in ("points", "zero", "prize_only") and int(cell["value"] or 0) > 0:
                nz_players += 1
                nz_sum += int(cell["value"] or 0)
        if nz_players:
            uncovered.append({
                "eventSlug": key, "code": col.get("code"), "nameEn": col.get("nameEn"),
                "dateLabel": col.get("dateLabel", ""), "players": nz_players, "points": nz_sum,
            })
    add_check(
        "historical_columns_covered", not uncovered,
        "all non-zero historical columns are active / pending / expired" if not uncovered
        else f"uncovered={[(u['eventSlug'], u['players'], u['points']) for u in uncovered]}",
    )

    # ordering of each source list is by descending total
    def ordered(rows: list[dict[str, Any]], rank_key: str) -> bool:
        seq = sorted(rows, key=lambda r: r[rank_key])
        return all(seq[i]["total"] >= seq[i + 1]["total"] for i in range(len(seq) - 1))

    add_check("t35_sorted_by_total", ordered(t35["rows"], "provisionalRank"), "")
    add_check("t42_sorted_by_total", ordered(t42["rows"], "rank"), "")

    # official list identity: live - pointsChange == official total; official rank matches
    if rows31:
        bad_total, bad_rank = [], []
        for pid, r in rows35.items():
            r31 = rows31.get(pid)
            if r31 is None:
                continue
            if r["total"] - r["pointsChange"] != r31["total"]:
                bad_total.append(pid)
            if r["officialRank"] != r31["rank"]:
                bad_rank.append(pid)
            if r["provisionalRank"] != r["officialRank"] - r["rankChange"]:
                bad_rank.append(pid)
        add_check("official_total_identity", not bad_total, f"players={bad_total[:20]}")
        add_check("official_rank_identity", not bad_rank, f"players={bad_rank[:20]}")

    # ---- per-player reconciliation -----------------------------------------
    players: dict[int, dict[str, Any]] = {}
    mismatches: list[dict[str, Any]] = []
    reset_players: list[int] = []
    overrides_applied: list[dict[str, Any]] = []
    live_cutoff_bad: list[dict[str, Any]] = []
    official_window_bad: list[dict[str, Any]] = []

    for pid, r35 in rows35.items():
        r42 = rows42.get(pid)
        r_prev = rows42_prev.get(pid)
        live = r35["total"]
        floor = r42["total"] if r42 else None
        prev_active_cell = None
        if active_slug and active_slug in prev_cols:
            r_prev_active = rows42_prev.get(pid)
            prev_active_cell = cell_for_event(r_prev_active, prev_cols[active_slug]["eventId"]) if r_prev_active else None

        raw_def: dict[str, dict[str, Any]] = {}
        for slug in remaining_slugs:
            col = prev_cols.get(slug)
            cell = cell_for_event(r_prev, col["eventId"]) if (r_prev and col) else None
            if cell is None:
                raw_def[slug] = {"points": 0, "kind": "blank", "prevEventId": col["eventId"] if col else None}
            elif cell["kind"] == "collapsed":
                raw_def[slug] = {"points": 0, "kind": "blank", "prevEventId": col["eventId"] if col else None}
            else:
                raw_def[slug] = {
                    "points": _cell_points(cell),
                    "kind": cell["kind"],  # points | zero | prize_only (0*)
                    "prevEventId": col["eventId"] if col else None,
                }

        locked: dict[str, int] = {}
        locked_status: dict[str, str] = {}
        for slug in remaining_slugs:
            cur_col = cur_cols.get(slug)
            cell = cell_for_event(r42, cur_col["eventId"]) if (r42 and cur_col) else None
            locked[slug] = _cell_points(cell)
            locked_status[slug] = (
                "still_in" if cell and cell.get("stillIn") else ("earned" if cell and cell["kind"] == "points" else "none")
            ) if cell else "none"

        def_sum = sum(v["points"] for v in raw_def.values())
        locked_sum = sum(locked.values())

        # the previous published snapshot marks eliminated old points with kind="reset";
        # keep that signal when the historical columns were bootstrapped from aggregates
        points_reset = bool(prev_active_cell and prev_active_cell.get("kind") == "reset")
        override_notes: list[dict[str, Any]] = []
        status = "ok"
        if floor is not None:
            residual = floor - (live - def_sum + locked_sum)
            if residual == 0:
                status = "ok"
            else:
                # 1) explicit carry-over deductions — only inside their declared season scope
                ov = carryover.get(str(pid), {})
                applied_here = []
                for slug, item in ov.items():
                    if slug in raw_def and item.get("points") and override_active(item, season):
                        raw_def[slug] = {
                            "points": int(item["points"]),
                            "kind": "carryover",
                            "prevEventId": raw_def[slug].get("prevEventId"),
                            "note": item.get("note", ""),
                        }
                        applied_here.append({
                            "eventSlug": slug, "points": int(item["points"]),
                            "season": item.get("season"), "note": item.get("note", ""),
                        })
                if applied_here:
                    def_sum = sum(v["points"] for v in raw_def.values())
                    residual = floor - (live - def_sum + locked_sum)
                    override_notes = applied_here
                # 2) points reset (old points no longer in the rolling total)
                if residual != 0 and not applied_here and def_sum > 0 and residual == def_sum:
                    points_reset = True
                    for slug in list(raw_def):
                        old = raw_def[slug]["points"]
                        raw_def[slug] = {"points": 0, "kind": "reset", "prevEventId": raw_def[slug].get("prevEventId")}
                        if old:
                            raw_def[slug]["oldPoints"] = old
                    def_sum = 0
                    residual = floor - (live - def_sum + locked_sum)
                if residual == 0:
                    status = "ok"
                    for a in override_notes:
                        overrides_applied.append({"playerId": pid, "name": r35["name"], **a})
                else:
                    status = "mismatch"
                    mismatches.append({
                        "playerId": pid,
                        "name": r35["name"],
                        "nameZh": None,
                        "provisionalRank": r35["provisionalRank"],
                        "liveTotal": live,
                        "defendingTotal": def_sum,
                        "lockedGuaranteed": locked_sum,
                        "floorTotal": floor,
                        "expectedFloor": live - def_sum + locked_sum,
                        "diff": residual,
                        "defendingSites": [
                            {"eventSlug": s, "points": v["points"], "kind": v["kind"]}
                            for s, v in raw_def.items() if v["points"]
                        ],
                        "lockedSites": [{"eventSlug": s, "points": v} for s, v in locked.items() if v],
                    })
        else:
            status = "missing_floor"

        if points_reset:
            reset_players.append(pid)

        # live cut-off identity: pointsChange == active event points - deducted two years ago.
        # Players whose remaining defending is already 0 (floor == live) but whose pointsChange
        # still equals the active points un-deducted are reset players whose old GM-type points
        # left the rolling total earlier (they keep the same 2024/25 points on template 42 for
        # later events only if any; here there are none) — the deduction two years ago counts 0.
        cur_cell = r35["cells"][0] if r35["cells"] else None
        cur_points = _cell_points(cur_cell) if cur_cell else 0
        deducted_prev = _cell_points(prev_active_cell) if prev_active_cell else 0
        if not points_reset and deducted_prev > 0 and r35["pointsChange"] == cur_points:
            points_reset = True
            reset_players.append(pid)
        active_def_kind = "reset" if points_reset else (
            prev_active_cell["kind"] if (prev_active_cell and prev_active_cell["kind"] != "collapsed") else "blank"
        )
        if points_reset:
            deducted_prev = 0
        if r35["pointsChange"] != cur_points - deducted_prev:
            live_cutoff_bad.append({
                "playerId": pid, "name": r35["name"], "pointsChange": r35["pointsChange"],
                "currentEventPoints": cur_points, "deductedPrevEvent": deducted_prev,
            })
        # official window identity (template=31): the official list has not yet applied the
        # active cut-off, so officialTotal - activeDefending + activeLocked == liveTotal.
        r31 = rows31.get(pid)
        if r31 is not None and r31["total"] - deducted_prev + cur_points != live:
            official_window_bad.append({
                "playerId": pid, "name": r35["name"], "officialTotal": r31["total"],
                "activeDefending": deducted_prev, "activeLocked": cur_points, "liveTotal": live,
                "diff": live - (r31["total"] - deducted_prev + cur_points),
            })

        players[pid] = {
            "pid": pid,
            "rawDefending": raw_def,
            "locked": locked,
            "lockedStatus": locked_status,
            "defendingTotal": def_sum,
            "lockedGuaranteed": locked_sum,
            "pointsReset": points_reset,
            "reconStatus": status,
            "activeDefending": deducted_prev,
            "activeDefendingKind": active_def_kind,
            "activeLocked": cur_points,
            "currentEvent": {
                "slug": active_slug,
                "points": cur_points if cur_cell and cur_cell["kind"] != "blank" else None,
                "pointsValue": cur_points,
                "kind": cur_cell["kind"] if cur_cell else "blank",
                "stillIn": bool(cur_cell and cur_cell.get("stillIn")),
                "champion": bool(cur_cell and cur_cell.get("champion")),
                "deductedPrev": deducted_prev,
                "netChange": cur_points - deducted_prev,
            },
        }

    add_check("live_cutoff_identity", not live_cutoff_bad, f"count={len(live_cutoff_bad)} sample={live_cutoff_bad[:5]}")
    add_check(
        "official_window_identity", not official_window_bad,
        "officialTotal - activeDefending + activeLocked == liveTotal (template=31 window)" if not official_window_bad
        else f"count={len(official_window_bad)} sample={official_window_bad[:5]}",
    )

    # ---- group results (Top 20 / Top 64 / all) ----------------------------
    def group_stats(limit: int | None) -> dict[str, Any]:
        ids = sorted(rows35.keys(), key=lambda p: rows35[p]["provisionalRank"])
        ids = ids[:limit] if limit else ids
        bad = [m for m in mismatches if m["playerId"] in set(ids)]
        diffs = [abs(rows42[p]["total"] - (rows35[p]["total"] - players[p]["defendingTotal"] + players[p]["lockedGuaranteed"]))
                 for p in ids if p in rows42]
        return {"checked": len(ids), "ok": len(ids) - len(bad), "mismatchCount": len(bad), "maxAbsDiff": max(diffs) if diffs else 0}

    groups = {"top20": group_stats(20), "top64": group_stats(64), "all": group_stats(None)}
    checks_ok = all(c["ok"] for c in checks)
    ok = checks_ok and not mismatches and groups["all"]["mismatchCount"] == 0

    return {
        "ok": ok,
        "tolerance": 0,
        "rule": "liveTotal - defendingTotal(剩余待扣站) + lockedGuaranteed(剩余站已锁定) == floorTotal (template 42, ±£0)",
        "activeEvent": {
            "slug": active_slug,
            "code": active_header.get("code"),
            "nameEn": active_header.get("nameEn"),
            "dateLabel": active_header.get("dateLabel", ""),
        },
        "remainingSlugs": list(remaining_slugs),
        "historicalCoverage": {
            "ok": not uncovered,
            "uncovered": uncovered,
            "active": active_slug,
            "pending": list(remaining_slugs),
            "expired": sorted(expired_set),
            "renamed": dict(renamed_aliases),
        },
        "groups": groups,
        "mismatches": mismatches,
        "pointsResetPlayers": sorted(reset_players),
        "overridesApplied": overrides_applied,
        "checks": checks,
        "players": players,
        "prevColumns": prev_cols,
        "currentColumns": cur_cols,
    }


def _player_prev_cell_points(row: dict[str, Any] | None, event_id: int | None) -> int:
    cell = cell_for_event(row, event_id) if row else None
    return _cell_points(cell)


__all__ = [
    "REMAINING_RANKING_SLUGS",
    "cell_for_event",
    "compute_ranks",
    "map_current_columns",
    "map_prev_columns",
    "reconcile_players",
]
