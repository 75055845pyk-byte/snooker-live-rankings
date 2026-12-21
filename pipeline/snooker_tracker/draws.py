"""Build optional data/draws.json: the next ranking event's full knockout tree.

This document powers the What-If feasibility checks (fixed bracket constraints)
in the frontend.  It is strictly optional: when the event page is missing,
unparseable or describes a random-redraw format (e.g. Snooker Shoot-Out), the
builder emits a valid quota-only document (``mode='quota'``, ``rounds=[]``) and
never blocks the ranking refresh or the £0 reconciliation.

Only standard single-elimination trees are resolved: each round's match count
must equal the previous round's (one feeder + one direct entrant) or half of it
(two feeders).  Anything else degrades safely to quota-only.
"""

from __future__ import annotations

import re
from collections import deque
from typing import Any

from .catalog import country_zh, event_short_zh, event_slug, event_zh
from .invitationals import (
    SNOOKER_EVENT_URL,
    PlayerIndex,
    _match_finished,
    _short_zh_name,
    _side_player,
    round_zh_local,
)
from .textutil import beijing_hm, format_date_range_zh, season_label

# random-redraw / non-fixed-bracket formats: quota-only constraints
RANDOM_DRAW_SLUGS = {"shoot-out", "snooker-shoot-out"}
RANDOM_DRAW_NOTE = "随机重抽赛制（每轮重新抽签）：不适用固定签表约束，仅按名额上限校验。"


def _round_rank(name: str) -> int | None:
    n = (name or "").strip()
    if n == "Final":
        return 1000
    if n == "Semifinals":
        return 900
    if n == "Quarterfinals":
        return 800
    m = re.fullmatch(r"Round (\d+)", n, re.I)
    if m:
        return 700 + int(m.group(1))
    m = re.fullmatch(r"Qual(?:ifying)? Round (\d+)", n, re.I)
    if m:
        return 600 + int(m.group(1))
    return None


def _round_zh(name: str, last: int | None) -> str:
    if name == "Final":
        return "决赛"
    if name == "Semifinals":
        return "半决赛"
    if name == "Quarterfinals":
        return "1/4 决赛"
    if last:
        return f"{last} 强轮"
    return round_zh_local(name)


def _slot_for(name: str, idx: int) -> str:
    if name == "Quarterfinals":
        return f"QF{idx + 1}"
    if name == "Semifinals":
        return f"SF{idx + 1}"
    if name == "Final":
        return "F1"
    m = re.fullmatch(r"Qual(?:ifying)? Round (\d+)", name or "", re.I)
    if m:
        return f"Q{m.group(1)}-{idx + 1}"
    m = re.fullmatch(r"Round (\d+)", name or "", re.I)
    if m:
        return f"R{m.group(1)}-{idx + 1}"
    return f"M{idx + 1}"


def _collect_raw_rounds(doc: dict[str, Any]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    for src in list(doc.get("main") or []) + list(doc.get("qualifiers") or []):
        name = (src.get("name") or "").strip()
        rank = _round_rank(name)
        if rank is None:
            raise ValueError(f"unsupported round name {name!r}")
        if name in seen_names:
            raise ValueError(f"duplicate round {name!r}")
        seen_names.add(name)
        matches = [m for m in (src.get("matches") or []) if isinstance(m, dict)]
        if not matches:
            raise ValueError(f"round {name!r} has no matches")
        out.append({
            "name": name,
            "rank": rank,
            "bestOf": src.get("bestOf"),
            "last": src.get("last"),
            "winnerPrize": src.get("winnerPrize"),
            "runnerUpPrize": src.get("runnerUpPrize"),
            "loserPrizes": list(src.get("loserPrizes") or []),
            "raw_matches": matches,
        })
    if len(out) < 2:
        raise ValueError("not enough rounds for a knockout bracket")
    out.sort(key=lambda r: r["rank"])
    for i in range(1, len(out)):
        prev_n = len(out[i - 1]["raw_matches"])
        cur_n = len(out[i]["raw_matches"])
        if prev_n not in (cur_n, 2 * cur_n):
            raise ValueError(
                f"round {out[i]['name']!r} has {cur_n} matches but previous round {out[i - 1]['name']!r} has {prev_n}"
            )
    if len(out[-1]["raw_matches"]) != 1:
        raise ValueError("final round must have exactly one match")
    return out


def _raw_side_pids(raw: dict[str, Any], side: int) -> set[int]:
    pids: set[int] = set()
    pl = raw.get(f"player{side}")
    if isinstance(pl, dict) and pl.get("pid") is not None:
        pids.add(int(pl["pid"]))
    for ph in raw.get(f"placeholderPlayers{side}") or []:
        if isinstance(ph, dict) and ph.get("pid") is not None:
            pids.add(int(ph["pid"]))
    return pids


def _raw_side_text(raw: dict[str, Any], side: int) -> str:
    return (raw.get(f"placeholderText{side}") or "").strip()


def _raw_side_real(raw: dict[str, Any], side: int) -> dict[str, Any] | None:
    pl = raw.get(f"player{side}")
    if isinstance(pl, dict) and not raw.get(f"placeholder{side}"):
        return pl
    return None


def _feeder_players(feeder: dict[str, Any] | None) -> list[dict[str, Any]]:
    if not feeder:
        return []
    return [p for p in (feeder.get("player1"), feeder.get("player2")) if p]


def _text_mentions(text: str, players: list[dict[str, Any]]) -> bool:
    if not text:
        return False
    t = re.sub(r"\s+", " ", text).strip().lower()
    if not t or t in ("to be decided", "tbd"):
        return False
    for p in players:
        en = (p.get("nameEn") or "").strip().lower()
        zh = (p.get("nameZh") or "").strip()
        if zh and zh in text:
            return True
        if not en:
            continue
        if en in t:
            return True
        last = re.split(r"\s+", en)[-1].strip(".'")
        if last and re.search(r"(?<![a-z])" + re.escape(last) + r"(?![a-z])", t):
            return True
    return False


def _resolve_label(feeder: dict[str, Any] | None, raw: dict[str, Any] | None, side: int) -> str:
    if feeder is not None:
        p1, p2 = feeder.get("player1"), feeder.get("player2")
        if p1 and p2:
            return f"{_short_zh_name(p1)} / {_short_zh_name(p2)} 胜者"
        return f"{feeder.get('slot') or '待定'} 胜者"
    text = _raw_side_text(raw or {}, side)
    if not text or text.lower() in ("to be decided", "tbd"):
        return "待定"
    return text


def _single_feeder_side(prev_match: dict[str, Any], raw: dict[str, Any], slot: str) -> int:
    """Which raw side of a one-feeder round comes from the corresponding previous match."""
    winner_id = prev_match.get("winnerId") if _match_finished(prev_match) else None
    prev_players = _feeder_players(prev_match)
    prev_pids = {p["id"] for p in prev_players if p.get("id") is not None}

    def score(side: int) -> int:
        pl = _raw_side_real(raw, side)
        pids = _raw_side_pids(raw, side)
        text = _raw_side_text(raw, side)
        if winner_id is not None:
            if pl is not None and pl.get("pid") == winner_id:
                return 5
            if winner_id in pids:
                return 4
            if _text_mentions(text, prev_players):
                return 3
            return 0
        if pids and prev_pids and (pids & prev_pids):
            return 3
        if _text_mentions(text, prev_players):
            return 2
        if pl is None:
            return 1
        return 0

    s1, s2 = score(1), score(2)
    if s1 == s2:
        ph1 = _raw_side_real(raw, 1) is None
        ph2 = _raw_side_real(raw, 2) is None
        if ph1 != ph2:
            return 1 if ph1 else 2
        raise ValueError(f"cannot determine feeder side for {slot}")
    return 1 if s1 > s2 else 2


def _double_feeds(prev_a: dict[str, Any], prev_b: dict[str, Any], raw: dict[str, Any]) -> list[str]:
    """Order the two feeder matches to match the raw player1 / player2 sides."""
    def side_feeder_score(side: int, feeder: dict[str, Any]) -> int:
        pl = _raw_side_real(raw, side)
        pids = _raw_side_pids(raw, side)
        text = _raw_side_text(raw, side)
        fplayers = _feeder_players(feeder)
        fpids = {p["id"] for p in fplayers if p.get("id") is not None}
        wid = feeder.get("winnerId") if _match_finished(feeder) else None
        if wid is not None:
            if pl is not None and pl.get("pid") == wid:
                return 5
            if wid in pids:
                return 4
            if _text_mentions(text, fplayers):
                return 3
            return 0
        if pids and fpids and (pids & fpids):
            return 3
        if _text_mentions(text, fplayers):
            return 2
        if pl is None:
            return 1
        return 0

    direct = side_feeder_score(1, prev_a) + side_feeder_score(2, prev_b)
    swapped = side_feeder_score(1, prev_b) + side_feeder_score(2, prev_a)
    if swapped > direct:
        return [prev_b["slot"], prev_a["slot"]]
    return [prev_a["slot"], prev_b["slot"]]


def _resolve_doc(doc: dict[str, Any], idx: PlayerIndex, prize_stages: list[dict[str, Any]]) -> dict[str, Any]:
    raw_rounds = _collect_raw_rounds(doc)
    slot_map: dict[str, dict[str, Any]] = {}
    rounds_out: list[dict[str, Any]] = []
    prev_matches: list[dict[str, Any]] = []
    prev_n = 0

    for order, rnd in enumerate(raw_rounds):
        name = rnd["name"]
        raw_matches = rnd["raw_matches"]
        cur_n = len(raw_matches)
        mode = None
        if order > 0:
            mode = "double" if prev_n == 2 * cur_n else "single"
        matches_out: list[dict[str, Any]] = []
        for i, raw in enumerate(raw_matches):
            slot = _slot_for(name, i)
            if mode == "double":
                feeds = _double_feeds(prev_matches[2 * i], prev_matches[2 * i + 1], raw)
            elif mode == "single":
                feeder_match = prev_matches[i]
                feeder_side = _single_feeder_side(feeder_match, raw, slot)
                feeds = [None, None]
                feeds[feeder_side - 1] = feeder_match["slot"]
            else:
                feeds = [None, None]

            sides_players: list[dict[str, Any] | None] = []
            sides_labels: list[str | None] = []
            for side in (1, 2):
                feed_slot = feeds[side - 1]
                feeder = slot_map.get(feed_slot) if feed_slot else None
                raw_pl = _raw_side_real(raw, side)
                side_player = None
                # a walkover row carries no winner; the next round's prefill names the
                # player who advanced (e.g. David Gilbert w/o Stephen Maguire -> R2 Gilbert)
                if (
                    feeder is not None
                    and feeder.get("walkover")
                    and feeder.get("winnerId") is None
                    and raw_pl is not None
                ):
                    fpids = {p["id"] for p in _feeder_players(feeder) if p.get("id") is not None}
                    if raw_pl.get("pid") in fpids:
                        feeder["winnerId"] = raw_pl["pid"]
                        feeder["status"] = "completed"
                if feeder is not None:
                    if _match_finished(feeder) and feeder.get("winnerId") is not None:
                        for cand in _feeder_players(feeder):
                            if cand.get("id") == feeder["winnerId"]:
                                side_player = dict(cand)
                                break
                    # unresolved feeder -> TBD even if the source prefilled a seed name
                elif raw_pl is not None:
                    info = _side_player(raw_pl, idx)
                    if info:
                        side_player = {
                            "id": info["id"], "nameEn": info["nameEn"], "nameZh": info.get("nameZh"),
                            "flag": info.get("flag"), "seed": info.get("seed"),
                            "inRankings": info.get("inRankings", False),
                        }
                label = None if side_player is not None else _resolve_label(feeder, raw, side)
                sides_players.append(side_player)
                sides_labels.append(label)

            p1, p2 = sides_players
            tbd = p1 is None or p2 is None
            raw_status = raw.get("status") or "pending"
            s1, s2 = raw.get("score1"), raw.get("score2")
            winner_id = None
            walkover = bool(raw.get("walkover"))
            if tbd:
                status = "live" if raw_status in ("live", "in_progress") else "pending"
                s1 = None
                s2 = None
            elif walkover or raw_status == "walkover":
                status = "walkover"
            elif raw_status in ("completed", "finished"):
                status = "completed"
                raw_w = raw.get("winnerPid")
                if raw_w is not None and p1 and p2 and raw_w in (p1.get("id"), p2.get("id")):
                    winner_id = raw_w
                elif s1 is not None and s2 is not None and s1 != s2:
                    winner_id = p1.get("id") if s1 > s2 else p2.get("id")
            elif raw_status == "live":
                status = "live"
            elif raw_status == "unknown":
                status = "unknown"
            else:
                status = "pending"

            match = {
                "slot": slot,
                "index": i + 1,
                "round": name,
                "roundOrder": order,
                "roundNameZh": _round_zh(name, rnd.get("last")),
                "half": None,
                "feeds": feeds,
                "player1": p1,
                "player2": p2,
                "player1Label": sides_labels[0],
                "player2Label": sides_labels[1],
                "placeholderText1": _raw_side_text(raw, 1) or None,
                "placeholderText2": _raw_side_text(raw, 2) or None,
                "tbd": tbd,
                "status": status,
                "winnerId": winner_id,
                "walkover": walkover,
                "score1": s1,
                "score2": s2,
                "scheduledUtc": raw.get("scheduledUtc"),
                "scheduledBeijing": beijing_hm(raw["scheduledUtc"]) if raw.get("scheduledUtc") else None,
            }
            matches_out.append(match)
            slot_map[slot] = match
        rounds_out.append({
            "name": name,
            "nameZh": _round_zh(name, rnd.get("last")),
            "order": order,
            "bestOf": rnd.get("bestOf"),
            "last": rnd.get("last"),
            "winnerPrize": rnd.get("winnerPrize"),
            "runnerUpPrize": rnd.get("runnerUpPrize"),
            "loserPrizes": rnd.get("loserPrizes") or [],
            "winnerStageKeys": [],
            "loserStageKeys": [],
            "matches": matches_out,
        })
        prev_matches = matches_out
        prev_n = cur_n

    # ---- parent links & half propagation ------------------------------------
    parent_of: dict[str, str] = {}
    for rnd in rounds_out:
        for m in rnd["matches"]:
            for f in m["feeds"]:
                if not f:
                    continue
                if f not in slot_map:
                    raise ValueError(f"unknown feeder {f!r} on {m['slot']}")
                if f in parent_of:
                    raise ValueError(f"feeder {f!r} has multiple parents")
                parent_of[f] = m["slot"]
    final_slot = rounds_out[-1]["matches"][0]["slot"]
    for slot in slot_map:
        if slot != final_slot and slot not in parent_of:
            raise ValueError(f"match {slot!r} does not feed any later round")
    final_match = slot_map[final_slot]
    final_match["half"] = None
    queue: deque[dict[str, Any]] = deque()
    for idx_side, f in enumerate(final_match["feeds"]):
        if f:
            h = "upper" if idx_side == 0 else "lower"
            slot_map[f]["half"] = h
            queue.append(slot_map[f])
    while queue:
        m = queue.popleft()
        for f in m["feeds"]:
            if f:
                slot_map[f]["half"] = m["half"]
                queue.append(slot_map[f])

    # ---- stage mapping (prize-table stage key -> elimination round) ---------
    stage_map = _build_stage_map(rounds_out, prize_stages)
    for key, info in stage_map.items():
        ro = info["roundOrder"]
        if ro < 0 or ro >= len(rounds_out):
            continue
        if info["outcome"] == "win":
            rounds_out[ro]["winnerStageKeys"].append(key)
        else:
            rounds_out[ro]["loserStageKeys"].append(key)

    # ---- player index / entry slots / actual status --------------------------
    entries: dict[int, dict[str, Any]] = {}
    order_players: list[int] = []
    for rnd in rounds_out:
        for m in rnd["matches"]:
            for p in (m["player1"], m["player2"]):
                if not p or p.get("id") is None:
                    continue
                pid = int(p["id"])
                cur = entries.get(pid)
                if cur is None:
                    entries[pid] = {
                        "id": pid,
                        "nameEn": p.get("nameEn") or "",
                        "nameZh": p.get("nameZh"),
                        "flag": p.get("flag") or "",
                        "seed": p.get("seed"),
                        "inRankings": bool(p.get("inRankings")),
                        "entrySlot": m["slot"],
                        "entryRoundOrder": rnd["order"],
                        "entryRoundName": rnd["name"],
                        "entryRoundNameZh": rnd["nameZh"],
                    }
                    order_players.append(pid)
                elif cur["entryRoundOrder"] == rnd["order"] and cur["entrySlot"] != m["slot"]:
                    raise ValueError(f"player {pid} appears in multiple matches of round {rnd['name']!r}")

    players_out: list[dict[str, Any]] = []
    for pid in order_players:
        base = entries[pid]
        path: list[dict[str, Any]] = []
        cur_slot: str | None = base["entrySlot"]
        seen_slots: set[str] = set()
        while cur_slot and cur_slot not in seen_slots:
            seen_slots.add(cur_slot)
            m = slot_map[cur_slot]
            path.append(m)
            cur_slot = parent_of.get(cur_slot)
        wins = 0
        exit_order = None
        exit_name = None
        exit_name_zh = None
        status = "active"
        champion = False
        for m in path:
            present = any(p and p.get("id") == pid for p in (m["player1"], m["player2"]))
            if not present:
                break
            finished = m["status"] in ("completed", "finished") and m.get("winnerId") is not None
            if finished:
                if m["winnerId"] == pid:
                    wins += 1
                    if m["slot"] == final_slot:
                        champion = True
                    continue
                status = "eliminated"
                exit_order = m["roundOrder"]
                exit_name = m["round"]
                exit_name_zh = m["roundNameZh"]
                break
            break
        if champion:
            status = "champion"
        players_out.append({
            **base,
            "status": status,
            "exitRoundOrder": exit_order,
            "exitRoundName": exit_name,
            "exitRoundNameZh": exit_name_zh,
            "completedWins": wins,
        })

    if len(players_out) < 2:
        raise ValueError("resolved bracket has fewer than 2 players")

    return {
        "rounds": rounds_out,
        "players": players_out,
        "stageMap": stage_map,
        "fieldSize": len(players_out),
        "roundCount": len(rounds_out),
    }


def _build_stage_map(rounds: list[dict[str, Any]], prize_stages: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    n = len(rounds)
    final_order = n - 1
    out["champion"] = {"roundOrder": final_order, "outcome": "win"}
    out["runnerUp"] = {"roundOrder": final_order, "outcome": "lose"}
    if n >= 2:
        out["sf"] = {"roundOrder": final_order - 1, "outcome": "lose"}
    if n >= 3:
        out["qf"] = {"roundOrder": final_order - 2, "outcome": "lose"}
    by_last = {r["last"]: r["order"] for r in rounds[:-1] if r.get("last")}

    def by_points(pts: Any) -> list[int]:
        hits = []
        for r in rounds[:-1]:
            if pts is not None and pts in (r.get("loserPrizes") or []):
                hits.append(r["order"])
        return hits

    for st in prize_stages or []:
        key = st.get("key") or ""
        if not key or key in out:
            continue
        target = None
        if key == "l64_seed":
            target = 64
        else:
            m = re.fullmatch(r"l(\d+)", key)
            if m:
                target = int(m.group(1))
        if target is not None and target in by_last:
            out[key] = {"roundOrder": by_last[target], "outcome": "lose"}
            continue
        hits = by_points(st.get("points"))
        if len(hits) == 1:
            out[key] = {"roundOrder": hits[0], "outcome": "lose"}
    return out


def _base_event_meta(bundle: Any, rankings: dict[str, Any] | None, ctx: dict[str, Any], doc: dict[str, Any] | None) -> dict[str, Any]:
    ce = (rankings or {}).get("currentEvent") or {}
    cal = ctx.get("draw_cal") or ctx.get("current_cal") or {}
    name_en = cal.get("name") or cal.get("nameEn") or ce.get("nameEn") or ""
    slug = event_slug(name_en) if name_en else ce.get("slug")
    eid = cal.get("id") or ce.get("id")
    start = cal.get("start") or ce.get("start") or ""
    end = cal.get("end") or ce.get("end") or ""
    dates_label = ce.get("datesLabel") or (format_date_range_zh(start, end) if (start and end) else "")
    country = cal.get("country") or ce.get("country") or ""
    country_zh_val = cal.get("countryZh") or ce.get("countryZh") or (country_zh(country) if country else "")
    return {
        "id": eid,
        "slug": slug,
        "code": ce.get("code") or cal.get("code"),
        "nameEn": name_en or ce.get("nameEn") or "",
        "nameZh": ce.get("nameZh") or event_zh(name_en) if name_en else (ce.get("nameZh") or ""),
        "shortZh": ce.get("shortZh") or (event_short_zh(name_en) if name_en else ""),
        "start": start,
        "end": end,
        "datesLabel": dates_label,
        "venue": cal.get("venue") or ce.get("venue") or "",
        "city": cal.get("city") or ce.get("city") or "",
        "countryZh": country_zh_val,
        "sourceUrl": SNOOKER_EVENT_URL.format(id=eid) if eid else None,
        "pageGeneratedAt": (doc or {}).get("generatedAt"),
    }


def _quota_doc(
    bundle: Any,
    rankings: dict[str, Any] | None,
    ctx: dict[str, Any],
    event_meta: dict[str, Any],
    *,
    error: str | None,
    random_draw: bool = False,
    note: str | None = None,
) -> dict[str, Any]:
    season_code = getattr(bundle, "season", None) or ((rankings or {}).get("season") or {}).get("code") or 0
    return {
        "schemaVersion": 1,
        "season": {"code": season_code, "label": season_label(season_code) if season_code else ""},
        "builtAtUtc": ctx.get("built_at_iso") or "",
        "attribution": "Data source: snooker.org",
        "event": event_meta,
        "mode": "quota",
        "randomDraw": bool(random_draw),
        "parsed": False,
        "errorZh": error,
        "noteZh": note,
        "fieldSize": 0,
        "roundCount": 0,
        "rounds": [],
        "players": [],
        "stageMap": {},
    }


def fallback_draws(bundle: Any, rankings: dict[str, Any] | None, ctx: dict[str, Any], error: str | None, random_draw: bool = False) -> dict[str, Any]:
    """Valid quota-only document used when the draw page is unavailable or unparseable."""
    meta = _base_event_meta(bundle, rankings, ctx, None)
    return _quota_doc(bundle, rankings, ctx, meta, error=error, random_draw=random_draw, note=RANDOM_DRAW_NOTE if random_draw else None)


def build_draws(bundle: Any, rankings: dict[str, Any] | None, ctx: dict[str, Any]) -> dict[str, Any]:
    """Build the optional draws document for the next/active ranking event."""
    meta = _base_event_meta(bundle, rankings, ctx, None)
    slug = meta.get("slug") or ""
    if slug in RANDOM_DRAW_SLUGS:
        return fallback_draws(bundle, rankings, ctx, None, random_draw=True)

    event_id = meta.get("id")
    doc = None
    be_id = getattr(bundle, "draw_event_id", None)
    be_doc = getattr(bundle, "draw_event", None)
    if be_doc and (be_id is None or event_id is None or be_id == event_id):
        doc = be_doc
    meta = _base_event_meta(bundle, rankings, ctx, doc)
    if not doc or not (doc.get("main") or doc.get("qualifiers")):
        err = getattr(bundle, "draw_error", None) or "签表页面暂不可用（仅按名额上限校验）"
        return _quota_doc(bundle, rankings, ctx, meta, error=err)
    try:
        idx = PlayerIndex.from_rankings(rankings)
        stages = ((rankings or {}).get("currentEvent") or {}).get("prizeTable") or []
        resolved = _resolve_doc(doc, idx, stages)
    except Exception as exc:  # noqa: BLE001 - optional doc must never block the ranking refresh
        return _quota_doc(bundle, rankings, ctx, meta, error=f"签表解析失败（仅按名额上限校验）：{exc}")

    season_code = getattr(bundle, "season", None) or ((rankings or {}).get("season") or {}).get("code") or 0
    return {
        "schemaVersion": 1,
        "season": {"code": season_code, "label": season_label(season_code) if season_code else ""},
        "builtAtUtc": ctx.get("built_at_iso") or "",
        "attribution": "Data source: snooker.org",
        "event": meta,
        "mode": "bracket",
        "randomDraw": False,
        "parsed": True,
        "errorZh": None,
        "noteZh": None,
        "fieldSize": resolved["fieldSize"],
        "roundCount": resolved["roundCount"],
        "rounds": resolved["rounds"],
        "players": resolved["players"],
        "stageMap": resolved["stageMap"],
    }
