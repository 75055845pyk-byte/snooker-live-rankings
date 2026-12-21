"""Build optional data/matches.json: concrete upcoming fixtures for the schedule home.

Sources (low-frequency, cache-fallback, failure-isolated):
  1. snooker.org ``template=24`` upcoming-matches pages for active / near-term events
     (e.g. Championship League Group 1, event=2794), fetched via HtmlSource on the shared
     polite Fetcher; the provider abstraction reserves an ``api.snooker.org`` implementation
     (t=6 / t=7 / t=14 / t=15) for when the official API is approved.
  2. Existing ``invitationals.json`` Masters Round 1 (8 matches, no re-fetch).
  3. Existing ``draws.json`` German Masters Round 1 held-over Berlin matches (16, no re-fetch).

The document never affects rankings / £0 reconciliation; any failure degrades to a valid
empty document and the frontend falls back to the station calendar.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from datetime import date, datetime, timedelta, timezone
from typing import Any

from . import config, parse
from .catalog import event_slug
from .invitationals import PlayerIndex
from .textutil import beijing_from_utc, beijing_hm, format_date_range_zh, season_label

MATCH_WINDOW_DAYS = 2
MAX_MATCH_EVENTS = 3
API_MATCH_TEMPLATES = (6, 7, 14, 15)


# ---------------------------------------------------------------------------
# Provider abstraction (HTML template=24 now, official API t=6/7/14/15 later)
# ---------------------------------------------------------------------------

class MatchScheduleProvider(ABC):
    """Fetches and parses concrete fixtures for one event id."""

    name: str = "base"

    @abstractmethod
    def cache_key(self, event_id: int) -> str:
        raise NotImplementedError

    @abstractmethod
    def offline_name(self, event_id: int) -> str:
        raise NotImplementedError

    @abstractmethod
    def url(self, event_id: int) -> str:
        raise NotImplementedError

    @abstractmethod
    def parse(self, html: str | bytes, event_id: int) -> dict[str, Any]:
        raise NotImplementedError


class HtmlTemplate24Provider(MatchScheduleProvider):
    """snooker.org ``template=24`` upcoming matches ordered by scheduled time."""

    name = "snooker-html-template24"

    def cache_key(self, event_id: int) -> str:
        return f"match_event_{event_id}"

    def offline_name(self, event_id: int) -> str:
        return f"match_event{event_id}.html"

    def url(self, event_id: int) -> str:
        # snooker.org only accepts template before event in the query string (else 307 -> noasp)
        return f"{config.SNOOKER_RES_URL}?template=24&event={event_id}"

    def parse(self, html: str | bytes, event_id: int) -> dict[str, Any]:
        return parse.parse_schedule_matches(html)


class ApiMatchesProvider(MatchScheduleProvider):
    """Reserved adapter for api.snooker.org (requires approved X-Requested-By; not enabled yet).

    Planned template mapping (low-frequency, one request per event/window):
      * t=6  event matches / results (``?t=6&e=<event_id>``)
      * t=7  live / in-play state
      * t=14 schedule window by date
      * t=15 calendar-order / player fixtures
    Until the adapter is implemented, callers fall back to ``HtmlTemplate24Provider``.
    """

    name = "snooker-api"
    templates = API_MATCH_TEMPLATES

    def cache_key(self, event_id: int) -> str:
        return f"api_match_event_{event_id}"

    def offline_name(self, event_id: int) -> str:
        return f"match_event{event_id}.html"

    def url(self, event_id: int) -> str:
        return f"{config.SNOOKER_API_URL}?t=6&e={event_id}"

    def parse(self, html: str | bytes, event_id: int) -> dict[str, Any]:
        raise NotImplementedError("api.snooker.org matches adapter (t=6/7/14/15) is reserved; use HTML template=24")


HTML_MATCH_PROVIDER = HtmlTemplate24Provider()


def pick_match_events(calendar: dict[str, Any], today_iso: str, window_days: int = MATCH_WINDOW_DAYS,
                      limit: int = MAX_MATCH_EVENTS) -> list[dict[str, Any]]:
    """Active or imminently starting Main Tour events whose concrete fixtures we fetch."""
    try:
        today = date.fromisoformat(today_iso)
    except ValueError:
        return []
    cutoff = (today + timedelta(days=window_days)).isoformat()
    chosen: list[tuple[int, str, int, dict[str, Any]]] = []
    for ev in calendar.get("events", []):
        if ev.get("type") not in ("Ranking", "Invitational") or not ev.get("id"):
            continue
        start = ev.get("start") or ""
        end = ev.get("end") or ""
        if not start:
            continue
        active = ev.get("status") == "current" or (start <= today_iso <= end)
        near = today_iso < start <= cutoff
        if not (active or near):
            continue
        chosen.append((0 if active else 1, start, int(ev.get("seq", 0) or 0), ev))
    chosen.sort(key=lambda x: (x[0], x[1], x[2]))
    return [x[3] for x in chosen[:limit]]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

SHORT_EVENT_ZH = {
    "championship-league": "冠军联赛",
    "masters": "大师赛",
    "german-masters": "德国赛",
}


def _short_event_zh(slug: str | None, name_zh: str) -> str:
    if slug and slug in SHORT_EVENT_ZH:
        return SHORT_EVENT_ZH[slug]
    return name_zh


def _badge_for(type_: str, slug: str | None) -> str:
    if slug == "masters":
        return "三大赛"
    return "排名" if type_ == "ranking" else "邀请"


def _round_label_zh(label: str | None) -> str:
    raw = (label or "").strip()
    m = re.match(r"^(?:Grp|Group)\s+([A-Za-z0-9]+)$", raw, re.I)
    if m:
        return f"{m.group(1)} 组"
    mapping = {"Final": "决赛", "Semifinals": "半决赛", "Quarterfinals": "1/4 决赛"}
    return mapping.get(raw, raw)


def _parse_utc(iso_z: str | None) -> datetime | None:
    if not iso_z:
        return None
    try:
        return datetime.strptime(iso_z, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _beijing_parts(iso_z: str | None) -> tuple[str | None, str | None, str | None, str | None]:
    """(scheduledBeijing 'YYYY-MM-DD HH:MM', dateBeijing, timeBeijing, weekday)"""
    if not iso_z or _parse_utc(iso_z) is None:
        return None, None, None, None
    hm = beijing_hm(iso_z)
    return hm, hm[:10], hm[11:16], None


def make_match_key(event_id: Any, player1_id: Any, player2_id: Any, scheduled_utc: str | None) -> str:
    return f"{event_id}:{player1_id}:{player2_id}:{scheduled_utc or ''}"


def _player_obj(p: dict[str, Any] | None) -> dict[str, Any] | None:
    if not p:
        return None
    return {
        "id": p.get("id"),
        "nameEn": p.get("nameEn") or p.get("name") or "",
        "nameZh": p.get("nameZh"),
        "flag": p.get("flag") or "",
        "seed": p.get("seed"),
        "inRankings": bool(p.get("inRankings", True)),
    }


def _stage_zh_from_name(name_zh: str) -> str | None:
    m = re.search(r"(第\s*\d+\s*组|冠军组)", name_zh or "")
    return m.group(1) if m else None


def _norm_status(status: str | None, winner_id: Any = None) -> str:
    s = (status or "pending").lower()
    if s in ("completed", "finished", "walkover"):
        return "completed"
    if s in ("live", "in_progress", "unfinished"):
        return "live"
    return "pending"


def event_phase(ev: dict[str, Any], ev_matches: list[dict[str, Any]], now_utc: datetime, today_bj: str) -> str:
    """精确赛事阶段：in_progress（已开球/已有赛果）> today_start（今日但首场未打）> upcoming/未开赛。"""
    statuses = {m.get("status") for m in ev_matches}
    if "live" in statuses or "completed" in statuses:
        if statuses <= {"completed"} and ev.get("end") and ev["end"] < today_bj:
            return "completed"
        return "in_progress"
    starts = [d for d in (_parse_utc(m.get("scheduledUtc")) for m in ev_matches) if d is not None]
    if starts and min(starts) <= now_utc:
        return "in_progress"
    start = ev.get("start") or ""
    end = ev.get("end") or start
    if start <= today_bj <= end:
        return "today_start"
    if start > today_bj:
        return "upcoming"
    return "completed"


# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

def _base_event_meta(eid: Any, slug: str | None, series_key: str | None, name_en: str, name_zh: str, type_: str,
                     start: str, end: str, venue: str, city: str, country_zh: str, source_url: str | None,
                     page_generated_at: str | None, stage_zh: str | None = None) -> dict[str, Any]:
    short = _short_event_zh(slug, name_zh)
    return {
        "id": eid,
        "slug": slug,
        "seriesKey": series_key or slug,
        "nameEn": name_en,
        "nameZh": name_zh,
        "shortZh": short,
        "stageZh": stage_zh,
        "badgeZh": _badge_for(type_, slug),
        "type": type_,
        "start": start,
        "end": end,
        "datesLabel": format_date_range_zh(start, end) if start and end else "",
        "venue": venue or "",
        "city": city or "",
        "countryZh": country_zh or "",
        "sourceUrl": source_url,
        "pageGeneratedAt": page_generated_at,
        "matchCount": 0,
        "status": "upcoming",
    }


def build_matches(
    bundle: Any,
    rankings: dict[str, Any] | None,
    schedule_doc: dict[str, Any] | None,
    invitationals_doc: dict[str, Any] | None,
    draws_doc: dict[str, Any] | None,
    ctx: dict[str, Any],
) -> dict[str, Any]:
    now_iso = ctx.get("built_at_iso") or ""
    now_dt = _parse_utc(now_iso) or datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    today_bj = beijing_from_utc(now_iso)[:10]
    season_code = getattr(bundle, "season", None) or ((rankings or {}).get("season") or {}).get("code") or 0

    idx = PlayerIndex.from_rankings(rankings)
    schedule_items: list[dict[str, Any]] = []
    if schedule_doc:
        for bucket in ("current", "remaining", "finished"):
            schedule_items.extend(schedule_doc.get(bucket) or [])
    sched_by_id = {int(it["id"]): it for it in schedule_items if it.get("id") is not None}

    events_meta: dict[Any, dict[str, Any]] = {}
    matches_out: list[dict[str, Any]] = []

    def add_match(ev_meta: dict[str, Any], p1: dict[str, Any] | None, p2: dict[str, Any] | None, *, round_raw: str,
                  round_zh: str, slot: str | None, best_of: int | None, scheduled_utc: str | None,
                  status: str, score1: int | None, score2: int | None, winner_id: Any, idx_in_event: int) -> None:
        if not p1 or not p2 or not scheduled_utc:
            return
        hm, d_bj, t_bj, _ = _beijing_parts(scheduled_utc)
        if not hm:
            return
        match_id = f"{ev_meta['id']}:{slot or idx_in_event}"
        matches_out.append({
            "id": match_id,
            "matchKey": make_match_key(ev_meta["id"], p1.get("id"), p2.get("id"), scheduled_utc),
            "eventId": ev_meta["id"],
            "eventSlug": ev_meta["slug"],
            "seriesKey": ev_meta["seriesKey"],
            "eventShortZh": ev_meta["shortZh"],
            "eventNameZh": ev_meta["nameZh"],
            "stageZh": ev_meta["stageZh"],
            "badgeZh": ev_meta["badgeZh"],
            "round": round_raw,
            "roundZh": round_zh,
            "slot": slot,
            "bestOf": best_of,
            "scheduledUtc": scheduled_utc,
            "scheduledBeijing": hm,
            "dateBeijing": d_bj,
            "timeBeijing": t_bj,
            "player1": p1,
            "player2": p2,
            "status": status,
            "score1": score1,
            "score2": score2,
            "winnerId": winner_id,
        })
        ev_meta["matchCount"] += 1

    # ---- 1) active / near-term events fetched via template=24 -----------------
    match_events = getattr(bundle, "match_events", None) or {}
    for eid_key, doc in match_events.items():
        try:
            eid = int(eid_key)
        except (TypeError, ValueError):
            continue
        item = sched_by_id.get(eid)
        if not doc or not doc.get("matches"):
            continue
        if item is not None:
            name_zh = item.get("nameZh") or f"Event {eid}"
            name_en = item.get("nameEn") or name_zh
            slug = item.get("slug") or event_slug(name_en)
            type_ = item.get("type") or ("ranking" if item.get("countsForRanking") else "invitational")
            stage_zh = _stage_zh_from_name(name_zh)
            ev_meta = _base_event_meta(
                eid, slug, slug, name_en, name_zh, type_, item.get("start") or "", item.get("end") or "",
                item.get("venue") or "", item.get("city") or "", item.get("countryZh") or "",
                f"https://www.snooker.org/res/index.asp?event={eid}", doc.get("generatedAt"), stage_zh,
            )
        else:
            ev_meta = _base_event_meta(
                eid, "event", None, f"Event {eid}", f"赛事 {eid}", "invitational", "", "", "", "", "",
                f"https://www.snooker.org/res/index.asp?event={eid}", doc.get("generatedAt"),
            )
        events_meta[eid] = ev_meta
        for i, m in enumerate(doc.get("matches") or []):
            raw1, raw2 = m.get("player1"), m.get("player2")
            if not raw1 or not raw2:
                continue
            i1 = idx.lookup(raw1.get("pid"), raw1.get("name"), raw1.get("countryClass"))
            i2 = idx.lookup(raw2.get("pid"), raw2.get("name"), raw2.get("countryClass"))
            p1 = {"id": i1["id"], "nameEn": i1["nameEn"], "nameZh": i1.get("nameZh"), "flag": i1.get("flag"),
                  "seed": raw1.get("seed"), "inRankings": i1.get("inRankings", False)}
            p2 = {"id": i2["id"], "nameEn": i2["nameEn"], "nameZh": i2.get("nameZh"), "flag": i2.get("flag"),
                  "seed": raw2.get("seed"), "inRankings": i2.get("inRankings", False)}
            status = _norm_status(m.get("status"), m.get("winnerPid"))
            add_match(
                ev_meta, p1, p2,
                round_raw=m.get("round") or "", round_zh=_round_label_zh(m.get("round")),
                slot=None, best_of=m.get("bestOf"), scheduled_utc=m.get("scheduledUtc"),
                status=status,
                score1=m.get("score1") if status != "pending" else None,
                score2=m.get("score2") if status != "pending" else None,
                winner_id=m.get("winnerPid") if status == "completed" else None,
                idx_in_event=i + 1,
            )

    # ---- 2) Masters 2027 Round 1 from invitationals.json (no re-fetch) -------
    masters_ev = None
    if invitationals_doc:
        masters_ev = next((e for e in (invitationals_doc.get("tripleCrown") or {}).get("events", []) if e.get("key") == "masters"), None)
    if masters_ev and masters_ev.get("rounds"):
        r1 = next((r for r in masters_ev["rounds"] if r.get("name") == "Round 1"), None)
        if r1 and r1.get("matches"):
            eid = masters_ev.get("eventId") or 2560
            ev_meta = _base_event_meta(
                eid, "masters", "masters", masters_ev.get("nameEn") or "Masters", masters_ev.get("nameZh") or "大师赛",
                "tripleCrown", masters_ev.get("start") or "", masters_ev.get("end") or "",
                masters_ev.get("venue") or "", masters_ev.get("city") or "", masters_ev.get("countryZh") or "",
                masters_ev.get("sourceUrl"), masters_ev.get("pageGeneratedAt"), None,
            )
            events_meta[eid] = ev_meta
            for i, m in enumerate(r1["matches"]):
                p1 = _player_obj(m.get("player1"))
                p2 = _player_obj(m.get("player2"))
                status = _norm_status(m.get("status"), m.get("winnerId"))
                add_match(
                    ev_meta, p1, p2,
                    round_raw="Round 1", round_zh="16 强",
                    slot=m.get("slot"), best_of=r1.get("bestOf"), scheduled_utc=m.get("scheduledUtc"),
                    status=status,
                    score1=m.get("score1") if status != "pending" else None,
                    score2=m.get("score2") if status != "pending" else None,
                    winner_id=m.get("winnerId") if status == "completed" else None,
                    idx_in_event=i + 1,
                )

    # ---- 3) German Masters 2027 held-over Round 1 from draws.json (no re-fetch) ----
    if draws_doc and draws_doc.get("mode") == "bracket" and draws_doc.get("parsed"):
        dev = draws_doc.get("event") or {}
        rounds = draws_doc.get("rounds") or []
        r1 = next((r for r in rounds if r.get("name") == "Round 1"), None)
        if r1 and r1.get("matches"):
            eid = dev.get("id") or 2763
            best_of = r1.get("bestOf")
            if best_of is None:
                # snooker.org omits "Best of N" on the held-over Round 1 header; inherit from the next round
                for later in sorted(rounds, key=lambda r: r.get("order", 0)):
                    if later.get("order", 0) > r1.get("order", -1) and later.get("bestOf"):
                        best_of = later["bestOf"]
                        break
            ev_meta = _base_event_meta(
                eid, dev.get("slug") or "german-masters", "german-masters",
                dev.get("nameEn") or "German Masters", dev.get("nameZh") or "德国大师赛", "ranking",
                dev.get("start") or "", dev.get("end") or "", dev.get("venue") or "", dev.get("city") or "",
                dev.get("countryZh") or "", dev.get("sourceUrl"), dev.get("pageGeneratedAt"), None,
            )
            events_meta[eid] = ev_meta
            for i, m in enumerate(r1["matches"]):
                if not m.get("scheduledUtc") or not m.get("player1") or not m.get("player2"):
                    continue
                p1 = _player_obj(m.get("player1"))
                p2 = _player_obj(m.get("player2"))
                status = _norm_status(m.get("status"), m.get("winnerId"))
                add_match(
                    ev_meta, p1, p2,
                    round_raw=r1.get("name") or "Round 1", round_zh="64 强",
                    slot=m.get("slot"), best_of=best_of, scheduled_utc=m.get("scheduledUtc"),
                    status=status,
                    score1=m.get("score1") if status != "pending" else None,
                    score2=m.get("score2") if status != "pending" else None,
                    winner_id=m.get("winnerId") if status == "completed" else None,
                    idx_in_event=i + 1,
                )

    # ---- event phases + ordering --------------------------------------------
    by_event: dict[Any, list[dict[str, Any]]] = {}
    for m in matches_out:
        by_event.setdefault(m["eventId"], []).append(m)
    for eid, ev in events_meta.items():
        ev["matchCount"] = len(by_event.get(eid, []))
        ev["status"] = event_phase(ev, by_event.get(eid, []), now_dt, today_bj)

    events_out = sorted(
        [ev for ev in events_meta.values() if ev["matchCount"] > 0],
        key=lambda e: (e.get("start") or "9999", e.get("id") or 0),
    )
    matches_out.sort(key=lambda m: (m.get("scheduledUtc") or "9999", m.get("eventId") or 0, m.get("id") or ""))

    return {
        "schemaVersion": 1,
        "season": {"code": season_code, "label": season_label(season_code) if season_code else ""},
        "generatedAtUtc": now_iso,
        "today": today_bj,
        "attribution": "Data source: snooker.org",
        "provider": "snooker-org-html-template24+invitationals+draws",
        "noteZh": None,
        "errorZh": None,
        "events": events_out,
        "matches": matches_out,
    }


def fallback_matches(bundle: Any, rankings: dict[str, Any] | None, ctx: dict[str, Any], error: str | None = None) -> dict[str, Any]:
    now_iso = ctx.get("built_at_iso") or ""
    now_dt = _parse_utc(now_iso) or datetime.now(timezone.utc)
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    season_code = getattr(bundle, "season", None) or ((rankings or {}).get("season") or {}).get("code") or 0
    return {
        "schemaVersion": 1,
        "season": {"code": season_code, "label": season_label(season_code) if season_code else ""},
        "generatedAtUtc": now_iso,
        "today": beijing_from_utc(now_iso)[:10],
        "attribution": "Data source: snooker.org",
        "provider": "fallback",
        "noteZh": None,
        "errorZh": error,
        "events": [],
        "matches": [],
    }
