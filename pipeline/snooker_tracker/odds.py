"""Optional pre-match reference odds (OddsPapi, sport ID 24). Off by default.

Rules:
  * never scrape bookmaker pages and never hardcode API keys;
  * only active when the ``ODDSPAPI_API_KEY`` environment variable is non-empty;
  * at most ``ODDSPAPI_DAILY_LIMIT`` (default 8) requests per UTC day, persisted in
    ``<cache>/odds_guard.json`` — with 4 scheduled refreshes/day x 2 requests this stays
    below the free 250 requests/month tier;
  * only pre-match moneyline (h2h) odds + key-event outright references are requested;
  * missing key / HTTP failure / malformed payload are silent skips: a schema-valid
    empty document is written and the main ranking refresh is never blocked.
"""

from __future__ import annotations

import json
import os
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable

from . import config
from .fetch import iso_z, utc_now

SPORT_ID_SNOOKER = 24
DEFAULT_BASE_URL = "https://api.oddspapi.io/v1"
DEFAULT_DAILY_LIMIT = 8
MAX_REQUESTS_PER_RUN = 2
KEY_OUTRIGHT_EVENTS = ("masters", "german-masters")
REQUEST_TIMEOUT = 20.0

Transport = Callable[[str, dict[str, str], float], tuple[int, bytes]]


def empty_odds_doc(
    ctx: dict[str, Any] | None = None,
    *,
    generated_at: str | None = None,
    enabled: bool = False,
    daily_limit: int = DEFAULT_DAILY_LIMIT,
    used: int = 0,
    matches: list[dict[str, Any]] | None = None,
    outrights: list[dict[str, Any]] | None = None,
    updated_at: str | None = None,
) -> dict[str, Any]:
    gen = generated_at or (ctx or {}).get("built_at_iso") or ""
    return {
        "schemaVersion": 1,
        "generatedAtUtc": gen,
        "updatedAtUtc": updated_at,
        "provider": "oddspapi",
        "sportId": SPORT_ID_SNOOKER,
        "enabled": bool(enabled),
        "attribution": "OddsPapi sport 24 · 赛前参考 · 非实时",
        "disclaimerZh": "赛前参考赔率，非实时投注依据；仅当命中具体对阵时展示，未配置或抓取失败时自动留空。",
        "noteZh": None,
        "dailyLimit": int(daily_limit),
        "requestsUsedToday": int(used),
        "matches": matches or [],
        "outrights": outrights or [],
    }


class DailyGuard:
    """Persistent per-UTC-day request cap stored in the shared fetch cache directory."""

    def __init__(self, path: Path, daily_limit: int, today: str):
        self.path = Path(path)
        self.daily_limit = max(0, int(daily_limit))
        self.today = today
        self.count = 0
        try:
            state = json.loads(self.path.read_text(encoding="utf-8"))
            if isinstance(state, dict) and state.get("date") == today:
                self.count = max(0, int(state.get("count") or 0))
        except Exception:  # noqa: BLE001 - missing/corrupt guard file simply resets today's counter
            self.count = 0

    def remaining(self) -> int:
        return max(0, self.daily_limit - self.count)

    def consume(self) -> bool:
        if self.count >= self.daily_limit:
            return False
        self.count += 1
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            self.path.write_text(json.dumps({"date": self.today, "count": self.count}), encoding="utf-8")
        except Exception:  # noqa: BLE001 - guard persistence must never break the build
            pass
        return True


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.strptime(value, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def prematch_odds_url(base_url: str, now_dt: datetime) -> str:
    start = iso_z(now_dt)
    end = iso_z(now_dt + timedelta(days=14))
    q = urllib.parse.urlencode({"oddsFormat": "decimal", "market": "h2h", "from": start, "to": end})
    return f"{base_url}/sports/{SPORT_ID_SNOOKER}/odds?{q}"


def outrights_url(base_url: str) -> str:
    q = urllib.parse.urlencode({"oddsFormat": "decimal"})
    return f"{base_url}/sports/{SPORT_ID_SNOOKER}/outrights?{q}"


def _default_transport(url: str, headers: dict[str, str], timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return int(getattr(resp, "status", 200)), resp.read()
    except Exception:  # noqa: BLE001 - odds are optional; every failure is silent
        return 0, b""


def _norm_name(value: Any) -> str:
    s = str(value or "").lower()
    return "".join(ch for ch in s if ch.isalnum())


def _name_candidates(p: dict[str, Any]) -> set[str]:
    out = {_norm_name(p.get("nameEn")), _norm_name(p.get("nameZh"))}
    en = str(p.get("nameEn") or "")
    if en:
        out.add(_norm_name(en.split()[-1]))
    out.discard("")
    return out


def _payload_items(payload: Any) -> list[Any]:
    if isinstance(payload, list):
        return payload
    if isinstance(payload, dict):
        for key in ("data", "matches", "fixtures", "events", "results", "odds", "outrights"):
            val = payload.get(key)
            if isinstance(val, list):
                return val
            if isinstance(val, dict):
                nested = _payload_items(val)
                if nested:
                    return nested
    return []


def _num(value: Any) -> float | None:
    try:
        v = float(value)
        return round(v, 3) if v > 0 else None
    except (TypeError, ValueError):
        return None


def _extract_h2h(item: dict[str, Any], home_key: str, away_key: str) -> tuple[float | None, float | None]:
    odds = item.get("odds")
    if isinstance(odds, dict):
        for hk, ak in (("home", "away"), ("player1", "player2"), ("homeWin", "awayWin")):
            if hk in odds and ak in odds:
                return _num(odds.get(hk)), _num(odds.get(ak))
        h2h = odds.get("h2h")
        if isinstance(h2h, dict):
            return _num(h2h.get("home") or h2h.get("player1")), _num(h2h.get("away") or h2h.get("player2"))
    for key_h, key_a in (("homeOdds", "awayOdds"), ("player1Odds", "player2Odds"), ("home_odds", "away_odds")):
        if key_h in item or key_a in item:
            return _num(item.get(key_h)), _num(item.get(key_a))
    for bk in item.get("bookmakers") or item.get("bookmaker") or []:
        if not isinstance(bk, dict):
            continue
        for market in bk.get("markets") or bk.get("odds") or []:
            if not isinstance(market, dict):
                continue
            mkey = str(market.get("key") or market.get("name") or market.get("market") or "").lower()
            if mkey and not any(tok in mkey for tok in ("h2h", "money", "match", "winner")):
                continue
            outcomes = market.get("outcomes") or market.get("selections") or []
            home = away = None
            for o in outcomes:
                if not isinstance(o, dict):
                    continue
                price = _num(o.get("price") or o.get("odds") or o.get("decimal"))
                if price is None:
                    continue
                name = o.get("name") or o.get("label") or o.get("team") or ""
                nk = _norm_name(name)
                if o.get("home") is True or nk == home_key or nk in ("home", "1", "player1"):
                    home = price
                elif o.get("away") is True or nk == away_key or nk in ("away", "2", "player2"):
                    away = price
            if home is not None and away is not None:
                return home, away
    return None, None


def map_prematch_odds(payload: Any, matches_doc: dict[str, Any], fetched_at: str) -> list[dict[str, Any]]:
    """Map OddsPapi moneyline fixtures onto our matches.json entries by player names + start time."""
    internal = matches_doc.get("matches") or []
    if not internal:
        return []
    names_by_key: list[tuple[dict[str, Any], set[str], set[str]]] = []
    for m in internal:
        names_by_key.append((m, _name_candidates(m.get("player1") or {}), _name_candidates(m.get("player2") or {})))

    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in _payload_items(payload):
        if not isinstance(item, dict):
            continue
        home_raw = item.get("home") or item.get("player1") or item.get("homeName") or item.get("homeTeam") or item.get("playerA")
        away_raw = item.get("away") or item.get("player2") or item.get("awayName") or item.get("awayTeam") or item.get("playerB")
        if isinstance(home_raw, dict):
            home_raw = home_raw.get("name")
        if isinstance(away_raw, dict):
            away_raw = away_raw.get("name")
        home_key, away_key = _norm_name(home_raw), _norm_name(away_raw)
        if not home_key or not away_key:
            continue
        pick = None
        swapped = False
        for m, a_keys, b_keys in names_by_key:
            if home_key in a_keys and away_key in b_keys:
                pick, swapped = m, False
                break
            if home_key in b_keys and away_key in a_keys:
                pick, swapped = m, True
                break
        if pick is None:
            continue
        start_raw = item.get("startTime") or item.get("commenceTime") or item.get("start") or item.get("scheduledUtc")
        ft = _parse_iso(str(start_raw).replace(" ", "T") if start_raw and "T" not in str(start_raw) else (str(start_raw) if start_raw else None))
        mt = _parse_iso(pick.get("scheduledUtc"))
        if ft and mt and abs((ft - mt).total_seconds()) > 12 * 3600:
            continue
        h_odds, a_odds = _extract_h2h(item, home_key, away_key)
        if h_odds is None or a_odds is None:
            continue
        if swapped:
            h_odds, a_odds = a_odds, h_odds
        key = pick.get("matchKey") or pick.get("id")
        if not key or key in seen:
            continue
        seen.add(key)
        out.append({
            "matchKey": key,
            "eventId": pick.get("eventId"),
            "eventSlug": pick.get("eventSlug"),
            "player1Id": (pick.get("player1") or {}).get("id"),
            "player2Id": (pick.get("player2") or {}).get("id"),
            "player1Odds": h_odds,
            "player2Odds": a_odds,
            "startUtc": pick.get("scheduledUtc"),
            "fetchedAtUtc": fetched_at,
        })
    return out


def _event_slug_from_text(text: Any) -> str | None:
    t = str(text or "").lower()
    if "german" in t:
        return "german-masters"
    if "masters" in t and "german" not in t:
        return "masters"
    return None


def map_outrights(payload: Any, matches_doc: dict[str, Any], fetched_at: str) -> list[dict[str, Any]]:
    """Map key-event outright (tournament winner) references onto ranking player ids."""
    players: dict[str, dict[str, Any]] = {}
    for m in matches_doc.get("matches") or []:
        for p in (m.get("player1"), m.get("player2")):
            if not p or p.get("id") is None:
                continue
            for alias in _name_candidates(p):
                players.setdefault(alias, p)
    key_events = {e.get("seriesKey") for e in matches_doc.get("events") or [] if e.get("seriesKey") in KEY_OUTRIGHT_EVENTS}
    out: list[dict[str, Any]] = []
    seen: set[tuple[Any, Any]] = set()
    for item in _payload_items(payload):
        if not isinstance(item, dict):
            continue
        ev_slug = _event_slug_from_text(
            item.get("event") or item.get("eventSlug") or item.get("competition") or item.get("league") or item.get("sport")
        )
        outcomes = item.get("outcomes") or item.get("players") or item.get("runners")
        if outcomes is None and (item.get("player") or item.get("name")):
            outcomes = [item]
        if not isinstance(outcomes, list):
            continue
        for o in outcomes:
            if not isinstance(o, dict):
                continue
            name = o.get("player") or o.get("name") or o.get("playerName") or o.get("label")
            price = _num(o.get("price") or o.get("odds") or o.get("decimal"))
            if not name or price is None:
                continue
            p = players.get(_norm_name(name))
            if p is None:
                continue
            if ev_slug is None:
                # fall back only when the player appears in exactly one key event
                hits = [m.get("eventSlug") for m in matches_doc.get("matches") or []
                        if (m.get("player1") or {}).get("id") == p.get("id") or (m.get("player2") or {}).get("id") == p.get("id")]
                hits = [h for h in hits if h in key_events]
                ev_slug = hits[0] if len(set(hits)) == 1 else None
            if ev_slug not in key_events:
                continue
            pair = (ev_slug, p.get("id"))
            if pair in seen:
                continue
            seen.add(pair)
            out.append({
                "eventSlug": ev_slug,
                "playerId": p.get("id"),
                "playerName": p.get("nameZh") or p.get("nameEn"),
                "odds": price,
                "fetchedAtUtc": fetched_at,
            })
    return out


def build_odds(
    matches_doc: dict[str, Any] | None,
    ctx: dict[str, Any] | None = None,
    *,
    cache_dir: Path | str | None = None,
    transport: Transport | None = None,
    api_key: str | None = None,
    now: datetime | None = None,
    daily_limit: int | None = None,
    base_url: str | None = None,
) -> dict[str, Any]:
    """Build optional data/odds.json. Default-off, capped and strictly silent on failure."""
    ctx = ctx or {}
    now_dt = now or _parse_iso(ctx.get("built_at_iso")) or utc_now()
    now_iso = iso_z(now_dt)
    limit = int(daily_limit if daily_limit is not None else os.environ.get("ODDSPAPI_DAILY_LIMIT", str(DEFAULT_DAILY_LIMIT)))
    key = (api_key if api_key is not None else os.environ.get("ODDSPAPI_API_KEY", "")).strip()
    if not key:
        return empty_odds_doc(ctx, generated_at=now_iso, enabled=False, daily_limit=limit, used=0)
    if not matches_doc or not matches_doc.get("matches"):
        return empty_odds_doc(ctx, generated_at=now_iso, enabled=True, daily_limit=limit, used=0)

    guard = DailyGuard(Path(cache_dir or config.DEFAULT_CACHE_DIR) / "odds_guard.json", limit, now_dt.strftime("%Y-%m-%d"))
    sender = transport or _default_transport
    base = (base_url or os.environ.get("ODDSPAPI_BASE_URL") or DEFAULT_BASE_URL).rstrip("/")
    header_name = os.environ.get("ODDSPAPI_KEY_HEADER", "X-API-Key")
    headers = {"Accept": "application/json", "User-Agent": config.USER_AGENT, header_name: key}

    odds_matches: list[dict[str, Any]] = []
    outrights: list[dict[str, Any]] = []
    fetched = 0
    budget = MAX_REQUESTS_PER_RUN

    # 1) pre-match moneyline (h2h) odds for the near-term window
    if budget > 0 and guard.consume():
        budget -= 1
        try:
            status, raw = sender(prematch_odds_url(base, now_dt), headers, REQUEST_TIMEOUT)
            if status == 200 and raw:
                payload = json.loads(raw.decode("utf-8", errors="replace") if isinstance(raw, (bytes, bytearray)) else raw)
                odds_matches = map_prematch_odds(payload, matches_doc, now_iso)
                fetched += 1
        except Exception:  # noqa: BLE001 - silent skip on any failure
            pass

    # 2) key-event outright reference (Masters / German Masters)
    key_events = sorted({e.get("seriesKey") for e in matches_doc.get("events") or [] if e.get("seriesKey") in KEY_OUTRIGHT_EVENTS})
    if key_events and budget > 0 and guard.consume():
        budget -= 1
        try:
            status, raw = sender(outrights_url(base), headers, REQUEST_TIMEOUT)
            if status == 200 and raw:
                payload = json.loads(raw.decode("utf-8", errors="replace") if isinstance(raw, (bytes, bytearray)) else raw)
                outrights = map_outrights(payload, matches_doc, now_iso)
                fetched += 1
        except Exception:  # noqa: BLE001 - silent skip on any failure
            pass

    return empty_odds_doc(
        ctx,
        generated_at=now_iso,
        enabled=True,
        daily_limit=limit,
        used=guard.count,
        matches=odds_matches,
        outrights=outrights,
        updated_at=now_iso if fetched else None,
    )
