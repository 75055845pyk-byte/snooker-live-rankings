"""Chinese names, pinyin and fallback behaviour."""

import json

from snooker_tracker import build


def test_pinyin_and_initials():
    assert build.pinyin_of("吴宜泽") == ("wuyize", "wu yi ze", "wyz")
    py, py_full, initials = build.pinyin_of("贾德·特鲁姆普")
    assert py == "jiadetelumupu" and initials == "jdtlmp" and py_full.startswith("jia de")
    assert build.pinyin_of("丁俊晖") == ("dingjunhui", "ding jun hui", "djh")


def test_name_ctx_falls_back_to_english():
    ctx = build.NameCtx({101: {"zh": "阿尔法", "en": "Alpha One"}, 999: {"zh": "错位", "en": "Somebody Else"}})
    ok = ctx.name(101, "Alpha One")
    assert ok["hasZh"] is True and ok["nameZh"] == "阿尔法" and ok["initials"] == "aef"
    # id exists in mapping but the English name differs -> treat as unmapped, never assign a wrong name
    wrong = ctx.name(999, "Newcomer X")
    assert wrong["hasZh"] is False and wrong["nameZh"] is None
    unknown = ctx.name(12345, "Brand New")
    assert unknown["hasZh"] is False and unknown["nameEn"] == "Brand New"
    assert "Brand New" in ctx.missing_zh and "Newcomer X" in ctx.missing_zh


def test_players_zh_file_is_well_formed():
    data = json.loads((build.config.PIPELINE_DIR / "players_zh.json").read_text(encoding="utf-8"))
    players = data["players"]
    assert len(players) >= 128
    for k, v in players.items():
        assert k.isdigit(), k
        assert v["zh"].strip() and v["en"].strip()
    assert players["2469"]["zh"] == "吴宜泽" and players["946"]["zh"] == "赵心童"


def test_real_snapshot_names(real_data):
    if "rankings" not in real_data:
        return
    players = real_data["rankings"]["players"]
    mapped = [p for p in players if p["hasZh"]]
    assert len(mapped) >= len(players) - 5  # newcomers may fall back to English
    assert all(p["nameZh"] and p["pinyin"] and p["initials"] for p in mapped)
    wu = next((p for p in players if p["id"] == 2469), None)
    if wu is not None:
        assert (wu["nameZh"], wu["pinyin"], wu["initials"]) == ("吴宜泽", "wuyize", "wyz")
    for p in players:
        if not p["hasZh"]:
            assert p["nameZh"] is None and p["nameEn"]
