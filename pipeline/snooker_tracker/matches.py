"""Build optional data/matches.json: concrete fixtures + finished/live scores for the schedule home.

Sources (low-frequency, cache-fallback, failure-isolated):
  1. snooker.org ``template=24`` upcoming-matches pages for active / near-term events
     (e.g. Championship League Group 1, event=2794), fetched via HtmlSource on the shared
     polite Fetcher; the provider abstraction reserves an ``api.snooker.org`` implementation
     (t=6 / t=7 / t=14 / t=15) for when the official API is approved.
  1b. The main event page (``?event=<id>``) of the same events, usually already fetched for
     invitationals / current_event / draws: its Results + Upcoming rows supply completed
     scores and winners.  Both sources are merged and de-duplicated by unordered player
     pair + round; the event page wins on scores/status, template=24 supplies kickoff
     times, round labels and Best-of.  Completed rows without a source kickoff time keep
     ``None`` time fields and are ordered at the end of their event group in source order.
  1c. ``template=21&event=<id>`` Live Scores (recent + ongoing + imminent), fetched only
     for events active today (``in_progress`` / ``today_start``).  Its in-play rows are
     overlaid on the base rows with priority ``completed > live > pending``; a final 3-x
     from Live Scores is kept even before the results/event pages archive it.  Bare
     server-local timestamps (``span.this-moddate``, "Last modified: ...") are ignored:
     only explicit ``...Z`` values in ``data-localtime-format`` spans are accepted, and a
     missing time is filled but a known UTC/Beijing kickoff time is never overwritten.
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


class HtmlTemplate21Provider(MatchScheduleProvider):
    """snooker.org ``template=21`` Live Scores (recent + ongoing + imminent matches)."""

    name = "snooker-html-template21"

    def cache_key(self, event_id: int) -> str:
        return f"match_live_{event_id}"

    def offline_name(self, event_id: int) -> str:
        return f"match_live{event_id}.html"

    def url(self, event_id: int) -> str:
        return f"{config.SNOOKER_RES_URL}?template=21&event={event_id}"

    def parse(self, html: str | bytes, event_id: int) -> dict[str, Any]:
        return parse.parse_live_scores(html)


class HtmlEventPageProvider(MatchScheduleProvider):
    """snooker.org main event page (``?event=<id>``): results + upcoming in one document."""

    name = "snooker-html-event-page"

    def cache_key(self, event_id: int) -> str:
        return f"match_event_page_{event_id}"

    def offline_name(self, event_id: int) -> str:
        return f"event{event_id}.html"

    def url(self, event_id: int) -> str:
        return f"{config.SNOOKER_RES_URL}?event={event_id}"

    def parse(self, html: str | bytes, event_id: int) -> dict[str, Any]:
        return parse.parse_event(html)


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
HTML_EVENT_PAGE_PROVIDER = HtmlEventPageProvider()
HTML_LIVE_PROVIDER = HtmlTemplate21Provider()


def event_active_today(ev: dict[str, Any], rows: list[dict[str, Any]], today_iso: str) -> bool:
    """True when the event is in progress / starts today (only then fetch template=21)."""
    if any(_norm_status(r.get("status")) == "live" for r in rows):
        return True
    start = ev.get("start") or ""
    end = ev.get("end") or start
    if not start:
        return False
    return ev.get("status") == "current" or (start <= today_iso <= end)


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


# ---------------------------------------------------------------------------
# Merge event-page results + template=24 upcoming fixtures
# ---------------------------------------------------------------------------

_ROUND_ALIASES = {
    "qf": "quarterfinals", "quarterfinal": "quarterfinals", "quarterfinals": "quarterfinals",
    "quarter final": "quarterfinals", "quarter finals": "quarterfinals",
    "sf": "semifinals", "semifinal": "semifinals", "semifinals": "semifinals",
    "semi final": "semifinals", "semi finals": "semifinals",
    "f": "final", "final": "final",
}


def _round_bucket(label: str | None) -> str:
    raw = re.sub(r"[^a-z0-9]+", " ", (label or "").lower()).strip()
    if not raw:
        return ""
    if raw == "group" or raw.startswith("grp") or raw.startswith("group "):
        return "group"
    m = re.match(r"r(?:ound)?\s*(\d+)$", raw)
    if m:
        return f"round {m.group(1)}"
    return _ROUND_ALIASES.get(raw, raw)


def _pair_pids(p1: dict[str, Any] | None, p2: dict[str, Any] | None) -> tuple[int, int] | None:
    if not p1 or not p2:
        return None
    try:
        a, b = int(p1.get("pid")), int(p2.get("pid"))
    except (TypeError, ValueError):
        return None
    return (a, b) if a <= b else (b, a)


def _match_round_key(round_label: str | None, p1: dict[str, Any] | None, p2: dict[str, Any] | None) -> tuple[str, tuple[int, int]] | None:
    pair = _pair_pids(p1, p2)
    if pair is None:
        return None
    return (_round_bucket(round_label), pair)


_STATUS_RANK = {"pending": 0, "live": 1, "completed": 2}


def _norm_template_row(m: dict[str, Any], order: int) -> dict[str, Any] | None:
    if not m.get("player1") or not m.get("player2"):
        return None
    status = _norm_status(m.get("status"), m.get("winnerPid"))
    return {
        "round": m.get("round") or "",
        "bestOf": m.get("bestOf"),
        "player1": m["player1"],
        "player2": m["player2"],
        "score1": m.get("score1"),
        "score2": m.get("score2"),
        "status": status,
        "winnerPid": m.get("winnerPid") if status == "completed" else None,
        "scheduledUtc": m.get("scheduledUtc"),
        "order": order,
    }


def _norm_doc_rows(doc: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Concrete fixture rows (template=24 / template=21 shape) in source order."""
    rows: list[dict[str, Any]] = []
    for i, m in enumerate((doc or {}).get("matches") or []):
        row = _norm_template_row(m, i)
        if row is not None:
            rows.append(row)
    return rows


def _norm_page_rows(page_doc: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Concrete rows (both players known) from a parsed main event page, in source order."""
    rows: list[dict[str, Any]] = []
    if not page_doc:
        return rows
    order = 0
    for rnd in page_doc.get("main") or []:
        round_name = rnd.get("name") or ""
        best_of = rnd.get("bestOf")
        for m in rnd.get("matches") or []:
            if not m.get("player1") or not m.get("player2"):
                continue  # TBD / placeholder rows carry no concrete fixture
            order += 1
            status = _norm_status(m.get("status"), m.get("winnerPid"))
            rows.append({
                "round": round_name,
                "bestOf": best_of,
                "player1": m["player1"],
                "player2": m["player2"],
                "score1": m.get("score1"),
                "score2": m.get("score2"),
                "status": status,
                "winnerPid": m.get("winnerPid") if status == "completed" else None,
                "scheduledUtc": m.get("scheduledUtc"),
                "order": order,
            })
    return rows


def _merge_page_and_template(t_rows: list[dict[str, Any]], p_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Merge main-event-page rows with template=24 rows (base pass, no live overlay)."""
    if not p_rows:
        out = [dict(r) for r in t_rows]
        for i, row in enumerate(out):
            row["order"] = i + 1
        return out
    if not t_rows:
        out = [dict(r) for r in p_rows]
        for i, row in enumerate(out):
            row["order"] = i + 1
        return out

    t_lookup: dict[tuple[str, tuple[int, int]], list[int]] = {}
    for idx, row in enumerate(t_rows):
        key = _match_round_key(row["round"], row["player1"], row["player2"])
        if key is not None:
            t_lookup.setdefault(key, []).append(idx)
    used: set[int] = set()
    group_label = next((r["round"] for r in t_rows if _round_bucket(r["round"]) == "group" and r.get("round")), None)
    group_best_of = next((r["bestOf"] for r in t_rows if _round_bucket(r["round"]) == "group" and r.get("bestOf")), None)

    merged: list[dict[str, Any]] = []
    for r in p_rows:
        bucket = _round_bucket(r["round"])
        key = _match_round_key(r["round"], r["player1"], r["player2"])
        tmpl = None
        if key is not None:
            for idx in t_lookup.get(key, []):
                if idx not in used:
                    used.add(idx)
                    tmpl = t_rows[idx]
                    break
        out = dict(r)
        out["winnerPid"] = r.get("winnerPid") if out["status"] == "completed" else None
        if tmpl is not None:
            if bucket == "group":
                if tmpl.get("round") and (r["round"] or "").strip().lower() == "group":
                    out["round"] = tmpl["round"]
                if out.get("bestOf") is None and tmpl.get("bestOf") is not None:
                    out["bestOf"] = tmpl["bestOf"]
            elif out.get("bestOf") is None and tmpl.get("bestOf") is not None:
                out["bestOf"] = tmpl["bestOf"]
            out["scheduledUtc"] = out.get("scheduledUtc") or tmpl.get("scheduledUtc")
            if out["status"] == "pending" and tmpl["status"] in ("live", "completed"):
                out["status"] = tmpl["status"]
                out["score1"], out["score2"] = tmpl["score1"], tmpl["score2"]
                out["winnerPid"] = tmpl["winnerPid"] if out["status"] == "completed" else None
                out["scheduledUtc"] = out.get("scheduledUtc") or tmpl.get("scheduledUtc")
            elif out["status"] in ("completed", "live") and (out.get("score1") is None or out.get("score2") is None):
                if tmpl["status"] != "pending" and tmpl.get("score1") is not None and tmpl.get("score2") is not None:
                    out["score1"], out["score2"] = tmpl["score1"], tmpl["score2"]
                    if out["status"] == "completed" and out.get("winnerPid") is None:
                        out["winnerPid"] = tmpl.get("winnerPid")
        elif bucket == "group":
            if group_label and (r["round"] or "").strip().lower() == "group":
                out["round"] = group_label
            if out.get("bestOf") is None and group_best_of is not None:
                out["bestOf"] = group_best_of
        merged.append(out)

    for idx, row in enumerate(t_rows):
        if idx not in used:
            merged.append(dict(row))

    for i, row in enumerate(merged):
        row["order"] = i + 1
    return merged


def merge_event_matches(template_doc: dict[str, Any] | None, page_doc: dict[str, Any] | None,
                        live_doc: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Merge event-page results + template=24 upcoming + template=21 live scores.

    Base rows (event page + template=24) are de-duplicated by unordered player pair + round
    bucket; the event page is authoritative for status/scores/winner, template=24 supplies
    kickoff times, round labels (e.g. ``Grp A``) and Best-of.  Template=21 Live Scores rows
    are then overlaid on the same key with status priority ``completed > live > pending``
    (a final 3-x from Live Scores wins even if the event/results pages are not archived
    yet).  For equal status the newer ``generatedAt`` supplies the score, so a stale cached
    live page can never downgrade a fresher score.  Base orientation is kept (scores and
    winner are flipped when the live row lists the players in reverse).  Known UTC kickoff
    times are never overwritten: template=21 can only fill a missing time from an explicit
    ``...Z`` ``data-localtime-format`` span.  Unmatched Live Scores rows are appended so
    in-play/completed matches missing from the other pages still surface.
    """
    t_rows = _norm_doc_rows(template_doc)
    p_rows = _norm_page_rows(page_doc)
    l_rows = _norm_doc_rows(live_doc)
    base = _merge_page_and_template(t_rows, p_rows)
    if not l_rows:
        return base
    if not base:
        out = [dict(r) for r in l_rows]
        for i, row in enumerate(out):
            row["order"] = i + 1
        return out

    page_ts = _parse_utc((page_doc or {}).get("generatedAt"))
    tmpl_ts = _parse_utc((template_doc or {}).get("generatedAt"))
    base_ts = page_ts or tmpl_ts
    live_ts = _parse_utc((live_doc or {}).get("generatedAt"))

    lookup: dict[tuple[str, tuple[int, int]], list[int]] = {}
    for idx, row in enumerate(base):
        key = _match_round_key(row.get("round"), row.get("player1"), row.get("player2"))
        if key is not None:
            lookup.setdefault(key, []).append(idx)
    used: set[int] = set()
    next_order = max((int(r.get("order") or 0) for r in base), default=0) + 1

    for lr in l_rows:
        key = _match_round_key(lr.get("round"), lr.get("player1"), lr.get("player2"))
        target_idx = None
        if key is not None:
            for idx in lookup.get(key, []):
                if idx not in used:
                    used.add(idx)
                    target_idx = idx
                    break
        l_status = lr["status"]
        if target_idx is None:
            row = dict(lr)
            row["order"] = next_order
            next_order += 1
            base.append(row)
            if key is not None:
                lookup.setdefault(key, []).append(len(base) - 1)
            continue

        b = base[target_idx]
        b1, b2 = b["player1"].get("pid"), b["player2"].get("pid")
        l1, l2 = lr["player1"].get("pid"), lr["player2"].get("pid")
        flip = not (l1 == b1 and l2 == b2)
        ls1, ls2 = (lr["score1"], lr["score2"]) if not flip else (lr["score2"], lr["score1"])
        # winnerPid is a player identity (not a side index), so it stays valid when orientation flips
        lw = lr.get("winnerPid")
        if l_status == "completed" and lw is None and ls1 is not None and ls2 is not None and ls1 != ls2:
            lw = b1 if ls1 > ls2 else b2

        # timezone safety: fill a missing kickoff time only from an explicit UTC t21 span
        if not b.get("scheduledUtc") and lr.get("scheduledUtc"):
            b["scheduledUtc"] = lr["scheduledUtc"]
        if b.get("bestOf") is None and lr.get("bestOf") is not None:
            b["bestOf"] = lr["bestOf"]
        if _round_bucket(b.get("round")) == "group" and (b.get("round") or "").strip().lower() == "group" and lr.get("round"):
            b["round"] = lr["round"]

        b_rank = _STATUS_RANK.get(b["status"], 0)
        l_rank = _STATUS_RANK.get(l_status, 0)
        take_scores = False
        if l_rank > b_rank:
            b["status"] = l_status
            take_scores = True
        elif l_rank == b_rank:
            if l_status == "live":
                # both live: fresher source wins (a cached older live page must not downgrade)
                take_scores = live_ts is None or base_ts is None or live_ts >= base_ts
            elif l_status == "completed":
                take_scores = live_ts is not None and (base_ts is None or live_ts >= base_ts)
        if take_scores:
            if ls1 is not None and ls2 is not None:
                b["score1"], b["score2"] = ls1, ls2
                if l_status == "completed":
                    b["winnerPid"] = lw
                elif l_status == "live":
                    b["winnerPid"] = None
            elif l_status == "completed" and lw is not None:
                b["winnerPid"] = lw
    return base


def event_phase(ev: dict[str, Any], ev_matches: list[dict[str, Any]], now_utc: datetime, today_bj: str) -> str:
    """精确赛事阶段：live > 已开球/已有赛果（进行中）> 今日未开赛 > 未开赛 / 已完赛。

    * 任一场 ``live`` → ``in_progress``（焦点对阵优先 live）；
    * 已有 ``completed`` 赛果 → ``in_progress``；直到全部场次完赛且赛历结束日已过才 ``completed``；
      因此「昨日已完赛 + 今日未开赛」的跨日赛事仍显示进行中，而不是退化成今日开赛；
    * 尚无赛果 → 首场 pending 开球时间已过则 ``in_progress``，否则按赛历给
      ``today_start`` / ``upcoming`` / ``completed``。
    """
    statuses = {m.get("status") for m in ev_matches}
    if "live" in statuses:
        return "in_progress"
    if "completed" in statuses:
        end = ev.get("end") or ""
        if statuses <= {"completed"} and end and end < today_bj:
            return "completed"
        return "in_progress"
    starts = [d for d in (_parse_utc(m.get("scheduledUtc")) for m in ev_matches if m.get("status") == "pending") if d is not None]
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
        if not p1 or not p2:
            return
        if status == "pending" and not scheduled_utc:
            return
        hm, d_bj, t_bj, _ = _beijing_parts(scheduled_utc)
        if not hm:
            if status == "pending":
                return
            # finished/live row whose source pages publish no kickoff time: keep null time fields
            scheduled_utc = None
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

    # ---- 1) active / near-term events: event page + template=24 + template=21 live ----
    match_events = getattr(bundle, "match_events", None) or {}
    match_event_pages = getattr(bundle, "match_event_pages", None) or {}
    match_live_events = getattr(bundle, "match_live_events", None) or {}
    event_ids: list[int] = []
    for src in (match_events, match_event_pages, match_live_events):
        for key in src:
            try:
                eid = int(key)
            except (TypeError, ValueError):
                continue
            if eid not in event_ids:
                event_ids.append(eid)
    for eid in event_ids:
        template_doc = match_events.get(str(eid)) or match_events.get(eid)
        page_doc = match_event_pages.get(str(eid)) or match_event_pages.get(eid)
        live_doc = match_live_events.get(str(eid)) or match_live_events.get(eid)
        raw_matches = merge_event_matches(template_doc, page_doc, live_doc)
        if not raw_matches:
            continue
        item = sched_by_id.get(eid)
        page_generated = (page_doc or {}).get("generatedAt") or (live_doc or {}).get("generatedAt") or (template_doc or {}).get("generatedAt")
        if item is not None:
            name_zh = item.get("nameZh") or f"Event {eid}"
            name_en = item.get("nameEn") or name_zh
            slug = item.get("slug") or event_slug(name_en)
            type_ = item.get("type") or ("ranking" if item.get("countsForRanking") else "invitational")
            stage_zh = _stage_zh_from_name(name_zh)
            ev_meta = _base_event_meta(
                eid, slug, slug, name_en, name_zh, type_, item.get("start") or "", item.get("end") or "",
                item.get("venue") or "", item.get("city") or "", item.get("countryZh") or "",
                f"https://www.snooker.org/res/index.asp?event={eid}", page_generated, stage_zh,
            )
        else:
            ev_meta = _base_event_meta(
                eid, "event", None, f"Event {eid}", f"赛事 {eid}", "invitational", "", "", "", "", "",
                f"https://www.snooker.org/res/index.asp?event={eid}", page_generated,
            )
        events_meta[eid] = ev_meta
        for i, m in enumerate(raw_matches):
            raw1, raw2 = m.get("player1"), m.get("player2")
            if not raw1 or not raw2:
                continue
            status = _norm_status(m.get("status"), m.get("winnerPid"))
            scheduled_utc = m.get("scheduledUtc")
            if status == "pending" and not scheduled_utc:
                continue  # undated pending fixture cannot be placed on the time rail
            i1 = idx.lookup(raw1.get("pid"), raw1.get("name"), raw1.get("countryClass"))
            i2 = idx.lookup(raw2.get("pid"), raw2.get("name"), raw2.get("countryClass"))
            p1 = {"id": i1["id"], "nameEn": i1["nameEn"], "nameZh": i1.get("nameZh"), "flag": i1.get("flag"),
                  "seed": raw1.get("seed"), "inRankings": i1.get("inRankings", False)}
            p2 = {"id": i2["id"], "nameEn": i2["nameEn"], "nameZh": i2.get("nameZh"), "flag": i2.get("flag"),
                  "seed": raw2.get("seed"), "inRankings": i2.get("inRankings", False)}
            score1 = m.get("score1") if status != "pending" else None
            score2 = m.get("score2") if status != "pending" else None
            winner_id = None
            if status == "completed":
                w_raw = m.get("winnerPid")
                if w_raw is not None:
                    if w_raw == raw1.get("pid") or w_raw == p1["id"]:
                        winner_id = p1["id"]
                    elif w_raw == raw2.get("pid") or w_raw == p2["id"]:
                        winner_id = p2["id"]
                if winner_id is None and score1 is not None and score2 is not None and score1 != score2:
                    winner_id = p1["id"] if score1 > score2 else p2["id"]
            add_match(
                ev_meta, p1, p2,
                round_raw=m.get("round") or "", round_zh=_round_label_zh(m.get("round")),
                slot=None, best_of=m.get("bestOf"), scheduled_utc=scheduled_utc,
                status=status, score1=score1, score2=score2,
                winner_id=winner_id, idx_in_event=i + 1,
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
            ev_start = ev_meta.get("start") or ""
            for i, m in enumerate(r1["matches"]):
                if not m.get("scheduledUtc") or not m.get("player1") or not m.get("player2"):
                    continue
                status = _norm_status(m.get("status"), m.get("winnerId"))
                if status == "completed" and ev_start and str(m.get("scheduledUtc"))[:10] < ev_start:
                    # qualifier round completed weeks before the main venue: keep it in the
                    # draw tree / results, but do not show it as a main-event recent match
                    continue
                p1 = _player_obj(m.get("player1"))
                p2 = _player_obj(m.get("player2"))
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
    event_rank = {ev["id"]: i for i, ev in enumerate(events_out)}

    def _match_sort_key(m: dict[str, Any]) -> tuple[Any, ...]:
        # per event: undated live rows lead, kickoff-sorted fixtures follow, undated completed last
        tail = str(m.get("id") or "").rsplit(":", 1)[-1]
        if m.get("scheduledUtc"):
            bucket = 1
        elif m.get("status") == "live":
            bucket = 0
        else:
            bucket = 2
        return (
            event_rank.get(m["eventId"], len(event_rank)),
            bucket,
            m.get("scheduledUtc") or "",
            int(tail) if tail.isdigit() else 0,
            tail,
        )

    matches_out.sort(key=_match_sort_key)

    return {
        "schemaVersion": 1,
        "season": {"code": season_code, "label": season_label(season_code) if season_code else ""},
        "generatedAtUtc": now_iso,
        "today": today_bj,
        "attribution": "Data source: snooker.org",
        "provider": (
            "api.snooker.org t=6/7/14/15 + invitationals + draws"
            if getattr(bundle, "mode", "") == "api"
            else "snooker-org-html-eventpage+template21+template24+invitationals+draws"
        ),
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
