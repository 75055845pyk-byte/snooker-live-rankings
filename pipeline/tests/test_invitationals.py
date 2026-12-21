"""Tests for the invitationals / Triple Crown module (isolated from ranking maths)."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from snooker_tracker import build, invitationals
from tests import fixture_factory as ff

FIXTURES = Path(__file__).resolve().parent / "fixtures"
REPO_ROOT = Path(__file__).resolve().parents[2]


def _args(fx: Path, out: Path, failed: Path) -> list[str]:
    return [
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(failed),
        "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ]


def test_triple_crown_static_config_is_verified():
    cfg = invitationals.load_triple_crown(REPO_ROOT / "pipeline" / "triple_crown.json")
    ev = {e["key"]: e for e in cfg["tripleCrownEvents"]}
    assert ev["uk"]["status"] == "completed"
    assert ev["uk"]["winner"]["nameEn"] == "Judd Trump" and ev["uk"]["runnerUp"]["nameEn"] == "Wu Yize"
    assert ev["uk"]["score"] == "10-6"
    assert ev["masters"]["eventId"] == 2560 and ev["masters"]["prizePool"] == 1015000
    assert ev["masters"]["prizeWinner"] == 350000
    assert ev["world"]["start"] == "2027-04-17" and ev["world"]["end"] == "2027-05-03"
    assert len(cfg["mastersField"]) == 16
    players = cfg["players"]
    assert len(players) == 16
    assert players["Ronnie O'Sullivan"]["uk"] == [1993, 1997, 2001, 2007, 2014, 2017, 2018, 2023]
    assert len(players["Ronnie O'Sullivan"]["masters"]) == 8 and len(players["Ronnie O'Sullivan"]["world"]) == 7
    assert players["Kyren Wilson"]["uk"] == [] and players["Kyren Wilson"]["masters"] == [2026] and players["Kyren Wilson"]["world"] == [2024]
    assert players["Zhao Xintong"]["uk"] == [2021] and players["Zhao Xintong"]["masters"] == [] and players["Zhao Xintong"]["world"] == [2025]
    # Mark Williams: UK titles pre-2004 (Wikipedia verified) + snooker.org Masters/World -> grand slam
    assert players["Mark J Williams"]["uk"] == [1999, 2002]
    assert players["Mark J Williams"]["masters"] == [1998, 2003] and players["Mark J Williams"]["world"] == [2000, 2003, 2018]
    gs = {g["nameEn"]: g for g in cfg["grandSlam"]}
    assert gs["Ronnie O'Sullivan"]["total"] == 23 and gs["Stephen Hendry"]["total"] == 18
    assert gs["Steve Davis"]["total"] == 15 and gs["Mark J Williams"]["total"] == 7


def test_synthetic_build_without_invitational_pages_is_graceful(built_docs):
    """No invitational event pages available -> static Triple Crown info + schedule, no error."""
    d = built_docs["invitationals"]
    assert d["errorZh"] is None
    assert "不计入世界排名积分" in d["disclaimerZh"]
    tc = d["tripleCrown"]
    ev = {e["key"]: e for e in tc["events"]}
    assert ev["uk"]["status"] == "completed" and ev["uk"]["winner"]["nameEn"] == "Judd Trump"
    assert ev["masters"]["parsed"] is False and ev["masters"]["rounds"] == []
    assert ev["masters"]["status"] == "upcoming"
    assert ev["world"]["status"] == "upcoming"
    # static fallback field (16) with computed lights
    players = {p["nameEn"]: p for p in tc["players"]}
    assert len(players) == 16
    assert players["Ronnie O'Sullivan"]["status"] == "grand_slam" and players["Ronnie O'Sullivan"]["total"] == 23
    assert players["Kyren Wilson"]["status"] == "one_away" and players["Kyren Wilson"]["missing"] == ["uk"]
    assert players["Zhao Xintong"]["status"] == "one_away" and players["Zhao Xintong"]["missing"] == ["masters"]
    assert d["invitationals"]["honours"] == []
    assert d["invitationals"]["championshipLeague"]["stages"] == []
    # rankings untouched by the invitationals doc
    assert built_docs["meta"]["reconciliation"]["ok"] is True


def test_synthetic_invitational_event_page_is_parsed(tmp_path):
    """When the invitational event page exists it feeds the Masters bracket + lights field."""
    fx = tmp_path / "fx"
    shutil.copytree(FIXTURES, fx)
    (fx / "event9010.html").write_text(ff.event_html(), encoding="utf-8")
    out = tmp_path / "data"
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    d = json.loads((out / "invitationals.json").read_text(encoding="utf-8"))
    masters = next(e for e in d["tripleCrown"]["events"] if e["key"] == "masters")
    assert masters["parsed"] is True
    assert masters["pageGeneratedAt"] == "2026-12-20T09:18:00Z"
    names = [r["name"] for r in masters["rounds"]]
    assert names == ["Semifinals", "Final"]
    semi = masters["rounds"][0]
    assert len(semi["matches"]) == 2 and semi["matches"][0]["status"] == "completed"
    # pid 101 enriched from the synthetic rankings (Alpha One -> 阿尔法)
    p1 = semi["matches"][0]["player1"]
    assert p1["nameEn"] == "Alpha One" and p1["nameZh"] == "阿尔法" and p1["inRankings"] is True
    final = masters["rounds"][1]
    assert final["bestOf"] == 17 and final["matches"][0]["status"] == "pending"
    assert final["matches"][0]["scheduledBeijing"] == "2026-12-16 21:00"
    assert build.validate_outputs(out) == []


def test_invitationals_failure_never_blocks_ranking_refresh(tmp_path, monkeypatch, capsys):
    fx = tmp_path / "fx"
    shutil.copytree(FIXTURES, fx)
    out = tmp_path / "data"

    def boom(*a, **k):
        raise RuntimeError("synthetic invitational parser explosion")

    monkeypatch.setattr(build, "build_invitationals", boom)
    rc = build.main(_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    err = capsys.readouterr().err
    assert "invitationals build failed" in err
    d = json.loads((out / "invitationals.json").read_text(encoding="utf-8"))
    assert "synthetic invitational parser explosion" in d["errorZh"]
    assert d["tripleCrown"]["events"] == [] and d["invitationals"]["honours"] == []
    # the ranking refresh is intact and schema-valid
    rankings = json.loads((out / "rankings.json").read_text(encoding="utf-8"))
    assert rankings["players"] and rankings["currentEvent"]["slug"] == "scottish-open"
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert build.validate_outputs(out) == []
