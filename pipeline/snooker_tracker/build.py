"""Build the static data files consumed by the frontend.

Usage (from the pipeline/ directory):
    uv run python -m snooker_tracker.build                 # live fetch, write ../data
    uv run python -m snooker_tracker.build --offline       # parse tmp/fixtures, no network
    uv run python -m snooker_tracker.build --help

Safety:
    * outputs are written to a staging directory first and only replace data/*.json
      after schema + sanity checks pass;
    * a reconciliation mismatch exits non-zero and leaves the previous snapshot
      untouched unless --allow-mismatch is given (then meta.json carries the details);
    * an empty/truncated fetch never overwrites good data.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

from pypinyin import Style, lazy_pinyin

from . import config, parse, reconcile
from .catalog import (
    EVENT_CATALOG,
    country_zh,
    event_short_zh,
    event_slug,
    event_zh,
    flag_code,
    normalize_country,
)
from .fetch import Fetcher, FetchError, beijing_iso, iso_z, utc_now
from .sources import ApiAdapterIncomplete, ApiNotConfigured, ApiSource, ApiUnavailable, HtmlSource, SourceBundle
from .sources.base import pick_in_progress_event
from .textutil import (
    beijing_from_utc,
    beijing_hm,
    format_date_range_zh,
    norm_name,
    season_label,
    strip_title_suffix,
)

ROUND_ZH = {
    "Final": "决赛",
    "Semifinals": "半决赛",
    "Quarterfinals": "1/4 决赛",
}


def round_zh(name: str) -> str:
    if name in ROUND_ZH:
        return ROUND_ZH[name]
    m = re.match(r"Qual Round (\d+)", name, re.I)
    if m:
        return f"资格赛第 {m.group(1)} 轮"
    m = re.match(r"Round (\d+)", name, re.I)
    if m:
        return f"第 {m.group(1)} 轮"
    return name


# ---------------------------------------------------------------------------
# Static config loaders
# ---------------------------------------------------------------------------

def load_players_zh(path: Path | None = None) -> dict[int, dict[str, str]]:
    target = path or (config.PIPELINE_DIR / "players_zh.json")
    data = json.loads(Path(target).read_text(encoding="utf-8"))
    return {int(k): v for k, v in data.get("players", {}).items()}


def load_overrides(path: Path | None = None) -> dict[str, Any]:
    target = path or (config.PIPELINE_DIR / "overrides.json")
    data = json.loads(Path(target).read_text(encoding="utf-8"))
    problems = reconcile.validate_overrides(data)
    if problems:
        raise ValueError("invalid overrides.json: " + "; ".join(problems))
    return data


def load_event_prizes() -> dict[str, Any]:
    return json.loads((config.PIPELINE_DIR / "event_prizes.json").read_text(encoding="utf-8"))


def pinyin_of(zh: str) -> tuple[str, str, str]:
    parts = [p.lower() for p in lazy_pinyin(zh, style=Style.NORMAL) if re.fullmatch(r"[A-Za-z]+", p)]
    return "".join(parts), " ".join(parts), "".join(p[0] for p in parts)


class NameCtx:
    def __init__(self, zh_map: dict[int, dict[str, str]]):
        self.zh = zh_map
        self.missing_zh: list[str] = []

    def name(self, pid: int, en: str) -> dict[str, Any]:
        entry = self.zh.get(pid)
        if entry and norm_name(entry.get("en", "")) != norm_name(en):
            # mapping belongs to a different player id -> ignore to stay safe
            entry = None
        if entry:
            zh = entry["zh"]
            py, py_full, initials = pinyin_of(zh)
            return {"id": pid, "nameEn": en, "nameZh": zh, "hasZh": True,
                    "pinyin": py, "pinyinFull": py_full, "initials": initials}
        if en not in self.missing_zh:
            self.missing_zh.append(en)
        return {"id": pid, "nameEn": en, "nameZh": None, "hasZh": False,
                "pinyin": "", "pinyinFull": "", "initials": ""}


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------

def event_year_from_label(date_label: str, fallback: int) -> int:
    m = re.search(r"(\d{4})\s*$", date_label or "")
    return int(m.group(1)) if m else fallback


def edition_info(col: dict[str, Any], target_season: int, slug: str) -> dict[str, Any]:
    """Describe the two-years-prior edition that a target-season event will deduct."""
    cat = EVENT_CATALOG.get(slug, {})
    name_zh = cat.get("nameZh", col.get("nameEn", slug))
    prev_season = target_season - 2
    edition_year = event_year_from_label(col.get("dateLabel", ""), prev_season)
    return {
        "eventId": col.get("eventId"),
        "code": col.get("code"),
        "season": prev_season,
        "seasonLabel": season_label(prev_season),
        "nameEn": col.get("nameEn", ""),
        "nameZh": name_zh,
        "dateLabelEn": col.get("dateLabel", ""),
        "editionYear": edition_year,
        "labelZh": f"{edition_year} {name_zh}",
    }


def column_event_ids(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """eventId -> header (+ column index) for a rank-list document."""
    first_cells = doc["rows"][0]["cells"] if doc["rows"] else []
    out: dict[int, dict[str, Any]] = {}
    for idx, header in enumerate(doc["events"]):
        if idx >= len(first_cells):
            continue
        cell = first_cells[idx]
        if cell.get("eventId") is None:
            continue
        slug = event_slug(header["nameEn"]) if header["nameEn"] else None
        out[int(cell["eventId"])] = {
            "colIndex": idx, "code": header["code"], "nameEn": header["nameEn"],
            "dateLabel": header.get("dateLabel", ""), "slug": slug,
        }
    return out


def cell_to_defending(cell: dict[str, Any] | None) -> dict[str, Any]:
    if cell is None or cell["kind"] in ("blank", "collapsed"):
        return {"points": 0, "kind": "blank"}
    return {"points": int(cell["value"] or 0), "kind": cell["kind"]}


# ---------------------------------------------------------------------------
# rankings.json
# ---------------------------------------------------------------------------

def build_rankings(
    bundle: SourceBundle,
    recon: dict[str, Any],
    ctx: dict[str, Any],
) -> dict[str, Any]:
    season = bundle.season
    today = ctx["today"]
    names: NameCtx = ctx["names"]
    prizes = ctx["prizes"]["events"]
    prev_cols = recon["prevColumns"]
    cur_cols = recon["currentColumns"]

    # remaining ranking events come from the calendar (after the in-progress event)
    cur_cal = ctx["current_cal"]
    remaining_cal = [
        e for e in bundle.calendar_current["events"]
        if e["type"] == "Ranking" and e["start"] > today and (cur_cal is None or e["id"] != cur_cal["id"])
    ]
    remaining_cal.sort(key=lambda e: (e["start"], e.get("seq", 0)))
    remaining_slugs = [event_slug(e["name"]) or e["name"] for e in remaining_cal]

    # ---- events[] (remaining, with deductions) -----------------------------
    events_out = []
    for ev in remaining_cal:
        slug = event_slug(ev["name"]) or ev["name"]
        cat = EVENT_CATALOG.get(slug, {"nameZh": ev["name"], "shortZh": ev["name"]})
        pcol = prev_cols.get(slug)
        ccol = cur_cols.get(slug)
        locked_vals = [recon["players"][pid]["locked"].get(slug, 0) for pid in recon["players"]]
        prize_info = prizes.get(slug, {})
        champion_pts = next((s["points"] for s in prize_info.get("stages", []) if s["key"] == "champion"), None)
        events_out.append({
            "id": ev["id"],
            "slug": slug,
            "code": ccol["code"] if ccol else (pcol["code"] if pcol else None),
            "nameEn": ev["name"],
            "nameZh": cat["nameZh"],
            "shortZh": cat["shortZh"],
            "start": ev["start"],
            "end": ev["end"],
            "datesLabel": format_date_range_zh(ev["start"], ev["end"]),
            "venue": ev["venue"],
            "city": ev["city"],
            "country": ev["country"],
            "countryZh": country_zh(ev["country"]),
            "prizeWinner": ev["prizeFirst"] or champion_pts,
            "status": "upcoming",
            "deducts": edition_info(pcol, season, slug) if pcol else None,
            "lockedPlayers": sum(1 for v in locked_vals if v > 0),
            "lockedTotal": sum(locked_vals),
            "prizeSourceSeason": prize_info.get("sourceSeason"),
            "prizeTable": prize_info.get("stages", []),
        })

    # ---- next season preview (early events + season-1 points) --------------
    prev1_cols = reconcile.map_prev_columns(bundle.prev1_one_year)
    next_events_out = []
    for ev in bundle.calendar_next["events"]:
        if ev["type"] != "Ranking":
            continue
        slug = event_slug(ev["name"]) or ev["name"]
        pcol = prev1_cols.get(slug)
        prize_info = prizes.get(slug, {})
        champion_pts = next((s["points"] for s in prize_info.get("stages", []) if s["key"] == "champion"), None)
        next_events_out.append({
            "id": ev["id"], "slug": slug, "nameEn": ev["name"], "nameZh": event_zh(ev["name"]),
            "shortZh": event_short_zh(ev["name"]),
            "start": ev["start"], "end": ev["end"], "datesLabel": format_date_range_zh(ev["start"], ev["end"]),
            "venue": ev["venue"], "city": ev["city"], "country": ev["country"], "countryZh": country_zh(ev["country"]),
            "prizeWinner": ev["prizeFirst"] or champion_pts,
            "deducts": edition_info(pcol, season + 1, slug) if pcol else None,
            "deductsAvailable": bool(pcol),
        })
    next_season = {
        "season": {"code": season + 1, "label": season_label(season + 1)},
        "note": "下一赛季初已公布赛事：待扣分按上一赛季（2025/26）同站积分估算（未考虑未来职业资格变动），仅供参考。",
        "events": next_events_out,
    }

    prev1_by_pid = {r["pid"]: r for r in bundle.prev1_one_year["rows"]}
    next_col_ids = [prev1_cols.get(e["slug"], {}).get("eventId") for e in next_events_out]

    # ---- players ------------------------------------------------------------
    rows35 = {r["pid"]: r for r in bundle.provisional["rows"]}
    rows42 = {r["pid"]: r for r in bundle.end_of_season["rows"]}
    rows31 = {r["pid"]: r for r in bundle.official["rows"]}
    one_year_by_pid = {r["pid"]: r for r in bundle.one_year["rows"]}

    players_raw: list[dict[str, Any]] = []
    base_values: dict[int, int] = {}
    for r35 in bundle.provisional["rows"]:
        pid = r35["pid"]
        rp = recon["players"][pid]
        r42 = rows42.get(pid)
        nm = names.name(pid, r35["name"])
        country = normalize_country(r35["country"])
        live = r35["total"]
        defending_total = rp["defendingTotal"]
        locked_total = rp["lockedGuaranteed"]
        base_total = live - defending_total
        base_values[pid] = base_total

        defending = []
        for slug in remaining_slugs:
            item = rp["rawDefending"].get(slug, {"points": 0, "kind": "blank"})
            entry: dict[str, Any] = {"points": int(item["points"]), "kind": item["kind"]}
            if item.get("oldPoints"):
                entry["oldPoints"] = int(item["oldPoints"])
            if item.get("note"):
                entry["note"] = item["note"]
            defending.append(entry)

        locked = []
        for slug in remaining_slugs:
            locked.append({"points": int(rp["locked"].get(slug, 0)), "status": rp["lockedStatus"].get(slug, "none")})

        next_def = []
        rprev1 = prev1_by_pid.get(pid)
        for eid in next_col_ids:
            cell = reconcile.cell_for_event(rprev1, eid) if (rprev1 and eid) else None
            next_def.append(cell_to_defending(cell))

        el = r35["cells"][0] if r35["cells"] else None
        ce = rp["currentEvent"]
        ro = one_year_by_pid.get(pid)
        r31 = rows31.get(pid)
        players_raw.append({
            "id": pid,
            "nameEn": nm["nameEn"],
            "nameZh": nm["nameZh"],
            "hasZh": nm["hasZh"],
            "pinyin": nm["pinyin"],
            "pinyinFull": nm["pinyinFull"],
            "initials": nm["initials"],
            "country": country,
            "countryZh": country_zh(country),
            "flag": flag_code(r35["countryClass"], country),
            "provisionalRank": r35["provisionalRank"],
            "rankChange": r35["rankChange"],
            "officialRank": r35["officialRank"],
            "officialTotal": r31["total"] if r31 else None,
            "seeding": r35["seeding"],
            "liveTotal": live,
            "liveChange": r35["pointsChange"],
            "currentEvent": {
                "points": ce["points"],
                "kind": ce["kind"],
                "stillIn": ce["stillIn"],
                "deductedPrev": ce["deductedPrev"],
                "netChange": ce["netChange"],
            },
            "defending": defending,
            "defendingTotal": defending_total,
            "locked": locked,
            "lockedGuaranteed": locked_total,
            "nextDefending": next_def,
            "floorRank": r42["rank"] if r42 else None,
            "floorTotal": r42["total"] if r42 else None,
            "baseTotal": base_total,
            "baseRank": None,
            "floorRankDelta": (r35["provisionalRank"] - r42["rank"]) if r42 else None,
            "oneYearRank": ro["rank"] if ro else None,
            "oneYearTotal": ro["total"] if ro else None,
            "pointsReset": rp["pointsReset"],
            "isNewcomer": bool(r35["flags"]["newcomer"]),
            "isCareerHigh": bool(r35["star"]),
            "tourCardSafe": bool(r42["flags"]["goodtimes"]) if r42 else False,
            "onCutoff": bool(r42["flags"]["cutoff"]) if r42 else False,
            "highestCareer": r35.get("highestCareer"),
        })

    # base rank = rank by liveTotal - defendingTotal (tie-break: provisional rank)
    base_ranks = reconcile.compute_ranks(base_values, {p["id"]: p["provisionalRank"] for p in players_raw})
    for p in players_raw:
        p["baseRank"] = base_ranks[p["id"]]

    # ---- current (in-progress) event ---------------------------------------
    current_event = build_current_event(bundle, recon, ctx, events_out, prev_cols)

    # ---- snapshot info -----------------------------------------------------
    gen = bundle.provisional.get("generatedAt")
    official = bundle.official
    updated_after = None
    if official.get("updatedAfterEventId"):
        ev_name = official.get("updatedAfterText") or ""
        ev_name = re.sub(r"^the\s+", "", ev_name, flags=re.I)
        updated_after = {
            "eventId": official["updatedAfterEventId"],
            "nameEn": ev_name,
            "nameZh": event_zh(ev_name) if ev_name else "",
            "generatedAtUtc": official.get("generatedAt"),
        }

    china_count = sum(1 for p in players_raw if p["country"] == "China")

    return {
        "schemaVersion": 1,
        "season": {"code": season, "label": season_label(season), "labelZh": f"{season_label(season)} 赛季"},
        "snapshot": {
            "generatedAtUtc": gen,
            "generatedAtBeijing": beijing_from_utc(gen) if gen else None,
            "officialListUpdatedAfter": updated_after,
        },
        "attribution": "Data source: snooker.org",
        "currentEvent": current_event,
        "events": events_out,
        "nextSeason": next_season,
        "players": players_raw,
        "summary": {
            "playerCount": len(players_raw),
            "remainingEventCount": len(events_out),
            "chinaCount": china_count,
            "unfinishedPlayerIds": [p["id"] for p in players_raw if p["currentEvent"]["stillIn"]],
            "stillInRound": current_event.get("round") if current_event else None,
        },
    }


def _pending_prizes(rounds: list[dict[str, Any]], round_name: str) -> tuple[int, int]:
    """(winnerPrize, loserPrize) for a pending match in the given round."""
    idx = next((i for i, r in enumerate(rounds) if r["name"] == round_name), None)
    if idx is None:
        return 0, 0
    r = rounds[idx]
    if idx == 0:  # Final
        return int(r.get("winnerPrize") or 0), int(r.get("runnerUpPrize") or 0)
    loser = int(r["loserPrizes"][0]) if r.get("loserPrizes") else 0
    nxt = rounds[idx - 1]
    if idx - 1 == 0:
        winner = int(nxt.get("runnerUpPrize") or 0)
    elif nxt.get("loserPrizes"):
        winner = int(nxt["loserPrizes"][0])
    else:
        winner = 0
    return winner, loser


def build_current_event(
    bundle: SourceBundle,
    recon: dict[str, Any],
    ctx: dict[str, Any],
    events_out: list[dict[str, Any]],
    prev_cols: dict[str, dict[str, Any]],
) -> dict[str, Any] | None:
    cal = ctx["current_cal"]
    if not cal:
        return None
    season = bundle.season
    slug = event_slug(cal["name"]) or "unknown"
    names: NameCtx = ctx["names"]
    prizes = ctx["prizes"]["events"].get(slug, {})
    pcol = prev_cols.get(slug)
    t35_event = bundle.provisional["events"][0] if bundle.provisional["events"] else {}
    code = t35_event.get("code") or (pcol or {}).get("code")

    ev_page = bundle.current_event if bundle.current_event_id == cal["id"] else None
    pending: list[dict[str, Any]] = []
    round_name = None
    round_best_of = None
    if ev_page:
        rounds = ev_page.get("main", [])
        # main table rounds are ordered Final -> earlier; pick the deepest pending round(s)
        for rnd in rounds:
            pend = [m for m in rnd["matches"] if m["status"] in ("pending", "live")]
            if pend:
                round_name = rnd["name"]
                round_best_of = rnd.get("bestOf")
                win_prize, lose_prize = _pending_prizes(rounds, rnd["name"])
                for m in pend:
                    p1, p2 = m["player1"], m["player2"]
                    cp1 = recon["players"].get(p1["pid"], {}).get("currentEvent", {}).get("pointsValue", 0)
                    cp2 = recon["players"].get(p2["pid"], {}).get("currentEvent", {}).get("pointsValue", 0)
                    n1 = names.name(p1["pid"], p1["name"])
                    n2 = names.name(p2["pid"], p2["name"])
                    pending.append({
                        "round": rnd["name"],
                        "roundZh": round_zh(rnd["name"]),
                        "bestOf": rnd.get("bestOf"),
                        "player1": {"id": p1["pid"], "nameEn": n1["nameEn"], "nameZh": n1["nameZh"], "seed": p1["seed"]},
                        "player2": {"id": p2["pid"], "nameEn": n2["nameEn"], "nameZh": n2["nameZh"], "seed": p2["seed"]},
                        "inProgress": m.get("status") == "live",
                        "score1": m.get("score1") if m.get("status") == "live" else None,
                        "score2": m.get("score2") if m.get("status") == "live" else None,
                        "scheduledUtc": m.get("scheduledUtc"),
                        "scheduledBeijing": beijing_hm(m.get("scheduledUtc") or ""),
                        "winnerPrize": win_prize,
                        "loserPrize": lose_prize,
                        "currentPoints": {"player1": cp1, "player2": cp2},
                        "winDelta": {"player1": win_prize - cp1, "player2": win_prize - cp2},
                    })

    still_in = [pid for pid, rp in recon["players"].items() if rp["currentEvent"]["stillIn"]]
    # keep provisional order
    order = {r["pid"]: r["provisionalRank"] for r in bundle.provisional["rows"]}
    still_in.sort(key=lambda pid: order.get(pid, 9999))

    return {
        "id": cal["id"],
        "slug": slug,
        "code": code,
        "nameEn": cal["name"],
        "nameZh": event_zh(cal["name"]),
        "shortZh": event_short_zh(cal["name"]),
        "start": cal["start"],
        "end": cal["end"],
        "datesLabel": format_date_range_zh(cal["start"], cal["end"]),
        "venue": cal["venue"],
        "city": cal["city"],
        "country": cal["country"],
        "countryZh": country_zh(cal["country"]),
        "prizeWinner": cal["prizeFirst"] or None,
        "statusNote": "实时临时排名已按本站结算口径计算：扣除两年前同站积分，并计入本站已得/保底奖金。",
        "deductedFrom": edition_info(pcol, season, slug) if pcol else None,
        "stillInPlayerIds": still_in,
        "round": round_name,
        "roundZh": round_zh(round_name) if round_name else None,
        "bestOf": round_best_of,
        "pendingMatches": pending,
        "prizeSourceSeason": prizes.get("sourceSeason"),
        "prizeTable": prizes.get("stages", []),
    }


# ---------------------------------------------------------------------------
# one_year.json
# ---------------------------------------------------------------------------

def build_one_year(bundle: SourceBundle, ctx: dict[str, Any]) -> dict[str, Any]:
    doc = bundle.one_year
    names: NameCtx = ctx["names"]
    rows = doc["rows"]
    events_out = []
    first_cells = rows[0]["cells"] if rows else []
    for idx, header in enumerate(doc["events"]):
        cell = first_cells[idx] if idx < len(first_cells) else {}
        slug = event_slug(header["nameEn"]) if header["nameEn"] else None
        events_out.append({
            "eventId": cell.get("eventId") if cell else None,
            "code": header["code"],
            "slug": slug,
            "nameEn": header["nameEn"],
            "nameZh": event_zh(header["nameEn"]) if header["nameEn"] else "",
            "shortZh": event_short_zh(header["nameEn"]) if header["nameEn"] else "",
            "dateLabelEn": header.get("dateLabel", ""),
        })

    players_out = []
    for r in rows:
        nm = names.name(r["pid"], r["name"])
        country = normalize_country(r["country"])
        points: list[int | None] = []
        champion_cols: list[int] = []
        still_cols: list[int] = []
        for i, c in enumerate(r["cells"]):
            if c["kind"] in ("collapsed", "blank"):
                points.append(None)
            else:
                points.append(int(c["value"] or 0))
            if c["champion"]:
                champion_cols.append(i)
            if c["stillIn"]:
                still_cols.append(i)
        players_out.append({
            "id": r["pid"],
            "nameEn": nm["nameEn"],
            "nameZh": nm["nameZh"],
            "hasZh": nm["hasZh"],
            "pinyin": nm["pinyin"],
            "initials": nm["initials"],
            "country": country,
            "countryZh": country_zh(country),
            "flag": flag_code(r["countryClass"], country),
            "rank": r["rank"],
            "change": r["change"],
            "total": r["total"],
            "insideCutoff": r["flags"]["insideCutoff"],
            "newcomer": r["flags"]["newcomer"],
            "stillIn": bool(still_cols),
            "stillInCols": still_cols,
            "championCols": champion_cols,
            "points": points,
        })

    # cutoff definitions: WGP / PC / TC qualification lines on the one-year list
    rem_by_slug = {event_slug(e["name"]) or e["name"]: e for e in ctx["remaining_cal"]}
    cutoff_defs = [
        ("tc", "巡回锦标赛", "Tour Championship", 12, "tour-championship",
         "单赛季前 12（最终以巡回锦标赛前的单赛季榜为准）"),
        ("pc", "球员锦标赛", "Players Championship", 16, "players-championship",
         "单赛季前 16（最终以球员锦标赛前的单赛季榜为准）"),
        ("wgp", "世界大奖赛", "World Grand Prix", 32, "world-grand-prix",
         "单赛季前 32 晋级世界大奖赛"),
    ]
    cutoffs = []
    cut_lines: dict[str, Any] = {}
    for key, zh, en, rank, slug, note in cutoff_defs:
        ev = rem_by_slug.get(slug)
        cutoffs.append({
            "key": key, "rank": rank, "nameZh": zh, "nameEn": en, "noteZh": note,
            "eventId": ev["id"] if ev else None,
            "start": ev["start"] if ev else None, "end": ev["end"] if ev else None,
            "datesLabel": format_date_range_zh(ev["start"], ev["end"]) if ev else None,
            "city": ev["city"] if ev else None, "countryZh": country_zh(ev["country"]) if ev else None,
        })
        ins = None
        outs = None
        for p in players_out:
            if p["rank"] <= rank:
                ins = p
            elif outs is None:
                outs = p

        def brief(p):
            if not p:
                return None
            return {"id": p["id"], "nameEn": p["nameEn"], "nameZh": p["nameZh"], "rank": p["rank"], "total": p["total"]}

        cut_lines[key] = {
            "rank": rank,
            "lineTotal": ins["total"] if ins else None,
            "inside": brief(ins),
            "outside": brief(outs),
            "gap": (ins["total"] - outs["total"]) if (ins and outs) else None,
        }

    return {
        "schemaVersion": 1,
        "season": {"code": bundle.season, "label": season_label(bundle.season)},
        "titleEn": strip_title_suffix(doc.get("title", "")),
        "generatedAtUtc": doc.get("generatedAt"),
        "info": doc.get("info", ""),
        "events": events_out,
        "cutoffs": cutoffs,
        "cutLines": cut_lines,
        "players": players_out,
    }


# ---------------------------------------------------------------------------
# schedule.json
# ---------------------------------------------------------------------------

def build_schedule(bundle: SourceBundle, recon: dict[str, Any], ctx: dict[str, Any]) -> dict[str, Any]:
    season = bundle.season
    today = ctx["today"]
    cal_events = bundle.calendar_current["events"]
    prev_cols = recon["prevColumns"]

    def base_item(ev: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": ev["id"],
            "nameEn": ev["name"],
            "nameZh": event_zh(ev["name"]),
            "start": ev["start"],
            "end": ev["end"],
            "datesLabel": format_date_range_zh(ev["start"], ev["end"]),
            "venue": ev["venue"],
            "city": ev["city"],
            "country": ev["country"],
            "countryZh": country_zh(ev["country"]),
            "prizeWinner": ev["prizeFirst"] or None,
            "seq": ev.get("seq", 0),
        }

    inv_note = "邀请赛不计入世界排名，也不产生待扣积分，仅作日历提醒。"
    quals = [e for e in cal_events if e["type"] == "Qualifying"]

    def attach_quals(name: str) -> list[dict[str, Any]]:
        out = []
        for q in quals:
            base = re.sub(r"\s+Qualifiers?$", "", q["name"], flags=re.I)
            if norm_name(base) == norm_name(name) and q["end"] >= today:
                item = base_item(q)
                item["nameZh"] = event_zh(q["name"])
                out.append(item)
        return out

    current_items = []
    remaining_items = []
    for ev in cal_events:
        if ev["type"] == "Qualifying":
            continue
        is_current = ev["status"] == "current" or (ev["start"] <= today <= ev["end"])
        slug = event_slug(ev["name"])
        item = base_item(ev)
        item["slug"] = slug
        if is_current:
            item["type"] = "ranking" if ev["type"] == "Ranking" else "invitational"
            item["typeLabelZh"] = "排名赛" if ev["type"] == "Ranking" else "邀请赛"
            item["countsForRanking"] = ev["type"] == "Ranking"
            item["status"] = "in_progress"
            item["tagZh"] = "进行中 · 排名赛" if ev["type"] == "Ranking" else "进行中 · 邀请赛 · 不计/不扣积分"
            item["noteZh"] = (
                "进行中的排名赛：临时排名已按本站结算口径计入。" if ev["type"] == "Ranking" else inv_note
            )
            if ev["type"] == "Ranking":
                pcol = prev_cols.get(slug) if slug else None
                item["deducts"] = edition_info(pcol, season, slug) if (pcol and slug) else None
                item["defendingPlayersCount"] = sum(
                    1 for rp in recon["players"].values()
                    if slug and rp["rawDefending"].get(slug, {}).get("points", 0) > 0
                )
                item["qualifiers"] = attach_quals(ev["name"])
            current_items.append(item)
            continue
        if ev["start"] <= today:
            continue  # finished events are not part of the schedule payload
        item["status"] = "upcoming"
        if ev["type"] == "Ranking":
            item["type"] = "ranking"
            item["typeLabelZh"] = "排名赛"
            item["countsForRanking"] = True
            item["tagZh"] = "排名赛 · 计入并扣减积分"
            item["noteZh"] = "排名赛：计入世界排名；本站结束时会扣除两年前同站积分。"
            pcol = prev_cols.get(slug) if slug else None
            item["deducts"] = edition_info(pcol, season, slug) if (pcol and slug) else None
            item["defendingPlayersCount"] = sum(
                1 for rp in recon["players"].values()
                if slug and rp["rawDefending"].get(slug, {}).get("points", 0) > 0
            )
            item["qualifiers"] = attach_quals(ev["name"])
        else:
            item["type"] = "invitational"
            item["typeLabelZh"] = "邀请赛"
            item["countsForRanking"] = False
            item["tagZh"] = "邀请赛 · 不计/不扣积分"
            item["noteZh"] = inv_note
            item["deducts"] = None
        remaining_items.append(item)

    remaining_items.sort(key=lambda x: (x["start"], x.get("seq", 0)))
    current_items.sort(key=lambda x: (x["start"], x.get("seq", 0)))

    prev1_cols = reconcile.map_prev_columns(bundle.prev1_one_year)
    next_items = []
    for ev in bundle.calendar_next["events"]:
        slug = event_slug(ev["name"])
        item = base_item(ev)
        item["slug"] = slug
        item["type"] = "ranking" if ev["type"] == "Ranking" else "invitational"
        item["typeLabelZh"] = "排名赛" if ev["type"] == "Ranking" else "邀请赛"
        item["countsForRanking"] = ev["type"] == "Ranking"
        item["status"] = "upcoming"
        item["tagZh"] = "排名赛 · 计入并扣减积分" if ev["type"] == "Ranking" else "邀请赛 · 不计/不扣积分"
        item["noteZh"] = (
            "排名赛：计入世界排名；届时扣除两年前同站积分（当前列表为预估）。" if ev["type"] == "Ranking" else inv_note
        )
        if ev["type"] == "Ranking":
            pcol = prev1_cols.get(slug) if slug else None
            item["deducts"] = edition_info(pcol, season + 1, slug) if (pcol and slug) else None
        item.pop("seq", None)
        next_items.append(item)

    return {
        "schemaVersion": 1,
        "today": today,
        "season": {"code": season, "label": season_label(season)},
        "attribution": "Data source: snooker.org",
        "current": [{k: v for k, v in it.items() if k != "seq"} for it in current_items],
        "remaining": [{k: v for k, v in it.items() if k != "seq"} for it in remaining_items],
        "nextSeason": {
            "season": {"code": season + 1, "label": season_label(season + 1)},
            "note": "下一赛季赛程会随官方公布逐步更新；现已公布的赛事先行展示。",
            "events": next_items,
        },
    }


# ---------------------------------------------------------------------------
# meta.json / history.json
# ---------------------------------------------------------------------------

def build_meta(
    bundle: SourceBundle,
    recon: dict[str, Any],
    ctx: dict[str, Any],
    rankings: dict[str, Any],
    one_year: dict[str, Any],
    schedule: dict[str, Any],
    fetch_meta: dict[str, Any],
) -> dict[str, Any]:
    now: datetime = ctx["built_at"]
    gen = bundle.provisional.get("generatedAt")
    names: NameCtx = ctx["names"]

    mismatches = []
    for m in recon["mismatches"]:
        nm = names.name(m["playerId"], m["name"])
        mismatches.append({**m, "nameZh": nm["nameZh"]})

    name_issues = list(names.missing_zh)

    return {
        "schemaVersion": 1,
        "season": {"code": bundle.season, "label": season_label(bundle.season)},
        "updatedAtUtc": iso_z(now),
        "updatedAtBeijing": beijing_iso(now),
        "snapshot": {
            "generatedAtUtc": gen,
            "generatedAtBeijing": beijing_from_utc(gen) if gen else None,
            "officialListUpdatedAfter": rankings["snapshot"].get("officialListUpdatedAfter"),
            "prevSnapshotAtUtc": ctx.get("prev_snapshot_at"),
        },
        "dataSource": {
            "mode": bundle.mode,
            "buildMode": ctx["build_mode"],
            "name": "snooker.org 公开页面（template=35/42/43/31/2 + 进行中赛事页）" if bundle.mode == "html" else "api.snooker.org",
            "attribution": "Data source: snooker.org",
            "nonCommercial": True,
            "lowFrequency": {"minIntervalSeconds": config.MIN_REQUEST_INTERVAL},
            "docs": fetch_meta.get("docs", []),
            "notes": fetch_meta.get("notes", []) + bundle.notes,
            "requestedByConfigured": bool(config.API_REQUESTED_BY),
        },
        "apiAdapter": ctx.get("api_probe"),
        "reconciliation": {
            "ok": recon["ok"],
            "tolerance": 0,
            "rule": recon["rule"],
            "groups": recon["groups"],
            "mismatchCount": len(recon["mismatches"]),
            "mismatches": mismatches,
            "pointsResetPlayers": recon["pointsResetPlayers"],
            "overridesApplied": recon["overridesApplied"],
            "checks": recon["checks"],
        },
        "stats": {
            "players": len(rankings["players"]),
            "remainingEvents": len(rankings["events"]),
            "oneYearPlayers": len(one_year["players"]),
            "scheduleRemaining": len(schedule["remaining"]),
            "invitationalsRemaining": sum(1 for e in schedule["remaining"] if e["type"] == "invitational"),
            "rankingEventsRemaining": sum(1 for e in schedule["remaining"] if e["type"] == "ranking"),
            "chinaPlayers": rankings["summary"]["chinaCount"],
        },
        "names": {
            "zhMapped": sum(1 for p in rankings["players"] if p["hasZh"]),
            "fallbackEnglish": name_issues,
        },
        "prevColumns": {k: {kk: vv for kk, vv in v.items()} for k, v in recon["prevColumns"].items()},
        "currentColumns": {k: {kk: vv for kk, vv in v.items() if kk != "colIndex"} for k, v in recon["currentColumns"].items()},
    }


def load_history(path: Path) -> dict[str, Any]:
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data.get("snapshots"), list):
                return data
        except (json.JSONDecodeError, OSError):
            pass
    return {"schemaVersion": 1, "snapshots": []}


def update_history(path: Path, history: dict[str, Any], rankings: dict[str, Any], append_mode: bool, max_snapshots: int = 60) -> dict[str, Any] | None:
    """Return the previous snapshot (if any) and update history in memory."""
    gen = rankings["snapshot"]["generatedAtUtc"]
    snaps = history["snapshots"]
    prev = None
    for s in reversed(snaps):
        if s.get("generatedAtUtc") != gen:
            prev = s
            break
    new_snap = {
        "generatedAtUtc": gen,
        "season": rankings["season"]["code"],
        "players": [[p["id"], p["provisionalRank"], p["liveTotal"]] for p in rankings["players"]],
    }
    same_as_last = bool(snaps) and snaps[-1].get("players") == new_snap["players"] and snaps[-1].get("season") == new_snap["season"]
    if same_as_last:
        # identical ranking numbers (only the page generation time moved): refresh the tail in place
        snaps[-1] = new_snap
        prev = snaps[-2] if len(snaps) >= 2 else None
    elif snaps and snaps[-1].get("generatedAtUtc") == gen:
        snaps[-1] = new_snap
        prev = snaps[-2] if len(snaps) >= 2 else None
    elif append_mode or not snaps:
        snaps.append(new_snap)
    else:
        # offline rebuild of the latest snapshot: refresh the tail instead of appending
        snaps[-1] = new_snap
    del snaps[:-max_snapshots]
    return prev


# ---------------------------------------------------------------------------
# Orchestration
# ---------------------------------------------------------------------------

def run(args: argparse.Namespace) -> int:
    project_root = config.PROJECT_ROOT
    out_dir = Path(args.out).resolve() if args.out else config.DATA_DIR
    staging_dir = out_dir.parent / (out_dir.name + ".staging")
    failed_dir = Path(args.failed_dir).resolve() if args.failed_dir else (project_root / "tmp" / "failed-build")

    offline = bool(args.offline)
    fixtures_dir = Path(args.fixtures).resolve() if args.fixtures else config.DEFAULT_FIXTURES_DIR
    cache_dir = Path(args.cache).resolve() if args.cache else config.DEFAULT_CACHE_DIR

    fetcher = Fetcher(
        cache_dir=cache_dir,
        offline_dir=fixtures_dir if offline else None,
        min_interval=float(args.interval),
    )

    built_at = utc_now()
    today = args.today or built_at.strftime("%Y-%m-%d")

    # ---- choose data source --------------------------------------------------
    source_mode = args.source
    notes: list[str] = []
    api_probe = None
    api = ApiSource(season_hint=2026)
    if source_mode in ("auto", "api"):
        probe = api.probe()
        api_probe = probe
        if source_mode == "api":
            try:
                api.collect(fetcher)  # will normally raise (not configured / 401 / mapping pending)
            except (ApiNotConfigured, ApiUnavailable, ApiAdapterIncomplete) as exc:
                notes.append(f"api source unavailable, falling back to html: {exc}")
        source_mode = "html"
    source = HtmlSource(today=today)

    try:
        bundle = source.collect(fetcher)
    except FetchError as exc:
        print(f"[FATAL] fetch failed: {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # malformed page etc.
        print(f"[FATAL] could not parse source pages: {exc}", file=sys.stderr)
        return 2

    if not api_probe:
        api_probe = {
            "configured": bool(config.API_REQUESTED_BY),
            "headerEnv": config.API_REQUESTED_BY_ENV,
            "reachable": None,
            "status": "not_configured" if not config.API_REQUESTED_BY else "skipped",
            "lastError": None,
            "endpoints": ["?t=5&s=<season>&tr=main", "?t=6&e=<event_id>", "?rt=MoneyRankings&s=<season>"],
        }

    # ---- integrity gates ------------------------------------------------------
    season = bundle.season
    min_players = int(args.min_players)
    min_one_year = int(args.min_one_year)
    if len(bundle.provisional["rows"]) < min_players:
        print(f"[FATAL] provisional table only has {len(bundle.provisional['rows'])} rows (< {min_players})", file=sys.stderr)
        return 2
    if len(bundle.end_of_season["rows"]) < min_players:
        print(f"[FATAL] end-of-season table only has {len(bundle.end_of_season['rows'])} rows (< {min_players})", file=sys.stderr)
        return 2
    if len(bundle.one_year["rows"]) < min_one_year:
        print(f"[FATAL] one-year table only has {len(bundle.one_year['rows'])} rows (< {min_one_year})", file=sys.stderr)
        return 2
    if all((r["total"] or 0) == 0 for r in bundle.provisional["rows"]):
        print("[FATAL] provisional totals are all zero — refusing to overwrite data", file=sys.stderr)
        return 2

    today_cal = today
    current_cal = pick_in_progress_event(bundle.calendar_current, today_cal)
    current_slug = event_slug(current_cal["name"]) if current_cal else None
    remaining_cal = [
        e for e in bundle.calendar_current["events"]
        if e["type"] == "Ranking" and e["start"] > today_cal and (current_cal is None or e["id"] != current_cal["id"])
    ]
    remaining_cal.sort(key=lambda e: (e["start"], e.get("seq", 0)))
    remaining_slugs = [event_slug(e["name"]) or e["name"] for e in remaining_cal]

    try:
        overrides = load_overrides(Path(args.overrides).resolve() if args.overrides else None)
    except ValueError as exc:
        print(f"[FATAL] {exc}", file=sys.stderr)
        return 2
    recon = reconcile.reconcile_players(
        bundle.provisional, bundle.end_of_season, bundle.prev2_end_of_season, bundle.official,
        remaining_slugs=remaining_slugs, current_slug=current_slug, overrides=overrides, season=season,
    )

    hard_names = {
        "player_sets_match", "official_player_sets_match", "remaining_events_mapped_to_prev_season",
        "t35_sorted_by_total", "t42_sorted_by_total", "official_total_identity", "official_rank_identity",
    }
    hard_failed = [c for c in recon["checks"] if c["name"] in hard_names and not c["ok"]]
    if hard_failed:
        for c in hard_failed:
            print(f"[FATAL] integrity check failed: {c['name']}: {c['detail']}", file=sys.stderr)
        return 2

    # ---- build documents ------------------------------------------------------
    names = NameCtx(load_players_zh(Path(args.players_zh).resolve() if args.players_zh else None))
    prizes = load_event_prizes()
    ctx: dict[str, Any] = {
        "today": today_cal,
        "names": names,
        "prizes": prizes,
        "current_cal": current_cal,
        "remaining_cal": remaining_cal,
        "built_at": built_at,
        "build_mode": "offline-fixtures" if offline else "live",
    }
    try:
        rankings = build_rankings(bundle, recon, ctx)
    except ValueError as exc:
        print(f"[FATAL] rankings build failed: {exc}", file=sys.stderr)
        return 2
    one_year = build_one_year(bundle, ctx)
    schedule = build_schedule(bundle, recon, ctx)

    # ---- history -------------------------------------------------------------
    history_path = out_dir / "history.json"
    history = load_history(history_path)
    prev_snap = update_history(history_path, history, rankings, append_mode=not offline or args.append_history)
    if prev_snap:
        ctx["prev_snapshot_at"] = {
            "generatedAtUtc": prev_snap.get("generatedAtUtc"),
            "generatedAtBeijing": beijing_from_utc(prev_snap["generatedAtUtc"]) if prev_snap.get("generatedAtUtc") else None,
        }
    else:
        ctx["prev_snapshot_at"] = None
    rankings["snapshot"]["prevSnapshot"] = ctx["prev_snapshot_at"]

    fetch_meta = {"docs": bundle.docs, "notes": notes}
    ctx["api_probe"] = api_probe
    meta = build_meta(bundle, recon, ctx, rankings, one_year, schedule, fetch_meta)

    # ---- reconciliation logging ---------------------------------------------
    for m in meta["reconciliation"]["mismatches"]:
        sites = ", ".join(f"{s['eventSlug']}=£{s['points']:,}" for s in m["defendingSites"]) or "-"
        print(
            f"[RECONCILE-MISMATCH] #{m['provisionalRank']} {m['name']}: live=£{m['liveTotal']:,} - defending=£{m['defendingTotal']:,} "
            f"+ locked=£{m['lockedGuaranteed']:,} = £{m['expectedFloor']:,} vs template=42 floor=£{m['floorTotal']:,} "
            f"diff=£{m['diff']:,}; sites: {sites}",
            file=sys.stderr,
        )
    print(
        "[RECONCILE] ok=%s top20=%d/%d top64=%d/%d all=%d/%d resets=%d overrides=%d"
        % (
            recon["ok"], recon["groups"]["top20"]["ok"], recon["groups"]["top20"]["checked"],
            recon["groups"]["top64"]["ok"], recon["groups"]["top64"]["checked"],
            recon["groups"]["all"]["ok"], recon["groups"]["all"]["checked"],
            len(recon["pointsResetPlayers"]), len(recon["overridesApplied"]),
        )
    )

    # ---- write staging + schema validation ------------------------------------
    if staging_dir.exists():
        shutil.rmtree(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)
    outputs = {
        "rankings.json": rankings,
        "one_year.json": one_year,
        "schedule.json": schedule,
        "meta.json": meta,
        "history.json": history,
    }
    for fname, doc in outputs.items():
        (staging_dir / fname).write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    schema_errors = validate_outputs(staging_dir)
    if schema_errors:
        for err in schema_errors:
            print(f"[FATAL] schema validation failed: {err}", file=sys.stderr)
        return 2

    hard_ok_for_publish = not hard_failed
    if not recon["ok"] and not args.allow_mismatch:
        # keep the last good snapshot; preserve the staged output for inspection
        if failed_dir.exists():
            shutil.rmtree(failed_dir)
        failed_dir.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(staging_dir, failed_dir)
        print(
            f"[RECONCILE] reconciliation failed — previous snapshot in {out_dir} was NOT modified. "
            f"Staged output kept at {failed_dir} (run with --allow-mismatch to publish with a warning badge).",
            file=sys.stderr,
        )
        return 3

    # atomic-ish publish
    out_dir.mkdir(parents=True, exist_ok=True)
    for fname in outputs:
        tmp_target = out_dir / (fname + ".tmp")
        shutil.copyfile(staging_dir / fname, tmp_target)
        tmp_target.replace(out_dir / fname)
    shutil.rmtree(staging_dir, ignore_errors=True)
    print(f"[OK] wrote {len(outputs)} files to {out_dir} (mode={meta['dataSource']['buildMode']}, source={meta['dataSource']['mode']})")
    if names.missing_zh:
        print(f"[names] {len(names.missing_zh)} players fall back to English: {', '.join(names.missing_zh[:12])}")
    return 0


def validate_outputs(directory: Path) -> list[str]:
    """Validate staged JSON outputs against schemas/*.schema.json (if jsonschema is available)."""
    errors: list[str] = []
    try:
        import jsonschema
    except ImportError:  # pragma: no cover - dev dependency only
        return errors
    pairs = [("rankings.json", "rankings.schema.json"), ("one_year.json", "one_year.schema.json"),
             ("schedule.json", "schedule.schema.json"), ("meta.json", "meta.schema.json")]
    for data_name, schema_name in pairs:
        schema_path = config.SCHEMAS_DIR / schema_name
        if not schema_path.exists():
            continue
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        doc = json.loads((directory / data_name).read_text(encoding="utf-8"))
        validator = jsonschema.Draft202012Validator(schema)
        for err in sorted(validator.iter_errors(doc), key=lambda e: list(e.path))[:5]:
            loc = "/".join(str(x) for x in err.path) or "(root)"
            errors.append(f"{data_name}: {loc}: {err.message}")
    return errors


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Build snooker rankings data JSON from snooker.org")
    p.add_argument("--offline", action="store_true", help="read raw HTML fixtures instead of fetching")
    p.add_argument("--fixtures", default=None, help="fixtures directory (default: tmp/fixtures)")
    p.add_argument("--out", default=None, help="output directory (default: data/)")
    p.add_argument("--cache", default=None, help="live fetch cache directory (default: tmp/cache)")
    p.add_argument("--source", choices=["html", "auto", "api"], default="html", help="data source adapter (default: html)")
    p.add_argument("--today", default=None, help="override today's date (YYYY-MM-DD), useful for tests")
    p.add_argument("--interval", default=str(config.MIN_REQUEST_INTERVAL), help="min seconds between live requests")
    p.add_argument("--allow-mismatch", action="store_true", help="publish even if reconciliation fails (flagged in meta.json)")
    p.add_argument("--append-history", action="store_true", help="also append history snapshots in offline mode")
    p.add_argument("--failed-dir", default=None, help="where to keep staged output when reconciliation fails (default: tmp/failed-build)")
    p.add_argument("--min-players", default=str(config.MIN_PLAYERS), help="integrity guard: minimum rows in ranking tables (default: 64)")
    p.add_argument("--min-one-year", default=str(config.MIN_ONE_YEAR_PLAYERS), help="integrity guard: minimum rows in one-year table (default: 64)")
    p.add_argument("--overrides", default=None, help="path to an overrides JSON (default: pipeline/overrides.json)")
    p.add_argument("--players-zh", default=None, help="path to a players_zh JSON (default: pipeline/players_zh.json)")
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        return run(args)
    except FetchError as exc:
        print(f"[FATAL] {exc}", file=sys.stderr)
        return 2
    except Exception as exc:  # noqa: BLE001 - top-level CLI guard
        import traceback
        traceback.print_exc()
        print(f"[FATAL] unexpected error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
