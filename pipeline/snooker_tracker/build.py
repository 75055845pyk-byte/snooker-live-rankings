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
from .draws import build_draws, fallback_draws
from .invitationals import build_invitationals, fallback_invitationals
from .matches import build_matches, fallback_matches
from .odds import build_odds, empty_odds_doc
from .catalog import (
    EVENT_CATALOG,
    EVENT_DISCONTINUED,
    EVENT_RENAMED,
    country_zh,
    discontinued_reason,
    event_short_zh,
    event_slug,
    event_zh,
    flag_code,
    normalize_country,
    successor_slug,
)
from .fetch import Fetcher, FetchError, beijing_iso, iso_z, utc_now
from .api_client import ApiAuthError, ApiError, ApiResponseError, load_local_env
from .sources import ApiNotConfigured, ApiSource, ApiUnavailable, HtmlSource, SourceBundle
from .sources.base import pick_in_progress_event
from .textutil import (
    add_years_iso,
    beijing_from_utc,
    beijing_hm,
    estimated_expiry,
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

BADGE_DISCONTINUED = "停办 · 纯扣无补"
BADGE_RENAMED_TMPL = "更名续办（{name}）"
BADGE_TENTATIVE = "待确认到期"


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


def _names_compatible(a: str, b: str) -> bool:
    """Tolerant English-name check (diacritics / middle initials like 'T Tirapongpaiboon')."""
    def fold(x: str) -> str:
        import unicodedata
        s = "".join(ch for ch in unicodedata.normalize("NFKD", x or "") if not unicodedata.combining(ch))
        return norm_name(s.replace("\u2019", "'"))
    na, nb = fold(a), fold(b)
    if na == nb:
        return True
    ta, tb = na.split(), nb.split()
    if not ta or not tb or ta[-1] != tb[-1]:
        return False
    return len(ta) == len(tb) and ta[0][0] == tb[0][0]


class NameCtx:
    def __init__(self, zh_map: dict[int, dict[str, str]]):
        self.zh = zh_map
        self.missing_zh: list[str] = []

    def name(self, pid: int, en: str) -> dict[str, Any]:
        entry = self.zh.get(pid)
        if entry and not _names_compatible(entry.get("en", ""), en):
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


def resolve_cutoff_events(bundle: SourceBundle, today: str) -> dict[str, Any]:
    """Resolve the template=35 active column and the ranking events still pending after it.

    snooker.org's provisional list always carries exactly one event column: the cut-off
    currently applied (``SO`` during the Scottish Open, ``GM`` right after the final, ...).
    It is the source of truth for rollovers: the active event is already settled inside
    the live total, so only the ranking events *after* it are future deduction sites.
    """
    cal_events = bundle.calendar_current.get("events", [])
    ranking_cal = sorted(
        [e for e in cal_events if e["type"] == "Ranking"],
        key=lambda e: (e["start"], e.get("seq", 0)),
    )
    t35_events = bundle.provisional.get("events") or []
    header = t35_events[0] if t35_events else None
    active_slug = event_slug(header["nameEn"]) if header and header.get("nameEn") else None
    active_cal = next((e for e in ranking_cal if active_slug and event_slug(e["name"]) == active_slug), None)
    if active_cal is None:
        active_cal = pick_in_progress_event(bundle.calendar_current, today)
        if active_cal is not None:
            active_slug = active_slug or event_slug(active_cal["name"])
    if active_cal is not None:
        idx = next((i for i, e in enumerate(ranking_cal) if e["id"] == active_cal["id"]), None)
        remaining_cal = ranking_cal[idx + 1:] if idx is not None else [e for e in ranking_cal if e["start"] > today]
    else:
        remaining_cal = [e for e in ranking_cal if e["start"] > today]
    return {
        "active_slug": active_slug,
        "active_header": header,
        "active_cal": active_cal,
        "remaining_cal": remaining_cal,
    }


# ---------------------------------------------------------------------------
# Historical-column driven pending sites (current season + next-season preview)
# ---------------------------------------------------------------------------

def _hist_cell(row: dict[str, Any] | None, event_id: int | None) -> dict[str, Any] | None:
    if row is None or event_id is None:
        return None
    cell = reconcile.cell_for_event(row, event_id)
    if cell is None or cell["kind"] in ("blank", "collapsed"):
        return None
    return cell


def _hist_col_has_points(doc: dict[str, Any] | None, event_id: int | None) -> bool:
    if doc is None or event_id is None:
        return False
    for r in doc.get("rows", []):
        cell = reconcile.cell_for_event(r, event_id)
        if cell and cell["kind"] in ("points", "zero", "prize_only") and int(cell["value"] or 0) > 0:
            return True
    return False


def _renamed_successor_calendar(bundle: SourceBundle, slug: str | None) -> dict[str, Any] | None:
    if not slug:
        return None
    for e in bundle.calendar_current.get("events", []):
        if e.get("type") == "Ranking" and event_slug(e.get("name", "")) == slug:
            return e
    return None


def plan_remaining_events(
    bundle: SourceBundle,
    prev_cols: dict[str, dict[str, Any]],
    active_slug: str | None,
    active_cal: dict[str, Any] | None,
    today: str,
) -> dict[str, Any]:
    """Historical-column driven pending deduction sites for the current season.

    Calendar remaining events are matched to the season-2 historical columns by slug.
    Historical columns with non-zero points but no calendar counterpart are kept:
      * renamed / relocated events (catalog ``EVENT_RENAMED``) fold into the successor's
        calendar event when it is still to be played, otherwise show up as
        ``更名续办（<successor>）``;
      * only slugs explicitly registered in ``EVENT_DISCONTINUED`` are labelled
        ``停办 · 纯扣无补`` (missing from the calendar alone is never enough);
      * everything else is ``待确认到期``.
    A historical column whose estimated expiry (original end + 2y) lies before the active
    cut-off counts as expired.
    """
    season = bundle.season
    cal_events = bundle.calendar_current.get("events", [])
    ranking_cal = sorted(
        [e for e in cal_events if e["type"] == "Ranking"],
        key=lambda e: (e["start"], e.get("seq", 0)),
    )
    if active_cal is not None:
        idx = next((i for i, e in enumerate(ranking_cal) if e["id"] == active_cal["id"]), None)
        cal_after = ranking_cal[idx + 1:] if idx is not None else [e for e in ranking_cal if e["start"] > active_cal["start"]]
    else:
        cal_after = [e for e in ranking_cal if e["start"] > today]
    active_cutoff = (active_cal or {}).get("start") or today
    current_cal_slugs = {event_slug(e["name"]) for e in ranking_cal if event_slug(e["name"])}
    cal_after_keys = {event_slug(e["name"]) or f"col-{e['id']}" for e in cal_after}

    # renamed / relocated historical columns fold into their successor's calendar event
    renamed_aliases: dict[str, str] = {}
    for key, col in prev_cols.items():
        if key in cal_after_keys or key == active_slug:
            continue
        succ = successor_slug(col.get("slug"))
        if succ and succ in cal_after_keys and _hist_col_has_points(bundle.prev2_end_of_season, col.get("eventId")):
            renamed_aliases.setdefault(succ, key)
    folded_keys = set(renamed_aliases.values())

    pending: list[dict[str, Any]] = []
    matched_keys: set[str] = set()
    for e in cal_after:
        slug = event_slug(e["name"])
        key = slug or f"col-{e['id']}"
        matched_keys.add(key)
        pcol = prev_cols.get(key)
        renamed_from = None
        if pcol is None and key in renamed_aliases:
            renamed_from = renamed_aliases[key]
            pcol = prev_cols.get(renamed_from)
        pending.append({
            "key": key,
            "matched": True,
            "discontinued": False,
            "estimated": False,
            "renamed": bool(renamed_from),
            "renamedFrom": renamed_from,
            "successor": None,
            "badgeZh": None,
            "noteZh": None,
            "cal": e,
            "col": pcol,
            "expiry": estimated_expiry(pcol["dateLabel"]) if pcol else None,
            "cutoffDate": e["start"],
            "_order": (e["start"], 0, e.get("seq", 0)),
        })
    expired_slugs: list[str] = []
    for key, col in prev_cols.items():
        if key in matched_keys or key == active_slug or key in folded_keys:
            continue
        if not _hist_col_has_points(bundle.prev2_end_of_season, col.get("eventId")):
            continue
        exp = estimated_expiry(col.get("dateLabel", "")) or {}
        expiry = exp.get("expiry")
        if expiry and expiry < active_cutoff:
            expired_slugs.append(key)
            continue
        slug = col.get("slug")
        succ_slug = successor_slug(slug)
        succ = EVENT_CATALOG.get(succ_slug) if succ_slug else None
        disc_reason = discontinued_reason(slug)
        renamed = bool(succ_slug and succ)
        # explicit registration only — never infer "discontinued" from calendar absence alone
        discontinued = bool(disc_reason) and not renamed
        est_start = exp.get("estStart") or ""
        est_end = expiry or ""
        successor = None
        if renamed:
            succ_cal = _renamed_successor_calendar(bundle, succ_slug)
            if succ_cal and succ_cal["start"] >= active_cutoff:
                est_start, est_end = succ_cal["start"], succ_cal["end"]
            successor = {
                "slug": succ_slug, "nameEn": succ["nameEn"], "nameZh": succ["nameZh"], "shortZh": succ["shortZh"],
                "start": est_start, "end": est_end,
                "currentStart": succ_cal["start"] if succ_cal else None,
                "currentEnd": succ_cal["end"] if succ_cal else None,
            }
            badge = BADGE_RENAMED_TMPL.format(name=succ["nameZh"])
        elif discontinued:
            badge = BADGE_DISCONTINUED
        else:
            badge = BADGE_TENTATIVE
        if discontinued:
            note = (
                f"已停办（不在 {season_label(season)} 与下季赛历）：按原结束日 + 2 年（~{est_end or '待定'}）预估到期，"
                f"只扣两年前积分、无新赛事可补分。{disc_reason}"
            )
        elif renamed:
            cur_txt = f"，{succ_cal['start']} ~ {succ_cal['end']}" if succ_cal else ""
            note = (
                f"更名续办：{col['nameEn']} 已迁址更名为{successor['nameZh']}（{successor['nameEn']}{cur_txt}）；"
                f"本列为 {season_label(season - 2)} {event_zh(col['nameEn'])} 遗留待扣，按更名后档期 ~{est_start} 至 ~{est_end} 到期（待赛历确认）。"
            )
        else:
            note = (
                f"{season_label(season)} 赛历未列出此站：按原结束日 + 2 年（~{est_end or '待定'}）预估到期扣除两年前积分"
                + ("。" if (slug and slug in current_cal_slugs) else "；亦未在当前赛季赛历，若确认停办请登记到 catalog.EVENT_DISCONTINUED。")
            )
        pending.append({
            "key": key,
            "matched": False,
            "discontinued": discontinued,
            "estimated": True,
            "renamed": renamed,
            "renamedFrom": None,
            "successor": successor,
            "badgeZh": badge,
            "noteZh": note,
            "cal": None,
            "col": col,
            "expiry": exp,
            "estStart": est_start,
            "cutoffDate": est_end,
            "_order": (est_end or "9999-12-31", 1, 0),
        })
    pending.sort(key=lambda x: x["_order"])
    return {
        "pending": pending,
        "remaining_slugs": [p["key"] for p in pending],
        "expired_slugs": expired_slugs,
        "renamed_aliases": renamed_aliases,
        "cal_after": cal_after,
    }


def build_next_season(
    bundle: SourceBundle,
    ctx: dict[str, Any],
    season: int,
) -> tuple[dict[str, Any], dict[int, list[dict[str, Any]]]]:
    """Next-season preview matrix: historical season-1 columns LEFT JOIN next-season calendar.

    Sources: template=43&season=season-1 (one-year snapshot, early-season columns) plus
    template=42&season=season-1 (end-of-season list, late-season columns).  Every column
    with non-zero defending points is kept, even when the event is missing from next
    season's calendar.  Classification:
      * renamed / relocated events (catalog EVENT_RENAMED) -> if the successor is already
        on the next calendar its historical points fold into that matched event; otherwise
        the column is shown as ``更名续办（<successor>）`` with dates estimated from the
        successor's current-season slot (+1 year, to be confirmed by next season's calendar);
      * explicitly discontinued events (catalog EVENT_DISCONTINUED) -> ``停办 · 纯扣无补``
        with original end + 2y as estimated expiry;
      * everything else unmatched -> tentative ``待确认到期`` (never auto-labelled 停办).
    """
    prizes = ctx["prizes"]["events"]
    prev1_one = bundle.prev1_one_year
    prev1_eos = bundle.prev1_end_of_season
    cols42 = reconcile.map_prev_columns(prev1_eos) if prev1_eos else {}
    cols43 = reconcile.map_current_columns(prev1_one) if prev1_one else {}

    union: dict[str, dict[str, Any]] = {}
    for src, cols in (("eos", cols42), ("one", cols43)):
        for key, c in cols.items():
            item = union.setdefault(key, {
                "key": key, "slug": c.get("slug"), "code": c["code"], "nameEn": c["nameEn"],
                "dateLabel": c.get("dateLabel", ""), "eid42": None, "eid43": None,
            })
            if src == "eos":
                item["eid42"] = c.get("eventId")
                if c.get("dateLabel"):
                    item["dateLabel"] = c["dateLabel"]
            else:
                item["eid43"] = c.get("eventId")
                if not item["dateLabel"] and c.get("dateLabel"):
                    item["dateLabel"] = c["dateLabel"]

    rows42 = {r["pid"]: r for r in prev1_eos["rows"]} if prev1_eos else {}
    rows43 = {r["pid"]: r for r in prev1_one["rows"]} if prev1_one else {}
    all_pids = set(rows42) | set(rows43)

    def cell_for(pid: int, meta: dict[str, Any] | None) -> dict[str, Any] | None:
        if meta is None:
            return None
        c = _hist_cell(rows42.get(pid), meta.get("eid42"))
        if c is not None:
            return c
        return _hist_cell(rows43.get(pid), meta.get("eid43"))

    def has_points(meta: dict[str, Any]) -> bool:
        for pid in all_pids:
            c = cell_for(pid, meta)
            if c and c["kind"] in ("points", "zero", "prize_only") and int(c["value"] or 0) > 0:
                return True
        return False

    next_cal = sorted(
        [e for e in bundle.calendar_next["events"] if e["type"] == "Ranking"],
        key=lambda e: (e["start"], e.get("seq", 0)),
    )
    current_cal_events = [e for e in bundle.calendar_current["events"] if e["type"] == "Ranking"]
    current_cal_slugs = {event_slug(e["name"]) for e in current_cal_events if event_slug(e["name"])}
    current_cal_by_slug = {event_slug(e["name"]): e for e in current_cal_events if event_slug(e["name"])}

    entries: list[dict[str, Any]] = []
    matched_keys: set[str] = set()
    used_as_alias: set[str] = set()
    for ev in next_cal:
        slug = event_slug(ev["name"]) or ev["name"]
        matched_keys.add(slug)
        meta = union.get(slug)
        renamed_from: dict[str, Any] | None = None
        if meta is None:
            # a renamed / relocated predecessor may already be live on the next calendar:
            # fold its historical points into the successor event instead of a stray column
            for key, m in union.items():
                if key in matched_keys or not has_points(m):
                    continue
                if successor_slug(m["slug"] or key) == slug:
                    meta = m
                    used_as_alias.add(key)
                    renamed_from = {
                        "slug": m["slug"] or key, "nameEn": m["nameEn"], "nameZh": event_zh(m["nameEn"]),
                        "shortZh": event_short_zh(m["nameEn"]),
                    }
                    break
        prize_info = prizes.get(slug, {})
        champion_pts = next((s["points"] for s in prize_info.get("stages", []) if s["key"] == "champion"), None)
        col = (
            {"code": meta["code"], "nameEn": meta["nameEn"], "dateLabel": meta["dateLabel"],
             "eventId": meta.get("eid42") or meta.get("eid43")}
            if meta else None
        )
        edition_slug = renamed_from["slug"] if renamed_from else slug
        entries.append({
            "id": ev["id"], "slug": slug, "code": meta["code"] if meta else None,
            "nameEn": ev["name"], "nameZh": event_zh(ev["name"]), "shortZh": event_short_zh(ev["name"]),
            "start": ev["start"], "end": ev["end"], "datesLabel": format_date_range_zh(ev["start"], ev["end"]),
            "venue": ev["venue"], "city": ev["city"], "country": ev["country"], "countryZh": country_zh(ev["country"]),
            "prizeWinner": ev["prizeFirst"] or champion_pts,
            "status": "upcoming", "discontinued": False, "estimated": False,
            "renamed": bool(renamed_from), "renamedFrom": renamed_from, "successor": None,
            "cutoffDate": ev["start"], "badgeZh": None,
            "noteZh": (f"含 {season_label(season - 1)} {renamed_from['nameZh']}（更名续办）遗留待扣。" if renamed_from else None),
            "originalDatesLabel": meta["dateLabel"] if meta else None,
            "deducts": edition_info(col, season + 1, edition_slug) if col else None,
            "deductsAvailable": bool(meta),
            "_metas": [meta] if meta else [],
        })
    for key, meta in union.items():
        if key in matched_keys or key in used_as_alias or not has_points(meta):
            continue
        hist_slug = meta["slug"] or key
        exp = estimated_expiry(meta["dateLabel"]) or {}
        est_start = exp.get("estStart") or ""
        est_end = exp.get("expiry") or ""
        succ_slug = successor_slug(hist_slug)
        succ = EVENT_CATALOG.get(succ_slug) if succ_slug else None
        disc_reason = discontinued_reason(hist_slug)
        renamed = bool(succ_slug and succ)
        # discontinued only when explicitly registered — calendar absence alone is not enough
        discontinued = bool(disc_reason) and not renamed
        successor = None
        succ_cal = current_cal_by_slug.get(succ_slug) if renamed else None
        if renamed:
            if succ_cal:
                # next-season edition expected in the same slot one year later (~待下季赛历确认)
                est_start = add_years_iso(succ_cal["start"], 1)
                est_end = add_years_iso(succ_cal["end"], 1)
            successor = {
                "slug": succ_slug, "nameEn": succ["nameEn"], "nameZh": succ["nameZh"], "shortZh": succ["shortZh"],
                "start": est_start, "end": est_end,
                "currentStart": succ_cal["start"] if succ_cal else None,
                "currentEnd": succ_cal["end"] if succ_cal else None,
            }
            badge = BADGE_RENAMED_TMPL.format(name=succ["nameZh"])
        elif discontinued:
            badge = BADGE_DISCONTINUED
        else:
            badge = BADGE_TENTATIVE
        col = {
            "code": meta["code"], "nameEn": meta["nameEn"], "dateLabel": meta["dateLabel"],
            "eventId": meta.get("eid42") or meta.get("eid43"),
        }
        name_zh = event_zh(meta["nameEn"])
        short_zh = event_short_zh(meta["nameEn"])
        expiry_txt = est_end or "待定"
        if discontinued:
            note = (
                f"已停办（不在 {season_label(season)} 与 {season_label(season + 1)} 赛历）：按原结束日 + 2 年（~{expiry_txt}）预估到期，"
                f"只扣两年前积分、无新赛事可补分。{disc_reason}"
            )
        elif renamed:
            cur_txt = f"{succ_cal['start']} ~ {succ_cal['end']}" if succ_cal else "已更名续办"
            note = (
                f"{meta['nameEn']} 已迁址更名：{season_label(season)} 起为{succ['nameZh']}（{succ['nameEn']}，{cur_txt}，冠军奖金档位一致）；"
                f"本列为 {season_label(season - 1)} {name_zh}遗留待扣，按更名后档期预估 ~{est_start} 至 ~{est_end} 到期（待 {season_label(season + 1)} 赛历确认）。"
            )
        else:
            in_current = bool(meta["slug"] and meta["slug"] in current_cal_slugs)
            note = (
                f"{season_label(season + 1)} 赛历暂未公布此站：按原结束日 + 2 年（~{expiry_txt}）预估到期扣除两年前积分"
                + ("（当前赛季仍在赛历）。" if in_current else "；亦未在当前赛季赛历，若确认停办请登记到 catalog.EVENT_DISCONTINUED。")
            )
        entries.append({
            "id": col["eventId"] or 0, "slug": hist_slug, "code": meta["code"],
            "nameEn": meta["nameEn"], "nameZh": name_zh, "shortZh": short_zh,
            "start": est_start, "end": est_end,
            "datesLabel": f"{format_date_range_zh(est_start, est_end)}（~预估到期）" if (est_start and est_end) else "~预估到期",
            "venue": "", "city": "", "country": "", "countryZh": "",
            "prizeWinner": None,
            "status": "unmatched", "discontinued": discontinued, "estimated": True,
            "renamed": renamed, "renamedFrom": None, "successor": successor,
            "cutoffDate": est_end, "badgeZh": badge, "noteZh": note,
            "originalDatesLabel": meta["dateLabel"],
            "deducts": edition_info(col, season + 1, hist_slug),
            "deductsAvailable": True,
            "_metas": [meta],
        })
    entries.sort(key=lambda x: (x["cutoffDate"] or "9999-12-31", x["slug"]))

    next_def_by_pid: dict[int, list[dict[str, Any]]] = {}
    for r in bundle.provisional["rows"]:
        pid = r["pid"]
        arr: list[dict[str, Any]] = []
        for e in entries:
            cell = None
            for m in e.get("_metas") or []:
                cell = cell_for(pid, m)
                if cell is not None:
                    break
            arr.append(cell_to_defending(cell))
        next_def_by_pid[pid] = arr

    events_out = [{k: v for k, v in e.items() if k != "_metas"} for e in entries]
    next_season = {
        "season": {"code": season + 1, "label": season_label(season + 1)},
        "note": (
            f"下一赛季已公布赛事 + 上一历史赛季（{season_label(season - 1)}）全部仍有待扣分的排名赛列（含停办 / 更名续办 / 未公布站）："
            "停办列按原结束日 + 2 年 ~预估到期排序，只扣不补；更名续办列按新赛事当前档期预估，下季赛历公布后自动并入；未公布站暂按同口径预估，仅供参考。"
        ),
        "events": events_out,
    }
    return next_season, next_def_by_pid


# ---------------------------------------------------------------------------
# rankings.json
# ---------------------------------------------------------------------------

def build_rankings(
    bundle: SourceBundle,
    recon: dict[str, Any],
    ctx: dict[str, Any],
) -> dict[str, Any]:
    season = bundle.season
    names: NameCtx = ctx["names"]
    prizes = ctx["prizes"]["events"]
    prev_cols = recon["prevColumns"]
    cur_cols = recon["currentColumns"]

    # remaining pending sites: historical columns left-joined with the calendar
    # (matched calendar events + discontinued / unmatched historical columns)
    plan = ctx["plan"]
    remaining_slugs = plan["remaining_slugs"]

    # ---- events[] (remaining, with deductions) -----------------------------
    events_out = []
    for item in plan["pending"]:
        key = item["key"]
        pcol = item["col"]
        ev = item["cal"]
        if ev is not None:
            slug = key
            cat = EVENT_CATALOG.get(slug, {"nameZh": ev["name"], "shortZh": ev["name"]})
            ccol = cur_cols.get(slug)
            locked_vals = [recon["players"][pid]["locked"].get(slug, 0) for pid in recon["players"]]
            prize_info = prizes.get(slug, {})
            champion_pts = next((s["points"] for s in prize_info.get("stages", []) if s["key"] == "champion"), None)
            renamed_from_key = item.get("renamedFrom")
            renamed_from = None
            if renamed_from_key:
                hcol = item.get("col") or prev_cols.get(renamed_from_key) or {}
                renamed_from = {
                    "slug": renamed_from_key,
                    "nameEn": hcol.get("nameEn") or renamed_from_key,
                    "nameZh": event_zh(hcol.get("nameEn") or renamed_from_key),
                    "shortZh": event_short_zh(hcol.get("nameEn") or renamed_from_key),
                }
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
                "discontinued": False,
                "estimated": False,
                "renamed": bool(renamed_from),
                "renamedFrom": renamed_from,
                "successor": None,
                "cutoffDate": item["cutoffDate"],
                "badgeZh": None,
                "noteZh": (
                    f"含 {season_label(season - 1)} {renamed_from['nameZh']}（更名续办）遗留待扣。" if renamed_from else None
                ),
                "originalDatesLabel": pcol["dateLabel"] if pcol else None,
                "deducts": edition_info(pcol, season, renamed_from_key or slug) if pcol else None,
                "lockedPlayers": sum(1 for v in locked_vals if v > 0),
                "lockedTotal": sum(locked_vals),
                "prizeSourceSeason": prize_info.get("sourceSeason"),
                "prizeTable": prize_info.get("stages", []),
            })
        else:
            # discontinued / renamed / tentative historical column: pure deduction, no new event
            name_en = pcol["nameEn"] if pcol else key
            cat = EVENT_CATALOG.get(key, {"nameZh": event_zh(name_en), "shortZh": event_short_zh(name_en)})
            exp = item["expiry"] or {}
            est_start = item.get("estStart") or exp.get("estStart") or exp.get("origStart") or ""
            est_end = item.get("cutoffDate") or exp.get("expiry") or exp.get("origEnd") or ""
            events_out.append({
                "id": pcol["eventId"] if (pcol and pcol.get("eventId") is not None) else 0,
                "slug": key,
                "code": pcol["code"] if pcol else None,
                "nameEn": name_en,
                "nameZh": cat["nameZh"],
                "shortZh": cat["shortZh"],
                "start": est_start,
                "end": est_end,
                "datesLabel": format_date_range_zh(est_start, est_end) if (est_start and est_end) else "~预估到期",
                "venue": "",
                "city": "",
                "country": "",
                "countryZh": "",
                "prizeWinner": None,
                "status": "unmatched",
                "discontinued": bool(item["discontinued"]),
                "estimated": True,
                "renamed": bool(item.get("renamed")),
                "renamedFrom": None,
                "successor": item.get("successor"),
                "cutoffDate": item["cutoffDate"],
                "badgeZh": item.get("badgeZh") or (BADGE_DISCONTINUED if item["discontinued"] else BADGE_TENTATIVE),
                "originalDatesLabel": pcol["dateLabel"] if pcol else None,
                "noteZh": item.get("noteZh"),
                "deducts": edition_info(pcol, season, key) if pcol else None,
                "lockedPlayers": 0,
                "lockedTotal": 0,
                "prizeSourceSeason": None,
                "prizeTable": [],
            })

    # ---- next season preview (historical season-1 columns LEFT JOIN calendar) ----
    next_season, next_def_by_pid = build_next_season(bundle, ctx, season)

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

        next_def = next_def_by_pid.get(pid, [])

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
            "officialRankChange": r31["rankChange"] if r31 else None,
            "officialTotal": r31["total"] if r31 else None,
            "officialChange": r31["pointsChange"] if r31 else None,
            "activeDefending": rp["activeDefending"],
            "activeDefendingKind": rp["activeDefendingKind"],
            "activeLocked": rp["activeLocked"],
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
    official_updated_at = official.get("generatedAt")
    official_note_raw = (official.get("updatedAfterText") or "").strip()
    official_note = f"Updated after {official_note_raw}" if official_note_raw else ""

    return {
        "schemaVersion": 1,
        "season": {"code": season, "label": season_label(season), "labelZh": f"{season_label(season)} 赛季"},
        "officialUpdatedAt": official_updated_at,
        "officialNote": official_note,
        "snapshot": {
            "generatedAtUtc": gen,
            "generatedAtBeijing": beijing_from_utc(gen) if gen else None,
            "officialListUpdatedAfter": updated_after,
            "officialUpdatedAt": official_updated_at,
            "officialNote": official_note,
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
    """Describe the template=35 active column: live & in progress, or the next stop already
    settled inside the live total (two-years-ago deduction applied, current points included)."""
    cal = ctx.get("current_cal")
    header = ctx.get("active_header") or (bundle.provisional["events"][0] if bundle.provisional["events"] else None)
    if not cal and not header:
        return None
    slug = ctx.get("active_slug") or (event_slug(header.get("nameEn", "")) if header else None) or (
        event_slug(cal["name"]) if cal else None
    ) or "unknown"
    season = bundle.season
    names: NameCtx = ctx["names"]
    prizes = ctx["prizes"]["events"].get(slug, {})
    pcol = prev_cols.get(slug)
    code = (header or {}).get("code") or (pcol or {}).get("code")
    name_en = (header or {}).get("nameEn") or (cal or {}).get("name") or slug
    in_progress = bool(cal and (cal.get("status") == "current" or (cal["start"] <= ctx["today"] <= cal["end"])))

    ev_page = bundle.current_event if (cal and bundle.current_event_id == cal["id"]) else None
    pending: list[dict[str, Any]] = []
    round_name = None
    round_best_of = None
    if ev_page:
        rounds = ev_page.get("main", [])
        # main table rounds are ordered Final -> earlier; pick the deepest pending round(s)
        for rnd in rounds:
            pend = [
                m for m in rnd["matches"]
                if m["status"] in ("pending", "live")
                and m.get("player1") and m.get("player2")
                and not m.get("placeholder1") and not m.get("placeholder2")
            ]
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

    if in_progress:
        status_note = "实时临时排名已按本站结算口径计算：扣除两年前同站积分，并计入本站已得/保底奖金。"
    else:
        status_note = (
            "下一站：实时临时排名已按本站结算口径计算——两年前同站积分已从实时总分扣除，"
            "本站已得/资格赛保底积分已计入实时总分；正赛开杆后随赛况实时更新。"
        )
    dates_label = format_date_range_zh(cal["start"], cal["end"]) if cal else ((header or {}).get("dateLabel") or "")

    return {
        "id": cal["id"] if cal else 0,
        "slug": slug,
        "code": code,
        "nameEn": name_en,
        "nameZh": event_zh(name_en),
        "shortZh": event_short_zh(name_en),
        "start": cal["start"] if cal else "",
        "end": cal["end"] if cal else "",
        "datesLabel": dates_label,
        "venue": cal["venue"] if cal else "",
        "city": cal["city"] if cal else "",
        "country": cal["country"] if cal else "",
        "countryZh": country_zh(cal["country"]) if cal else "",
        "prizeWinner": (cal["prizeFirst"] or None) if cal else None,
        "inProgress": in_progress,
        "statusNote": status_note,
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
    if ctx.get("current_cal") is not None and ctx.get("active_slug"):
        rem_by_slug.setdefault(ctx["active_slug"], ctx["current_cal"])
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
    active_slug = ctx.get("active_slug")
    prev2_rows = {r["pid"]: r for r in bundle.prev2_end_of_season["rows"]}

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

    def defending_count(slug: str | None) -> int:
        """How many players drop points at this event (reset players excluded).

        Remaining events come from the reconciliation (which already applied resets and
        overrides); for the T35 active column (no longer a remaining slug) the two-years-ago
        table is read directly.
        """
        if not slug:
            return 0
        pcol = prev_cols.get(slug)
        if not pcol:
            return 0
        eid = pcol["eventId"]
        cnt = 0
        for pid, rp in recon["players"].items():
            v = rp["rawDefending"].get(slug)
            if v is not None:
                if v.get("points", 0) > 0:
                    cnt += 1
                continue
            if rp.get("pointsReset"):
                continue
            row = prev2_rows.get(pid)
            cell = reconcile.cell_for_event(row, eid) if row else None
            if cell and cell["kind"] in ("points", "zero", "prize_only") and int(cell["value"] or 0) > 0:
                cnt += 1
        return cnt

    current_items = []
    remaining_items = []
    finished_items = []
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
                item["defendingPlayersCount"] = defending_count(slug)
                item["qualifiers"] = attach_quals(ev["name"])
            current_items.append(item)
            continue
        if ev["status"] == "former" or ev["end"] < today:
            # finished main-tour event (e.g. Scottish Open right after the final)
            item["type"] = "ranking" if ev["type"] == "Ranking" else "invitational"
            item["typeLabelZh"] = "排名赛" if ev["type"] == "Ranking" else "邀请赛"
            item["countsForRanking"] = ev["type"] == "Ranking"
            item["status"] = "finished"
            item["tagZh"] = "已完赛 · 排名赛" if ev["type"] == "Ranking" else "已完赛 · 邀请赛"
            item["noteZh"] = (
                "已完赛：本站积分已结算（两年前同站积分已扣除、本站所得已计入）。"
                if ev["type"] == "Ranking" else inv_note
            )
            if ev["type"] == "Ranking":
                pcol = prev_cols.get(slug) if slug else None
                item["deducts"] = edition_info(pcol, season, slug) if (pcol and slug) else None
            else:
                item["deducts"] = None
            finished_items.append(item)
            continue
        if ev["start"] <= today:
            continue  # started earlier today without a current flag: do not misfile as upcoming
        item["status"] = "upcoming"
        if ev["type"] == "Ranking":
            item["type"] = "ranking"
            item["typeLabelZh"] = "排名赛"
            item["countsForRanking"] = True
            item["tagZh"] = "排名赛 · 计入并扣减积分"
            item["noteZh"] = "排名赛：计入世界排名；本站结束时会扣除两年前同站积分。"
            if slug and slug == active_slug:
                item["isNext"] = True
                item["tagZh"] = "下一站 · 排名赛 · 计入并扣减积分"
                item["noteZh"] = (
                    "下一站（T35 当前活跃站）：实时临时排名已按本站结算口径计算——"
                    "两年前本站积分已从实时总分扣除，本站已得/资格赛保底积分已计入实时总分。"
                )
            pcol = prev_cols.get(slug) if slug else None
            item["deducts"] = edition_info(pcol, season, slug) if (pcol and slug) else None
            item["defendingPlayersCount"] = defending_count(slug)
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
    finished_items.sort(key=lambda x: (x["start"], x.get("seq", 0)), reverse=True)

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
        "finished": [{k: v for k, v in it.items() if k != "seq"} for it in finished_items],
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
        "officialUpdatedAt": rankings.get("officialUpdatedAt"),
        "officialNote": rankings.get("officialNote"),
        "updatedAtUtc": iso_z(now),
        "updatedAtBeijing": beijing_iso(now),
        "snapshot": {
            "generatedAtUtc": gen,
            "generatedAtBeijing": beijing_from_utc(gen) if gen else None,
            "officialListUpdatedAfter": rankings["snapshot"].get("officialListUpdatedAfter"),
            "officialUpdatedAt": rankings.get("officialUpdatedAt"),
            "officialNote": rankings.get("officialNote"),
            "prevSnapshotAtUtc": ctx.get("prev_snapshot_at"),
        },
        "dataSource": {
            "mode": bundle.mode,
            "buildMode": ctx["build_mode"],
            "name": ("api.snooker.org 官方 JSON API（t=5/6/7/10/12/14/15/20/21 + rt 排名榜）"
                     if bundle.mode == "api" else "snooker.org 公开页面（template=35/42/43/31/2 + 进行中赛事页）"),
            "attribution": "Data source: snooker.org",
            "nonCommercial": True,
            "lowFrequency": {"minIntervalSeconds": config.API_MIN_INTERVAL if bundle.mode == "api" else config.MIN_REQUEST_INTERVAL},
            "docs": fetch_meta.get("docs", []),
            "notes": fetch_meta.get("notes", []) + bundle.notes,
            "requestedByConfigured": bool(config.requested_by_from_env()),
        },
        "apiAdapter": ctx.get("api_probe"),
        "reconciliation": {
            "ok": recon["ok"],
            "tolerance": 0,
            "rule": recon["rule"],
            "activeEvent": recon.get("activeEvent"),
            "remainingSlugs": recon.get("remainingSlugs"),
            "historicalCoverage": recon.get("historicalCoverage"),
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
            "discontinuedEvents": sum(1 for e in rankings["events"] if e.get("discontinued")),
            "nextSeasonEvents": len(rankings["nextSeason"]["events"]),
            "nextSeasonDiscontinued": sum(1 for e in rankings["nextSeason"]["events"] if e.get("discontinued")),
            "nextSeasonRenamed": sum(1 for e in rankings["nextSeason"]["events"] if e.get("renamed")),
            "invitationalPages": len(getattr(bundle, "invitational_events", {}) or {}),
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

def preserve_failed(
    failed_dir: Path,
    reason: str,
    detail: str = "",
    staging_dir: Path | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """Keep diagnostics for failed builds so CI can upload them as an artifact.

    Always writes ``failure.json``; when a staged output exists it is copied alongside so
    the exact documents that failed schema / reconciliation checks can be inspected.
    """
    if failed_dir.exists():
        shutil.rmtree(failed_dir)
    failed_dir.mkdir(parents=True, exist_ok=True)
    if staging_dir is not None and staging_dir.exists():
        for item in staging_dir.iterdir():
            if item.is_file():
                shutil.copyfile(item, failed_dir / item.name)
    payload: dict[str, Any] = {"failedAtUtc": iso_z(utc_now()), "reason": reason, "detail": detail}
    if extra:
        payload.update(extra)
    (failed_dir / "failure.json").write_text(json.dumps(payload, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def failed_dir_for(args: argparse.Namespace) -> Path:
    return Path(args.failed_dir).resolve() if args.failed_dir else (config.PROJECT_ROOT / "tmp" / "failed-build")


def run(args: argparse.Namespace) -> int:
    out_dir = Path(args.out).resolve() if args.out else config.DATA_DIR
    staging_dir = out_dir.parent / (out_dir.name + ".staging")
    failed_dir = failed_dir_for(args)

    offline = bool(args.offline)
    fixtures_dir = Path(args.fixtures).resolve() if args.fixtures else config.DEFAULT_FIXTURES_DIR
    source_mode = args.source
    api_mode = (not offline) and source_mode in ("auto", "api")
    cache_dir = Path(args.cache).resolve() if args.cache else (config.API_CACHE_DIR if api_mode else config.DEFAULT_CACHE_DIR)

    fetcher = Fetcher(
        cache_dir=cache_dir,
        offline_dir=fixtures_dir if offline else None,
        min_interval=float(args.interval),
    )

    built_at = utc_now()
    today = args.today or built_at.strftime("%Y-%m-%d")

    # ---- choose data source --------------------------------------------------
    notes: list[str] = []
    api_probe = None
    try:
        if offline:
            source = HtmlSource(today=today)
            bundle = source.collect(fetcher)
        elif api_mode:
            from .api_client import ApiClient
            client = ApiClient(requested_by=config.requested_by_from_env(), cache_dir=cache_dir)
            source = ApiSource(cache_dir=cache_dir, prev_data_dir=out_dir, today=today, client=client, note_extra=notes)
            bundle = source.collect()
            api_probe = bundle.api_adapter
        else:
            source = HtmlSource(today=today)
            bundle = source.collect(fetcher)
    except ApiNotConfigured as exc:
        print(f"[FATAL] {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "api_not_configured", str(exc))
        return 2
    except ApiAuthError as exc:
        print(f"[FATAL] snooker API rejected X-Requested-By: {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "api_auth_failed", str(exc))
        return 2
    except (ApiUnavailable, ApiResponseError, ApiError) as exc:
        # transient outage / invalid payload: keep the last published snapshot untouched and
        # exit 0 so neither CI nor the live site is broken by a short snooker.org incident
        print(
            f"[WARN] api.snooker.org unavailable or returned invalid data: {exc}; "
            f"keeping previous published data in {out_dir} untouched",
            file=sys.stderr,
        )
        return 0
    except FetchError as exc:
        print(f"[FATAL] fetch failed: {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "fetch_failed", str(exc))
        return 2
    except Exception as exc:  # malformed page etc.
        print(f"[FATAL] could not parse source pages: {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "parse_failed", str(exc))
        return 2

    if not api_probe:
        configured = bool(config.requested_by_from_env())
        api_probe = {
            "configured": configured,
            "headerEnv": config.API_REQUESTED_BY_ENV,
            "reachable": None,
            "status": "not_configured" if not configured else "skipped",
            "lastError": None,
            "endpoints": ["?t=5&s=<season>&tr=main", "?t=6&e=<event_id>", "?rt=ProjectedMoneyRankings&s=<season>"],
        }

    # ---- integrity gates ------------------------------------------------------
    season = bundle.season
    min_players = int(args.min_players)
    min_one_year = int(args.min_one_year)
    if len(bundle.provisional["rows"]) < min_players:
        msg = f"provisional table only has {len(bundle.provisional['rows'])} rows (< {min_players})"
        print(f"[FATAL] {msg}", file=sys.stderr)
        preserve_failed(failed_dir, "integrity_gate", msg)
        return 2
    if len(bundle.end_of_season["rows"]) < min_players:
        msg = f"end-of-season table only has {len(bundle.end_of_season['rows'])} rows (< {min_players})"
        print(f"[FATAL] {msg}", file=sys.stderr)
        preserve_failed(failed_dir, "integrity_gate", msg)
        return 2
    if len(bundle.one_year["rows"]) < min_one_year:
        msg = f"one-year table only has {len(bundle.one_year['rows'])} rows (< {min_one_year})"
        print(f"[FATAL] {msg}", file=sys.stderr)
        preserve_failed(failed_dir, "integrity_gate", msg)
        return 2
    if all((r["total"] or 0) == 0 for r in bundle.provisional["rows"]):
        msg = "provisional totals are all zero — refusing to overwrite data"
        print(f"[FATAL] {msg}", file=sys.stderr)
        preserve_failed(failed_dir, "integrity_gate", msg)
        return 2

    today_cal = today
    cutoff = resolve_cutoff_events(bundle, today_cal)
    active_slug = cutoff["active_slug"]
    active_header = cutoff["active_header"]
    active_cal = cutoff["active_cal"]
    remaining_cal = cutoff["remaining_cal"]
    prev_cols_map = reconcile.map_prev_columns(bundle.prev2_end_of_season)
    plan = plan_remaining_events(bundle, prev_cols_map, active_slug, active_cal, today_cal)
    remaining_slugs = plan["remaining_slugs"]

    try:
        overrides = load_overrides(Path(args.overrides).resolve() if args.overrides else None)
    except ValueError as exc:
        print(f"[FATAL] {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "invalid_overrides", str(exc))
        return 2
    recon = reconcile.reconcile_players(
        bundle.provisional, bundle.end_of_season, bundle.prev2_end_of_season, bundle.official,
        remaining_slugs=remaining_slugs, active_slug=active_slug, overrides=overrides, season=season,
        expired_slugs=plan["expired_slugs"], renamed_aliases=plan.get("renamed_aliases") or {},
    )

    hard_names = {
        "t35_active_column_mapped", "player_sets_match", "official_player_sets_match",
        "remaining_events_mapped_to_prev_season", "t35_sorted_by_total", "t42_sorted_by_total",
        "official_total_identity", "official_rank_identity",
    }
    hard_failed = [c for c in recon["checks"] if c["name"] in hard_names and not c["ok"]]
    if hard_failed:
        for c in hard_failed:
            print(f"[FATAL] integrity check failed: {c['name']}: {c['detail']}", file=sys.stderr)
        preserve_failed(
            failed_dir, "integrity_check_failed",
            "; ".join(f"{c['name']}: {c['detail']}" for c in hard_failed),
            extra={"checks": hard_failed},
        )
        return 2
    if active_cal is None:
        msg = f"template=35 active event {active_slug!r} not found in the current-season calendar"
        print(f"[FATAL] {msg}", file=sys.stderr)
        preserve_failed(failed_dir, "active_event_not_in_calendar", msg)
        return 2
    coverage = recon.get("historicalCoverage") or {}
    if not coverage.get("ok", True):
        for u in coverage.get("uncovered", []):
            print(
                f"[RECONCILE-WARN] historical column not covered: {u.get('eventSlug')} "
                f"({u.get('code')} {u.get('nameEn')}) players={u.get('players')} points=£{int(u.get('points') or 0):,}",
                file=sys.stderr,
            )

    # ---- build documents ------------------------------------------------------
    names = NameCtx(load_players_zh(Path(args.players_zh).resolve() if args.players_zh else None))
    prizes = load_event_prizes()
    ctx: dict[str, Any] = {
        "today": today_cal,
        "names": names,
        "prizes": prizes,
        "current_cal": active_cal,
        "active_slug": active_slug,
        "active_header": active_header,
        "remaining_cal": remaining_cal,
        "plan": plan,
        "built_at": built_at,
        "built_at_iso": iso_z(built_at),
        "build_mode": "offline-fixtures" if offline else "live",
    }
    try:
        rankings = build_rankings(bundle, recon, ctx)
    except ValueError as exc:
        print(f"[FATAL] rankings build failed: {exc}", file=sys.stderr)
        preserve_failed(failed_dir, "rankings_build_failed", str(exc))
        return 2
    one_year = build_one_year(bundle, ctx)
    schedule = build_schedule(bundle, recon, ctx)

    # Invitationals / Triple Crown: strictly isolated from ranking maths; any unexpected
    # error degrades to a minimal valid document instead of blocking the refresh.
    try:
        invitationals_doc = build_invitationals(bundle, rankings, ctx)
    except Exception as exc:  # noqa: BLE001 - invitations must never break the ranking refresh
        print(f"[WARN] invitationals build failed, using minimal fallback: {exc}", file=sys.stderr)
        invitationals_doc = fallback_invitationals(bundle, ctx, str(exc))

    # Optional next-event draw tree for What-If feasibility checks: missing / unparseable
    # pages degrade to a quota-only document and must never block the ranking refresh.
    try:
        draws_doc = build_draws(bundle, rankings, ctx)
    except Exception as exc:  # noqa: BLE001 - optional document must never break the ranking refresh
        print(f"[WARN] draws build failed, using quota-only fallback: {exc}", file=sys.stderr)
        draws_doc = fallback_draws(bundle, rankings, ctx, str(exc))

    # Optional concrete fixtures for the schedule home: template=24 pages + existing
    # invitationals/draws documents. Any failure degrades to an empty valid document.
    try:
        matches_doc = build_matches(bundle, rankings, schedule, invitationals_doc, draws_doc, ctx)
    except Exception as exc:  # noqa: BLE001 - optional document must never break the ranking refresh
        print(f"[WARN] matches build failed, using empty fallback: {exc}", file=sys.stderr)
        matches_doc = fallback_matches(bundle, rankings, ctx, str(exc))

    # Optional pre-match reference odds (OddsPapi, sport 24): default-off, silent skip.
    try:
        odds_doc = build_odds(matches_doc, ctx, cache_dir=cache_dir)
    except Exception:  # noqa: BLE001 - odds are strictly optional and silent
        odds_doc = empty_odds_doc(ctx)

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
    disc = [e["slug"] for e in rankings["events"] if e.get("discontinued")]
    next_disc = [e["slug"] for e in rankings["nextSeason"]["events"] if e.get("discontinued")]
    next_ren = [e["slug"] for e in rankings["nextSeason"]["events"] if e.get("renamed") and e.get("status") == "unmatched"]
    print(
        "[HIST] active=%s pending=%s expired=%s discontinued=%s | nextSeason=%d discontinued=%s renamed=%s"
        % (active_slug, remaining_slugs, plan["expired_slugs"], disc, len(rankings["nextSeason"]["events"]), next_disc, next_ren)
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
        "invitationals.json": invitationals_doc,
        "draws.json": draws_doc,
        "matches.json": matches_doc,
        "odds.json": odds_doc,
    }
    for fname, doc in outputs.items():
        (staging_dir / fname).write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    schema_errors = validate_outputs(staging_dir)
    if schema_errors:
        for err in schema_errors:
            print(f"[FATAL] schema validation failed: {err}", file=sys.stderr)
        preserve_failed(
            failed_dir, "schema_validation_failed", "; ".join(schema_errors),
            staging_dir=staging_dir, extra={"schemaErrors": schema_errors},
        )
        return 2

    if not recon["ok"] and not args.allow_mismatch:
        # keep the last good snapshot; preserve the staged output for inspection
        preserve_failed(
            failed_dir, "reconciliation_mismatch",
            f"{len(recon['mismatches'])} player(s) fail the £0 identity (max abs diff {recon['groups']['all']['maxAbsDiff']})",
            staging_dir=staging_dir,
            extra={"activeEvent": recon.get("activeEvent"), "groups": recon["groups"],
                   "mismatchCount": len(recon["mismatches"])},
        )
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
             ("schedule.json", "schedule.schema.json"), ("meta.json", "meta.schema.json"),
             ("invitationals.json", "invitationals.schema.json"), ("draws.json", "draws.schema.json"),
             ("matches.json", "matches.schema.json"), ("odds.json", "odds.schema.json")]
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
    p = argparse.ArgumentParser(description="Build snooker rankings data JSON from api.snooker.org")
    p.add_argument("--offline", action="store_true", help="read raw HTML fixtures instead of fetching (legacy fixture mode)")
    p.add_argument("--fixtures", default=None, help="fixtures directory (default: tmp/fixtures)")
    p.add_argument("--out", default=None, help="output directory (default: data/)")
    p.add_argument("--cache", default=None, help="API raw cache directory (default: tmp/api-cache)")
    p.add_argument("--source", choices=["api", "auto", "html"], default="auto",
                   help="data source adapter: api (default live), html (legacy pages), auto (offline=html, live=api)")
    p.add_argument("--env-file", default=None, help="optional .env path for local runs (default: repo root .env)")
    p.add_argument("--today", default=None, help="override today's date (YYYY-MM-DD), useful for tests")
    p.add_argument("--interval", default=str(config.MIN_REQUEST_INTERVAL), help="legacy HTML fetcher interval (seconds)")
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
    if not args.offline and args.source in ("auto", "api"):
        # local convenience only: CI injects SNOOKER_ORG_X_REQUESTED_BY from Secrets.
        # Values are never printed; existing env vars always win.
        load_local_env(Path(args.env_file).resolve() if args.env_file else None)
    try:
        return run(args)
    except FetchError as exc:
        print(f"[FATAL] {exc}", file=sys.stderr)
        preserve_failed(failed_dir_for(args), "fetch_error", str(exc))
        return 2
    except Exception as exc:  # noqa: BLE001 - top-level CLI guard
        import traceback
        tb = traceback.format_exc()
        traceback.print_exc()
        print(f"[FATAL] unexpected error: {exc}", file=sys.stderr)
        preserve_failed(failed_dir_for(args), "unexpected_error", f"{exc}\n{tb}")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
