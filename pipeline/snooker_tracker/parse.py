"""Parsers for snooker.org HTML pages.

All parsers are pure functions over HTML strings so they can be tested against
trimmed fixtures without any network access.
"""

from __future__ import annotations

import re
from typing import Any

from bs4 import BeautifulSoup

from .catalog import event_slug


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def decode_html(raw: bytes | str) -> str:
    if isinstance(raw, str):
        return raw
    # snooker.org serves UTF-8 but a few meta-author bytes are Latin-1; decode leniently.
    return raw.decode("utf-8", errors="replace")


def soup_of(html: str | bytes) -> BeautifulSoup:
    return BeautifulSoup(decode_html(html), "lxml")


_NBSP_RE = re.compile(r"[\s\u00a0\u202f]+")


def clean_text(text: str | None) -> str:
    return _NBSP_RE.sub(" ", (text or "")).strip()


def parse_money(text: str | None) -> int | None:
    """Parse '1 340 900', '£100,000', '+9 000', '-5 400' -> int (None when empty/n/a)."""
    t = clean_text(text).replace("\xa0", " ")
    if t in ("", "-", "–", "...", "n/a"):
        return None
    t = t.replace("£", "").replace("+", "").replace("−", "-").replace(",", "").replace(" ", "")
    try:
        return int(t)
    except ValueError:
        m = re.search(r"-?\d+", t)
        return int(m.group(0)) if m else None


def parse_raw_money(text: str | None) -> int | None:
    return parse_money(text)


def generated_at(html: str | bytes) -> str | None:
    s = decode_html(html)
    m = re.search(r"Generated:.*?(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})Z", s, re.S)
    if not m:
        return None
    return f"{m.group(1)}T{m.group(2)}Z"


def season_from_title(html: str | bytes) -> int | None:
    s = decode_html(html)
    m = re.search(r"<title>[^<]*?(\d{4})/(\d{4})", s)
    if m:
        return int(m.group(1))
    m = re.search(r"template=31&(?:amp;)?season=(\d{4})", s)
    if m:
        return int(m.group(1))
    return None


def _classes(tag) -> list[str]:
    return list(tag.get("class") or [])


def _player_anchor(td):
    a = td.find("a", href=re.compile(r"player=(\d+)"))
    if a is None:
        return None, None, None, None
    m = re.search(r"player=(\d+)", a["href"])
    pid = int(m.group(1)) if m else None
    name = clean_text(a.get_text(" ", strip=True))
    name = re.sub(r"\s*\[\s*\d+\s*\]\s*$", "", name)  # drop footnote markers like "Sam Craigie[1]"
    cls = _classes(a)
    return pid, name, cls[0] if cls else None, a.get("title") or ""


def _highest_career(anchor_title: str) -> int | None:
    m = re.search(r"Highest career ranking:\s*(\d+)", anchor_title or "")
    return int(m.group(1)) if m else None


# ---------------------------------------------------------------------------
# Event cell ("<td class='event id2756 unfinished'>45000</td>")
# ---------------------------------------------------------------------------

def parse_cell(td) -> dict[str, Any]:
    cls = _classes(td)
    raw = clean_text(td.get_text(" ", strip=True)).replace(" ", "")
    event_id = None
    for c in cls:
        m = re.fullmatch(r"id(-?\d+)", c)
        if m:
            event_id = int(m.group(1))
    prize_only = False
    if raw.startswith("..."):
        kind, value = "collapsed", None
    elif raw == "":
        kind, value = "blank", None
    elif raw.endswith("*"):
        # "0*" = seeded/high-ranked player lost in round 1: prize money only, no ranking points.
        body = raw.rstrip("*").replace(",", "")
        value = int(body) if re.fullmatch(r"-?\d+", body) else 0
        kind = "prize_only"
        prize_only = True
    else:
        body = raw.replace(",", "")
        if not re.fullmatch(r"-?\d+", body):
            raise ValueError(f"Unrecognised event cell text: {raw!r}")
        value = int(body)
        kind = "points" if value > 0 else "zero"
    return {
        "raw": raw,
        "kind": kind,
        "value": value,
        "eventId": event_id,
        "prizeOnly": prize_only,
        "stillIn": "unfinished" in cls,
        "champion": "champion" in cls,
    }


def _event_headers(table) -> list[dict[str, Any]]:
    out = []
    for th in table.select("thead th"):
        cls = _classes(th)
        if not any(c == "event" or c.startswith("event") for c in cls):
            continue
        title = th.get("title") or ""
        code = clean_text(th.get_text(" ", strip=True))
        name_en = re.split(r"\s*\(", title, maxsplit=1)[0].strip() if title else ""
        date_label = ""
        m = re.search(r"\((.*)\)\s*$", title or "")
        if m:
            date_label = m.group(1).replace("\u2011", "-").replace("\u2013", "-").replace("\u00a0", " ").strip()
        out.append({"code": code, "title": title, "nameEn": name_en, "dateLabel": date_label})
    return out


# ---------------------------------------------------------------------------
# Template 35 - provisional (live) rankings
# ---------------------------------------------------------------------------

def parse_provisional(html: str | bytes) -> dict[str, Any]:
    soup = soup_of(html)
    table = soup.find("table", id="provisionalmoneyrankings")
    if table is None:
        raise ValueError("template=35 table #provisionalmoneyrankings not found")
    headers = _event_headers(table)
    rows = []
    for tr in table.find("tbody").find_all("tr", recursive=False):
        tds = tr.find_all("td", recursive=False)
        if not tds:
            continue
        seen_player = False
        tr_cls = _classes(tr)
        row: dict[str, Any] = {
            "pid": None, "name": "", "country": "", "countryClass": None,
            "provisionalRank": None, "rankChange": 0, "officialRank": None, "seeding": None,
            "cells": [], "total": None, "pointsChange": 0, "star": False, "highestCareer": None,
            "flags": {
                "cutoff": "cutoff" in tr_cls,
                "goodtimes": "goodtimes" in tr_cls,
                "newcomer": "newcomer" in tr_cls,
                "insideCutoff": "insidecutoff" in tr_cls,
            },
        }
        for td in tds:
            cls = _classes(td)
            js = "javascript_on" in cls
            txt = clean_text(td.get_text(" ", strip=True))
            if "position" in cls:
                row["provisionalRank"] = parse_money(txt.split(".")[0])
            elif "player" in cls:
                pid, name, cclass, title = _player_anchor(td)
                row.update(pid=pid, name=name or txt, countryClass=cclass, highestCareer=_highest_career(title))
                star = td.find("img", src=re.compile(r"star\.png"))
                if star is not None:
                    row["star"] = True
                seen_player = True
            elif "nationality" in cls:
                row["country"] = txt
            elif "event" in cls:
                row["cells"].append(parse_cell(td))
            elif "currentranking" in cls and not js:
                row["officialRank"] = parse_money(txt)
            elif "seeding" in cls and not js:
                row["seeding"] = parse_money(txt)
            elif "sum" in cls and not js:
                row["total"] = parse_money(txt)
            elif "change" in cls and not js:
                val = parse_money(txt) or 0
                if not seen_player:
                    row["rankChange"] = val
                else:
                    row["pointsChange"] = val
        rows.append(row)
    return {
        "generatedAt": generated_at(html),
        "season": season_from_title(html),
        "events": headers,
        "rows": rows,
    }


# ---------------------------------------------------------------------------
# Templates 42 / 43 - end-of-season and one-year lists (same table layout)
# ---------------------------------------------------------------------------

def parse_rank_list(html: str | bytes, table_id: str = "provisionalmoneyseedings") -> dict[str, Any]:
    soup = soup_of(html)
    table = soup.find("table", id=table_id)
    if table is None:
        table = soup.find("table", class_="display")
    if table is None:
        raise ValueError(f"Ranking table #{table_id} not found")
    headers = _event_headers(table)
    rows = []
    for tr in table.find("tbody").find_all("tr", recursive=False):
        tds = tr.find_all("td", recursive=False)
        if not tds:
            continue
        tr_cls = _classes(tr)
        row: dict[str, Any] = {
            "pid": None, "name": "", "country": "", "countryClass": None,
            "rank": None, "currentRank": None, "currentSeeding": None, "seeding": None,
            "total": None, "change": 0, "cells": [], "star": False,
            "flags": {
                "cutoff": "cutoff" in tr_cls,
                "goodtimes": "goodtimes" in tr_cls,
                "newcomer": "newcomer" in tr_cls,
                "insideCutoff": "insidecutoff" in tr_cls,
            },
        }
        seen_player = False
        for td in tds:
            cls = _classes(td)
            js = "javascript_on" in cls
            txt = clean_text(td.get_text(" ", strip=True))
            if "position" in cls:
                row["rank"] = parse_money(txt.split(".")[0])
            elif "player" in cls:
                pid, name, cclass, title = _player_anchor(td)
                row.update(pid=pid, name=name or txt, countryClass=cclass)
                if td.find("img", src=re.compile(r"star\.png")) is not None:
                    row["star"] = True
                seen_player = True
            elif "nationality" in cls:
                row["country"] = txt
            elif "event" in cls:
                row["cells"].append(parse_cell(td))
            elif "currentranking" in cls and not js:
                row["currentRank"] = parse_money(txt)
            elif "currentseeding" in cls and not js:
                row["currentSeeding"] = parse_money(txt)
            elif "ranking" in cls and not js:
                row["currentRank"] = parse_money(txt)
            elif "seeding" in cls and not js:
                row["seeding"] = parse_money(txt)
            elif "sum" in cls and not js:
                row["total"] = parse_money(txt)
            elif "change" in cls and not js and seen_player:
                row["change"] = parse_money(txt) or 0
        rows.append(row)
    info_el = soup.select_one("p.info")
    title_el = soup.select_one("h1 .name, h1")
    return {
        "generatedAt": generated_at(html),
        "season": season_from_title(html),
        "title": clean_text(title_el.get_text(" ", strip=True)) if title_el else "",
        "info": clean_text(info_el.get_text(" ", strip=True)) if info_el else "",
        "events": headers,
        "rows": rows,
    }


# ---------------------------------------------------------------------------
# Template 31 - official (current) world rankings
# ---------------------------------------------------------------------------

def parse_official(html: str | bytes) -> dict[str, Any]:
    soup = soup_of(html)
    table = soup.find("table", id="currentmoneyrankings")
    if table is None:
        table = soup.find("table", class_="display")
    if table is None:
        raise ValueError("template=31 table #currentmoneyrankings not found")
    rows = []
    for tr in table.find("tbody").find_all("tr", recursive=False):
        tds = tr.find_all("td", recursive=False)
        if not tds:
            continue
        row: dict[str, Any] = {
            "pid": None, "name": "", "country": "", "countryClass": None,
            "rank": None, "rankChange": 0, "total": None, "pointsChange": 0,
        }
        seen_player = False
        for td in tds:
            cls = _classes(td)
            js = "javascript_on" in cls
            txt = clean_text(td.get_text(" ", strip=True))
            if "position" in cls:
                row["rank"] = parse_money(txt.split(".")[0])
            elif "player" in cls:
                pid, name, cclass, _ = _player_anchor(td)
                row.update(pid=pid, name=name or txt, countryClass=cclass)
                seen_player = True
            elif "nationality" in cls:
                row["country"] = txt
            elif "sum" in cls and not js:
                row["total"] = parse_money(txt)
            elif "change" in cls and not js:
                val = parse_money(txt) or 0
                if not seen_player:
                    row["rankChange"] = val
                else:
                    row["pointsChange"] = val
        rows.append(row)
    info_el = soup.select_one("p.info")
    updated_event_id = None
    updated_text = ""
    if info_el is not None:
        a = info_el.find("a", href=re.compile(r"event=(\d+)"))
        if a is not None:
            m = re.search(r"event=(\d+)", a["href"])
            updated_event_id = int(m.group(1)) if m else None
            updated_text = clean_text(a.get_text(" ", strip=True))
    return {
        "generatedAt": generated_at(html),
        "season": season_from_title(html),
        "updatedAfterEventId": updated_event_id,
        "updatedAfterText": updated_text,
        "rows": rows,
    }


# ---------------------------------------------------------------------------
# Template 2 - calendar
# ---------------------------------------------------------------------------

def _iso_date(dot_date: str) -> str:
    return (dot_date or "").strip().replace(".", "-")


def parse_calendar(html: str | bytes) -> dict[str, Any]:
    soup = soup_of(html)
    table = soup.find("table", id="diary")
    if table is None:
        raise ValueError("calendar table #diary not found")
    events = []
    for idx, tr in enumerate(table.find("tbody").find_all("tr", recursive=False)):
        tds = tr.find_all("td", recursive=False)
        if len(tds) < 13:
            continue
        tour = clean_text(tds[0].get_text(" ", strip=True))
        if tour != "Main":
            continue
        link = tds[5].find("a", href=re.compile(r"event=(\d+)"))
        event_id = None
        if link is not None:
            m = re.search(r"event=(\d+)", link["href"])
            event_id = int(m.group(1)) if m else None
        tr_cls = _classes(tr)
        status = "scheduled"
        for s in ("current", "upcoming", "former"):
            if s in tr_cls:
                status = s
                break
        events.append({
            "seq": idx + 1,
            "id": event_id,
            "name": clean_text(tds[5].get_text(" ", strip=True)),
            "type": clean_text(tds[6].get_text(" ", strip=True)),
            "start": _iso_date(tds[2].get_text(strip=True)),
            "end": _iso_date(tds[3].get_text(strip=True)),
            "dateLabel": clean_text(tds[4].get_text(" ", strip=True)),
            "venue": clean_text(tds[7].get_text(" ", strip=True)),
            "city": clean_text(tds[8].get_text(" ", strip=True)),
            "country": clean_text(tds[9].get_text(" ", strip=True)),
            "prizeFirst": parse_money(tds[11].get_text(strip=True)) or 0,
            "winnerPrize": parse_money(tds[12].get_text(strip=True)),
            "numPlayers": parse_money(tds[13].get_text(strip=True)),
            "status": status,
        })
    return {
        "generatedAt": generated_at(html),
        "season": season_from_title(html),
        "events": events,
    }


# ---------------------------------------------------------------------------
# Event page (draw, rounds, prize info, pending matches)
# ---------------------------------------------------------------------------

_MONEY_RE = re.compile(r"£\s*([\d,]+)")


def _parse_roundinfo(th) -> dict[str, Any]:
    info = th.select_one(".roundinfo")
    out: dict[str, Any] = {
        "prizeText": clean_text(info.get_text(" ", strip=True)) if info else "",
        "bestOf": None, "last": None,
        "winnerPrize": None, "runnerUpPrize": None, "loserPrizes": [],
    }
    if info is None:
        return out
    text = out["prizeText"]
    m = re.search(r"Best of\s+(\d+)", text)
    if m:
        out["bestOf"] = int(m.group(1))
    m = re.search(r"Last\s+(\d+)", text)
    if m:
        out["last"] = int(m.group(1))
    for span in info.find_all("span"):
        title = span.get("title") or ""
        if title.startswith("Winner receives"):
            vals = _MONEY_RE.findall(title)
            if vals:
                out["winnerPrize"] = int(vals[0].replace(",", ""))
        elif title.startswith("Runner-up receives"):
            vals = _MONEY_RE.findall(title)
            if vals:
                out["runnerUpPrize"] = int(vals[0].replace(",", ""))
        elif title.startswith("Losers receive"):
            out["loserPrizes"] = [int(v.replace(",", "")) for v in _MONEY_RE.findall(title)]
    if out["loserPrizes"] == []:
        m = re.search(r"Losers receive\s+£\s*([\d,]+)(?:\s*/\s*£\s*([\d,]+))?", text)
        if m:
            out["loserPrizes"] = [int(g.replace(",", "")) for g in m.groups() if g is not None]
    return out


def _parse_player_cell(td) -> dict[str, Any]:
    """Parse one ``td.player`` cell.

    snooker.org prefills future-round cells with a slash-separated placeholder pair
    (e.g. ``K Wilson / R O'Sullivan`` for "winner of R1-1 vs winner of R1-2") or
    ``To be decided``.  Those are NOT two confirmed players: return
    ``player=None, placeholder=True`` and keep the raw pair in
    ``placeholderPlayers`` so callers can build a TBD label instead of advancing
    seeds into later rounds.
    """
    anchors = td.find_all("a", href=re.compile(r"player=(\d+)"))
    text = clean_text(td.get_text(" ", strip=True))
    seed_el = td.find("span", class_="seeding")
    seed = None
    if seed_el is not None:
        sm = re.search(r"(\d+)", seed_el.get_text(strip=True))
        seed = int(sm.group(1)) if sm else None
    if len(anchors) == 1 and "/" not in text:
        a = anchors[0]
        m = re.search(r"player=(\d+)", a["href"])
        return {
            "player": {
                "pid": int(m.group(1)),
                "name": clean_text(a.get_text(" ", strip=True)),
                "seed": seed,
                "countryClass": (_classes(a) or [None])[0],
            },
            "placeholder": False,
            "placeholderPlayers": None,
            "placeholderText": None,
        }
    placeholder_players = None
    if len(anchors) >= 2:
        placeholder_players = []
        for a in anchors:
            m = re.search(r"player=(\d+)", a["href"])
            placeholder_players.append({
                "pid": int(m.group(1)),
                "name": clean_text(a.get_text(" ", strip=True)),
                "fullName": a.get("title") or None,
                "countryClass": (_classes(a) or [None])[0],
            })
    return {
        "player": None,
        "placeholder": True,
        "placeholderPlayers": placeholder_players,
        "placeholderText": text or None,
    }


def _parse_event_match(tr) -> dict[str, Any] | None:
    tds = tr.find_all("td", recursive=False)
    if not tds:
        return None
    tr_cls = _classes(tr)
    unfinished_row = "unfinished" in tr_cls  # snooker.org marks in-progress matches on the <tr>
    player_cells = []
    scores = []
    delim = ""
    scheduled = None
    walkover = False
    for td in tds:
        cls = _classes(td)
        if "h2h" in cls or "number" in cls:
            continue
        if "player" in cls:
            player_cells.append(td)
        elif "first-score" in cls or "last-score" in cls:
            scores.append(clean_text(td.get_text(" ", strip=True)))
        elif "score-delim" in cls:
            delim = clean_text(td.get_text(" ", strip=True))
        elif "score" in cls:
            txt = clean_text(td.get_text(" ", strip=True)).lower()
            if txt in ("w/o", "w.o.", "wo", "walkover"):
                walkover = True
        if scheduled is None:
            sp = td.find("span", attrs={"data-localtime-format": True})
            if sp is not None:
                raw = clean_text(sp.get_text(" ", strip=True))
                mm = re.match(r"(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})Z", raw)
                if mm:
                    scheduled = f"{mm.group(1)}T{mm.group(2)}Z"
    if not player_cells:
        return None
    side1 = _parse_player_cell(player_cells[0]) if len(player_cells) > 0 else {
        "player": None, "placeholder": True, "placeholderPlayers": None, "placeholderText": None,
    }
    side2 = _parse_player_cell(player_cells[1]) if len(player_cells) > 1 else {
        "player": None, "placeholder": True, "placeholderPlayers": None, "placeholderText": None,
    }
    p1, p2 = side1["player"], side2["player"]
    s1 = int(scores[0]) if len(scores) > 0 and scores[0].isdigit() else None
    s2 = int(scores[1]) if len(scores) > 1 and scores[1].isdigit() else None
    if walkover:
        # winner is not encoded in the row (bracket resolver derives it from the next round's prefill)
        status = "walkover"
        winner = None
    elif unfinished_row and delim != "v":
        # match under way (partial score, e.g. final session break): not decided yet
        status = "live"
        winner = None
    elif s1 is not None and s2 is not None and delim != "v":
        status = "completed"
        winner = None
        if p1 is not None and p2 is not None and s1 != s2:
            winner = p1["pid"] if s1 > s2 else p2["pid"]
    elif delim == "v":
        status = "pending"
        winner = None
    else:
        status = "unknown"
        winner = None
    return {
        "player1": p1, "player2": p2,
        "placeholder1": bool(side1["placeholder"]), "placeholder2": bool(side2["placeholder"]),
        "placeholderPlayers1": side1.get("placeholderPlayers"),
        "placeholderPlayers2": side2.get("placeholderPlayers"),
        "placeholderText1": side1.get("placeholderText"),
        "placeholderText2": side2.get("placeholderText"),
        "score1": s1, "score2": s2, "status": status, "winnerPid": winner,
        "scheduledUtc": scheduled, "delim": delim, "inProgress": unfinished_row, "walkover": walkover,
    }


def parse_event(html: str | bytes) -> dict[str, Any]:
    soup = soup_of(html)
    h1 = soup.find("h1")
    tables = soup.select("table#event")
    blocks: list[dict[str, Any]] = []
    for t_idx, table in enumerate(tables):
        rounds: list[dict[str, Any]] = []
        current: dict[str, Any] | None = None

        def add_row(tr) -> None:
            if current is None:
                return
            if "info" in _classes(tr):
                return
            match = _parse_event_match(tr)
            if match is not None:
                current["matches"].append(match)

        def open_round(thead) -> None:
            nonlocal current
            r = thead.select_one("span.round")
            if r is None:
                return
            current = {"name": clean_text(r.get_text(" ", strip=True)), **_parse_roundinfo(thead), "matches": []}
            rounds.append(current)

        for el in table.children:
            name = getattr(el, "name", None)
            if name == "thead":
                open_round(el)
            elif name == "tbody":
                # Group-stage rows (e.g. Championship League) are wrapped in a plain
                # <tbody>; the preceding <tbody class="leaguetable"> holds standings.
                if "leaguetable" in _classes(el):
                    continue
                for tr in el.find_all("tr", recursive=False):
                    add_row(tr)
            elif name == "tr":
                add_row(el)
        blocks.append({"index": t_idx, "rounds": rounds})
    return {
        "generatedAt": generated_at(html),
        "title": clean_text(h1.get_text(" ", strip=True)) if h1 else "",
        "main": blocks[0]["rounds"] if blocks else [],
        "qualifiers": [r for b in blocks[1:] for r in b["rounds"]],
    }


def _parse_fixture_row(tr) -> dict[str, Any] | None:
    """One row of a template=24 / template=21 match table (``td.round`` + players + scores)."""
    tr_cls = _classes(tr)
    if "eventinfo" in tr_cls or "time" in tr_cls:
        return None
    tds = tr.find_all("td", recursive=False)
    if not tds:
        return None
    player_tds = [td for td in tds if "player" in _classes(td) and "h2h" not in _classes(td)]
    if len(player_tds) < 2:
        return None
    round_label = ""
    best_of = None
    round_td = next((td for td in tds if "round" in _classes(td)), None)
    if round_td is not None:
        anchor = round_td.find("a")
        round_label = clean_text((anchor or round_td).get_text(" ", strip=True))
        info = round_td.find("span", class_="roundinfo")
        if info is not None:
            raw_info = str(info)
            m = re.search(r"Best of\s+(\d+)", raw_info, re.I)
            if m:
                best_of = int(m.group(1))
            else:
                m2 = re.search(r"(\d+)", clean_text(info.get_text(" ", strip=True)))
                if m2:
                    best_of = int(m2.group(1))
        round_label = re.sub(r"\(.*?\)\s*$", "", round_label).strip() or round_label
    side1 = _parse_player_cell(player_tds[0])
    side2 = _parse_player_cell(player_tds[1])
    p1, p2 = side1["player"], side2["player"]
    if p1 is None or p2 is None:
        return None  # TBD rows cannot be shown as concrete fixtures
    scores: list[str] = []
    delim = ""
    scheduled = None
    estimated = False
    walkover = False
    for td in tds:
        cls = _classes(td)
        if "h2h" in cls or "number" in cls or "round" in cls or "player" in cls:
            continue
        if "first-score" in cls or "last-score" in cls:
            scores.append(clean_text(td.get_text(" ", strip=True)))
        elif "score-delim" in cls:
            delim = clean_text(td.get_text(" ", strip=True))
        elif "score" in cls:
            txt = clean_text(td.get_text(" ", strip=True)).lower()
            if txt in ("w/o", "w.o.", "wo", "walkover"):
                walkover = True
        if scheduled is None:
            sp = td.find("span", attrs={"data-localtime-format": True})
            if sp is not None:
                raw_t = clean_text(sp.get_text(" ", strip=True))
                # Only explicit UTC values ("...Z") are trusted.  Bare server-local stamps
                # (span.this-moddate "22.12.2026 12:08:03", score title "Last modified: ...")
                # are never parsed, so known UTC/Beijing kickoff times cannot be overwritten.
                mm = re.match(r"^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})Z\b", raw_t)
                if mm:
                    scheduled = f"{mm.group(1)}T{mm.group(2)}Z"
                    td_title = (td.get("title") or "").strip().lower()
                    estimated = bool(re.search(r"\bEst\.", clean_text(td.get_text(" ", strip=True)))) or td_title.startswith("estimated")
    s1 = int(scores[0]) if len(scores) > 0 and scores[0].isdigit() else None
    s2 = int(scores[1]) if len(scores) > 1 and scores[1].isdigit() else None
    unfinished_row = "unfinished" in tr_cls
    if walkover:
        status, winner = "walkover", None
    elif unfinished_row and delim != "v":
        status, winner = "live", None
    elif s1 is not None and s2 is not None and delim != "v":
        status = "completed"
        if "winner" in _classes(player_tds[0]):
            winner = p1["pid"]
        elif "winner" in _classes(player_tds[1]):
            winner = p2["pid"]
        else:
            winner = p1["pid"] if s1 > s2 else p2["pid"] if s2 > s1 else None
    elif delim == "v":
        status, winner = "pending", None
    else:
        status, winner = "unknown", None
    return {
        "round": round_label,
        "bestOf": best_of,
        "player1": p1,
        "player2": p2,
        "score1": s1,
        "score2": s2,
        "status": status,
        "winnerPid": winner,
        "scheduledUtc": scheduled,
        "estimated": estimated,
        "walkover": walkover,
        "unfinished": unfinished_row,
    }


def _parse_fixture_rows(table) -> list[dict[str, Any]]:
    matches: list[dict[str, Any]] = []
    for tr in table.select("tbody tr"):
        row = _parse_fixture_row(tr)
        if row is not None:
            matches.append(row)
    return matches


def parse_schedule_matches(html: str | bytes) -> dict[str, Any]:
    """Parse snooker.org ``template=24`` (Upcoming Matches by scheduled time).

    Rows mirror the event-page match table but carry a ``td.round`` label
    (e.g. ``Grp A``) with a ``Best of N`` roundinfo instead of round headers.
    """
    soup = soup_of(html)
    table = soup.find("table", id="latest") or soup.find("table", class_="matches")
    if table is None:
        raise ValueError("template=24 upcoming-matches table #latest not found")
    h1 = soup.find("h1")
    info_el = soup.select_one("p.info")
    return {
        "generatedAt": generated_at(html),
        "title": clean_text(h1.get_text(" ", strip=True)) if h1 else "",
        "info": clean_text(info_el.get_text(" ", strip=True)) if info_el else "",
        "matches": _parse_fixture_rows(table),
    }


def parse_live_scores(html: str | bytes) -> dict[str, Any]:
    """Parse snooker.org ``template=21`` Live Scores (recent + ongoing + imminent).

    Rows reuse the template=24 fixture-table structure (``td.round`` label + roundinfo,
    ``data-localtime-format`` UTC spans, ``unfinished`` live rows carrying partial
    scores).  A Live Scores page without a ``#ongoing`` table (no ongoing/imminent
    matches, e.g. a not-yet-started event) is valid and yields ``matches: []``.
    """
    soup = soup_of(html)
    h1 = soup.find("h1")
    title_el = soup.find("title")
    title_text = clean_text(title_el.get_text(" ", strip=True)) if title_el else ""
    h1_text = clean_text(h1.get_text(" ", strip=True)) if h1 else ""
    info_el = soup.select_one("p.info")
    table = soup.find("table", id="ongoing")
    if table is None:
        if "live scores" not in title_text.lower() and "live scores" not in h1_text.lower():
            raise ValueError("template=21 live-scores page not recognised")
        matches: list[dict[str, Any]] = []
    else:
        matches = _parse_fixture_rows(table)
    return {
        "generatedAt": generated_at(html),
        "title": h1_text,
        "info": clean_text(info_el.get_text(" ", strip=True)) if info_el else "",
        "matches": matches,
    }


def pending_matches(event_doc: dict[str, Any]) -> list[dict[str, Any]]:
    """Return undecided main-draw matches (scheduled 'pending' or under way 'live') with both players known.

    Future-round placeholder rows (``K Wilson / R O'Sullivan`` or ``To be decided``)
    have ``player1``/``player2`` = None and are excluded until both feeders finish.
    """
    out = []
    for rnd in event_doc.get("main", []):
        for m in rnd["matches"]:
            if (
                m["status"] in ("pending", "live")
                and m.get("player1") and m.get("player2")
                and not m.get("placeholder1") and not m.get("placeholder2")
            ):
                out.append({**m, "round": rnd["name"], "bestOf": rnd.get("bestOf"),
                            "winnerPrize": rnd.get("winnerPrize"), "runnerUpPrize": rnd.get("runnerUpPrize")})
    return out


def lookup_cell(rows: list[dict[str, Any]], event_id: int) -> dict[int, dict[str, Any]]:
    """Build pid -> cell for the column whose event id matches."""
    out = {}
    for row in rows:
        for cell in row.get("cells", []):
            if cell.get("eventId") == event_id:
                out[row["pid"]] = cell
                break
    return out
