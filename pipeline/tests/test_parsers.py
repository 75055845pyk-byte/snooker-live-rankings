"""Parser tests on trimmed synthetic fixtures (DOM mirrors snooker.org)."""

from pathlib import Path

from bs4 import BeautifulSoup

from snooker_tracker import parse
from tests import fixture_factory as ff


def cell(html: str) -> dict:
    return parse.parse_cell(BeautifulSoup(html, "lxml").find("td"))


def test_cell_kinds():
    assert cell('<td class="event id1 ">45000</td>')["kind"] == "points"
    assert cell('<td class="event id1 ">45000</td>')["value"] == 45000
    assert cell('<td class="event id1 ">0</td>')["kind"] == "zero"
    blank = cell('<td class="event id1 "></td>')
    assert blank["kind"] == "blank" and blank["value"] is None
    collapsed = cell('<td class="event id-147 ">...</td>')
    assert collapsed["kind"] == "collapsed" and collapsed["eventId"] == -147
    star = cell('<td class="event id1838 ">0*</td>')
    assert star["kind"] == "prize_only" and star["value"] == 0 and star["prizeOnly"] is True
    champion = cell('<td class="event id2761  champion">177000</td>')
    assert champion["champion"] is True and champion["value"] == 177000
    unfinished = cell('<td class="event id2756 unfinished ">45000</td>')
    assert unfinished["stillIn"] is True


def test_decode_html_is_lenient():
    raw = b'<html><meta content="Hermund \xc5rdalen" /><title>Provisional Rankings 2026/2027</title></html>'
    s = parse.decode_html(raw)
    assert "2026/2027" in s and parse.season_from_title(raw) == 2026


def test_provisional_table(fixtures_dir: Path):
    doc = parse.parse_provisional((fixtures_dir / "template35.html").read_bytes())
    assert doc["generatedAt"] == "2026-12-20T09:18:00Z"
    assert doc["season"] == 2026
    assert doc["events"][0]["code"] == "SO" and doc["events"][0]["nameEn"] == "Scottish Open"
    assert len(doc["rows"]) == 6
    first = doc["rows"][0]
    assert first["pid"] == 101 and first["name"] == "Alpha One"
    assert first["provisionalRank"] == 1 and first["officialRank"] == 1 and first["rankChange"] == 0
    assert first["total"] == 100000 and first["pointsChange"] == 5000
    assert first["star"] is True and first["countryClass"] == "eng"
    assert first["cells"][0]["kind"] == "points" and first["cells"][0]["stillIn"] is True
    beta = next(r for r in doc["rows"] if r["pid"] == 102)
    assert beta["provisionalRank"] == 3 and beta["officialRank"] == 6 and beta["rankChange"] == 3
    assert beta["countryClass"] == "cn"
    eps = next(r for r in doc["rows"] if r["pid"] == 105)
    assert eps["cells"][0]["kind"] == "blank"
    gamma = next(r for r in doc["rows"] if r["pid"] == 103)
    assert gamma["flags"]["goodtimes"] and gamma["flags"]["cutoff"]
    delta = next(r for r in doc["rows"] if r["pid"] == 104)
    assert delta["flags"]["newcomer"] is True


def test_end_of_season_table_keeps_prize_only_and_flags(fixtures_dir: Path):
    doc = parse.parse_rank_list((fixtures_dir / "template42.html").read_bytes(), "provisionalmoneyseedings")
    assert doc["season"] == 2026 and len(doc["rows"]) == 6
    assert [e["nameEn"] for e in doc["events"] if e["code"] != "..."] == ["Scottish Open", "German Masters", "World Championship"]
    zeta = next(r for r in doc["rows"] if r["pid"] == 106)
    gm_cell = next(c for c in zeta["cells"] if c["eventId"] == 9002)
    assert gm_cell["kind"] == "prize_only" and gm_cell["raw"] == "0*"
    beta = next(r for r in doc["rows"] if r["pid"] == 102)
    gm_beta = next(c for c in beta["cells"] if c["eventId"] == 9002)
    assert gm_beta["value"] == 5400 and gm_beta["stillIn"] is True
    assert beta["rank"] == 2 and beta["total"] == 52900


def test_prev_season_columns(fixtures_dir: Path):
    doc = parse.parse_rank_list((fixtures_dir / "t42_s2024.html").read_bytes(), "provisionalmoneyseedings")
    assert doc["season"] == 2024
    ids = [c["eventId"] for c in doc["rows"][0]["cells"] if c["kind"] != "collapsed"]
    assert ids == [8001, 8002, 8003]
    assert all(r["pid"] != 104 for r in doc["rows"])  # Delta has no season-2 entry


def test_official_table(fixtures_dir: Path):
    doc = parse.parse_official((fixtures_dir / "t31_s2026.html").read_bytes())
    assert doc["updatedAfterEventId"] == 9000 and doc["updatedAfterText"] == "the Autumn Championship"
    assert [r["pid"] for r in doc["rows"]] == [101, 104, 106, 103, 105, 102]
    assert doc["rows"][-1]["total"] == 10000 and doc["rows"][-1]["rank"] == 6


def test_one_year_flags(fixtures_dir: Path):
    doc = parse.parse_rank_list((fixtures_dir / "template43.html").read_bytes(), "provisionalmoneyrankings")
    assert len(doc["rows"]) == 34
    assert sum(1 for r in doc["rows"] if r["flags"]["insideCutoff"]) == 32
    assert doc["rows"][0]["total"] == 34000
    assert all(not r["flags"]["insideCutoff"] for r in doc["rows"][32:])


def test_calendar_types_and_status(fixtures_dir: Path):
    doc = parse.parse_calendar((fixtures_dir / "calendar_s2026.html").read_bytes())
    assert doc["season"] == 2026
    by_name = {e["name"]: e for e in doc["events"]}
    assert by_name["Scottish Open"]["status"] == "current" and by_name["Scottish Open"]["start"] == "2026-12-10"
    assert by_name["Masters"]["type"] == "Invitational"
    assert by_name["German Masters"]["type"] == "Ranking"
    assert by_name["World Championship Qualifiers"]["type"] == "Qualifying"


def test_event_page_pending_final(fixtures_dir: Path):
    doc = parse.parse_event((fixtures_dir / "event9001.html").read_bytes())
    assert doc["main"][0]["name"] == "Final" and doc["main"][0]["bestOf"] == 17
    assert doc["main"][0]["winnerPrize"] == 100000 and doc["main"][0]["runnerUpPrize"] == 45000
    assert doc["main"][1]["name"] == "Semifinals"
    assert doc["main"][1]["loserPrizes"] == [21000]
    pending = parse.pending_matches(doc)
    assert len(pending) == 1
    m = pending[0]
    assert m["round"] == "Final" and m["scheduledUtc"] == "2026-12-16T13:00:00Z"
    assert m["player1"]["pid"] == 101 and m["player2"]["pid"] == 102
    assert m["status"] == "pending" and m["bestOf"] == 17
    semis = doc["main"][1]["matches"]
    assert semis[0]["status"] == "completed" and semis[0]["winnerPid"] == 101 and semis[0]["score1"] == 6


def test_event_page_live_final_is_still_simulatable():
    """snooker.org marks an in-progress match with <tr class="... unfinished ..."> plus partial scores."""
    doc = parse.parse_event(ff.event_html(live_scores=(1, 4)))
    m = doc["main"][0]["matches"][0]
    assert m["status"] == "live" and m["inProgress"] is True
    assert (m["score1"], m["score2"]) == (1, 4) and m["winnerPid"] is None
    pend = parse.pending_matches(doc)
    assert len(pend) == 1 and pend[0]["status"] == "live" and pend[0]["round"] == "Final"
    assert pend[0]["winnerPrize"] == 100000 and pend[0]["runnerUpPrize"] == 45000
    # completed matches never carry the unfinished marker
    semi = doc["main"][1]["matches"][0]
    assert semi["status"] == "completed" and semi["inProgress"] is False and semi["winnerPid"] == 101
