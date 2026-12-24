"""Official api.snooker.org data source.

Normalises the official JSON API into the existing ``SourceBundle`` contract so the
ranking reconciliation / builders keep working unchanged:

    T35  ?rt=ProjectedMoneyRankings&s=<season>
    T42  ?rt=ProjectedEndOfSeasonMoneySeedings&s=<season>
    T43  ?rt=ProvOneYearMoneyRankings&s=<season>
    T31  ?rt=MoneyRankings&s=<season>  (+ ?rt=PrevMoneyRankings for the +/- deltas)
    calendar ?t=5&s=<season>&tr=main
    players  ?t=10&st=p|a&s=<season>   (7-day TTL cache)
    events   ?t=6&e=<event>            (skipped when the t=5 signature is unchanged)
    live     ?t=7&tr=main              ("" means no ongoing matches)
    upcoming ?t=14&tr=main
    results  ?t=15&ds=<days>&tr=main
    points   ?t=21&e=<event>           (current-season / previous-season events)
    rounds   ?t=12&s|e=...             (best-of / prize metadata, long TTL cache)

Derived fields that the API does not expose directly are computed with documented
formulas and recorded in ``meta.dataSource.notes`` — nothing is fabricated silently.
"""

from __future__ import annotations

import json
import re
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .. import config
from ..api_client import (
    ApiAuthError,
    ApiClient,
    ApiError,
    ApiNotConfigured,
    ApiResponseError,
    ApiUnavailable,
    sanitize_query,
    utc_iso,
)
from ..catalog import country_zh, event_short_zh, event_slug, event_zh, flag_code, normalize_country
from ..textutil import estimated_expiry, format_date_range_zh, parse_date_label_range, season_label
from .base import DataSource, SourceBundle, pick_draw_event, pick_in_progress_event

TBD_PLAYER_ID = 376  # snooker.org's "TBD" pseudo player observed in api.snooker.org payloads
PLAYERS_TTL = 7 * 86400
ROUND_INFO_TTL = 30 * 86400

ROUND_NAMES: dict[int, str] = {
    1: "Qual Round 1", 2: "Qual Round 2", 3: "Qual Round 3", 4: "Qual Round 4",
    5: "Qual Round 5", 6: "Qual Round 6", 20: "Qual Round 7", 21: "Qual Round 8",
    19: "Round Robin", 16: "Wildcard match",
    7: "Round 1", 8: "Round 2", 9: "Round 3", 10: "Round 4", 11: "Round 5", 12: "Round 6",
    13: "Quarterfinals", 14: "Semifinals", 15: "Final", 18: "Bronzefinal", 17: "Champion",
}

_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
_COUNTRY_CLASS = {
    "England": "eng", "Scotland": "sco", "Wales": "wal",
    "Northern Ireland": "nir", "N.Ireland": "nir", "N. Ireland": "nir",
}


def ascii_fold(text: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFKD", text or "") if not unicodedata.combining(ch))


def norm_name_tolerant(name: str) -> str:
    s = ascii_fold(name or "").replace("\u2019", "'").lower()
    return re.sub(r"\s+", " ", s).strip()


def names_compatible(a: str, b: str) -> bool:
    na, nb = norm_name_tolerant(a), norm_name_tolerant(b)
    if na == nb:
        return True
    ta, tb = na.split(), nb.split()
    if not ta or not tb or ta[-1] != tb[-1]:
        return False
    return len(ta) == len(tb) and ta[0][0] == tb[0][0]


def date_label_en(start: str, end: str) -> str:
    """'2026-12-14'/'2026-12-20' -> '14-20 Dec 2026' (parseable by estimated_expiry)."""
    try:
        s = datetime.strptime((start or "")[:10], "%Y-%m-%d")
        e = datetime.strptime((end or "")[:10], "%Y-%m-%d")
    except ValueError:
        return ""
    if s.year == e.year and s.month == e.month:
        return f"{s.day}-{e.day} {_MONTHS[s.month - 1]} {s.year}"
    if s.year == e.year:
        return f"{s.day} {_MONTHS[s.month - 1]} - {e.day} {_MONTHS[e.month - 1]} {s.year}"
    return f"{s.day} {_MONTHS[s.month - 1]} {s.year} - {e.day} {_MONTHS[e.month - 1]} {e.year}"


def _parse_utc(iso_z: str | None) -> datetime | None:
    if not iso_z:
        return None
    try:
        return datetime.strptime(iso_z, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _normalize_scheduled(value: Any) -> str | None:
    """Only explicit UTC timestamps are trusted; date-only values never become fake times."""
    raw = str(value or "").strip()
    m = re.match(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})Z$", raw)
    if not m:
        return None
    return f"{m.group(1)}T{m.group(2)}Z"


def _cell(kind: str, value: int | None, event_id: int | None, *, still_in: bool = False,
          champion: bool = False) -> dict[str, Any]:
    return {
        "raw": "" if value is None else str(value),
        "kind": kind,
        "value": None if value is None else int(value),
        "eventId": event_id,
        "prizeOnly": kind == "prize_only",
        "stillIn": bool(still_in),
        "champion": bool(champion),
    }


class ApiSource(DataSource):
    """Official api.snooker.org JSON API source (normalises into SourceBundle)."""

    name = "api"

    def __init__(
        self,
        *,
        cache_dir: Path | None = None,
        prev_data_dir: Path | None = None,
        today: str | None = None,
        client: ApiClient | None = None,
        note_extra: list[str] | None = None,
    ) -> None:
        self.cache_dir = Path(cache_dir) if cache_dir else config.API_CACHE_DIR
        self.prev_data_dir = Path(prev_data_dir) if prev_data_dir else config.DATA_DIR
        self.today = today or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        self.client = client or ApiClient(cache_dir=self.cache_dir)
        self.notes: list[str] = list(note_extra or [])
        self.used_queries: list[str] = []
        self._queries_seen: set[str] = set()
        self.now_iso = utc_iso()
        self.players: dict[int, dict[str, Any]] = {}
        self.state = self._load_state()
        self.prev_rankings, self.prev_one_year, self.prev_meta = self._load_prev()
        self._event_prizes = self._load_event_prizes()

    # -- local helpers ------------------------------------------------------
    def _load_state(self) -> dict[str, Any]:
        path = self.cache_dir / "event_state.json"
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                data.setdefault("t6", {})
                data.setdefault("t21", {})
                return data
        except (OSError, ValueError):
            pass
        return {"t6": {}, "t21": {}}

    def _save_state(self) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        path = self.cache_dir / "event_state.json"
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(path)

    def _load_prev(self) -> tuple[dict[str, Any] | None, dict[str, Any] | None, dict[str, Any] | None]:
        def read(name: str) -> dict[str, Any] | None:
            try:
                data = json.loads((self.prev_data_dir / name).read_text(encoding="utf-8"))
                return data if isinstance(data, dict) else None
            except (OSError, ValueError):
                return None
        return read("rankings.json"), read("one_year.json"), read("meta.json")

    def _load_event_prizes(self) -> dict[str, Any]:
        try:
            return json.loads((config.PIPELINE_DIR / "event_prizes.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {}

    def _use(self, query: str) -> None:
        if query not in self._queries_seen:
            self._queries_seen.add(query)
            self.used_queries.append(query)

    def _fetch(
        self,
        query: str,
        *,
        expect: type | tuple[type, ...] | None = (list, dict),
        ttl: float | None = None,
        force: bool = False,
        max_attempts: int | None = None,
        optional: bool = False,
        allow_empty_string: bool = False,
    ) -> Any:
        try:
            data = self.client.fetch(query, expect=expect, ttl=ttl, force=force, max_attempts=max_attempts)
        except ApiError as exc:
            if optional:
                self.notes.append(f"api endpoint {sanitize_query(query)} unavailable: {exc}")
                return None
            raise
        self._use(query)
        if allow_empty_string and data == "":
            return []
        if expect is not None and not isinstance(data, expect):
            msg = f"api endpoint {sanitize_query(query)} returned {type(data).__name__} instead of JSON list/object"
            if optional:
                self.notes.append(msg)
                return None
            raise ApiResponseError(msg)
        if isinstance(data, str) and optional:
            self.notes.append(f"api endpoint {sanitize_query(query)} returned an empty/invalid payload")
            return None
        return data

    def _cached_or_fetch(self, query: str, *, expect: type | tuple[type, ...] | None = (list, dict),
                         ttl: float | None = None, optional: bool = False, allow_empty_string: bool = False,
                         max_attempts: int | None = None) -> Any:
        if ttl is not None:
            age = self.client.cache_age(query)
            cached = self.client.read_cached(query)
            if cached is not None and age is not None and age < ttl:
                self._use(query)
                if allow_empty_string and cached == "":
                    return []
                if expect is None or isinstance(cached, expect):
                    return cached
        return self._fetch(query, expect=expect, ttl=None, optional=optional,
                           allow_empty_string=allow_empty_string, max_attempts=max_attempts)

    # -- players ------------------------------------------------------------
    def _load_players(self, season: int) -> None:
        pros = self._cached_or_fetch(f"t=10&st=p&s={season}", expect=list, ttl=PLAYERS_TTL)
        if not isinstance(pros, list) or len(pros) < 64:
            raise ApiResponseError(f"players list for season {season} is empty/truncated ({len(pros) if isinstance(pros, list) else 0})")
        amateurs = self._cached_or_fetch(f"t=10&st=a&s={season}", expect=list, ttl=PLAYERS_TTL, optional=True) or []
        players: dict[int, dict[str, Any]] = {}
        for p in [*pros, *(amateurs if isinstance(amateurs, list) else [])]:
            if isinstance(p, dict) and p.get("ID") is not None:
                players[int(p["ID"])] = p
        # fallback names from the previous published snapshot (covers unusual/new ids)
        for p in (self.prev_one_year or {}).get("players", []) or []:
            pid = p.get("id")
            if pid is not None and int(pid) not in players:
                players[int(pid)] = {
                    "ID": int(pid), "FullName": p.get("nameEn") or f"Player {pid}",
                    "Nationality": p.get("country") or "", "HighestRanking": 0,
                }
        for p in (self.prev_rankings or {}).get("players", []) or []:
            pid = p.get("id")
            if pid is not None and int(pid) not in players:
                players[int(pid)] = {
                    "ID": int(pid), "FullName": p.get("nameEn") or f"Player {pid}",
                    "Nationality": p.get("country") or "", "HighestRanking": p.get("highestCareer") or 0,
                }
        self.players = players

    def _player_name(self, p: dict[str, Any]) -> str:
        full = (p.get("FullName") or "").strip()
        if not full:
            parts = [p.get("FirstName") or "", p.get("MiddleName") or "", p.get("LastName") or ""]
            full = " ".join(x.strip() for x in parts if x and x.strip())
        return full

    def _player_or_tbd(self, pid: Any) -> dict[str, Any] | None:
        try:
            pid_i = int(pid or 0)
        except (TypeError, ValueError):
            pid_i = 0
        if pid_i <= 0 or pid_i == TBD_PLAYER_ID:
            return None
        p = self.players.get(pid_i)
        if p is None:
            return None
        name = self._player_name(p)
        if not name or name.strip().upper() == "TBD":
            return None
        country = normalize_country(p.get("Nationality") or "")
        return {
            "pid": pid_i,
            "name": name,
            "seed": None,
            "countryClass": _COUNTRY_CLASS.get(country),
        }

    def _player_record(self, pid: int) -> dict[str, Any]:
        p = self.players.get(pid) or {}
        raw_name = self._player_name(p) or f"Player {pid}"
        country = normalize_country(p.get("Nationality") or "")
        cclass = _COUNTRY_CLASS.get(country)
        return {
            "pid": pid,
            "name": raw_name,
            "country": country,
            "countryClass": cclass,
            "flag": flag_code(cclass, country),
            "countryZh": country_zh(country),
            "highestCareer": int(p.get("HighestRanking") or 0) or None,
        }

    # -- events / calendar --------------------------------------------------
    @staticmethod
    def _include_in_calendar(ev: dict[str, Any]) -> bool:
        etype = str(ev.get("Type") or "")
        stage = str(ev.get("Stage") or "").strip()
        eid = int(ev.get("ID") or 0)
        main = int(ev.get("Main") or 0)
        if etype == "Qualifying":
            return True
        if etype == "Ranking":
            return main == eid and stage == "F"
        if etype == "Invitational":
            # main invitational events + Championship League group stages
            return (main == eid and stage == "F") or (main != eid and stage == "Q")
        return False

    def _prize_for_event(self, ev: dict[str, Any]) -> int | None:
        slug = event_slug(ev.get("Name") or "")
        info = (self._event_prizes.get("events") or {}).get(slug or "")
        if info:
            for st in info.get("stages") or []:
                if st.get("key") == "champion":
                    return int(st.get("points") or 0) or None
        return None

    def _calendar_doc(self, payload: list[dict[str, Any]], season: int) -> dict[str, Any]:
        events: list[dict[str, Any]] = []
        rows = [ev for ev in payload if isinstance(ev, dict) and self._include_in_calendar(ev)]
        rows.sort(key=lambda ev: (str(ev.get("StartDate") or ""), str(ev.get("EndDate") or ""), int(ev.get("ID") or 0)))
        for idx, ev in enumerate(rows):
            start = str(ev.get("StartDate") or "")[:10]
            end = str(ev.get("EndDate") or "")[:10]
            if start <= self.today <= end:
                status = "current"
            elif start > self.today:
                status = "upcoming"
            else:
                status = "former"
            prize = self._prize_for_event(ev)
            events.append({
                "seq": idx + 1,
                "id": int(ev["ID"]),
                "name": str(ev.get("Name") or ""),
                "type": str(ev.get("Type") or ""),
                "start": start,
                "end": end,
                "dateLabel": date_label_en(start, end),
                "venue": str(ev.get("Venue") or ""),
                "city": str(ev.get("City") or ""),
                "country": str(ev.get("Country") or ""),
                "prizeFirst": prize or 0,
                "winnerPrize": prize,
                "numPlayers": int(ev.get("NumCompetitors") or 0) or None,
                "status": status,
                # keep the raw API row for signature/qualifier lookups (stripped in bulk docs)
                "_api": ev,
            })
        return {"generatedAt": self.now_iso, "season": season, "events": events}

    @staticmethod
    def _main_ranking_events(calendar: dict[str, Any]) -> list[dict[str, Any]]:
        return sorted(
            [e for e in calendar["events"] if e["type"] == "Ranking" and int(e.get("_api", {}).get("Main") or 0) == e["id"]],
            key=lambda e: (e["start"], e["end"], e["id"]),
        )

    @staticmethod
    def _qualifier_events_of(calendar: dict[str, Any], main_id: int) -> list[dict[str, Any]]:
        return [e for e in calendar["events"] if e["type"] == "Qualifying" and int(e.get("_api", {}).get("Main") or 0) == main_id]

    def _event_signature(self, cal_event: dict[str, Any], calendar: dict[str, Any]) -> list[int]:
        api_ev = cal_event.get("_api") or {}
        nums = [int(api_ev.get("NumUpcoming") or 0), int(api_ev.get("NumActive") or 0), int(api_ev.get("NumResults") or 0)]
        for q in self._qualifier_events_of(calendar, cal_event["id"]):
            qa = q.get("_api") or {}
            nums.extend([int(qa.get("NumUpcoming") or 0), int(qa.get("NumActive") or 0), int(qa.get("NumResults") or 0)])
        return nums

    def _event_ended(self, cal_event: dict[str, Any]) -> bool:
        return str(cal_event.get("end") or "") < self.today

    # -- event matches (t=6) -------------------------------------------------
    def _event_matches_raw(self, cal_event: dict[str, Any], calendar: dict[str, Any],
                           *, optional: bool = True, force_refresh: bool = False) -> list[dict[str, Any]] | None:
        eid = int(cal_event["id"])
        query = f"t=6&e={eid}"
        sig = self._event_signature(cal_event, calendar)
        ended = self._event_ended(cal_event)
        cached = self.client.read_cached(query)
        entry = (self.state.get("t6") or {}).get(str(eid))
        if cached is not None and entry and entry.get("sig") == sig and not force_refresh:
            if isinstance(cached, list):
                self._use(query)
                return [m for m in cached if isinstance(m, dict)]
        if cached is not None and ended and entry and entry.get("finalized") and not force_refresh:
            if isinstance(cached, list):
                self._use(query)
                return [m for m in cached if isinstance(m, dict)]
        api_ev = cal_event.get("_api") or {}
        has_any = any(int(api_ev.get(k) or 0) > 0 for k in ("NumUpcoming", "NumActive", "NumResults"))
        if not has_any and all(sig[i] == 0 for i in range(0, len(sig), 3)):
            return None  # empty event (e.g. a future Championship League group): no request
        try:
            data = self.client.fetch(query, expect=list, max_attempts=None if not optional else 1)
        except ApiError as exc:
            if optional:
                self.notes.append(f"event matches {eid} unavailable: {exc}")
                if isinstance(cached, list):
                    self._use(query)
                    return [m for m in cached if isinstance(m, dict)]
                return None
            raise
        self._use(query)
        self.state.setdefault("t6", {})[str(eid)] = {"sig": sig, "finalized": ended}
        self._save_state()
        return [m for m in data if isinstance(m, dict)]

    # -- ranking lists -------------------------------------------------------
    def _rank_list(self, ranking_type: str, season: int, *, optional: bool = False,
                   min_rows: int = 2) -> list[dict[str, Any]] | None:
        query = f"rt={ranking_type}&s={season}"
        data = self._fetch(query, expect=None, optional=optional, allow_empty_string=True)
        if data is None:
            return None
        if not isinstance(data, list) or len(data) < min_rows:
            msg = f"ranking type {ranking_type} (season {season}) returned an empty/invalid list"
            if optional:
                self.notes.append(msg)
                return None
            raise ApiResponseError(msg)
        rows = [r for r in data if isinstance(r, dict) and r.get("PlayerID") is not None]
        if len(rows) < min_rows:
            msg = f"ranking type {ranking_type} (season {season}) has too few valid rows ({len(rows)})"
            if optional:
                self.notes.append(msg)
                return None
            raise ApiResponseError(msg)
        return rows

    @staticmethod
    def _rank_rows(data: list[dict[str, Any]]) -> dict[int, dict[str, Any]]:
        return {int(r["PlayerID"]): r for r in data}

    # -- points per event (t=21) --------------------------------------------
    def _event_points(self, query: str) -> dict[int, int] | None:
        data = self._fetch(query, expect=None, optional=True, allow_empty_string=True, max_attempts=1)
        if not isinstance(data, list):
            return None
        out: dict[int, int] = {}
        for row in data:
            if isinstance(row, dict) and row.get("Player") is not None:
                try:
                    out[int(row["Player"])] = int(row.get("Points") or 0)
                except (TypeError, ValueError):
                    continue
        return out or None

    # -- prev snapshot bootstrap --------------------------------------------
    def _prev_season_ok(self, season: int) -> bool:
        if not self.prev_rankings or not self.prev_meta:
            return False
        try:
            return int(((self.prev_rankings.get("season") or {}).get("code"))) == int(season)
        except (TypeError, ValueError):
            return False

    def _bootstrap_prev2(self, season: int, active_slug: str | None,
                         prev2_api_events: list[dict[str, Any]]) -> dict[str, Any] | None:
        """Rebuild the season-2 end-of-season list from the previous published aggregate.

        api.snooker.org ``?t=21`` only serves the current/previous season, so the
        two-years-ago per-event points come from the last published snapshot (which
        already passed the £0 reconciliation) instead of re-scraping HTML.
        """
        if not self._prev_season_ok(season) or not self.prev_rankings or not self.prev_meta:
            return None
        prev_active = ((self.prev_rankings.get("currentEvent") or {}).get("slug"))
        if not prev_active or prev_active != active_slug:
            return None
        api_by_slug = {event_slug(e.get("Name") or ""): e for e in prev2_api_events if event_slug(e.get("Name") or "")}
        prev_cols = (self.prev_meta.get("prevColumns") or {})
        headers: list[dict[str, Any]] = []
        for key, meta in sorted(prev_cols.items(), key=lambda kv: (kv[1].get("colIndex", 0), kv[0])):
            api_ev = api_by_slug.get(key) or {}
            event_id = int(api_ev.get("ID") or meta.get("eventId") or 0) or None
            if event_id is None:
                continue
            headers.append({
                "code": str(api_ev.get("ValueType") or meta.get("code") or ""),
                "title": f"{api_ev.get('ValueType') or meta.get('code') or ''} {api_ev.get('Name') or meta.get('nameEn') or ''} ({date_label_en(api_ev.get('StartDate', ''), api_ev.get('EndDate', '')) or meta.get('dateLabel', '')})",
                "nameEn": str(api_ev.get("Name") or meta.get("nameEn") or ""),
                "dateLabel": date_label_en(api_ev.get("StartDate", ""), api_ev.get("EndDate", "")) or str(meta.get("dateLabel") or ""),
                "_slug": key,
                "_eventId": event_id,
            })
        if not any(h["_slug"] == active_slug for h in headers):
            return None
        prev_events = self.prev_rankings.get("events") or []
        rows: list[dict[str, Any]] = []
        for pp in self.prev_rankings.get("players") or []:
            pid = int(pp["id"])
            rec = self._player_record(pid)
            def_by_slug = {}
            for i, ev in enumerate(prev_events):
                if i < len(pp.get("defending") or []) and ev.get("slug"):
                    def_by_slug[ev["slug"]] = pp["defending"][i]
            cells = []
            for h in headers:
                slug = h["_slug"]
                if slug == active_slug:
                    val = int(pp.get("activeDefending") or 0)
                    kind = pp.get("activeDefendingKind") or ("points" if val > 0 else "zero")
                    if kind in ("points",) and val == 0:
                        kind = "zero"
                elif slug in def_by_slug:
                    d = def_by_slug[slug] or {}
                    kind = d.get("kind") or "points"
                    if kind == "reset":
                        # the published snapshot zeroed reset players but kept the original
                        # season-2 amount in oldPoints; restore it so reconciliation re-derives
                        # the reset from the £0 identity exactly as before
                        val = int(d.get("oldPoints") or 0)
                        kind = "points" if val > 0 else "blank"
                    elif kind == "carryover":
                        # carry-over overrides are re-applied from overrides.json during
                        # reconciliation; the historical table itself had no such cell
                        val, kind = 0, "blank"
                    elif kind in ("blank", "collapsed"):
                        val, kind = 0, "blank"
                    else:
                        val = int(d.get("points") or 0)
                        if kind not in ("points", "zero", "prize_only"):
                            kind = "points" if val > 0 else "zero"
                else:
                    val, kind = 0, "blank"
                if kind in ("blank", "collapsed"):
                    val, kind = 0, "blank"
                cells.append(_cell(kind, val, h["_eventId"]))
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": None, "currentRank": None, "currentSeeding": None, "seeding": None,
                "total": None, "change": 0, "cells": cells, "star": False,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": False, "insideCutoff": False},
            })
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {
            "generatedAt": self.now_iso, "season": season - 2,
            "title": f"Projected End of Season Money Seedings {season_label(season - 2)}",
            "info": "season-2 defending columns bootstrapped from the previous published snapshot",
            "events": events_out, "rows": rows,
        }

    def _bootstrap_prev1(self, season: int, prev1_api_events: list[dict[str, Any]]) -> dict[str, Any] | None:
        """Rebuild season-1 historical columns (next-season preview) from the previous snapshot."""
        if not self._prev_season_ok(season) or not self.prev_rankings:
            return None
        prev_next = (self.prev_rankings.get("nextSeason") or {}).get("events") or []
        if not prev_next:
            return None
        prev_by_slug: dict[str, int] = {}
        for idx, ev in enumerate(prev_next):
            slug = ev.get("slug") or event_slug(ev.get("nameEn") or "")
            if slug and slug not in prev_by_slug:
                prev_by_slug[slug] = idx
        api_by_slug = {}
        for ev in prev1_api_events:
            slug = event_slug(ev.get("Name") or "")
            if slug and slug not in api_by_slug:
                api_by_slug[slug] = ev
        headers = []
        for ev in sorted(prev1_api_events, key=lambda e: (str(e.get("StartDate") or ""), int(e.get("ID") or 0))):
            slug = event_slug(ev.get("Name") or "")
            if not slug:
                continue
            hidx = prev_by_slug.get(slug)
            event_id = int(ev["ID"])
            headers.append({
                "code": str(ev.get("ValueType") or ""),
                "title": f"{ev.get('ValueType') or ''} {ev.get('Name') or ''} ({date_label_en(ev.get('StartDate', ''), ev.get('EndDate', ''))})",
                "nameEn": str(ev.get("Name") or ""),
                "dateLabel": date_label_en(ev.get("StartDate", ""), ev.get("EndDate", "")),
                "_slug": slug, "_eventId": event_id, "_prev_index": hidx,
            })
        if not any(h["_prev_index"] is not None for h in headers):
            return None
        rows = []
        for pp in self.prev_rankings.get("players") or []:
            pid = int(pp["id"])
            rec = self._player_record(pid)
            next_def = pp.get("nextDefending") or []
            cells = []
            for h in headers:
                idx = h["_prev_index"]
                if idx is not None and idx < len(next_def):
                    d = next_def[idx] or {}
                    val = int(d.get("points") or 0)
                    kind = d.get("kind") or ("points" if val > 0 else "zero")
                else:
                    val, kind = 0, "blank"
                if kind in ("blank", "collapsed"):
                    val, kind = 0, "blank"
                cells.append(_cell(kind, val, h["_eventId"]))
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": None, "currentRank": None, "currentSeeding": None, "seeding": None,
                "total": None, "change": 0, "cells": cells, "star": False,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": False, "insideCutoff": False},
            })
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {
            "generatedAt": self.now_iso, "season": season - 1,
            "title": f"One-Year Money Rankings {season_label(season - 1)}",
            "info": "season-1 historical columns bootstrapped from the previous published snapshot",
            "events": events_out, "rows": rows,
        }

    # -- previous published flags -------------------------------------------
    def _prev_flags(self, season: int) -> dict[str, Any]:
        out: dict[str, Any] = {"newcomers": set(), "champions": {}, "official": {}, "one_year_prev": {}}
        if not self._prev_season_ok(season):
            return out
        if self.prev_rankings:
            out["newcomers"] = {int(p["id"]) for p in (self.prev_rankings.get("players") or []) if p.get("isNewcomer")}
        if self.prev_one_year:
            evs = self.prev_one_year.get("events") or []
            for p in self.prev_one_year.get("players") or []:
                pid = p.get("id")
                for idx in p.get("championCols") or []:
                    if 0 <= idx < len(evs) and evs[idx].get("eventId") is not None:
                        out["champions"][int(evs[idx]["eventId"])] = int(pid)
        return out

    # -- main entry ---------------------------------------------------------
    def collect(self, fetcher=None) -> SourceBundle:  # noqa: ARG002 - interface parity
        if not self.client.configured():
            raise ApiNotConfigured(
                f"official API requires an approved X-Requested-By header; set {config.API_REQUESTED_BY_ENV} "
                "(apply via webmaster@snooker.org). No request was sent."
            )
        today = self.today
        season_info = self._cached_or_fetch("t=20", expect=list)
        season = None
        if isinstance(season_info, list) and season_info and isinstance(season_info[0], dict):
            season = int(season_info[0].get("CurrentSeason") or 0)
        if not season:
            raise ApiResponseError("could not determine current season from ?t=20")

        ev_cur_raw = self._cached_or_fetch(f"t=5&s={season}&tr=main", expect=list)
        if not isinstance(ev_cur_raw, list) or not ev_cur_raw:
            raise ApiResponseError(f"events list for season {season} is empty")
        ev_next_raw = self._cached_or_fetch(f"t=5&s={season + 1}&tr=main", expect=list, optional=True) or []
        ev_prev2_raw = self._cached_or_fetch(f"t=5&s={season - 2}&tr=main", expect=list, ttl=30 * 86400, optional=True) or []
        ev_prev1_raw = self._cached_or_fetch(f"t=5&s={season - 1}&tr=main", expect=list, ttl=30 * 86400, optional=True) or []

        self._load_players(season)
        cal_cur = self._calendar_doc(ev_cur_raw, season)
        cal_next = self._calendar_doc(ev_next_raw, season + 1)
        cal_prev2 = self._calendar_doc(ev_prev2_raw, season - 2) if ev_prev2_raw else {"events": []}
        cal_prev1 = self._calendar_doc(ev_prev1_raw, season - 1) if ev_prev1_raw else {"events": []}
        prev2_main_events = [e["_api"] for e in cal_prev2["events"] if e["type"] == "Ranking" and int(e["_api"].get("Main") or 0) == e["id"]]
        prev1_main_events = [e["_api"] for e in cal_prev1["events"] if e["type"] == "Ranking" and int(e["_api"].get("Main") or 0) == e["id"]]

        # ranking lists (current season)
        projected = self._rank_list("ProjectedMoneyRankings", season)
        projected_eos = self._rank_list("ProjectedEndOfSeasonMoneySeedings", season)
        official_list = self._rank_list("MoneyRankings", season)
        # T43 (Provisional World Grand Prix Rankings) includes the active event's provisional
        # points → ProvOneYearMoneyRankings (plain OneYearMoneyRankings excludes them)
        one_year_list = self._rank_list("ProvOneYearMoneyRankings", season)
        prev_official = self._rank_list("PrevMoneyRankings", season, optional=True)
        prev_one_year = self._rank_list("PrevOneYearMoneyRankings", season, optional=True)
        assert projected is not None and projected_eos is not None and official_list is not None and one_year_list is not None
        if len(projected) < config.MIN_PLAYERS or len(projected_eos) < config.MIN_PLAYERS:
            raise ApiResponseError(f"ranking lists are truncated: projected={len(projected)} eos={len(projected_eos)}")
        if len(one_year_list) < config.MIN_ONE_YEAR_PLAYERS:
            raise ApiResponseError(f"one-year ranking list is truncated: {len(one_year_list)} rows")

        # active event: first main ranking event whose end date is today or later
        main_rank_cal = self._main_ranking_events(cal_cur)
        future_or_current = [e for e in main_rank_cal if e["end"] >= today]
        active_cal = future_or_current[0] if future_or_current else None
        active_slug = event_slug(active_cal["name"]) if active_cal else None
        active_id = int(active_cal["id"]) if active_cal else None

        # events up to (and including) the active event → one-year / EOS columns
        season_events = [e for e in main_rank_cal if active_cal is None or e["start"] <= active_cal["start"]]
        if active_cal is not None and active_cal not in season_events:
            season_events.append(active_cal)

        prev_flags = self._prev_flags(season)
        newcomers: set[int] = set(prev_flags["newcomers"])
        champions: dict[int, int] = dict(prev_flags["champions"])

        # -- fetch event matches needed for still-in / draws / invitationals --
        inv_cal_events = [e for e in cal_cur["events"] if e["type"] == "Invitational"]
        in_progress = pick_in_progress_event(cal_cur, today)
        draw_cal = pick_draw_event(cal_cur, {"events": []}, today)
        if active_cal is not None:
            # active column event is the primary draw candidate
            draw_cal = active_cal

        # Cache of converted event docs + raw matches
        raw_matches_by_event: dict[int, list[dict[str, Any]]] = {}
        event_docs: dict[int, dict[str, Any]] = {}
        round_info = self._round_info_index(season)

        def ensure_event(eid: int) -> list[dict[str, Any]] | None:
            if eid in raw_matches_by_event:
                return raw_matches_by_event[eid]
            cal_ev = next((e for e in cal_cur["events"] if int(e["id"]) == eid), None)
            if cal_ev is None:
                cal_ev = next((e for e in cal_prev1["events"] if int(e["id"]) == eid), None) or next(
                    (e for e in cal_prev2["events"] if int(e["id"]) == eid), None)
            if cal_ev is None:
                return None
            matches = self._event_matches_raw(cal_ev, cal_cur if cal_ev is not cal_prev1 and cal_ev is not cal_prev2 else
                                              (cal_prev1 if cal_ev in cal_prev1["events"] else cal_prev2))
            if matches is None:
                return None
            raw_matches_by_event[eid] = matches
            return matches

        def event_doc(eid: int, *, include_qualifiers: bool = True) -> dict[str, Any] | None:
            if eid in event_docs:
                return event_docs[eid]
            cal_ev = next((e for e in cal_cur["events"] if int(e["id"]) == eid), None)
            if cal_ev is None:
                return None
            matches: list[dict[str, Any]] = []
            main_matches = ensure_event(eid)
            if main_matches:
                matches.extend(main_matches)
            if include_qualifiers:
                # qualifier rounds (incl. held-over main-venue matches) belong to the main bracket
                for q_ev in self._qualifier_events_of(cal_cur, eid):
                    q_api = q_ev.get("_api") or {}
                    if self._event_ended(q_ev) or any(int(q_api.get(k) or 0) > 0 for k in ("NumResults", "NumActive", "NumUpcoming")):
                        q_matches = ensure_event(int(q_ev["id"]))
                        if q_matches:
                            matches.extend(q_matches)
            if not matches:
                return None
            doc = self._build_event_doc(cal_ev["name"], cal_ev["id"], matches, round_info.get(eid, {}))
            event_docs[eid] = doc
            return doc

        # active event (+ its qualifier event) matches for still-in computation
        active_matches: list[dict[str, Any]] = []
        if active_cal is not None:
            m_main = ensure_event(active_id)
            if m_main:
                active_matches.extend(m_main)
            for q_ev in self._qualifier_events_of(cal_cur, active_id):
                q_matches = ensure_event(int(q_ev["id"]))
                if q_matches:
                    active_matches.extend(q_matches)
        still_in_set = self._still_in_set(active_matches)

        # -- per-event points (t=21) for current-season events -----------------
        prev_one_year_maps = self._prev_one_year_maps(season)
        points_by_event: dict[int, dict[int, int]] = {}
        for ev in season_events:
            eid = int(ev["id"])
            query = f"t=21&e={eid}"
            is_active = active_id is not None and eid == active_id
            ended = self._event_ended(ev)
            pts = self._event_points_current(ev, cal_cur, query, is_active=is_active, ended=ended,
                                             bootstrap_map=prev_one_year_maps.get(eid))
            points_by_event[eid] = pts or {}

        # -- champions from finished matches / recent results ------------------
        champions.update(self._champions_from_matches(raw_matches_by_event))

        # recent results / upcoming / live (t=15, t=14, t=7)
        t15 = self._fetch("t=15&ds=2&tr=main", expect=list, optional=True) or []
        t14 = self._fetch("t=14&tr=main", expect=list, optional=True) or []
        t7 = self._fetch("t=7&tr=main", expect=None, optional=True, allow_empty_string=True) or []
        if not isinstance(t15, list):
            t15 = []
        if not isinstance(t14, list):
            t14 = []
        if not isinstance(t7, list):
            t7 = []
        champions.update(self._champions_from_matches({0: [m for m in t15 if isinstance(m, dict)]}))

        # -- build synthetic ranking documents ---------------------------------
        provisional = self._build_provisional(cal_cur, active_cal, season, projected, official_list, one_year_list,
                                              points_by_event, still_in_set, newcomers)
        end_of_season = self._build_eos(cal_cur, season_events, projected_eos, points_by_event, still_in_set, champions, newcomers)
        one_year = self._build_one_year(season_events, one_year_list, prev_one_year, points_by_event, still_in_set, champions, newcomers)
        official = self._build_official(season, cal_cur, official_list, prev_official)
        prev2_doc = self._bootstrap_prev2(season, active_slug, prev2_main_events)
        initialised_from = "previous snapshot" if prev2_doc is not None else "api"
        if prev2_doc is None:
            prev2_doc = self._build_prev2_from_api(season, active_slug, cal_prev2, projected)
        prev1_doc = self._bootstrap_prev1(season, prev1_main_events)
        if prev1_doc is None:
            prev1_doc = self._build_prev1_from_api(season, cal_prev1)

        # -- invitational event docs -------------------------------------------
        invitational_events: dict[str, dict[str, Any]] = {}
        for ev in inv_cal_events:
            eid = int(ev["id"])
            api_ev = ev.get("_api") or {}
            is_empty = all(int(api_ev.get(k) or 0) == 0 for k in ("NumUpcoming", "NumActive", "NumResults"))
            doc = event_doc(eid, include_qualifiers=False) if not is_empty else None
            if doc:
                invitational_events[str(eid)] = doc

        # -- current event page (in-progress ranking event only) ---------------
        current_event = None
        current_event_id = None
        if in_progress is not None and in_progress.get("id"):
            current_event_id = int(in_progress["id"])
            current_event = event_doc(current_event_id)
            if current_event is None:
                self.notes.append(f"in-progress event {current_event_id} match page unavailable")

        # -- draw event doc -----------------------------------------------------
        draw_event = None
        draw_event_id = None
        draw_error = None
        if draw_cal is not None and draw_cal.get("id"):
            draw_event_id = int(draw_cal["id"])
            from ..catalog import event_slug as _slug
            from ..draws import RANDOM_DRAW_SLUGS
            if _slug(draw_cal.get("name", "")) in RANDOM_DRAW_SLUGS:
                draw_event_id = None
            else:
                draw_event = event_doc(draw_event_id)
                if draw_event is None:
                    draw_error = "签表数据暂不可用（仅按名额上限校验）"

        # -- match docs for active / near-term events ---------------------------
        from ..matches import pick_match_events
        match_events: dict[str, dict[str, Any]] = {}
        match_event_pages: dict[str, dict[str, Any]] = {}
        match_live_events: dict[str, dict[str, Any]] = {}
        picked = pick_match_events(cal_cur, today)
        picked_ids = {int(ev["id"]) for ev in picked}
        t14_by_event: dict[int, list[dict[str, Any]]] = {}
        for m in t14:
            if isinstance(m, dict) and m.get("EventID") is not None:
                t14_by_event.setdefault(int(m["EventID"]), []).append(m)
        t15_by_event: dict[int, list[dict[str, Any]]] = {}
        for m in t15:
            if isinstance(m, dict) and m.get("EventID") is not None:
                t15_by_event.setdefault(int(m["EventID"]), []).append(m)
        t7_by_event: dict[int, list[dict[str, Any]]] = {}
        for m in t7:
            if isinstance(m, dict) and m.get("EventID") is not None:
                t7_by_event.setdefault(int(m["EventID"]), []).append(m)

        for ev in picked:
            eid = int(ev["id"])
            ev_name = ev["name"]
            # event page / main matches (results + pending) — cached via signature
            matches = ensure_event(eid)
            if matches:
                page_doc = self._build_event_doc(ev_name, eid, matches, round_info.get(eid, {}))
                match_event_pages[str(eid)] = page_doc
            # template=24 style upcoming fixtures from t=14
            up_rows = t14_by_event.get(eid, [])
            if up_rows:
                mdoc = self._fixture_doc(ev_name, up_rows, round_info.get(eid, {}))
                if mdoc["matches"]:
                    match_events[str(eid)] = mdoc
            # template=21 style live scores = recent results + ongoing + imminent
            live_rows = [*t15_by_event.get(eid, []), *t7_by_event.get(eid, []), *up_rows]
            if live_rows:
                ldoc = self._fixture_doc(ev_name, live_rows, round_info.get(eid, {}), live=True)
                if ldoc["matches"]:
                    match_live_events[str(eid)] = ldoc

        # strip internal _api markers from calendar docs before handing to builders
        for cal in (cal_cur, cal_next):
            for e in cal["events"]:
                e.pop("_api", None)

        docs_meta = [m for m in (self.client.doc_meta(q) for q in self.used_queries) if m]
        notes = list(self.notes)
        notes.append("字段派生说明：名次/积分变动由 MoneyRankings/PrevMoneyRankings 差值推算；"
                     "liveChange=liveTotal-officialTotal；rankChange=officialRank-provisionalRank；"
                     "seeding=officialRank；isCareerHigh=provisionalRank<HighestRanking；"
                     "officialUpdatedAt 取最近已完赛排名赛结束日（API 不提供页面生成时间）；"
                     "联赛历史待扣列在冷缓存时由上一版已发布聚合数据初始化（API t=21 仅覆盖当前/上一赛季）。")
        notes.append("API 不提供的字段已安全退化：tourCardSafe/onCutoff=false，0* 与普通 0 分不作区分；"
                     "赛事奖金仅在本地 event_prizes.json 有档位时填充，否则为空。")

        bundle = SourceBundle(
            mode="api",
            season=season,
            provisional=provisional,
            end_of_season=end_of_season,
            one_year=one_year,
            prev2_end_of_season=prev2_doc,
            prev1_one_year=prev1_doc,
            official=official,
            calendar_current=cal_cur,
            calendar_next=cal_next,
            current_event=current_event,
            current_event_id=current_event_id,
            docs=docs_meta,
            notes=notes,
            api_adapter={
                "configured": True,
                "reachable": True,
                "status": "reachable",
                "headerEnv": config.API_REQUESTED_BY_ENV,
                "endpoints": [
                    "?t=20", "?t=5&s=<season>&tr=main", "?t=6&e=<event>", "?t=7&tr=main",
                    "?t=10&st=p|a&s=<season>", "?t=12&s|e=...", "?t=14&tr=main", "?t=15&ds=2&tr=main",
                    "?t=21&e=<event>", "?rt=ProjectedMoneyRankings&s=<season>",
                    "?rt=ProjectedEndOfSeasonMoneySeedings&s=<season>", "?rt=ProvOneYearMoneyRankings&s=<season>",
                    "?rt=MoneyRankings&s=<season>", "?rt=PrevMoneyRankings&s=<season>",
                ],
                "initialisedFrom": initialised_from,
            },
            prev1_end_of_season=prev1_doc,
            invitational_events=invitational_events,
            draw_event=draw_event,
            draw_event_id=draw_event_id,
            draw_error=draw_error,
            match_events=match_events,
            match_event_pages=match_event_pages,
            match_live_events=match_live_events,
        )
        return bundle

    # -- current event points with signature cache ---------------------------
    def _event_points_current(self, ev: dict[str, Any], calendar: dict[str, Any], query: str,
                              *, is_active: bool, ended: bool, bootstrap_map: dict[int, int] | None) -> dict[int, int] | None:
        eid = int(ev["id"])
        sig = self._event_signature(ev, calendar)
        cached = self.client.read_cached(query)
        entry = (self.state.get("t21") or {}).get(str(eid))
        if not is_active and ended:
            if cached is not None:
                # unchanged signature / already finalized / legacy cache without state → reuse
                if entry is None or entry.get("finalized") or entry.get("sig") == sig:
                    self._use(query)
                    return self._points_from_rows(cached)
                # cached while the event was still live and the event has since finished:
                # fall through to one final refresh
            elif bootstrap_map is not None:
                self.notes.append(
                    f"event {eid} ({ev.get('name')}) per-event points seeded from previous published snapshot "
                    "(API raw cache cold)"
                )
                return bootstrap_map
            else:
                return None
        if not is_active and not ended and not self._has_points_activity(ev, calendar):
            return None
        data = self._fetch(query, expect=None, optional=not is_active, allow_empty_string=True,
                           max_attempts=None if is_active else 1)
        if not isinstance(data, list):
            if cached is not None:
                self._use(query)
                return self._points_from_rows(cached)
            return None
        self.state.setdefault("t21", {})[str(eid)] = {"sig": sig, "finalized": ended}
        self._save_state()
        return self._points_from_rows(data)

    @staticmethod
    def _points_from_rows(rows: Any) -> dict[int, int]:
        out: dict[int, int] = {}
        if isinstance(rows, list):
            for row in rows:
                if isinstance(row, dict) and row.get("Player") is not None:
                    try:
                        out[int(row["Player"])] = int(row.get("Points") or 0)
                    except (TypeError, ValueError):
                        continue
        return out

    def _has_points_activity(self, ev: dict[str, Any], calendar: dict[str, Any]) -> bool:
        if ev["start"] <= self.today <= ev["end"]:
            return True
        api_ev = ev.get("_api") or {}
        if any(int(api_ev.get(k) or 0) > 0 for k in ("NumResults", "NumActive")):
            return True
        for q in self._qualifier_events_of(calendar, ev["id"]):
            qa = q.get("_api") or {}
            if any(int(qa.get(k) or 0) > 0 for k in ("NumResults", "NumActive")):
                return True
        return False

    # -- prev snapshot helpers ----------------------------------------------
    def _prev_one_year_maps(self, season: int) -> dict[int, dict[int, int]]:
        """eventId -> {pid: points} from the previous published one_year.json."""
        out: dict[int, dict[int, int]] = {}
        if not self._prev_season_ok(season) or not self.prev_one_year:
            return out
        events = self.prev_one_year.get("events") or []
        for idx, ev in enumerate(events):
            eid = ev.get("eventId")
            if eid is None:
                continue
            vals: dict[int, int] = {}
            for p in self.prev_one_year.get("players") or []:
                pts = p.get("points") or []
                if idx < len(pts) and pts[idx] is not None and p.get("id") is not None:
                    vals[int(p["id"])] = int(pts[idx])
            out[int(eid)] = vals
        return out

    # -- still-in / champions -----------------------------------------------
    @staticmethod
    def _match_result(m: dict[str, Any]) -> tuple[int | None, int | None, str]:
        """Return (player1, player2, status) where status is pending/live/completed."""
        p1 = int(m.get("Player1ID") or 0)
        p2 = int(m.get("Player2ID") or 0)
        p1 = None if p1 <= 0 or p1 == TBD_PLAYER_ID else p1
        p2 = None if p2 <= 0 or p2 == TBD_PLAYER_ID else p2
        raw = int(m.get("Status") if m.get("Status") is not None else 0)
        if raw in (1, 2):
            status = "live"
        elif raw == 3:
            status = "completed"
        else:
            status = "pending"
        if raw == 3 and (m.get("Walkover1") or m.get("Walkover2")):
            status = "completed"
        return p1, p2, status

    def _still_in_set(self, matches: list[dict[str, Any]]) -> set[int]:
        pending: set[int] = set()
        losses: set[int] = set()
        wins: set[int] = set()
        for m in matches:
            p1, p2, status = self._match_result(m)
            if status in ("pending", "live"):
                if p1:
                    pending.add(p1)
                if p2:
                    pending.add(p2)
            elif status == "completed" and p1 and p2:
                w = int(m.get("WinnerID") or 0)
                s1, s2 = int(m.get("Score1") or 0), int(m.get("Score2") or 0)
                if w <= 0 and s1 != s2:
                    w = p1 if s1 > s2 else p2
                if w == p1:
                    wins.add(p1)
                    losses.add(p2)
                elif w == p2:
                    wins.add(p2)
                    losses.add(p1)
        return {pid for pid in (pending | wins) if pid not in losses}

    @staticmethod
    def _champions_from_matches(match_map: dict[int, list[dict[str, Any]]]) -> dict[int, int]:
        out: dict[int, int] = {}
        seen: set[int] = set()
        for rows in match_map.values():
            for m in rows:
                if not isinstance(m, dict):
                    continue
                mid = m.get("ID")
                if mid in seen:
                    continue
                seen.add(mid)
                try:
                    rnd = int(m.get("Round") or 0)
                    status = int(m.get("Status") if m.get("Status") is not None else 0)
                    winner = int(m.get("WinnerID") or 0)
                    eid = int(m.get("EventID") or 0)
                except (TypeError, ValueError):
                    continue
                if rnd == 15 and status == 3 and winner > 0 and winner != TBD_PLAYER_ID and eid > 0:
                    out[eid] = winner
        return out

    # -- round info (t=12) ---------------------------------------------------
    @staticmethod
    def _round_meta_from_row(row: dict[str, Any]) -> dict[str, Any]:
        """api.snooker.org ?t=12 row -> internal roundinfo shape.

        * ``Distance`` is the race-to frame target (best of N = 2*Distance - 1)
        * ``Money`` on regular rounds is the loser prize; on the Final it is the runner-up
          prize, and the pseudo round 17 (Champion) carries the champion prize
        * ``NumLeft`` is only exposed as ``last`` up to the round of 16, mirroring the
          legacy HTML round headers (QF/SF/Final have no "Last N" label)
        """
        code = int(row.get("Round") or 0)
        dist = row.get("Distance")
        try:
            dist_i = int(dist) if dist not in (None, "") else 0
        except (TypeError, ValueError):
            dist_i = 0
        best_of = (2 * dist_i - 1) if dist_i > 0 else None
        try:
            num_left = int(row.get("NumLeft") or 0)
        except (TypeError, ValueError):
            num_left = 0
        last = num_left if (num_left > 0 and code not in (13, 14, 15, 16, 17, 18, 19)) else None
        try:
            money = int(row.get("Money") or 0)
        except (TypeError, ValueError):
            money = 0
        try:
            seed_pts = int(row.get("SeedPoints") or 0)
        except (TypeError, ValueError):
            seed_pts = 0
        return {
            "Round": code, "Distance": dist_i, "BestOf": best_of, "Last": last, "NumLeft": num_left,
            "Money": money, "SeedPoints": seed_pts, "ActualMoney": row.get("ActualMoney"),
            "RoundName": row.get("RoundName") or "",
        }

    def _round_info_index(self, season: int) -> dict[int, dict[int, dict[str, Any]]]:
        """mainEventId -> {round_code: roundinfo} built from ?t=12&s=<season>."""
        query = f"t=12&s={season}"
        data = self._cached_or_fetch(query, expect=list, ttl=ROUND_INFO_TTL, optional=True) or []
        index: dict[int, dict[int, dict[str, Any]]] = {}
        if not isinstance(data, list):
            return index
        for row in data:
            if not isinstance(row, dict) or row.get("Round") is None:
                continue
            try:
                code = int(row["Round"])
            except (TypeError, ValueError):
                continue
            meta = self._round_meta_from_row(row)
            keys = set()
            if row.get("EventID") is not None:
                keys.add(int(row["EventID"]))
            if row.get("MainEvent") is not None:
                keys.add(int(row["MainEvent"]))
            for eid in keys:
                index.setdefault(eid, {})[code] = meta
        return index

    @staticmethod
    def _roundinfo_for_round(code: int, round_index: dict[int, dict[str, Any]]) -> dict[str, Any]:
        out = {"prizeText": "", "bestOf": None, "last": None, "winnerPrize": None, "runnerUpPrize": None, "loserPrizes": []}
        meta = round_index.get(code) or {}
        out["bestOf"] = meta.get("BestOf")
        out["last"] = meta.get("Last")
        money = int(meta.get("Money") or 0)
        seed_pts = int(meta.get("SeedPoints") or 0)
        if code == 15:
            out["runnerUpPrize"] = money or None
            champ = round_index.get(17) or {}
            out["winnerPrize"] = int(champ.get("Money") or 0) or None
        elif code != 17:
            out["loserPrizes"] = ([money] + [seed_pts]) if money else []
        return out

    # -- event doc conversion (parse_event-compatible) -----------------------
    @staticmethod
    def _round_label(code: int, *, event_name: str = "", fixture: bool = False) -> str:
        if code == 19:
            if event_name.lower().startswith("championship league"):
                return "Grp A" if fixture else "Group"
            return "Round Robin"
        return ROUND_NAMES.get(code, f"Round {code}")

    def _match_players(self, m: dict[str, Any]) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        return self._player_or_tbd(m.get("Player1ID")), self._player_or_tbd(m.get("Player2ID"))

    def _convert_match(self, m: dict[str, Any], *, round_label: str, best_of: int | None = None,
                       fixture: bool = False) -> dict[str, Any]:
        p1, p2 = self._match_players(m)
        raw_status = int(m.get("Status") if m.get("Status") is not None else 0)
        raw_status = 0 if raw_status < 0 else raw_status
        walkover = bool(m.get("Walkover1") or m.get("Walkover2"))
        s1 = int(m.get("Score1") or 0) if raw_status != 0 else None
        s2 = int(m.get("Score2") or 0) if raw_status != 0 else None
        if raw_status == 3:
            if walkover:
                # keep walkovers unresolved (winnerPid=None) exactly like the legacy HTML
                # page: the next round's prefill promotes the winner in the bracket builder
                status, winner_pid = "walkover", None
                s1 = s2 = None
            else:
                status = "completed"
                winner = int(m.get("WinnerID") or 0)
                winner_pid = winner if (p1 and p1["pid"] == winner) or (p2 and p2["pid"] == winner) else None
                if winner_pid is None and s1 is not None and s2 is not None and s1 != s2 and p1 and p2:
                    winner_pid = p1["pid"] if s1 > s2 else p2["pid"]
        elif raw_status in (1, 2):
            status, winner_pid = "live", None
        else:
            status, winner_pid = "pending", None
            s1 = s2 = None
        scheduled = _normalize_scheduled(m.get("ScheduledDate"))
        base = {
            "round": round_label,
            "bestOf": best_of,
            "player1": p1,
            "player2": p2,
            "score1": s1,
            "score2": s2,
            "status": status,
            "winnerPid": winner_pid,
            "scheduledUtc": scheduled,
            "estimated": bool(m.get("Estimated")),
            "walkover": walkover,
            "unfinished": raw_status in (1, 2),
            # event-page compatible fields
            "placeholder1": p1 is None,
            "placeholder2": p2 is None,
            "placeholderPlayers1": None,
            "placeholderPlayers2": None,
            "placeholderText1": "To be decided" if p1 is None else None,
            "placeholderText2": "To be decided" if p2 is None else None,
            "delim": "v",
            "inProgress": raw_status in (1, 2),
        }
        return base

    def _build_event_doc(self, event_name: str, event_id: int, matches: list[dict[str, Any]],
                         round_index: dict[int, dict[str, Any]] | None = None) -> dict[str, Any]:
        rindex = round_index or {}
        by_round: dict[int, list[dict[str, Any]]] = {}
        seen_ids: set[Any] = set()
        for m in matches:
            if not isinstance(m, dict) or m.get("Round") is None:
                continue
            mid = m.get("ID")
            if mid is not None:
                if mid in seen_ids:
                    continue
                seen_ids.add(mid)
            try:
                code = int(m.get("Round"))
            except (TypeError, ValueError):
                continue
            by_round.setdefault(code, []).append(m)

        def round_order(code: int) -> int:
            if 1 <= code <= 6:
                return code
            if code == 20:
                return 7
            if code == 21:
                return 8
            if code == 16:
                return 9
            if code == 19:
                return 10
            if 7 <= code <= 12:
                return 20 + (code - 7)
            if code == 13:
                return 30
            if code == 14:
                return 31
            if code == 15:
                return 32
            if code == 18:
                return 33
            return 40 + code

        rounds_out: list[dict[str, Any]] = []
        for code in sorted(by_round, key=round_order):
            if code in (16, 17, 18):
                continue
            raw_list = sorted(by_round[code], key=lambda x: (int(x.get("Number") or 0), int(x.get("ID") or 0)))
            roundinfo = self._roundinfo_for_round(code, rindex)
            label = self._round_label(code, event_name=event_name, fixture=False)
            best_of = roundinfo["bestOf"]
            if best_of is None and event_name.lower().startswith("championship league"):
                best_of = 5
            converted = [
                self._convert_match(m, round_label=label, best_of=best_of)
                for m in raw_list
            ]
            rounds_out.append({
                "name": label,
                "prizeText": roundinfo["prizeText"],
                "bestOf": best_of,
                "last": roundinfo["last"],
                "winnerPrize": roundinfo["winnerPrize"],
                "runnerUpPrize": roundinfo["runnerUpPrize"],
                "loserPrizes": roundinfo["loserPrizes"],
                "matches": converted,
            })
        return {"generatedAt": self.now_iso, "title": event_name, "main": rounds_out, "qualifiers": []}

    def _fixture_doc(self, event_name: str, rows: list[dict[str, Any]],
                     round_index: dict[int, dict[str, Any]] | None, *, live: bool = False) -> dict[str, Any]:
        rindex = round_index or {}
        rank = {"pending": 0, "live": 1, "completed": 2, "walkover": 3}
        dedup: dict[tuple[Any, ...], dict[str, Any]] = {}
        for m in rows:
            if not isinstance(m, dict):
                continue
            code = int(m.get("Round") or 0)
            label = self._round_label(code, event_name=event_name, fixture=True)
            roundinfo = self._roundinfo_for_round(code, rindex)
            best_of = roundinfo["bestOf"]
            if best_of is None and event_name.lower().startswith("championship league"):
                best_of = 5
            conv = self._convert_match(m, round_label=label, best_of=best_of, fixture=True)
            pids = tuple(sorted(int(p) for p in (m.get("Player1ID"), m.get("Player2ID")) if p))
            key = (code, int(m.get("Number") or 0), pids)
            prev = dedup.get(key)
            if prev is None:
                dedup[key] = conv
            else:
                prev_rank = rank.get(prev["status"], 0)
                new_rank = rank.get(conv["status"], 0)
                if new_rank >= prev_rank:
                    if not conv.get("scheduledUtc") and prev.get("scheduledUtc"):
                        conv["scheduledUtc"] = prev["scheduledUtc"]
                    if not conv.get("bestOf") and prev.get("bestOf"):
                        conv["bestOf"] = prev["bestOf"]
                    dedup[key] = conv
        matches = list(dedup.values())
        return {"generatedAt": self.now_iso, "title": event_name, "info": "", "matches": matches}

    # -- synthetic ranking docs ----------------------------------------------
    def _build_provisional(self, calendar: dict[str, Any], active_cal: dict[str, Any] | None, season: int,
                           projected: list[dict[str, Any]], official_list: list[dict[str, Any]],
                           one_year_list: list[dict[str, Any]], points_by_event: dict[int, dict[int, int]],
                           still_in: set[int], newcomers: set[int]) -> dict[str, Any]:
        official_by = self._rank_rows(official_list)
        active_id = int(active_cal["id"]) if active_cal else None
        active_slug = event_slug(active_cal["name"]) if active_cal else None
        active_points = points_by_event.get(active_id or -1, {})
        active_code = (active_cal["_api"].get("ValueType") if active_cal else None) or ""
        active_name = active_cal["name"] if active_cal else ""
        active_label = date_label_en(active_cal["start"], active_cal["end"]) if active_cal else ""
        header = {
            "code": active_code, "title": f"{active_code} {active_name} ({active_label})".strip(),
            "nameEn": active_name, "dateLabel": active_label,
        }
        rows = []
        for r in sorted(projected, key=lambda x: int(x.get("Position") or 9999)):
            pid = int(r["PlayerID"])
            rec = self._player_record(pid)
            official = official_by.get(pid) or {}
            prov_rank = int(r.get("Position") or 0)
            official_rank = int(official.get("Position")) if official.get("Position") is not None else None
            live_total = int(r.get("Sum") or 0)
            official_total = int(official.get("Sum") or 0) if official else 0
            highest = rec["highestCareer"] or 0
            pts = int(active_points.get(pid, 0))
            in_event = pid in active_points
            if in_event:
                kind = "points" if pts > 0 else "zero"
            else:
                kind = "blank"
            cell = _cell(kind, pts if in_event else None, active_id, still_in=pid in still_in)
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "provisionalRank": prov_rank,
                "rankChange": (official_rank - prov_rank) if official_rank is not None else 0,
                "officialRank": official_rank,
                "seeding": official_rank,
                "cells": [cell],
                "total": live_total,
                "pointsChange": live_total - official_total,
                "star": bool(highest and prov_rank < highest),
                "highestCareer": highest or None,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": pid in newcomers, "insideCutoff": False},
            })
        return {
            "generatedAt": self.now_iso,
            "season": season,
            "events": [header],
            "rows": rows,
        }

    def _build_eos(self, calendar: dict[str, Any], season_events: list[dict[str, Any]],
                   projected_eos: list[dict[str, Any]], points_by_event: dict[int, dict[int, int]],
                   still_in: set[int], champions: dict[int, int], newcomers: set[int]) -> dict[str, Any]:
        headers = []
        for ev in season_events:
            eid = int(ev["id"])
            code = str((ev.get("_api") or {}).get("ValueType") or "")
            label = date_label_en(ev["start"], ev["end"])
            headers.append({"code": code, "title": f"{code} {ev['name']} ({label})", "nameEn": ev["name"],
                            "dateLabel": label, "_eventId": eid})
        rows = []
        for r in sorted(projected_eos, key=lambda x: int(x.get("Position") or 9999)):
            pid = int(r["PlayerID"])
            rec = self._player_record(pid)
            cells = []
            for h in headers:
                eid = h["_eventId"]
                pts_map = points_by_event.get(eid, {})
                if pid in pts_map:
                    val = int(pts_map[pid])
                    kind = "points" if val > 0 else "zero"
                else:
                    val, kind = None, "blank"
                cells.append(_cell(kind, val, eid, still_in=(eid == (season_events[-1]["id"] if season_events else -1) and pid in still_in),
                                   champion=champions.get(eid) == pid))
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": int(r.get("Position") or 0), "currentRank": None, "currentSeeding": None, "seeding": None,
                "total": int(r.get("Sum") or 0), "change": 0, "cells": cells, "star": False,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": pid in newcomers, "insideCutoff": False},
            })
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {"generatedAt": self.now_iso, "season": calendar.get("season"), "title": "Projected End of Season Money Seedings",
                "info": "", "events": events_out, "rows": rows}

    def _build_one_year(self, season_events: list[dict[str, Any]], one_year_list: list[dict[str, Any]],
                        prev_one_year: list[dict[str, Any]] | None, points_by_event: dict[int, dict[int, int]],
                        still_in: set[int], champions: dict[int, int], newcomers: set[int]) -> dict[str, Any]:
        headers = []
        for ev in season_events:
            eid = int(ev["id"])
            code = str((ev.get("_api") or {}).get("ValueType") or "")
            label = date_label_en(ev["start"], ev["end"])
            headers.append({"code": code, "title": f"{code} {ev['name']} ({label})", "nameEn": ev["name"],
                            "dateLabel": label, "_eventId": eid})
        prev_by_pid: dict[int, tuple[int, int]] = {}
        if prev_one_year:
            for r in prev_one_year:
                pid = int(r["PlayerID"])
                prev_by_pid[pid] = (int(r.get("Position") or 0), int(r.get("Sum") or 0))
        active_eid = int(season_events[-1]["id"]) if season_events else None
        rows = []
        for r in sorted(one_year_list, key=lambda x: (int(x.get("Position") or 9999), int(x.get("PlayerID") or 0))):
            pid = int(r["PlayerID"])
            rec = self._player_record(pid)
            rank = int(r.get("Position") or 0)
            total = int(r.get("Sum") or 0)
            change = 0
            if prev_by_pid and pid in prev_by_pid:
                prev_pos, _prev_sum = prev_by_pid[pid]
                change = prev_pos - rank
            cells = []
            for h in headers:
                eid = h["_eventId"]
                pts_map = points_by_event.get(eid, {})
                if pid in pts_map:
                    val = int(pts_map[pid])
                    kind = "points" if val > 0 else "zero"
                else:
                    val, kind = None, "blank"
                cells.append(_cell(kind, val, eid, still_in=(eid == active_eid and pid in still_in),
                                   champion=champions.get(eid) == pid))
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": rank, "change": change, "total": total, "cells": cells,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": pid in newcomers,
                          "insideCutoff": rank <= 32},
            })
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {
            "generatedAt": self.now_iso,
            "season": None,
            "title": "Provisional World Grand Prix Rankings",
            "info": "Provisional one-year money rankings (api.snooker.org rt=ProvOneYearMoneyRankings)",
            "events": events_out,
            "rows": rows,
        }

    def _build_official(self, season: int, calendar: dict[str, Any], official_list: list[dict[str, Any]],
                        prev_official: list[dict[str, Any]] | None) -> dict[str, Any]:
        prev_by = self._rank_rows(prev_official) if prev_official else {}
        rows = []
        for r in sorted(official_list, key=lambda x: int(x.get("Position") or 9999)):
            pid = int(r["PlayerID"])
            rec = self._player_record(pid)
            rank = int(r.get("Position") or 0)
            total = int(r.get("Sum") or 0)
            prev = prev_by.get(pid)
            if prev is not None:
                points_change = total - int(prev.get("Sum") or 0)
                rank_change = int(prev.get("Position") or rank) - rank
            else:
                points_change = total if prev_official else 0
                rank_change = 0
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": rank, "rankChange": rank_change, "total": total, "pointsChange": points_change,
            })
        # latest completed Main Tour ranking event → "Updated after the <event>"
        main_rank = self._main_ranking_events(calendar)
        completed = [e for e in main_rank if e["end"] < self.today]
        last = max(completed, key=lambda e: (e["end"], e["id"])) if completed else None
        updated_after_id = int(last["id"]) if last else None
        updated_after_text = f"the {last['name']}" if last else ""
        generated_at = f"{last['end']}T21:00:00Z" if last else None
        return {
            "generatedAt": generated_at,
            "season": season,
            "updatedAfterEventId": updated_after_id,
            "updatedAfterText": updated_after_text,
            "rows": rows,
        }

    # fallbacks when no previous snapshot is available -----------------------
    def _build_prev2_from_api(self, season: int, active_slug: str | None,
                              cal_prev2: dict[str, Any], projected: list[dict[str, Any]]) -> dict[str, Any]:
        headers = []
        for ev in self._main_ranking_events(cal_prev2):
            code = str((ev.get("_api") or {}).get("ValueType") or "")
            label = date_label_en(ev["start"], ev["end"])
            headers.append({"code": code, "title": f"{code} {ev['name']} ({label})", "nameEn": ev["name"],
                            "dateLabel": label, "_eventId": ev["id"]})
        # S-2 is outside what api.snooker.org ?t=21 serves (2024/25 measured HTTP 500):
        # only reuse any raw cache already present; NEVER issue a network request here.
        point_maps: dict[int, dict[int, int]] = {}
        for ev in self._main_ranking_events(cal_prev2):
            query = f"t=21&e={ev['id']}"
            cached = self.client.read_cached(query)
            if cached is not None:
                self._use(query)
                point_maps[int(ev["id"])] = self._points_from_rows(cached)
        rows = []
        for r in sorted(projected, key=lambda x: int(x.get("Position") or 9999)):
            pid = int(r["PlayerID"])
            rec = self._player_record(pid)
            cells = []
            for h in headers:
                pts_map = point_maps.get(h["_eventId"], {})
                if pid in pts_map:
                    val = int(pts_map[pid])
                    kind = "points" if val > 0 else "zero"
                else:
                    val, kind = None, "blank"
                cells.append(_cell(kind, val, h["_eventId"]))
            rows.append({
                "pid": pid, "name": rec["name"], "country": rec["country"], "countryClass": rec["countryClass"],
                "rank": None, "currentRank": None, "currentSeeding": None, "seeding": None,
                "total": None, "change": 0, "cells": cells, "star": False,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": False, "insideCutoff": False},
            })
        self.notes.append("season-2 defending columns could not be bootstrapped from a previous snapshot; "
                          "API t=21 only covers the current/previous season, cells default to blank")
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {"generatedAt": self.now_iso, "season": season - 2, "title": "Projected End of Season Money Seedings",
                "info": "", "events": events_out, "rows": rows}

    def _build_prev1_from_api(self, season: int, cal_prev1: dict[str, Any]) -> dict[str, Any]:
        headers = []
        for ev in self._main_ranking_events(cal_prev1):
            code = str((ev.get("_api") or {}).get("ValueType") or "")
            label = date_label_en(ev["start"], ev["end"])
            headers.append({"code": code, "title": f"{code} {ev['name']} ({label})", "nameEn": ev["name"],
                            "dateLabel": label, "_eventId": ev["id"]})
        point_maps: dict[int, dict[int, int]] = {}
        for ev in self._main_ranking_events(cal_prev1):
            query = f"t=21&e={ev['id']}"
            pts = self._event_points(query)
            if pts:
                point_maps[int(ev["id"])] = pts
        rows = []
        for pid, rec in sorted(self.players.items()):
            cells = []
            for h in headers:
                pts_map = point_maps.get(h["_eventId"], {})
                if pid in pts_map:
                    val = int(pts_map[pid])
                    kind = "points" if val > 0 else "zero"
                else:
                    val, kind = None, "blank"
                cells.append(_cell(kind, val, h["_eventId"]))
            rows.append({
                "pid": pid, "name": self._player_record(pid)["name"], "country": rec.get("Nationality") and normalize_country(rec.get("Nationality")) or "",
                "countryClass": _COUNTRY_CLASS.get(normalize_country(rec.get("Nationality") or "")),
                "rank": None, "currentRank": None, "currentSeeding": None, "seeding": None,
                "total": None, "change": 0, "cells": cells, "star": False,
                "flags": {"cutoff": False, "goodtimes": False, "newcomer": False, "insideCutoff": False},
            })
        events_out = [{k: v for k, v in h.items() if not k.startswith("_")} for h in headers]
        return {"generatedAt": self.now_iso, "season": season - 1, "title": "One-Year Money Rankings",
                "info": "", "events": events_out, "rows": rows}
