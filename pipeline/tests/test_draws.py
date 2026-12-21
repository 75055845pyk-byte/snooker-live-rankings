"""Tests for the optional next-event draw tree (data/draws.json)."""

from __future__ import annotations

import copy
import json
import shutil
from pathlib import Path

from snooker_tracker import build, draws, parse
from tests import fixture_factory as ff

FIXTURES = Path(__file__).resolve().parent / "fixtures"


def _rollover_args(fx: Path, out: Path, failed: Path) -> list[str]:
    return [
        "--offline", "--fixtures", str(fx), "--out", str(out), "--failed-dir", str(failed),
        "--today", "2027-01-02", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(fx / "overrides.json"), "--players-zh", str(fx / "players_zh.json"),
    ]


def test_base_build_draws_from_existing_event_page(built_docs):
    """Base fixture: template=35 active event (Scottish Open) page doubles as the draw tree."""
    d = built_docs["draws"]
    assert d["mode"] == "bracket" and d["parsed"] is True and d["errorZh"] is None
    assert d["event"]["slug"] == "scottish-open" and d["event"]["id"] == ff.EV_SO
    assert d["fieldSize"] == 4 and d["roundCount"] == 2
    assert [r["name"] for r in d["rounds"]] == ["Semifinals", "Final"]
    sf, fin = d["rounds"]
    assert sf["order"] == 0 and fin["order"] == 1
    assert len(sf["matches"]) == 2 and len(fin["matches"]) == 1
    assert all(m["status"] == "completed" and m["tbd"] is False for m in sf["matches"])
    f1 = fin["matches"][0]
    assert f1["slot"] == "F1" and f1["tbd"] is False and f1["status"] == "pending"
    assert f1["feeds"] == ["SF1", "SF2"] and f1["half"] is None
    assert f1["player1"]["nameEn"] == "Alpha One" and f1["player2"]["nameEn"] == "Beta Two"
    assert [sf["matches"][0]["half"], sf["matches"][1]["half"]] == ["upper", "lower"]
    by = {p["id"]: p for p in d["players"]}
    assert len(by) == 4
    assert by[101]["entrySlot"] == "SF1" and by[101]["status"] == "active" and by[101]["completedWins"] == 1
    assert by[104]["status"] == "eliminated" and by[104]["exitRoundName"] == "Semifinals" and by[104]["completedWins"] == 0
    assert d["stageMap"]["champion"] == {"roundOrder": 1, "outcome": "win"}
    assert d["stageMap"]["runnerUp"] == {"roundOrder": 1, "outcome": "lose"}
    assert d["stageMap"]["sf"] == {"roundOrder": 0, "outcome": "lose"}
    assert fin["winnerStageKeys"] == ["champion"] and fin["loserStageKeys"] == ["runnerUp"]


def test_event_parser_marks_walkover_rows():
    doc = parse.parse_event(ff.draw_event_html(walkover=True))
    r1 = next(r for r in (doc["main"] + doc["qualifiers"]) if r["name"] == "Round 1")
    m = r1["matches"][0]
    assert m["status"] == "walkover" and m["walkover"] is True and m["winnerPid"] is None
    assert (m["player1"]["name"], m["player2"]["name"]) == ("Draw One", "Draw Two")
    pending = [x for x in r1["matches"][1:] if x["status"] == "pending"]
    assert len(pending) == 7 and all(x["walkover"] is False for x in pending)


def test_draw_resolver_placeholders_tbd_walkover(tmp_path):
    """Synthetic 16-player tree: placeholder pairs stay TBD, finished/walkover feeders advance."""
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "event9002.html").write_text(ff.draw_event_html(r1_finished=0, walkover=True), encoding="utf-8")
    out = tmp_path / "data"
    rc = build.main(_rollover_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    d = json.loads((out / "draws.json").read_text(encoding="utf-8"))
    assert d["mode"] == "bracket" and d["parsed"] is True and d["event"]["slug"] == "german-masters"
    assert d["fieldSize"] == 16 and d["roundCount"] == 4
    assert [(r["name"], len(r["matches"])) for r in d["rounds"]] == [
        ("Round 1", 8), ("Quarterfinals", 4), ("Semifinals", 2), ("Final", 1),
    ]
    rounds = {r["name"]: r for r in d["rounds"]}
    r1 = {m["slot"]: m for m in rounds["Round 1"]["matches"]}
    qf = {m["slot"]: m for m in rounds["Quarterfinals"]["matches"]}
    sf = rounds["Semifinals"]["matches"]
    fin = rounds["Final"]["matches"][0]

    # walkover: row itself has no winner, the next round's prefill (Draw One) resolves it
    w = r1["R1-1"]
    assert w["walkover"] is True and w["status"] == "completed" and w["winnerId"] == 301
    assert w["player1"]["nameEn"] == "Draw One" and w["player2"]["nameEn"] == "Draw Two"
    # pending R1 matches stay pending; their QF placeholder sides must stay TBD
    assert r1["R1-3"]["status"] == "pending" and r1["R1-3"]["winnerId"] is None
    q1 = qf["QF1"]
    assert q1["feeds"] == ["R1-1", "R1-2"] and q1["half"] == "upper"
    assert q1["player1"]["nameEn"] == "Draw One"        # resolved from the walkover feeder
    assert q1["player2"] is None and q1["tbd"] is True   # R1-3 / R1-4 pair still undecided
    assert "Draw Three" in (q1["player2Label"] or "") and "Draw Four" in (q1["player2Label"] or "") and q1["player2Label"].endswith("胜者")
    assert q1["placeholderText2"] == "Draw Three / Draw Four"
    assert all(m["tbd"] is True and m["player1"] is None and m["player2"] is None for m in sf)
    assert sf[0]["feeds"] == ["QF1", "QF2"] and sf[0]["half"] == "upper"
    assert sf[1]["feeds"] == ["QF3", "QF4"] and sf[1]["half"] == "lower"
    assert fin["tbd"] is True and fin["feeds"] == ["SF1", "SF2"] and fin["half"] is None
    assert fin["player1Label"] == "SF1 胜者" and fin["player2Label"] == "SF2 胜者"

    players = {p["id"]: p for p in d["players"]}
    assert len(players) == 16
    assert players[301]["status"] == "active" and players[301]["completedWins"] == 1 and players[301]["entrySlot"] == "R1-1"
    assert players[302]["status"] == "eliminated" and players[302]["exitRoundName"] == "Round 1"
    assert players[305]["status"] == "active" and players[305]["completedWins"] == 0 and players[305]["entrySlot"] == "R1-3"
    assert d["stageMap"] == {
        "champion": {"roundOrder": 3, "outcome": "win"},
        "runnerUp": {"roundOrder": 3, "outcome": "lose"},
        "sf": {"roundOrder": 2, "outcome": "lose"},
        "qf": {"roundOrder": 1, "outcome": "lose"},
        "l16": {"roundOrder": 0, "outcome": "lose"},
    }
    # the draw document never affects ranking maths / £0 reconciliation
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert build.validate_outputs(out) == []


def test_draw_resolver_propagates_only_finished_feeders(tmp_path):
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    (fx / "event9002.html").write_text(ff.draw_event_html(r1_finished=2), encoding="utf-8")
    out = tmp_path / "data"
    rc = build.main(_rollover_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    d = json.loads((out / "draws.json").read_text(encoding="utf-8"))
    rounds = {r["name"]: r for r in d["rounds"]}
    qf = {m["slot"]: m for m in rounds["Quarterfinals"]["matches"]}
    # R1-1 & R1-2 completed -> QF1 sides resolve to Draw One / Draw Three
    assert qf["QF1"]["tbd"] is False and qf["QF1"]["player1"]["nameEn"] == "Draw One"
    assert qf["QF1"]["player2"]["nameEn"] == "Draw Three" and qf["QF1"]["status"] == "pending"
    # QF2's feeders are still pending -> placeholders must not advance
    assert qf["QF2"]["tbd"] is True and qf["QF2"]["player1"] is None and qf["QF2"]["player2"] is None
    assert qf["QF2"]["player1Label"].endswith("胜者") and qf["QF2"]["player2Label"].endswith("胜者")
    players = {p["id"]: p for p in d["players"]}
    assert players[301]["status"] == "active" and players[301]["completedWins"] == 1
    assert players[303]["status"] == "active" and players[303]["completedWins"] == 1
    assert players[302]["status"] == "eliminated" and players[304]["status"] == "eliminated"


def test_missing_or_broken_draw_page_never_blocks_build(tmp_path, monkeypatch, capsys):
    # 1) page missing from the fixture set -> quota-only fallback, ranking refresh intact
    fx = tmp_path / "fx"
    ff.write_rollover_fixture_set(fx)
    out = tmp_path / "data"
    rc = build.main(_rollover_args(fx, out, tmp_path / "failed"))
    assert rc == 0
    d = json.loads((out / "draws.json").read_text(encoding="utf-8"))
    assert d["mode"] == "quota" and d["parsed"] is False and d["rounds"] == [] and d["players"] == []
    assert d["errorZh"] and "名额上限" in d["errorZh"]
    assert d["event"]["slug"] == "german-masters"
    meta = json.loads((out / "meta.json").read_text(encoding="utf-8"))
    assert meta["reconciliation"]["ok"] is True
    assert build.validate_outputs(out) == []
    # rankings output is byte-identical to a build without any draw document
    r1 = (out / "rankings.json").read_text(encoding="utf-8")

    # 2) page exists but is garbage -> still quota-only, no error propagation
    fx2 = tmp_path / "fx2"
    ff.write_rollover_fixture_set(fx2)
    (fx2 / "event9002.html").write_text("<html><body>not a bracket</body></html>", encoding="utf-8")
    out2 = tmp_path / "data2"
    rc = build.main(_rollover_args(fx2, out2, tmp_path / "failed2"))
    assert rc == 0
    d2 = json.loads((out2 / "draws.json").read_text(encoding="utf-8"))
    assert d2["mode"] == "quota" and d2["parsed"] is False and d2["errorZh"]
    assert json.loads((out2 / "rankings.json").read_text(encoding="utf-8")) == json.loads(r1)
    assert json.loads((out2 / "meta.json").read_text(encoding="utf-8"))["reconciliation"]["ok"] is True
    assert build.validate_outputs(out2) == []

    # 3) unexpected exception inside build_draws -> caught, fallback doc written, rc 0
    fx3 = tmp_path / "fx3"
    ff.write_rollover_fixture_set(fx3)
    out3 = tmp_path / "data3"
    monkeypatch.setattr(build, "build_draws", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("synthetic draw explosion")))
    rc = build.main(_rollover_args(fx3, out3, tmp_path / "failed3"))
    assert rc == 0
    err = capsys.readouterr().err
    assert "draws build failed" in err
    d3 = json.loads((out3 / "draws.json").read_text(encoding="utf-8"))
    assert d3["mode"] == "quota" and "synthetic draw explosion" in d3["errorZh"]
    assert json.loads((out3 / "rankings.json").read_text(encoding="utf-8")) == json.loads(r1)
    assert json.loads((out3 / "meta.json").read_text(encoding="utf-8"))["reconciliation"]["ok"] is True
    assert build.validate_outputs(out3) == []


def test_random_draw_event_degrades_to_quota_only():
    rankings = json.loads((Path(__file__).resolve().parents[2] / "data" / "rankings.json").read_text(encoding="utf-8"))
    rankings = copy.deepcopy(rankings)
    rankings["currentEvent"]["slug"] = "shoot-out"
    rankings["currentEvent"]["nameEn"] = "Snooker Shoot Out"
    rankings["currentEvent"]["nameZh"] = "单局限时赛"
    bundle = type("B", (), {"season": 2026, "draw_event": None, "draw_event_id": None, "draw_error": None})()
    ctx = {"built_at_iso": "2026-12-21T08:00:00Z", "current_cal": {"id": 9999, "name": "Snooker Shoot Out", "start": "2027-02-01", "end": "2027-02-04"}}
    d = draws.build_draws(bundle, rankings, ctx)
    assert d["mode"] == "quota" and d["randomDraw"] is True and d["parsed"] is False
    assert d["rounds"] == [] and d["players"] == [] and d["errorZh"] is None
    assert "随机重抽" in (d["noteZh"] or "")
    assert d["event"]["slug"] == "shoot-out"
