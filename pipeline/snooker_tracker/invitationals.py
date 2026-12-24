"""Build data/invitationals.json: Triple Crown progress / Grand Slam lights + invitational events.

Everything here is strictly informational and isolated from ranking points:
invitationals and Triple Crown honours NEVER enter the ranking / deduction maths
(``disclaimerZh`` states this in the payload and the UI repeats it prominently).

Invitational event pages are best-effort: a missing/failed page only degrades that
card (``parsed: false`` + schedule from the calendar + external link), and any error
in this module is caught by the builder so a refresh can never be blocked by it.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from . import config
from .catalog import country_zh, event_slug, event_short_zh, event_zh, flag_code
from .textutil import beijing_hm, format_date_range_zh, season_label

SNOOKER_EVENT_URL = "https://www.snooker.org/res/index.asp?event={id}"

ROUND_ORDER = {"Round 1": 0, "Round 2": 1, "Round 3": 2, "Quarterfinals": 3, "Semifinals": 4, "Final": 5}
ROUND_ZH = {
    "Final": "决赛",
    "Semifinals": "半决赛",
    "Quarterfinals": "1/4 决赛",
    "Round 1": "16 强（首轮）",
    "Round 2": "第 2 轮",
    "Round 3": "第 3 轮",
    "Group": "小组赛",
}


def round_zh_local(name: str) -> str:
    if name in ROUND_ZH:
        return ROUND_ZH[name]
    m = re.match(r"Round (\d+)", name or "")
    if m:
        return f"第 {m.group(1)} 轮"
    return name or ""


def load_triple_crown(path: Path | None = None) -> dict[str, Any]:
    target = path or (config.PIPELINE_DIR / "triple_crown.json")
    return json.loads(Path(target).read_text(encoding="utf-8"))


@dataclass
class PlayerIndex:
    by_id: dict[int, dict[str, Any]]
    by_name: dict[str, dict[str, Any]]

    @classmethod
    def from_rankings(cls, rankings: dict[str, Any] | None) -> "PlayerIndex":
        by_id: dict[int, dict[str, Any]] = {}
        by_name: dict[str, dict[str, Any]] = {}
        for p in (rankings or {}).get("players", []):
            slim = {"id": p["id"], "nameEn": p["nameEn"], "nameZh": p.get("nameZh"), "flag": p.get("flag")}
            by_id[p["id"]] = slim
            by_name.setdefault(p["nameEn"].lower(), slim)
        return cls(by_id=by_id, by_name=by_name)

    def lookup(self, pid: int | None, name: str | None, country_class: str | None = None) -> dict[str, Any]:
        hit = self.by_id.get(pid) if pid is not None else None
        if hit is None and name:
            hit = self.by_name.get(name.lower())
        if hit is not None:
            return {"id": hit["id"], "nameEn": hit["nameEn"], "nameZh": hit.get("nameZh"), "flag": hit.get("flag"),
                    "inRankings": True}
        return {
            "id": pid, "nameEn": name or "待定", "nameZh": None,
            "flag": flag_code(country_class, ""), "inRankings": False,
        }


def _slot_id(round_name: str, index: int) -> str:
    if round_name == "Quarterfinals":
        return f"QF{index + 1}"
    if round_name == "Semifinals":
        return f"SF{index + 1}"
    if round_name == "Final":
        return "F1"
    m = re.match(r"Round (\d+)", round_name or "")
    if m:
        return f"R{m.group(1)}-{index + 1}"
    return f"M{index + 1}"


def _short_zh_name(p: dict[str, Any] | None) -> str:
    if not p:
        return ""
    name = p.get("nameZh") or p.get("nameEn") or ""
    if "·" in name:
        return name.split("·")[-1]
    return name


def _side_player(raw_pl: dict[str, Any] | None, idx: PlayerIndex) -> dict[str, Any] | None:
    if not isinstance(raw_pl, dict):
        return None
    info = idx.lookup(raw_pl.get("pid"), raw_pl.get("name"), raw_pl.get("countryClass"))
    return {
        "id": info["id"], "nameEn": info["nameEn"], "nameZh": info["nameZh"],
        "flag": info["flag"], "seed": raw_pl.get("seed"), "inRankings": info["inRankings"],
    }


def _match_finished(m: dict[str, Any] | None) -> bool:
    return bool(m) and m.get("status") in ("completed", "finished")


def _winner_side(m: dict[str, Any]) -> int | None:
    if not _match_finished(m):
        return None
    wid = m.get("winnerId")
    if wid is None:
        return None
    p1, p2 = m.get("player1"), m.get("player2")
    if p1 and p1.get("id") == wid:
        return 1
    if p2 and p2.get("id") == wid:
        return 2
    return None


def _feeder_label(feeder: dict[str, Any] | None) -> str:
    if not feeder:
        return "待定"
    p1, p2 = feeder.get("player1"), feeder.get("player2")
    if p1 and p2:
        return f"{_short_zh_name(p1)} / {_short_zh_name(p2)} 胜者"
    return f"{feeder.get('slot') or '待定'} 胜者"


def _empty_raw_match() -> dict[str, Any]:
    return {
        "player1": None, "player2": None,
        "placeholder1": True, "placeholder2": True,
        "score1": None, "score2": None, "status": "pending",
        "winnerPid": None, "scheduledUtc": None, "inProgress": False,
    }


def _build_bracket_rounds(doc: dict[str, Any] | None, idx: PlayerIndex) -> list[dict[str, Any]]:
    """Build a propagation-validated single-elimination bracket from a parsed event page.

    snooker.org prefills future-round cells with seed placeholders
    (``K Wilson / R O'Sullivan``) before the feeder matches are played.  A later-round
    side is only confirmed when its feeder match is finished (status completed/finished)
    with a known winner, or when the source explicitly lists a single real player (not a
    placeholder pair).  Otherwise the side is ``None`` + ``*Label`` (``X / Y 胜者`` or
    ``R1-1 胜者``) and the match is flagged ``tbd: true``.
    """
    if not doc:
        return []
    raw_rounds: list[dict[str, Any]] = []
    for rnd in doc.get("main", []):
        raw_rounds.append({
            "name": rnd.get("name") or "",
            "bestOf": rnd.get("bestOf"),
            "winnerPrize": rnd.get("winnerPrize"),
            "runnerUpPrize": rnd.get("runnerUpPrize"),
            "raw_matches": [m for m in (rnd.get("matches") or []) if isinstance(m, dict)],
        })
    raw_rounds.sort(key=lambda r: ROUND_ORDER.get(r["name"], 9))
    by_name = {r["name"]: r for r in raw_rounds}
    # Masters-style 16-player chain: if a later round section is missing/empty, synthesise
    # the right number of TBD slots so the UI always has 4 QF / 2 SF / 1 Final cards.
    if "Round 1" in by_name and len(by_name["Round 1"]["raw_matches"]) == 8:
        chain = ["Round 1", "Quarterfinals", "Semifinals", "Final"]
        for prev_name, cur_name in zip(chain, chain[1:]):
            prev = by_name.get(prev_name)
            if not prev or not prev["raw_matches"]:
                continue
            cur = by_name.get(cur_name)
            if cur is None:
                cur = {"name": cur_name, "bestOf": None, "winnerPrize": None, "runnerUpPrize": None, "raw_matches": []}
                raw_rounds.append(cur)
                by_name[cur_name] = cur
            if not cur["raw_matches"]:
                count = max(1, (len(prev["raw_matches"]) + 1) // 2)
                cur["raw_matches"] = [_empty_raw_match() for _ in range(count)]
        raw_rounds.sort(key=lambda r: ROUND_ORDER.get(r["name"], 9))

    resolved_rounds: list[dict[str, Any]] = []
    for rnd in raw_rounds:
        name = rnd["name"]
        raw_matches = rnd["raw_matches"]
        prev = resolved_rounds[-1] if resolved_rounds and ROUND_ORDER.get(resolved_rounds[-1]["name"], 9) < ROUND_ORDER.get(name, 9) else None
        prev_matches = prev["matches"] if prev else []
        paired = bool(prev_matches) and len(prev_matches) > 0 and len(prev_matches) == 2 * len(raw_matches)
        matches_out: list[dict[str, Any]] = []
        for i, raw in enumerate(raw_matches):
            slot = _slot_id(name, i)
            half = None if name == "Final" else ("upper" if i < (len(raw_matches) + 1) // 2 else "lower")
            feeders = [prev_matches[2 * i], prev_matches[2 * i + 1]] if paired else [None, None]
            feeds_slots = [f["slot"] for f in feeders if f and f.get("slot")]
            resolved_sides: list[dict[str, Any] | None] = []
            labels: list[str | None] = []
            for side_idx in (1, 2):
                raw_pl = raw.get(f"player{side_idx}")
                raw_placeholder = bool(raw.get(f"placeholder{side_idx}")) or not isinstance(raw_pl, dict)
                feeder = feeders[side_idx - 1]
                side_player = None
                if feeder is not None:
                    w_side = _winner_side(feeder)
                    if w_side is not None:
                        side_player = feeder["player1"] if w_side == 1 else feeder["player2"]
                if side_player is None and isinstance(raw_pl, dict) and not raw_placeholder:
                    # source explicitly lists a single real player (not a placeholder pair)
                    side_player = _side_player(raw_pl, idx)
                label = None
                if side_player is None:
                    label = _feeder_label(feeder) if feeder is not None else "待定"
                resolved_sides.append(side_player)
                labels.append(label)
            p1, p2 = resolved_sides
            tbd = p1 is None or p2 is None
            s1 = raw.get("score1")
            s2 = raw.get("score2")
            raw_status = raw.get("status") or "pending"
            winner_id = None
            in_progress = bool(raw.get("inProgress"))
            if tbd:
                status = raw_status if raw_status in ("live", "in_progress") else "pending"
                s1 = None
                s2 = None
                in_progress = status == "live"
            else:
                status = raw_status
                if _match_finished({"status": status}) and p1 and p2:
                    raw_w = raw.get("winnerPid")
                    if raw_w is not None and (p1.get("id") == raw_w or p2.get("id") == raw_w):
                        winner_id = raw_w
                    elif s1 is not None and s2 is not None and s1 != s2:
                        winner_id = p1.get("id") if s1 > s2 else p2.get("id")
            matches_out.append({
                "slot": slot,
                "half": half,
                "feeds": feeds_slots,
                "round": name,
                "roundZh": round_zh_local(name),
                "player1": p1,
                "player2": p2,
                "player1Label": labels[0],
                "player2Label": labels[1],
                "tbd": tbd,
                "score1": s1,
                "score2": s2,
                "status": status,
                "inProgress": in_progress,
                "winnerId": winner_id,
                "scheduledUtc": raw.get("scheduledUtc"),
                "scheduledBeijing": beijing_hm(raw["scheduledUtc"]) if raw.get("scheduledUtc") else None,
            })
        resolved_rounds.append({
            "name": name,
            "nameZh": round_zh_local(name),
            "bestOf": rnd.get("bestOf"),
            "matches": matches_out,
            "_winnerPrize": rnd.get("winnerPrize"),
            "_runnerUpPrize": rnd.get("runnerUpPrize"),
        })
    return resolved_rounds


def _final_result_from_rounds(rounds: list[dict[str, Any]], doc: dict[str, Any] | None) -> dict[str, Any] | None:
    final_round = next((r for r in rounds if r["name"] == "Final"), None)
    if not final_round or not final_round["matches"]:
        return None
    m = final_round["matches"][0]
    out: dict[str, Any] = {
        "status": m["status"],
        "winner": None,
        "runnerUp": None,
        "score": None,
        "winnerPrize": final_round.get("_winnerPrize"),
        "runnerUpPrize": final_round.get("_runnerUpPrize"),
    }
    if m["score1"] is not None and m["score2"] is not None:
        s1, s2 = m["score1"], m["score2"]
        w = m.get("winnerId")
        if w is not None and m.get("player2") and w == m["player2"].get("id"):
            s1, s2 = s2, s1  # publish winner-first score (e.g. 11-6, 10-8)
        out["score"] = f"{s1}-{s2}"
    if _match_finished(m) and m["winnerId"] is not None:
        p1, p2 = m["player1"], m["player2"]
        if p1 and p2:
            win, lose = (p1, p2) if p1.get("id") == m["winnerId"] else (p2, p1)
            out["winner"] = {"id": win["id"], "nameEn": win["nameEn"], "nameZh": win["nameZh"], "flag": win["flag"]}
            out["runnerUp"] = {"id": lose["id"], "nameEn": lose["nameEn"], "nameZh": lose["nameZh"], "flag": lose["flag"]}
    return out


def _final_result(doc: dict[str, Any] | None, idx: PlayerIndex) -> dict[str, Any] | None:
    return _final_result_from_rounds(_build_bracket_rounds(doc, idx), doc)


def _event_status(ev: dict[str, Any], final: dict[str, Any] | None, today: str) -> str:
    if final and final.get("status") == "completed":
        return "completed"
    if ev.get("status") == "current" or (ev.get("start", "") <= today <= ev.get("end", "")):
        return "in_progress"
    if ev.get("start", "") > today:
        return "upcoming"
    return "completed" if ev.get("status") == "former" else "upcoming"


def _base_event(ev: dict[str, Any], today: str) -> dict[str, Any]:
    return {
        "id": ev.get("id"),
        "slug": event_slug(ev.get("name", "")),
        "nameEn": ev.get("name", ""),
        "nameZh": event_zh(ev.get("name", "")),
        "shortZh": event_short_zh(ev.get("name", "")),
        "start": ev.get("start", ""),
        "end": ev.get("end", ""),
        "datesLabel": format_date_range_zh(ev["start"], ev["end"]) if ev.get("start") and ev.get("end") else "",
        "venue": ev.get("venue", ""),
        "city": ev.get("city", ""),
        "countryZh": country_zh(ev.get("country", "")),
        "sourceUrl": SNOOKER_EVENT_URL.format(id=ev["id"]) if ev.get("id") else None,
    }


def _build_masters(event_cfg: dict[str, Any], ev_cal: dict[str, Any] | None, doc: dict[str, Any] | None,
                   idx: PlayerIndex, today: str) -> dict[str, Any]:
    out = {
        "key": "masters",
        "nameZh": event_cfg.get("nameZh", "大师赛"),
        "nameEn": event_cfg.get("nameEn", "Masters"),
        "slug": event_cfg.get("slug", "masters"),
        "eventId": event_cfg.get("eventId"),
        "start": (ev_cal or {}).get("start") or event_cfg.get("start"),
        "end": (ev_cal or {}).get("end") or event_cfg.get("end"),
        "datesLabel": event_cfg.get("datesLabel", ""),
        "venue": (ev_cal or {}).get("venue") or event_cfg.get("venue", ""),
        "city": (ev_cal or {}).get("city") or event_cfg.get("city", ""),
        "countryZh": country_zh((ev_cal or {}).get("country", "")) if ev_cal else event_cfg.get("countryZh", ""),
        "prizePool": event_cfg.get("prizePool"),
        "prizeWinner": event_cfg.get("prizeWinner"),
        "formatZh": event_cfg.get("formatZh", ""),
        "noteZh": event_cfg.get("noteZh", ""),
        "sourceUrl": SNOOKER_EVENT_URL.format(id=event_cfg.get("eventId")) if event_cfg.get("eventId") else None,
        "status": event_cfg.get("status", "upcoming"),
        "winner": event_cfg.get("winner"),
        "runnerUp": event_cfg.get("runnerUp"),
        "score": event_cfg.get("score"),
        "parsed": bool(doc and doc.get("main")),
        "pageGeneratedAt": (doc or {}).get("generatedAt"),
        "rounds": [],
        "fieldIds": [],
        "winnerPrize": None,
    }
    if not doc:
        return out
    rounds_full = _build_bracket_rounds(doc, idx)
    rounds = [
        {"name": r["name"], "nameZh": r["nameZh"], "bestOf": r["bestOf"], "matches": r["matches"]}
        for r in rounds_full
    ]
    out["rounds"] = rounds
    r1 = next((r for r in rounds if r["name"] == "Round 1"), None)
    field_ids: list[int] = []
    if r1:
        for m in r1["matches"]:
            for side in (m["player1"], m["player2"]):
                if side and side.get("id") is not None and side["id"] not in field_ids:
                    field_ids.append(side["id"])
    out["fieldIds"] = field_ids
    final = _final_result_from_rounds(rounds_full, doc)
    if final:
        out["winnerPrize"] = final.get("winnerPrize")
        if final.get("status") in ("completed", "finished") and final.get("winner"):
            out["status"] = "completed"
            out["winner"] = final["winner"]
            out["runnerUp"] = final["runnerUp"]
            out["score"] = final["score"]
        elif any(m.get("status") == "live" or m.get("inProgress") for r in rounds for m in r["matches"]):
            out["status"] = "in_progress"
        elif out["start"] and out["end"] and out["start"] <= today <= out["end"]:
            out["status"] = "in_progress"
    return out


def _build_triple_crown(cfg: dict[str, Any], rankings: dict[str, Any] | None, cal_events: list[dict[str, Any]],
                        inv_events: dict[str, dict[str, Any]], idx: PlayerIndex, today: str) -> dict[str, Any]:
    events_by_key = {e.get("key"): e for e in cfg.get("tripleCrownEvents", [])}

    # --- UK Championship (completed; static result verified from snooker.org event page) ---
    uk_cfg = dict(events_by_key.get("uk", {"key": "uk", "nameZh": "英锦赛", "nameEn": "UK Championship"}))
    uk_event = {
        "key": "uk", "nameZh": uk_cfg.get("nameZh", "英锦赛"), "nameEn": uk_cfg.get("nameEn", "UK Championship"),
        "slug": uk_cfg.get("slug", "uk-championship"), "start": uk_cfg.get("start"), "end": uk_cfg.get("end"),
        "datesLabel": uk_cfg.get("datesLabel", ""), "venue": uk_cfg.get("venue", ""), "city": uk_cfg.get("city", ""),
        "countryZh": uk_cfg.get("countryZh", ""), "status": uk_cfg.get("status", "completed"),
        "winner": uk_cfg.get("winner"), "runnerUp": uk_cfg.get("runnerUp"), "score": uk_cfg.get("score"),
        "noteZh": uk_cfg.get("noteZh", ""), "prizeWinner": 312500, "prizeRunnerUp": 125000,
    }

    # --- Masters 2027 (static base + live bracket from snooker.org event page) ---
    masters_cfg = events_by_key.get("masters", {})
    masters_cal = next(
        (e for e in cal_events if e.get("type") == "Invitational" and event_slug(e.get("name", "")) == "masters"), None
    )
    masters_event_id = (masters_cal or {}).get("id") or masters_cfg.get("eventId")
    masters_doc = inv_events.get(str(masters_event_id)) if masters_event_id is not None else None
    masters_event = _build_masters(masters_cfg, masters_cal, masters_doc, idx, today)

    # --- World Championship 2027 (upcoming; dates from calendar when available) ---
    world_cfg = dict(events_by_key.get("world", {"key": "world", "nameZh": "世锦赛", "nameEn": "World Championship"}))
    world_cal = next(
        (e for e in cal_events if e.get("type") == "Ranking" and event_slug(e.get("name", "")) == "world-championship"), None
    )
    world_event = {
        "key": "world", "nameZh": world_cfg.get("nameZh", "世锦赛"), "nameEn": world_cfg.get("nameEn", "World Championship"),
        "slug": "world-championship",
        "start": (world_cal or {}).get("start") or world_cfg.get("start"),
        "end": (world_cal or {}).get("end") or world_cfg.get("end"),
        "datesLabel": world_cfg.get("datesLabel", ""),
        "venue": (world_cal or {}).get("venue") or world_cfg.get("venue", ""),
        "city": (world_cal or {}).get("city") or world_cfg.get("city", ""),
        "countryZh": country_zh((world_cal or {}).get("country", "")) if world_cal else world_cfg.get("countryZh", ""),
        "status": "in_progress" if (world_cal and world_cal.get("start", "") <= today <= world_cal.get("end", "")) else "upcoming",
        "defendingChampion": world_cfg.get("defendingChampion"),
        "noteZh": world_cfg.get("noteZh", ""),
        "sourceUrl": SNOOKER_EVENT_URL.format(id=world_cal["id"]) if world_cal and world_cal.get("id") else None,
    }

    # --- Grand Slam lights for the 2027 Masters field ---
    field_ids = set(masters_event.get("fieldIds") or [])
    dynamic_masters_year: int | None = None
    if masters_event.get("status") == "completed" and masters_event.get("winner") and masters_event.get("start"):
        dynamic_masters_year = int(str(masters_event["start"])[:4]) or None
    players_out: list[dict[str, Any]] = []
    static_players = cfg.get("players", {})
    for order, (name_en, pcfg) in enumerate(static_players.items()):
        # if the live draw already tells us the 16-player field, keep only field members
        # (falls back to the full static field when the event page is unavailable)
        if field_ids and pcfg.get("pid") not in field_ids and pcfg.get("pid") is not None:
            continue
        uk_years = sorted(set(int(y) for y in pcfg.get("uk", [])))
        m_years = sorted(set(int(y) for y in pcfg.get("masters", [])))
        w_years = sorted(set(int(y) for y in pcfg.get("world", [])))
        if dynamic_masters_year and masters_event.get("winner", {}).get("id") == pcfg.get("pid"):
            if dynamic_masters_year not in m_years:
                m_years = sorted(m_years + [dynamic_masters_year])
        counts = {"uk": len(uk_years), "masters": len(m_years), "world": len(w_years)}
        total = counts["uk"] + counts["masters"] + counts["world"]
        missing = [k for k in ("uk", "masters", "world") if counts[k] == 0]
        if not missing:
            status = "grand_slam"
        elif len(missing) == 1:
            status = "one_away"
        elif len(missing) == 2:
            status = "two_away"
        else:
            status = "none"
        live = idx.by_id.get(pcfg.get("pid")) if pcfg.get("pid") is not None else None
        players_out.append({
            "pid": pcfg.get("pid"),
            "nameEn": name_en,
            "nameZh": (live or {}).get("nameZh") or pcfg.get("nameZh"),
            "flag": (live or {}).get("flag") or pcfg.get("flag"),
            "fieldOrder": order,
            "uk": uk_years, "masters": m_years, "world": w_years,
            "counts": counts, "total": total, "missing": missing,
            "status": status,
            "hasGrandSlam": status == "grand_slam",
            "inCurrentRankings": bool(live),
        })
    players_out.sort(key=lambda p: (-p["total"], p["fieldOrder"]))

    return {
        "seasonLabel": season_label(cfg.get("season", 2026)),
        "noteZh": "三大赛 = 英锦赛 + 大师赛 + 世锦赛；仅作荣誉展示，不计入/不扣减世界排名积分（英锦赛/世锦赛本身是排名赛，积分按常规排名体系另行结算；大师赛为邀请赛不计积分）。",
        "grandSlamNoteZh": "满贯 = 生涯集齐英锦赛、大师赛、世锦赛三项冠军（1975 大师赛、1977 英锦赛/克鲁斯堡世锦赛以来的现代三大赛口径）。",
        "events": [uk_event, masters_event, world_event],
        "players": players_out,
        "grandSlam": cfg.get("grandSlam", []),
    }


def _build_invitationals_section(cfg: dict[str, Any], cal_events: list[dict[str, Any]], inv_events: dict[str, dict[str, Any]],
                                 idx: PlayerIndex, today: str) -> dict[str, Any]:
    honours: list[dict[str, Any]] = []
    cl_stages: list[dict[str, Any]] = []
    for ev in cal_events:
        if ev.get("type") != "Invitational":
            continue
        name = ev.get("name", "")
        eid = str(ev.get("id"))
        doc = inv_events.get(eid)
        final = _final_result(doc, idx)
        status = _event_status(ev, final, today)
        base = _base_event(ev, today)
        if name.startswith("Championship League"):
            label = re.sub(r"^Championship League\s*-\s*", "", name)
            stage_zh = "冠军组" if re.search(r"Winners'? Group", label, re.I) else (
                re.sub(r"Group\s*(\d+)", r"第 \1 组", label) or event_zh(name)
            )
            cl_stages.append({
                **base,
                "nameZh": event_zh(name),
                "stageZh": stage_zh,
                "status": status,
                "parsed": bool(final),
                "winner": (final or {}).get("winner"),
                "runnerUp": (final or {}).get("runnerUp"),
                "score": (final or {}).get("score"),
                "isFinalStage": bool(re.search(r"Winners'? Group", name, re.I)),
            })
            continue
        if event_slug(name) == "masters":
            continue  # shown in the Triple Crown / Masters bracket section
        honours.append({
            **base,
            "status": status,
            "parsed": bool(final),
            "winner": (final or {}).get("winner"),
            "runnerUp": (final or {}).get("runnerUp"),
            "score": (final or {}).get("score"),
            "prizeWinner": (final or {}).get("winnerPrize") if final else (ev.get("prizeFirst") or None),
            "prizeRunnerUp": (final or {}).get("runnerUpPrize") if final else None,
            "pageGeneratedAt": (doc or {}).get("generatedAt"),
        })
    honours.sort(key=lambda x: x.get("start") or "")
    cl_stages.sort(key=lambda x: (x.get("start") or "", x.get("id") or 0))
    cl_start = min((s["start"] for s in cl_stages if s.get("start")), default=None)
    cl_end = max((s["end"] for s in cl_stages if s.get("end")), default=None)
    cl = {
        "nameZh": "冠军联赛（邀请赛版）",
        "nameEn": "Championship League (Invitational)",
        "start": cl_start, "end": cl_end,
        "datesLabel": format_date_range_zh(cl_start, cl_end) if (cl_start and cl_end) else "",
        "noteZh": "邀请赛 · 不计世界排名积分 / 不参与扣分。赛制：第 1–7 组依次进行，各组胜者晋级冠军组；赛果随赛事页更新，未能解析时仅显示赛程与外链。",
        "stages": cl_stages,
    }
    masters_cfg = next((e for e in cfg.get("tripleCrownEvents", []) if e.get("key") == "masters"), {})
    masters_cal = next(
        (e for e in cal_events if e.get("type") == "Invitational" and event_slug(e.get("name", "")) == "masters"), None
    )
    masters_id = (masters_cal or {}).get("id") or masters_cfg.get("eventId")
    masters_ref = {
        "eventId": masters_id,
        "nameZh": masters_cfg.get("nameZh", "大师赛"),
        "nameEn": masters_cfg.get("nameEn", "Masters"),
        "sourceUrl": SNOOKER_EVENT_URL.format(id=masters_id) if masters_id else None,
        "noteZh": "签表与场次见「三大赛 · 大师赛签表」卡片（同一赛事页解析）。",
    }
    return {"honours": honours, "championshipLeague": cl, "masters": masters_ref}


def build_invitationals(
    bundle: Any,
    rankings: dict[str, Any] | None,
    ctx: dict[str, Any],
    triple_crown_path: Path | None = None,
) -> dict[str, Any]:
    cfg = load_triple_crown(triple_crown_path)
    today = ctx.get("today") or ""
    cal_events = (bundle.calendar_current or {}).get("events", [])
    inv_events = getattr(bundle, "invitational_events", None) or {}
    idx = PlayerIndex.from_rankings(rankings)
    triple = _build_triple_crown(cfg, rankings, cal_events, inv_events, idx, today)
    inv = _build_invitationals_section(cfg, cal_events, inv_events, idx, today)
    return {
        "schemaVersion": 1,
        "season": {"code": bundle.season, "label": season_label(bundle.season)},
        "builtAtUtc": ctx.get("built_at_iso") or "",
        "attribution": "Data source: snooker.org",
        "disclaimerZh": "邀请赛 / 三大赛专区：不计入世界排名积分 · 不参与扣分（仅作荣誉与赛程展示）。",
        "errorZh": None,
        "tripleCrown": triple,
        "invitationals": inv,
    }


def fallback_invitationals(bundle: Any, ctx: dict[str, Any], error: str) -> dict[str, Any]:
    """Minimal valid document used when invitational parsing fails unexpectedly."""
    return {
        "schemaVersion": 1,
        "season": {"code": bundle.season, "label": season_label(bundle.season)},
        "builtAtUtc": ctx.get("built_at_iso") or "",
        "attribution": "Data source: snooker.org",
        "disclaimerZh": "邀请赛 / 三大赛专区：不计入世界排名积分 · 不参与扣分（仅作荣誉与赛程展示）。",
        "errorZh": f"邀请赛/三大赛数据本次未能生成（不影响世界排名刷新）：{error}",
        "tripleCrown": {"seasonLabel": season_label(bundle.season), "noteZh": "", "events": [], "players": [], "grandSlam": []},
        "invitationals": {
            "honours": [],
            "championshipLeague": {"nameZh": "冠军联赛（邀请赛版）", "noteZh": "", "stages": []},
            "masters": None,
        },
    }
