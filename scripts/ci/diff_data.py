#!/usr/bin/env python3
"""Compare business JSON between two data/ directories, ignoring timestamp-only fields.

Why: every snooker.org refresh moves page generation timestamps (and `meta.json`
is nothing but build metadata), so a byte diff would report a "change" on every
run.  The workflow only commits / deploys when the *business* content truly moved.

Business files compared: rankings.json, one_year.json, schedule.json, history.json, invitationals.json, draws.json, matches.json, odds.json
  * rankings.json : ignore snapshot.generatedAtUtc / generatedAtBeijing / prevSnapshot
  * one_year.json : ignore generatedAtUtc
  * schedule.json : ignore today
  * history.json  : compare snapshots' {season, players} only (ignore per-snapshot timestamps)
  * invitationals.json : ignore builtAtUtc / pageGeneratedAt (Masters bracket, CL winners,
    honours board and Triple Crown lights DO trigger a refresh/deploy when they change)
  * draws.json    : ignore builtAtUtc / event.pageGeneratedAt (optional next-event draw tree;
    bracket, results or stage-map changes DO trigger a refresh/deploy)
  * matches.json  : ignore generatedAtUtc / per-event pageGeneratedAt (optional concrete
    fixtures + completed/live scores; fixture, kickoff time, live/completed score or
    phase changes DO trigger a refresh/deploy)
  * odds.json     : ignore generatedAtUtc / updatedAtUtc / requestsUsedToday / fetchedAtUtc
    (optional pre-match odds; actual odds changes DO trigger a refresh/deploy)
  * meta.json     : ignored entirely

Output contract (safe to append to $GITHUB_OUTPUT):
  stdout -> `changed=true|false` and (when changed) `summary=<one line>`
  stderr -> human readable report

Usage:
  python3 scripts/ci/diff_data.py --old tmp/prev-data --new data
"""

from __future__ import annotations

import argparse
import copy
import json
import sys
from pathlib import Path

BUSINESS_FILES = ("rankings.json", "one_year.json", "schedule.json", "history.json", "invitationals.json", "draws.json", "matches.json", "odds.json")


def _load(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[diff] cannot read {path}: {exc}", file=sys.stderr)
        return None


def normalize(fname: str, doc):
    """Return a timestamp-free copy of a business document (None stays None)."""
    if doc is None:
        return None
    if fname == "rankings.json":
        d = copy.deepcopy(doc)
        snap = d.get("snapshot")
        if isinstance(snap, dict):
            for key in ("generatedAtUtc", "generatedAtBeijing", "prevSnapshot"):
                snap.pop(key, None)
        return d
    if fname == "one_year.json":
        d = copy.deepcopy(doc)
        d.pop("generatedAtUtc", None)
        return d
    if fname == "schedule.json":
        d = copy.deepcopy(doc)
        d.pop("today", None)
        return d
    if fname == "history.json":
        return [
            {"season": s.get("season"), "players": s.get("players")}
            for s in (doc.get("snapshots") or [])
        ]
    if fname == "invitationals.json":
        d = copy.deepcopy(doc)
        d.pop("builtAtUtc", None)
        for ev in (d.get("tripleCrown") or {}).get("events", []):
            ev.pop("pageGeneratedAt", None)
        for h in (d.get("invitationals") or {}).get("honours", []):
            h.pop("pageGeneratedAt", None)
        return d
    if fname == "draws.json":
        d = copy.deepcopy(doc)
        d.pop("builtAtUtc", None)
        ev = d.get("event")
        if isinstance(ev, dict):
            ev.pop("pageGeneratedAt", None)
        return d
    if fname == "matches.json":
        d = copy.deepcopy(doc)
        d.pop("generatedAtUtc", None)
        for ev in d.get("events") or []:
            ev.pop("pageGeneratedAt", None)
        return d
    if fname == "odds.json":
        d = copy.deepcopy(doc)
        for key in ("generatedAtUtc", "updatedAtUtc", "requestsUsedToday"):
            d.pop(key, None)
        for bucket in ("matches", "outrights"):
            for item in d.get(bucket) or []:
                item.pop("fetchedAtUtc", None)
        return d
    return doc


def _gbp(n) -> str:
    try:
        return "£" + f"{int(n):,}"
    except (TypeError, ValueError):
        return str(n)


def _summarize(old_root: dict, new_root: dict, changed_files: list[str]) -> str:
    parts: list[str] = []

    if "rankings.json" in changed_files:
        old_players = {p["id"]: p for p in (old_root.get("rankings.json") or {}).get("players", [])}
        new_players = new_root.get("rankings.json", {}).get("players", [])
        moved = 0
        for p in new_players:
            o = old_players.get(p["id"])
            if o is None or o.get("provisionalRank") != p.get("provisionalRank") or o.get("liveTotal") != p.get("liveTotal"):
                moved += 1
        moved += sum(1 for pid in old_players if pid not in {p["id"] for p in new_players})
        top = new_players[0] if new_players else None
        if top:
            label = f"榜首 {top.get('nameZh') or top.get('nameEn')} {_gbp(top.get('liveTotal'))}"
        else:
            label = "榜单为空"
        ce = (new_root.get("rankings.json") or {}).get("currentEvent") or {}
        live_bits = ""
        pm = (ce.get("pendingMatches") or [None])[0]
        if pm:
            n1 = pm["player1"].get("nameZh") or pm["player1"].get("nameEn")
            n2 = pm["player2"].get("nameZh") or pm["player2"].get("nameEn")
            if pm.get("inProgress") and pm.get("score1") is not None and pm.get("score2") is not None:
                live_bits = f"，进行中 {n1} {pm['score1']}-{pm['score2']} {n2}"
            else:
                live_bits = f"，待赛 {n1} vs {n2}"
        parts.append(f"排名 {label}（{moved} 人变动{live_bits}）")

    if "one_year.json" in changed_files:
        old_oy = {p["id"]: p for p in (old_root.get("one_year.json") or {}).get("players", [])}
        new_oy = (new_root.get("one_year.json") or {}).get("players", [])
        moved = sum(
            1 for p in new_oy
            if (old_oy.get(p["id"]) or {}).get("rank") != p.get("rank") or (old_oy.get(p["id"]) or {}).get("total") != p.get("total")
        )
        leader = new_oy[0] if new_oy else None
        bits = f"单赛季榜 {moved} 人变动"
        if leader:
            bits += f"（{leader.get('nameZh') or leader.get('nameEn')} {_gbp(leader.get('total'))}）"
        parts.append(bits)

    if "schedule.json" in changed_files:
        old_ev = {e["id"] for e in (old_root.get("schedule.json") or {}).get("remaining", [])}
        new_ev = {e["id"] for e in (new_root.get("schedule.json") or {}).get("remaining", [])}
        parts.append(f"赛程 +{len(new_ev - old_ev)}/-{len(old_ev - new_ev)} 站")

    if "invitationals.json" in changed_files:
        parts.append("邀请赛/三大赛数据更新")

    if "draws.json" in changed_files:
        parts.append("下一站签表数据更新")

    if "matches.json" in changed_files:
        new_matches = (new_root.get("matches.json") or {}).get("matches") or []
        parts.append(f"近期对阵更新（{len(new_matches)} 场）")

    if "odds.json" in changed_files:
        new_odds = (new_root.get("odds.json") or {}).get("matches") or []
        parts.append(f"赛前参考赔率更新（{len(new_odds)} 场）")

    if not parts and changed_files:
        parts.append("变更文件：" + "、".join(changed_files))

    summary = "；".join(parts) or "数据有更新"
    summary = " ".join(summary.split())  # single line for GITHUB_OUTPUT / notifications
    return summary[:300]


def diff_and_summarize(old_dir: Path, new_dir: Path) -> tuple[bool, str, list[str]]:
    old_root: dict = {}
    new_root: dict = {}
    changed_files: list[str] = []
    for fname in BUSINESS_FILES:
        old_doc = normalize(fname, _load(old_dir / fname))
        new_doc = normalize(fname, _load(new_dir / fname))
        old_root[fname] = old_doc
        new_root[fname] = new_doc
        if old_doc != new_doc:
            changed_files.append(fname)
    changed = bool(changed_files)
    summary = _summarize(old_root, new_root, changed_files) if changed else ""
    return changed, summary, changed_files


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--old", required=True, help="directory with the previous data/*.json")
    ap.add_argument("--new", required=True, help="directory with the freshly built data/*.json")
    ap.add_argument("--github-output", action="store_true", help="(default behaviour) emit key=value lines on stdout")
    args = ap.parse_args(argv)

    changed, summary, files = diff_and_summarize(Path(args.old), Path(args.new))
    print(f"[diff] changed={changed} files={files} summary={summary}", file=sys.stderr)
    print(f"changed={'true' if changed else 'false'}")
    if changed:
        print(f"summary={summary}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
