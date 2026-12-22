"""Build trimmed, synthetic snooker.org-style HTML fixtures for unit tests.

The synthetic data set is anonymised ("Alpha One", "Beta Two", ...) but keeps
the exact DOM structure of the real pages.  It deliberately exercises:

  * pending final with guaranteed money already counted (差额计算 / no double count)
  * points that were reset (new tour card)                       -> Player Gamma
  * carry-over deduction not on the season-2 list (override)     -> Player Delta
  * seeded first-round exit with prize money only ("0*")         -> Player Epsilon
  * locked qualification guarantee for the upcoming event        -> Player Beta
"""

from __future__ import annotations

import html
import json
from pathlib import Path

SEASON = 2026
EV_SO = 9001      # Scottish Open (active during SO, finished after the final)
EV_GM = 9002      # German Masters (remaining #1 pre-rollover, active column after the final)
EV_WC = 9003      # remaining #2 (last event of the season)
EV_WO = 9004      # Welsh Open (first pending event once GM is the active column)
EV_SO_PREV = 8001
EV_GM_PREV = 8002
EV_WC_PREV = 8003
EV_WO_PREV = 8004
EV_SAM_PREV = 8005   # discontinued high-prize event (still inside the 2-year window)
EV_SAM_NEXT = 8501   # 2025/26 historical edition of the discontinued Saudi Arabia Masters
EV_XGP_NEXT = 8503   # 2025/26 historical edition of the relocated/renamed Xi'an Grand Prix
EV_MO_NEXT = 8504    # unknown/unregistered event (must stay tentative, never auto-"停办")
EV_BO_PREV1 = 8210
EV_GM_PREV1 = 8302
EV_WC_PREV1 = 8303
EV_BO_NEXT = 9101
EV_SZO = 9012       # 2026/27 Shenzhen Open (successor of Xi'an Grand Prix, 2026-09-28..10-04)
EV_SZO_NEXT = 9212  # 2027/28 Shenzhen Open (only used in the renamed-folding test)
GEN = "2026-12-20 09:18:00Z"
GEN_ROLLOVER = "2026-12-21 02:20:00Z"

# name, pid, country, class, live, change, official_total, so26(raw, unfinished),
# prev{slug: raw}, gm27(raw or None, unfinished), floor_total, row_class
PLAYERS = [
    dict(pid=101, name="Alpha One", country="England", cls="eng", live=100000, change=5000, official=95000,
         so26=("10000", True), prev={"scottish-open": "5000", "german-masters": "15000", "world-championship": "1000"},
         gm27=("0", True), floor=84000, row="gradeA", official_rank=1, star=True),
    dict(pid=104, name="Delta Four", country="Wales", cls="wal", live=70000, change=21000, official=49000,
         so26=("21000", False), prev=None, gm27=("0", False), floor=20000, row="gradeA newcomer", official_rank=2, star=False),
    dict(pid=102, name="Beta Two", country="China", cls="cn", live=50000, change=40000, official=10000,
         so26=("45000", True), prev={"scottish-open": "5000", "german-masters": "2500", "world-championship": "0"},
         gm27=("5400", True), floor=52900, row="gradeA", official_rank=6, star=False),
    dict(pid=106, name="Zeta Six", country="Australia", cls="au", live=40000, change=1000, official=39000,
         so26=("1000", False), prev={"scottish-open": "", "german-masters": "3000", "world-championship": ""},
         gm27=("0*", False), floor=37000, row="gradeA", official_rank=3, star=False),
    dict(pid=103, name="Gamma Three", country="Scotland", cls="sco", live=30000, change=0, official=30000,
         so26=("0", False), prev={"scottish-open": "", "german-masters": "4000", "world-championship": "0"},
         gm27=("0", False), floor=30000, row="gradeA goodtimes cutoff", official_rank=4, star=False),
    dict(pid=105, name="Epsilon Five", country="Ireland", cls="ie", live=12000, change=0, official=12000,
         so26=("", False), prev={"scottish-open": "", "german-masters": "0*", "world-championship": ""},
         gm27=(None, False), floor=12000, row="gradeA", official_rank=5, star=False),
]

# names used by the synthetic Chinese mapping test (see tests/test_names.py)
PLAYERS_ZH = {101: {"zh": "阿尔法", "en": "Alpha One"}, 102: {"zh": "贝塔", "en": "Beta Two"}}


def p_name(p):
    return p["name"]


def _fmt(n):
    return f"{n:,}".replace(",", "&nbsp;")


def _signed(n):
    if n > 0:
        return "+" + _fmt(n)
    if n < 0:
        return "-" + _fmt(-n)
    return ""


def table_shell(title: str, table_id: str, head: str, rows: str, generated: str = GEN) -> str:
    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>{html.escape(title)}</title></head>
<body class="main">
<!-- synthetic fixture, DOM mirrors snooker.org -->
<table cellpadding="0" cellspacing="0" border="0" class="display" id="{table_id}">
  <thead id="first">
    <tr>{head}</tr>
  </thead>
  <tbody>
{rows}
  </tbody>
</table>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>
"""


def t35_html(players=None, season: int = SEASON, generated: str = GEN, tamper=None) -> str:
    players = players or PLAYERS
    head = (
        '<th title="Provisional rankings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th title="Current ranking">C</th>'
        '<th class="javascript_on">S-Sort</th><th title="Current seeding">S</th>'
        '<th class="javascript_on">O-Sort</th><th title="Order of Merit">O</th>'
        '<th>Name</th><th>Nationality</th>'
        f'<th class="event unfinished" title="Scottish Open (10&#8209;16&nbsp;Dec&nbsp;{season})">SO</th>'
        '<th class="javascript_on">Points-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        so_raw, so_unf = p["so26"]
        so_cls = "event id%d%s " % (EV_SO, " unfinished" if so_unf else "")
        rank_chg = p["official"] and (p["official_rank"] - pos)
        star = (' <span title="Potential new highest career ranking. Current best is %d.">'
                '<img src="/res/scorekeeper/gfx/star.png" alt="star" /></span>' % (pos + 3)) if p.get("star") else ""
        live = p["live"] + (tamper[1] if tamper and tamper[0] == p["pid"] else 0)
        rows.append(f"""<tr class="{p['row']}" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">{rank_chg}</td><td class="change">{_signed(rank_chg)}</td>
  <td class="currentranking javascript_on">{p['official_rank']}</td><td class="currentranking">{p['official_rank']}</td>
  <td class="seeding javascript_on">{p['official_rank']}</td><td class="seeding">{p['official_rank']}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}; Highest career ranking: 3">{p['name']}</a>{star}</td>
  <td class="nationality">{p['country']}</td>
  <td class="{so_cls}">{so_raw}</td>
  <td class="sum javascript_on">{live}</td><td class="sum{' unfinished' if so_unf else ''}">{_fmt(live)}</td>
  <td class="change javascript_on">{p['change']}</td><td class="change">{_signed(p['change'])}</td>
</tr>""")
    return table_shell(f"Provisional Rankings {season}/{season + 1} - snooker.org", "provisionalmoneyrankings", head, "\n".join(rows), generated)


def t42_html(players=None, season: int = SEASON, generated: str = GEN, tamper=None) -> str:
    players = players or sorted(PLAYERS, key=lambda p: -p["floor"])
    head = (
        '<th title="Provisional seedings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th title="Current seeding">C</th>'
        '<th class="javascript_on">R-Sort</th><th title="World ranking">R</th>'
        '<th class="javascript_on">O-Sort</th><th title="Order of Merit">O</th>'
        '<th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Sum-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="event" title="Earlier events not displayed">...</th>'
        f'<th class="event unfinished" title="Scottish Open (14&#8209;20&nbsp;Dec&nbsp;{season})">SO</th>'
        f'<th class="event unfinished" title="German Masters (25&#8209;31&nbsp;Jan&nbsp;{season + 1})">GM</th>'
        f'<th class="event" title="World Championship (17&nbsp;Apr&nbsp;-&nbsp;3&nbsp;May&nbsp;{season + 1})">WC</th>'
        '<th class="event" title="Upcoming events not displayed">...</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        so_raw, so_unf = p["so26"]
        gm_raw, gm_unf = p["gm27"]
        floor = p["floor"] + (tamper[1] if tamper and tamper[0] == p["pid"] else 0)
        so_cls = "event id%d%s " % (EV_SO, " unfinished" if so_unf else "")
        gm_cls = "event id%d%s " % (EV_GM, " unfinished" if gm_unf else "")
        gm_val = "" if gm_raw is None else gm_raw
        wc_val = "0" if p["pid"] in (101, 102) else ""
        unf = " unfinished" if so_unf or gm_unf else ""
        rows.append(f"""<tr class="{p['row']}" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentseeding javascript_on">{p['official_rank']}</td><td class="currentseeding">{p['official_rank']}</td>
  <td class="ranking javascript_on">{p['official_rank']}</td><td class="ranking">{p['official_rank']}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}">{p['name']}</a></td>
  <td class="nationality">{p['country']}</td>
  <td class="sum javascript_on">{floor}</td><td class="sum{unf}">{_fmt(floor)}</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="event id-147 ">...</td>
  <td class="{so_cls}">{so_raw}</td>
  <td class="{gm_cls}">{gm_val}</td>
  <td class="event id{EV_WC} ">{wc_val}</td>
  <td class="event id-155 ">...</td>
</tr>""")
    return table_shell(f"Provisional End-of-Season Rankings {season}/{season + 1} - snooker.org", "provisionalmoneyseedings", head, "\n".join(rows), generated)


def t42_prev_html(generated: str = "2025-05-14 16:49:00Z") -> str:
    rows_data = [
        # pid, name, cls, country, {s slug: raw}, total
        (101, "Alpha One", "eng", "England", {"scottish-open": "5000", "german-masters": "15000", "world-championship": "1000"}, 30000),
        (102, "Beta Two", "cn", "China", {"scottish-open": "5000", "german-masters": "2500", "world-championship": "0"}, 20000),
        (103, "Gamma Three", "sco", "Scotland", {"scottish-open": "", "german-masters": "4000", "world-championship": "0"}, 9000),
        (106, "Zeta Six", "au", "Australia", {"scottish-open": "", "german-masters": "3000", "world-championship": ""}, 8000),
        (105, "Epsilon Five", "ie", "Ireland", {"scottish-open": "", "german-masters": "0*", "world-championship": ""}, 5000),
    ]
    head = (
        '<th>#</th><th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th>Current seeding</th>'
        '<th class="javascript_on">R-Sort</th><th>World ranking</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Sum-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="event" title="Earlier events not displayed">...</th>'
        '<th class="event" title="Scottish Open (9&#8209;15&nbsp;Dec&nbsp;2024)">SO</th>'
        '<th class="event" title="German Masters (27&nbsp;Jan&nbsp;-&nbsp;2&nbsp;Feb&nbsp;2025)">GM</th>'
        '<th class="event" title="World Championship (19&nbsp;Apr&nbsp;-&nbsp;5&nbsp;May&nbsp;2025)">WC</th>'
    )
    rows = []
    for pos, (pid, name, cls, country, cells, total) in enumerate(rows_data, 1):
        rows.append(f"""<tr class="gradeA" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentseeding javascript_on">{pos}</td><td class="currentseeding">{pos}</td>
  <td class="ranking javascript_on">{pos}</td><td class="ranking">{pos}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={pid}" class="{cls}" title="{name}">{name}</a></td>
  <td class="nationality">{country}</td>
  <td class="sum javascript_on">{total}</td><td class="sum">{_fmt(total)}</td>
  <td class="change javascript_on">{total}</td><td class="change">+{_fmt(total)}</td>
  <td class="event id-147 ">...</td>
  <td class="event id{EV_SO_PREV} ">{cells['scottish-open']}</td>
  <td class="event id{EV_GM_PREV} ">{cells['german-masters']}</td>
  <td class="event id{EV_WC_PREV} ">{cells['world-championship']}</td>
</tr>""")
    return table_shell("Provisional End-of-Season Rankings 2024/2025 - snooker.org", "provisionalmoneyseedings", head, "\n".join(rows), generated)


def _simple_rank_html(title: str, table_id: str, event_headers: list[tuple[str, str, int]],
                      rows: list[tuple[int, str, str, str, dict[str, str], int]], generated: str) -> str:
    """Compact historical rank-list page: collapsed '...' column + explicit event columns."""
    codes = "".join(f'<th class="event" title="{html.escape(t)}">{c}</th>' for c, t, _ in event_headers)
    head = (
        '<th>#</th><th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th>Current seeding</th>'
        '<th class="javascript_on">R-Sort</th><th>World ranking</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Sum-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="event" title="Earlier events not displayed">...</th>'
        + codes
    )
    body = []
    for pos, (pid, name, cls, country, cells, total) in enumerate(rows, 1):
        tds = "".join(f'<td class="event id{eid} ">{cells.get(code, "")}</td>' for code, _, eid in event_headers)
        body.append(f"""<tr class="gradeA" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentseeding javascript_on">{pos}</td><td class="currentseeding">{pos}</td>
  <td class="ranking javascript_on">{pos}</td><td class="ranking">{pos}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={pid}" class="{cls}" title="{name}">{name}</a></td>
  <td class="nationality">{country}</td>
  <td class="sum javascript_on">{total}</td><td class="sum">{_fmt(total)}</td>
  <td class="change javascript_on">{total}</td><td class="change">+{_fmt(total)}</td>
  <td class="event id-147 ">...</td>
  {tds}
</tr>""")
    return table_shell(title, table_id, head, "\n".join(body), generated)


def t42_prev1_html(generated: str = "2026-05-12 11:18:00Z") -> str:
    """Synthetic season-1 (2025/26) end-of-season list for the SO-phase fixture set."""
    events = [
        ("GM", "German Masters (26 Jan - 1 Feb 2026)", EV_GM_PREV1),
        ("WC", "World Championship (18 Apr - 4 May 2026)", EV_WC_PREV1),
    ]
    rows = [
        (101, "Alpha One", "eng", "England", {"GM": "20000", "WC": "15000"}, 35000),
        (102, "Beta Two", "cn", "China", {"GM": "5400", "WC": "8000"}, 13400),
        (106, "Zeta Six", "au", "Australia", {"GM": "", "WC": "10000"}, 10000),
        (103, "Gamma Three", "sco", "Scotland", {"GM": "0", "WC": ""}, 9000),
        (105, "Epsilon Five", "ie", "Ireland", {"GM": "", "WC": ""}, 5000),
        (104, "Delta Four", "wal", "Wales", {"GM": "0", "WC": "0"}, 4000),
    ]
    return _simple_rank_html("Provisional End-of-Season Rankings 2025/2026 - snooker.org", "provisionalmoneyseedings", events, rows, generated)


def t31_html(season: int = SEASON, generated: str = "2026-12-13 01:10:00Z") -> str:
    players = sorted(PLAYERS, key=lambda p: -p["official"])
    head = (
        '<th title="Provisional rankings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from previous ranking">&plusmn;</th>'
        '<th class="javascript_on">R-Sort</th><th title="Current ranking">R</th>'
        '<th class="javascript_on">S-Sort</th><th title="Current seeding">S</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Points-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from previous ranking">&plusmn;</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        rows.append(f"""<tr class="gradeA" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentranking javascript_on">{pos}</td><td class="currentranking">{pos}</td>
  <td class="seeding javascript_on">{pos}</td><td class="seeding">{pos}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}">{p['name']}</a></td>
  <td class="nationality">{p['country']}</td>
  <td class="sum javascript_on">{p['official']}</td><td class="sum">{_fmt(p['official'])}</td>
  <td class="change javascript_on">0</td><td class="change"></td>
</tr>""")
    info = '<p class="info">Updated after <a href="/res/index.asp?event=9000">the Autumn Championship</a>. Top 64 keep their tour card.</p>'
    html_doc = table_shell(f"Rankings {season}/{season + 1} - snooker.org", "currentmoneyrankings", head, "\n".join(rows), generated)
    return html_doc.replace('<table cellpadding', info + '\n<table cellpadding', 1)


def t43_html(n: int = 34, season: int = SEASON, generated: str = GEN, prev1: bool = False) -> str:
    events = [
        ("BO", "British Open (22&#8209;28&nbsp;Sep&nbsp;2025)", EV_BO_PREV1),
        ("GM", f"German Masters (25&#8209;31&nbsp;Jan&nbsp;{season + 1})", EV_GM),
        ("WC", f"World Championship (17&nbsp;Apr&nbsp;-&nbsp;3&nbsp;May&nbsp;{season + 1})", EV_WC),
    ]
    head_events = "".join(f'<th class="event" title="{t}">{c}</th>' for c, t, _ in events)
    head = (
        '<th title="Provisional rankings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="javascript_on">R-Sort</th><th title="Current ranking">R</th>'
        '<th class="javascript_on">S-Sort</th><th title="Current seeding">S</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Points-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        + head_events
    )
    rows = []
    for i in range(1, n + 1):
        # prev1 list (season-1) reuses the synthetic player ids so next-season previews can be checked
        pid = (100 + i) if prev1 else (200 + i)
        total = (n + 1 - i) * 1000
        cls = "gradeA insidecutoff" if i <= 32 else "gradeA"
        # put the whole total into the British Open column for simplicity
        cells = [str(total), str(total) if i == 1 else "0", "" if i % 3 == 0 else "0"]
        cells_html = "".join(f'<td class="event id{eid} ">{v}</td>' for (_, _, eid), v in zip(events, cells))
        rows.append(f"""<tr class="{cls}" valign="top">
  <td class="position">{i}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentranking javascript_on">{i}</td><td class="currentranking">{i}</td>
  <td class="seeding javascript_on">{i}</td><td class="seeding">{i}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={pid}" class="eng" title="Player {i:02d}">Player {i:02d}</a></td>
  <td class="nationality">England</td>
  <td class="sum javascript_on">{total}</td><td class="sum">{_fmt(total)}</td>
  <td class="change javascript_on">{total}</td><td class="change">+{_fmt(total)}</td>
  {cells_html}
</tr>""")
    title = f"World Grand Prix Rankings {season}/{season + 1} - snooker.org"
    return table_shell(title, "provisionalmoneyrankings", head, "\n".join(rows), generated)


CAL_HEAD = (
    '<th>Tour</th><th class="javascript_on">#</th><th class="javascript_on">Start</th><th class="javascript_on">End</th>'
    '<th>Date</th><th>Name</th><th>Type</th><th>Venue</th><th>City</th><th>Country</th><th>Sponsor</th>'
    '<th>First prize (sort)</th><th>Winner&nbsp;(&pound;)</th><th>Num</th>'
)


def _cal_row(idx, start, end, label, eid, name, typ, venue, city, country, prize, row_cls) -> str:
    return f"""<tr class="{row_cls}" valign="top">
  <td class="tourMain">Main</td><td class="javascript_on">{idx}</td>
  <td class="date javascript_on">{start}</td><td class="date javascript_on">{end}</td>
  <td class="date">{label}</td>
  <td class="name"><a href="/res/index.asp?event={eid}">{name}</a></td>
  <td>{typ}</td><td>{venue}</td><td>{city}</td><td>{country}</td><td></td>
  <td>{prize}</td><td class="num"></td><td class="num"></td>
</tr>"""


def calendar_s2026_html(generated: str = "2026-12-19 23:02:00Z") -> str:
    rows = [
        _cal_row(1, "2026.11.01", "2026.11.07", "1-7 Nov 2026", 8901, "Autumn Championship", "Ranking", "Hall", "Leeds", "England", 100000, "gradeA former"),
        _cal_row(2, "2026.12.10", "2026.12.16", "10-16 Dec 2026", EV_SO, "Scottish Open", "Ranking", "Meadowbank", "Edinburgh", "Scotland", 100000, "gradeA current"),
        _cal_row(3, "2026.12.20", "2026.12.21", "20-21 Dec 2026", 9010, "Masters", "Invitational", "Alexandra Palace", "London", "England", 0, "gradeA upcoming"),
        _cal_row(4, "2027.01.25", "2027.01.31", "25-31 Jan 2027", EV_GM, "German Masters", "Ranking", "Tempodrom", "Berlin", "Germany", 100000, "gradeA upcoming"),
        _cal_row(5, "2027.04.05", "2027.04.14", "5-14 Apr 2027", 9011, "World Championship Qualifiers", "Qualifying", "EIS", "Sheffield", "England", 0, "gradeA upcoming"),
        _cal_row(6, "2027.04.17", "2027.05.03", "17 Apr - 3 May 2027", EV_WC, "World Championship", "Ranking", "Crucible Theatre", "Sheffield", "England", 500000, "gradeA upcoming"),
    ]
    return table_shell("Calendar 2026/2027 - snooker.org", "diary", CAL_HEAD, "\n".join(rows), generated)


def calendar_s2027_html(generated: str = "2026-12-13 20:29:00Z") -> str:
    rows = [
        _cal_row(1, "2027.08.30", "2027.09.05", "30 Aug - 5 Sep 2027", EV_BO_NEXT, "British Open", "Ranking", "The Centaur", "Cheltenham", "England", 0, "gradeA"),
    ]
    return table_shell("Calendar 2027/2028 - snooker.org", "diary", CAL_HEAD, "\n".join(rows), generated)


# ---------------------------------------------------------------------------
# Rollover fixture set: Scottish Open finished -> template=35 active column = GM.
#
# Mirrors the real post-final state (run 50713133741 failure):
#   * T35 has a single event column (GM) whose cells already contain the GM 2027
#     qualification guarantees / earned points (e.g. Beta £5,400 -> already in live);
#   * live totals have already dropped the 2025 GM points (prev2 GM column);
#   * T42 still carries the GM column (active, not a pending deduction site) and the
#     NEXT event (Welsh Open) with a qualification guarantee that is really "locked"
#     (already in floor, not yet in live);
#   * Gamma is a points-reset player whose remaining defending must be zeroed;
#   * Delta keeps the season-scoped carry-over override on the World Championship;
#   * Zeta exercises the 0* (prize money only) rule on both prev2 and T42 locked cells.
# ---------------------------------------------------------------------------

ROLL_OVERRIDES = {
    "carryoverDeductions": {
        "104": {"world-championship": {"season": 2026, "points": 50000, "note": "synthetic carry-over"}}
    }
}

# live totals are post-final; change = gm27 points - prev2 GM points (0 for reset players)
# prev2 also carries a discontinued column: Saudi Arabia Masters (10-16 Mar 2025, ~expiry
# 2027-03-16) that is no longer on the 2026/27 or 2027/28 calendar -> pure deduction site.
ROLLOVER_PLAYERS = [
    dict(pid=101, name="Alpha One", country="England", cls="eng", live=213000, chg=-15000, official=228000,
         official_rank=1, so_final="45000", prev_gm="15000", prev_wo="2000", prev_wc="1000", prev_sam="100000",
         gm27=("0", True), wo27="", wc27="", floor=110000, row="gradeA", star=True),
    dict(pid=104, name="Delta Four", country="Wales", cls="wal", live=75000, chg=0, official=75000,
         official_rank=2, so_final="0", prev_gm="", prev_wo="", prev_wc="", prev_sam="",
         gm27=("0", False), wo27="", wc27="", floor=25000, row="gradeA newcomer", star=False),
    dict(pid=102, name="Beta Two", country="China", cls="cn", live=58000, chg=2900, official=55100,
         official_rank=3, so_final="100000", prev_gm="2500", prev_wo="1000", prev_wc="0", prev_sam="",
         gm27=("5400", True), wo27="3600", wc27="", floor=60600, row="gradeA", star=False),
    dict(pid=106, name="Zeta Six", country="Australia", cls="au", live=50000, chg=-3000, official=53000,
         official_rank=4, so_final="0", prev_gm="3000", prev_wo="3000", prev_wc="0*", prev_sam="10000",
         gm27=("0*", False), wo27="0*", wc27="", floor=37000, row="gradeA", star=False),
    dict(pid=103, name="Gamma Three", country="Scotland", cls="sco", live=30000, chg=0, official=30000,
         official_rank=5, so_final="0", prev_gm="4000", prev_wo="2000", prev_wc="0", prev_sam="",
         gm27=("0", False), wo27="0", wc27="", floor=30000, row="gradeA goodtimes", star=False),
    dict(pid=105, name="Epsilon Five", country="Ireland", cls="ie", live=12000, chg=0, official=12000,
         official_rank=6, so_final="", prev_gm="0*", prev_wo="", prev_wc="", prev_sam="",
         gm27=("", False), wo27="", wc27="", floor=12000, row="gradeA", star=False),
]


def t35_rollover_html(players=None, season: int = SEASON, generated: str = GEN_ROLLOVER) -> str:
    players = players or ROLLOVER_PLAYERS
    head = (
        '<th title="Provisional rankings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th title="Current ranking">C</th>'
        '<th class="javascript_on">S-Sort</th><th title="Current seeding">S</th>'
        '<th class="javascript_on">O-Sort</th><th title="Order of Merit">O</th>'
        '<th>Name</th><th>Nationality</th>'
        f'<th class="event unfinished" title="German Masters (25&#8209;31&nbsp;Jan&nbsp;{season + 1})">GM</th>'
        '<th class="javascript_on">Points-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        gm_raw, gm_unf = p["gm27"]
        gm_cls = "event id%d%s " % (EV_GM, " unfinished" if gm_unf else "")
        rank_chg = p["official_rank"] - pos
        star = (' <span title="Potential new highest career ranking.">'
                '<img src="/res/scorekeeper/gfx/star.png" alt="star" /></span>') if p.get("star") else ""
        rows.append(f"""<tr class="{p['row']}" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">{rank_chg}</td><td class="change">{_signed(rank_chg)}</td>
  <td class="currentranking javascript_on">{p['official_rank']}</td><td class="currentranking">{p['official_rank']}</td>
  <td class="seeding javascript_on">{p['official_rank']}</td><td class="seeding">{p['official_rank']}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}">{p['name']}</a>{star}</td>
  <td class="nationality">{p['country']}</td>
  <td class="{gm_cls}">{gm_raw}</td>
  <td class="sum javascript_on">{p['live']}</td><td class="sum{' unfinished' if gm_unf else ''}">{_fmt(p['live'])}</td>
  <td class="change javascript_on">{p['chg']}</td><td class="change">{_signed(p['chg'])}</td>
</tr>""")
    return table_shell(f"Provisional Rankings {season}/{season + 1} - snooker.org", "provisionalmoneyrankings", head, "\n".join(rows), generated)


def t42_rollover_html(players=None, season: int = SEASON, generated: str = GEN_ROLLOVER, tamper=None) -> str:
    players = players or sorted(ROLLOVER_PLAYERS, key=lambda p: -p["floor"])
    head = (
        '<th title="Provisional seedings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th title="Current seeding">C</th>'
        '<th class="javascript_on">R-Sort</th><th title="World ranking">R</th>'
        '<th class="javascript_on">O-Sort</th><th title="Order of Merit">O</th>'
        '<th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Sum-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from current list">&plusmn;</th>'
        '<th class="event" title="Earlier events not displayed">...</th>'
        f'<th class="event" title="Scottish Open (14&#8209;20&nbsp;Dec&nbsp;{season})">SO</th>'
        f'<th class="event unfinished" title="German Masters (25&#8209;31&nbsp;Jan&nbsp;{season + 1})">GM</th>'
        f'<th class="event" title="Welsh Open (8&#8209;14&nbsp;Feb&nbsp;{season + 1})">WO</th>'
        f'<th class="event" title="World Championship (17&nbsp;Apr&nbsp;-&nbsp;3&nbsp;May&nbsp;{season + 1})">WC</th>'
        '<th class="event" title="Upcoming events not displayed">...</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        gm_raw, gm_unf = p["gm27"]
        floor = p["floor"] + (tamper[1] if tamper and tamper[0] == p["pid"] else 0)
        gm_cls = "event id%d%s " % (EV_GM, " unfinished" if gm_unf else "")
        unf = " unfinished" if gm_unf else ""
        rows.append(f"""<tr class="{p['row']}" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentseeding javascript_on">{p['official_rank']}</td><td class="currentseeding">{p['official_rank']}</td>
  <td class="ranking javascript_on">{p['official_rank']}</td><td class="ranking">{p['official_rank']}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}">{p['name']}</a></td>
  <td class="nationality">{p['country']}</td>
  <td class="sum javascript_on">{floor}</td><td class="sum{unf}">{_fmt(floor)}</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="event id-147 ">...</td>
  <td class="event id{EV_SO} ">{p['so_final']}</td>
  <td class="{gm_cls}">{gm_raw}</td>
  <td class="event id{EV_WO} ">{p['wo27']}</td>
  <td class="event id{EV_WC} ">{p['wc27']}</td>
  <td class="event id-155 ">...</td>
</tr>""")
    return table_shell(f"Provisional End-of-Season Rankings {season}/{season + 1} - snooker.org", "provisionalmoneyseedings", head, "\n".join(rows), generated)


def t42_prev_rollover_html(generated: str = "2025-05-14 16:49:00Z") -> str:
    rows_data = [
        # pid, name, cls, country, {s slug: raw}, total
        (101, "Alpha One", "eng", "England", {"scottish-open": "5000", "german-masters": "15000", "welsh-open": "2000", "saudi-arabia-masters": "100000", "world-championship": "1000"}, 30000),
        (102, "Beta Two", "cn", "China", {"scottish-open": "5000", "german-masters": "2500", "welsh-open": "1000", "saudi-arabia-masters": "", "world-championship": "0"}, 20000),
        (103, "Gamma Three", "sco", "Scotland", {"scottish-open": "", "german-masters": "4000", "welsh-open": "2000", "saudi-arabia-masters": "", "world-championship": "0"}, 9000),
        (106, "Zeta Six", "au", "Australia", {"scottish-open": "", "german-masters": "3000", "welsh-open": "3000", "saudi-arabia-masters": "10000", "world-championship": "0*"}, 8000),
        (105, "Epsilon Five", "ie", "Ireland", {"scottish-open": "", "german-masters": "0*", "welsh-open": "", "saudi-arabia-masters": "", "world-championship": ""}, 5000),
    ]
    head = (
        '<th>#</th><th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="javascript_on">C-Sort</th><th>Current seeding</th>'
        '<th class="javascript_on">R-Sort</th><th>World ranking</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Sum-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th>&plusmn;</th>'
        '<th class="event" title="Earlier events not displayed">...</th>'
        '<th class="event" title="Scottish Open (9&#8209;15&nbsp;Dec&nbsp;2024)">SO</th>'
        '<th class="event" title="German Masters (27&nbsp;Jan&nbsp;-&nbsp;2&nbsp;Feb&nbsp;2025)">GM</th>'
        '<th class="event" title="Welsh Open (10&#8209;16&nbsp;Feb&nbsp;2025)">WO</th>'
        '<th class="event" title="Saudi Arabia Masters (10&#8209;16&nbsp;Mar&nbsp;2025)">SAM</th>'
        '<th class="event" title="World Championship (19&nbsp;Apr&nbsp;-&nbsp;5&nbsp;May&nbsp;2025)">WC</th>'
    )
    rows = []
    for pos, (pid, name, cls, country, cells, total) in enumerate(rows_data, 1):
        rows.append(f"""<tr class="gradeA" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentseeding javascript_on">{pos}</td><td class="currentseeding">{pos}</td>
  <td class="ranking javascript_on">{pos}</td><td class="ranking">{pos}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={pid}" class="{cls}" title="{name}">{name}</a></td>
  <td class="nationality">{country}</td>
  <td class="sum javascript_on">{total}</td><td class="sum">{_fmt(total)}</td>
  <td class="change javascript_on">{total}</td><td class="change">+{_fmt(total)}</td>
  <td class="event id-147 ">...</td>
  <td class="event id{EV_SO_PREV} ">{cells['scottish-open']}</td>
  <td class="event id{EV_GM_PREV} ">{cells['german-masters']}</td>
  <td class="event id{EV_WO_PREV} ">{cells['welsh-open']}</td>
  <td class="event id{EV_SAM_PREV} ">{cells['saudi-arabia-masters']}</td>
  <td class="event id{EV_WC_PREV} ">{cells['world-championship']}</td>
</tr>""")
    return table_shell("Provisional End-of-Season Rankings 2024/2025 - snooker.org", "provisionalmoneyseedings", head, "\n".join(rows), generated)


def t31_rollover_html(season: int = SEASON, generated: str = "2026-12-21 01:10:00Z") -> str:
    players = sorted(ROLLOVER_PLAYERS, key=lambda p: -p["official"])
    head = (
        '<th title="Provisional rankings">#</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from previous ranking">&plusmn;</th>'
        '<th class="javascript_on">R-Sort</th><th title="Current ranking">R</th>'
        '<th class="javascript_on">S-Sort</th><th title="Current seeding">S</th>'
        '<th class="javascript_on">O-Sort</th><th>O</th><th>Name</th><th>Nationality</th>'
        '<th class="javascript_on">Points-Sort</th><th>Total</th>'
        '<th class="javascript_on">Chng-Sort</th><th title="Change from previous ranking">&plusmn;</th>'
    )
    rows = []
    for pos, p in enumerate(players, 1):
        rows.append(f"""<tr class="gradeA" valign="top">
  <td class="position">{pos}.</td>
  <td class="change javascript_on">0</td><td class="change"></td>
  <td class="currentranking javascript_on">{pos}</td><td class="currentranking">{pos}</td>
  <td class="seeding javascript_on">{pos}</td><td class="seeding">{pos}</td>
  <td class="orderofmerit javascript_on">999</td><td class="orderofmerit">n/a</td>
  <td class="player"><a href="/res/index.asp?player={p['pid']}" class="{p['cls']}" title="{p['name']}">{p['name']}</a></td>
  <td class="nationality">{p['country']}</td>
  <td class="sum javascript_on">{p['official']}</td><td class="sum">{_fmt(p['official'])}</td>
  <td class="change javascript_on">0</td><td class="change"></td>
</tr>""")
    info = f'<p class="info">Updated after <a href="/res/index.asp?event={EV_SO}">the Scottish Open</a>. Top 64 keep their tour card.</p>'
    html_doc = table_shell(f"Rankings {season}/{season + 1} - snooker.org", "currentmoneyrankings", head, "\n".join(rows), generated)
    return html_doc.replace('<table cellpadding', info + '\n<table cellpadding', 1)


def calendar_rollover_s2026_html(generated: str = "2026-12-21 01:05:00Z") -> str:
    rows = [
        _cal_row(1, "2026.09.28", "2026.10.04", "28 Sep - 4 Oct 2026", EV_SZO, "Shenzhen Open", "Ranking", "Shenzhen Bay Sports Center", "Shenzhen", "China", 177000, "gradeA former"),
        _cal_row(2, "2026.11.01", "2026.11.07", "1-7 Nov 2026", 8901, "Autumn Championship", "Ranking", "Hall", "Leeds", "England", 100000, "gradeA former"),
        _cal_row(3, "2026.12.14", "2026.12.20", "14-20 Dec 2026", EV_SO, "Scottish Open", "Ranking", "Meadowbank", "Edinburgh", "Scotland", 100000, "gradeA former"),
        _cal_row(4, "2026.12.20", "2026.12.21", "20-21 Dec 2026", 9010, "Masters", "Invitational", "Alexandra Palace", "London", "England", 0, "gradeA former"),
        _cal_row(5, "2027.01.25", "2027.01.31", "25-31 Jan 2027", EV_GM, "German Masters", "Ranking", "Tempodrom", "Berlin", "Germany", 100000, "gradeA upcoming"),
        _cal_row(6, "2027.02.08", "2027.02.14", "8-14 Feb 2027", EV_WO, "Welsh Open", "Ranking", "Venue Cymru", "Llandudno", "Wales", 100000, "gradeA upcoming"),
        _cal_row(7, "2027.04.05", "2027.04.14", "5-14 Apr 2027", 9011, "World Championship Qualifiers", "Qualifying", "EIS", "Sheffield", "England", 0, "gradeA upcoming"),
        _cal_row(8, "2027.04.17", "2027.05.03", "17 Apr - 3 May 2027", EV_WC, "World Championship", "Ranking", "Crucible Theatre", "Sheffield", "England", 500000, "gradeA upcoming"),
    ]
    return table_shell("Calendar 2026/2027 - snooker.org", "diary", CAL_HEAD, "\n".join(rows), generated)


def calendar_rollover_s2027_html(include_shenzhen: bool = False, generated: str = "2026-12-13 20:29:00Z") -> str:
    """2027/28 calendar: British Open only by default; optionally includes the Shenzhen Open
    successor (used to test folding a renamed historical column into a matched event)."""
    rows = [
        _cal_row(1, "2027.08.30", "2027.09.05", "30 Aug - 5 Sep 2027", EV_BO_NEXT, "British Open", "Ranking", "The Centaur", "Cheltenham", "England", 100000, "gradeA upcoming"),
    ]
    if include_shenzhen:
        rows.append(_cal_row(2, "2027.09.27", "2027.10.03", "27 Sep - 3 Oct 2027", EV_SZO_NEXT, "Shenzhen Open", "Ranking", "Shenzhen Bay Sports Center", "Shenzhen", "China", 177000, "gradeA upcoming"))
    return table_shell("Calendar 2027/2028 - snooker.org", "diary", CAL_HEAD, "\n".join(rows), generated)


def t43_prev1_rollover_html(generated: str = "2025-12-21 21:17:00Z") -> str:
    """Season 2025/26 one-year snapshot: SAM (discontinued), XGP (renamed to Shenzhen Open),
    BO (matched to the 2027/28 calendar) and an unregistered 'Malta Open' (tentative only)."""
    events = [
        ("SAM", "Saudi Arabia Masters (8-16 Aug 2025)", EV_SAM_NEXT),
        ("BO", "British Open (22-28 Sep 2025)", EV_BO_PREV1),
        ("XGP", "Xi'an Grand Prix (7-13 Oct 2025)", EV_XGP_NEXT),
        ("MO", "Malta Open (1-5 Nov 2025)", EV_MO_NEXT),
    ]
    rows = [
        (101, "Alpha One", "eng", "England", {"SAM": "100000", "BO": "0", "XGP": "0", "MO": ""}, 100000),
        (102, "Beta Two", "cn", "China", {"SAM": "50000", "BO": "3000", "XGP": "0", "MO": ""}, 53000),
        (106, "Zeta Six", "au", "Australia", {"SAM": "", "BO": "", "XGP": "20000", "MO": "1500"}, 21500),
        (103, "Gamma Three", "sco", "Scotland", {"SAM": "0", "BO": "0", "XGP": "0", "MO": ""}, 0),
        (104, "Delta Four", "wal", "Wales", {"SAM": "", "BO": "", "XGP": "", "MO": ""}, 0),
        (105, "Epsilon Five", "ie", "Ireland", {"SAM": "", "BO": "0", "XGP": "", "MO": ""}, 0),
    ]
    return _simple_rank_html("World Grand Prix Rankings 2025/2026 - snooker.org", "provisionalmoneyrankings", events, rows, generated)


def t42_prev1_rollover_html(generated: str = "2026-05-12 11:18:00Z") -> str:
    """Season 2025/26 end-of-season list: late-season columns (GM / WC)."""
    events = [
        ("GM", "German Masters (26 Jan - 1 Feb 2026)", EV_GM_PREV1),
        ("WC", "World Championship (18 Apr - 4 May 2026)", EV_WC_PREV1),
    ]
    rows = [
        (101, "Alpha One", "eng", "England", {"GM": "30000", "WC": "20000"}, 50000),
        (102, "Beta Two", "cn", "China", {"GM": "5400", "WC": "8000"}, 13400),
        (106, "Zeta Six", "au", "Australia", {"GM": "", "WC": "10000"}, 10000),
        (103, "Gamma Three", "sco", "Scotland", {"GM": "0", "WC": ""}, 0),
        (104, "Delta Four", "wal", "Wales", {"GM": "0", "WC": "0"}, 0),
        (105, "Epsilon Five", "ie", "Ireland", {"GM": "", "WC": ""}, 0),
    ]
    return _simple_rank_html("Provisional End-of-Season Rankings 2025/2026 - snooker.org", "provisionalmoneyseedings", events, rows, generated)


def write_rollover_fixture_set(dest: Path) -> None:
    """Write the synthetic 'Scottish Open finished -> German Masters active' fixture set."""
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "template35.html").write_text(t35_rollover_html(), encoding="utf-8")
    (dest / "template42.html").write_text(t42_rollover_html(), encoding="utf-8")
    (dest / "template43.html").write_text(t43_html(), encoding="utf-8")
    (dest / f"t42_s{SEASON - 2}.html").write_text(t42_prev_rollover_html(), encoding="utf-8")
    (dest / f"t43_s{SEASON - 1}.html").write_text(t43_prev1_rollover_html(), encoding="utf-8")
    (dest / f"t42_s{SEASON - 1}.html").write_text(t42_prev1_rollover_html(), encoding="utf-8")
    (dest / f"t31_s{SEASON}.html").write_text(t31_rollover_html(), encoding="utf-8")
    (dest / f"calendar_s{SEASON}.html").write_text(calendar_rollover_s2026_html(), encoding="utf-8")
    (dest / f"calendar_s{SEASON + 1}.html").write_text(calendar_s2027_html(), encoding="utf-8")
    (dest / "players_zh.json").write_text(
        '{"players": {"101": {"zh": "阿尔法", "en": "Alpha One"}, "102": {"zh": "贝塔", "en": "Beta Two"}}}',
        encoding="utf-8",
    )
    (dest / "overrides.json").write_text(json.dumps(ROLL_OVERRIDES, ensure_ascii=False), encoding="utf-8")


def event_html(event_id: int = EV_SO, generated: str = GEN, live_scores: tuple[int, int] | None = None) -> str:
    def row(p1, p2, s1="", s2="", sched=None, live=False):
        if sched:
            score = '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            right = f'<td class="scheduled" rowspan="2"><span class="scheduled" data-localtime-format="ddd dd MMM HH:mm">{sched}</span></td>'
        else:
            score = f'<td class="score first-score" colspan="1">{s1}</td><td class="score-delim">-</td><td class="last-score">{s2}</td>'
            right = '<td class="scheduled" rowspan="2"></td>'
        tr_cls = "gradeA even oneonone" + (" unfinished" if live else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number"></td>
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player"><a href="/res/index.asp?player={p1[0]}" class="{p1[1]}" title="{p1[2]}">{p1[2]}</a> <span class="seeding">[{p1[3]}]</span></td>
{score}
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player"><a href="/res/index.asp?player={p2[0]}" class="{p2[1]}" title="{p2[2]}">{p2[2]}</a> <span class="seeding">[{p2[3]}]</span></td>
<td class="player h2h" rowspan="2"></td>
{right}</tr>'''

    P = {
        101: (101, "eng", "Alpha One", 1),
        102: (102, "cn", "Beta Two", 2),
        104: (104, "wal", "Delta Four", 3),
        106: (106, "au", "Zeta Six", 4),
    }
    final = f'''<thead><tr><th colspan="11"><a name="r15"></a>
<span class="round">Final</span><div class="roundinfo">(<span title="Best of  frames">Best of 17</span>; Winner: <span title="Winner receives &pound;100,000">&pound;100,000</span>; Runner-up:  <span title="Runner-up receives &pound;45,000">&pound;45,000</span>)</div></th></tr></thead>
{row(P[101], P[102], str(live_scores[0]), str(live_scores[1]), live=True) if live_scores else row(P[101], P[102], sched="2026-12-16 13:00:00Z")}'''
    semis = f'''<thead><tr><th colspan="11"><a name="r14"></a>
<span class="round">Semifinals</span><div class="roundinfo">(Losers receive <span title="Losers receive &pound;21,000">&pound;21,000</span>)</div></th></tr></thead>
{row(P[101], P[104], "6", "4")}
{row(P[102], P[106], "6", "5")}'''
    body = f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Synthetic Open 2026 - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain"><span class="name">Synthetic Open</span> [ - ] [ + ]</h1>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="event">
{final}
{semis}
</table></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''
    return body


def masters_bracket_html(r1_finished: int = 0, generated: str = GEN) -> str:
    """Synthetic Masters-style 16-player draw with snooker.org's placeholder HTML.

    - Round 1 lists 16 real seeds (pending unless ``r1_finished`` marks the first N as
      completed 6-3, winner = player1).
    - Quarterfinals are prefilled by the source as ``A / B`` placeholder pairs (the two
      potential Round 1 opponents); Semifinals/Final are ``To be decided``.
    Used to prove the parser/resolver never advances an undecided seed into a later round.
    """
    names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
             "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen"]
    players = [(201 + i, f"Seed {names[i]}") for i in range(16)]

    def a(pid: int, name: str) -> str:
        return f'<a href="/res/index.asp?player={pid}" class="eng" title="{name}">{name}</a>'

    def sched(ts: str) -> str:
        return f'<td class="scheduled editcell" rowspan="1" title=""><span class="scheduled" data-localtime-format="ddd dd MMM HH:mm">{ts}</span></td>'

    def row_round1(i: int) -> str:
        p1, p2 = players[2 * i], players[2 * i + 1]
        done = i < r1_finished
        if done:
            score = '<td class="score first-score" colspan="1">6</td><td class="score-delim">-</td><td class="last-score">3</td>'
            tr_cls = "gradeA even oneonone round7"
        else:
            score = '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            tr_cls = "gradeA even oneonone round7" + (" firstinround" if i == 0 else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number" title="Match No. {i + 1} in this round">{i + 1}</td>
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player">{a(*p1)} <span class="seeding" title="Event seeding: {2 * i + 1}">[{2 * i + 1}]</span></td>
{score}
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player">{a(*p2)} <span class="seeding" title="Event seeding: {2 * i + 2}">[{2 * i + 2}]</span></td>
<td class="player h2h" rowspan="1">&nbsp;</td>
{sched(f"2027-01-1{0 + i % 4} 13:00:00Z")}</tr>'''

    def row_placeholder(rcode: str, left: tuple[tuple[int, str], tuple[int, str]], right: tuple[tuple[int, str], tuple[int, str]],
                        ts: str, first: bool) -> str:
        tr_cls = f'gradeA even oneonone {rcode}' + (" firstinround" if first else "")
        p1a, p1b = left
        p2a, p2b = right
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number" title="Match No. in this round"></td>
<td class="nationality"></td>
<td class="player ">{a(*p1a)} / {a(*p1b)}</td>
<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>
<td class="nationality"></td>
<td class="player ">{a(*p2a)} / {a(*p2b)}</td>
<td class="player h2h" rowspan="1">&nbsp;</td>
{sched(ts)}</tr>'''

    def row_tbd(rcode: str, ts: str, first: bool) -> str:
        tr_cls = f'gradeA even oneonone {rcode}' + (" firstinround" if first else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number" title="Match No. in this round"></td>
<td class="nationality"></td>
<td class="player "><em>To be decided</em></td>
<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>
<td class="nationality"></td>
<td class="player "><em>To be decided</em></td>
<td class="player h2h" rowspan="1">&nbsp;</td>
{sched(ts)}</tr>'''

    qf_times = ["2027-01-15 19:00:00Z", "2027-01-15 13:00:00Z", "2027-01-14 13:00:00Z", "2027-01-14 19:00:00Z"]
    qf_rows = []
    for i in range(4):
        r1a, r1b = 2 * i, 2 * i + 1
        qf_rows.append(row_placeholder("round13", (players[2 * r1a], players[2 * r1a + 1]),
                                       (players[2 * r1b], players[2 * r1b + 1]), qf_times[i], first=(i == 0)))
    sf_rows = [row_tbd("round14", "2027-01-16 19:00:00Z", first=True), row_tbd("round14", "2027-01-16 13:00:00Z", first=False)]
    final_row = row_tbd("round15", "2027-01-17 13:00:00Z", first=True)
    r1_rows = "\n".join(row_round1(i) for i in range(8))
    body = f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Masters 2027 - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain"><span class="name">Masters</span> [ - ] [ + ]</h1>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="event">
<thead><tr><th colspan="11"><a name="r15"></a><span class="round">Final</span><div class="roundinfo">(<span title="Best of  frames">Best of 19</span>)</div></th></tr></thead>
{final_row}
<thead><tr><th colspan="11"><a name="r14"></a><span class="round">Semifinals</span><div class="roundinfo">(<span title="Best of  frames">Best of 11</span>)</div></th></tr></thead>
{sf_rows[0]}
{sf_rows[1]}
<thead><tr><th colspan="11"><a name="r13"></a><span class="round">Quarterfinals</span><div class="roundinfo">(<span title="Best of  frames">Best of 11</span>)</div></th></tr></thead>
{qf_rows[0]}
{qf_rows[1]}
{qf_rows[2]}
{qf_rows[3]}
<thead><tr><th colspan="11"><a name="r7"></a><span class="round">Round 1</span><div class="roundinfo">(Last 16; <span title="Best of  frames">Best of 11</span>)</div></th></tr></thead>
{r1_rows}
</table></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''
    return body


def draw_event_html(r1_finished: int = 0, walkover: bool = False, generated: str = GEN) -> str:
    """Synthetic 16-player knockout draw mirroring snooker.org's placeholder DOM.

    - Round 1: 8 real pairs (pending, or completed 6-3 / w/o for the first matches);
    - Quarterfinals: prefilled real winner when the feeder is completed, otherwise an
      ``A / B`` placeholder pair (must stay TBD in the resolved tree);
    - Semifinals / Final: ``To be decided`` placeholders (TBD slots).
    """
    labels = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
              "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen"]
    players = [(301 + i, f"Draw {labels[i]}") for i in range(16)]

    def a(pid: int, name: str) -> str:
        return f'<a href="/res/index.asp?player={pid}" class="eng" title="{name}">{name}</a>'

    def sched(ts: str) -> str:
        return f'<td class="scheduled editcell" rowspan="2" title=""><span class="scheduled" data-localtime-format="ddd dd MMM HH:mm">{ts}</span></td>'

    def r1_done(i: int) -> bool:
        if walkover and i == 0:
            return True
        return i < r1_finished

    def r1_row(i: int) -> str:
        p1, p2 = players[2 * i], players[2 * i + 1]
        if walkover and i == 0:
            score = '<td class="score " colspan="3" title="Last modified: Wed 18&nbsp;Nov&nbsp;11:56">w/o</td>'
            tr_cls = "gradeA even oneonone round7"
        elif i < r1_finished:
            score = '<td class="score first-score" colspan="1">6</td><td class="score-delim">-</td><td class="last-score">3</td>'
            tr_cls = "gradeA even oneonone round7"
        else:
            score = '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            tr_cls = "gradeA even oneonone round7" + (" firstinround" if i == 0 else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number" title="Match No. {i + 1} in this round">{i + 1}</td>
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player">{a(*p1)} <span class="seeding">[{2 * i + 1}]</span></td>
{score}
<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>
<td class="player">{a(*p2)} <span class="seeding">[{2 * i + 2}]</span></td>
<td class="player h2h" rowspan="2">&nbsp;</td>
{sched(f"2027-01-2{5 + i % 2} 13:00:00Z")}</tr>'''

    def placeholder_side(i: int) -> str:
        p1, p2 = players[2 * i], players[2 * i + 1]
        return f'<td class="player ">{a(*p1)} / {a(*p2)}</td>'

    def real_side(i: int) -> str:
        # first player of the pair advanced (6-3 or walkover in the synthetic tree)
        return f'<td class="player ">{a(*players[2 * i])}</td>'

    def qf_row(i: int) -> str:
        left = real_side(2 * i) if r1_done(2 * i) else placeholder_side(2 * i)
        right = real_side(2 * i + 1) if r1_done(2 * i + 1) else placeholder_side(2 * i + 1)
        tr_cls = "gradeA even oneonone round13" + (" firstinround" if i == 0 else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number" title="Match No. {i + 1} in this round"></td>
<td class="nationality"></td>
{left}
<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>
<td class="nationality"></td>
{right}
<td class="player h2h" rowspan="2">&nbsp;</td>
{sched(f"2027-01-2{7 + i % 2} 13:00:00Z")}</tr>'''

    def tbd_row(rcode: str, ts: str, first: bool) -> str:
        tr_cls = f"gradeA even oneonone {rcode}" + (" firstinround" if first else "")
        return f'''<tr class="{tr_cls}" valign="top">
<td class="number"></td>
<td class="nationality"></td>
<td class="player "><em>To be decided</em></td>
<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>
<td class="nationality"></td>
<td class="player "><em>To be decided</em></td>
<td class="player h2h" rowspan="2">&nbsp;</td>
{sched(ts)}</tr>'''

    r1_rows = "\n".join(r1_row(i) for i in range(8))
    qf_rows = "\n".join(qf_row(i) for i in range(4))
    sf_rows = "\n".join([tbd_row("round14", "2027-01-28 19:00:00Z", True), tbd_row("round14", "2027-01-28 13:00:00Z", False)])
    final_row = tbd_row("round15", "2027-01-29 13:00:00Z", True)
    return f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>German Masters 2027 - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain"><span class="name">German Masters</span> [ - ] [ + ]</h1>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="event">
<thead><tr><th colspan="11"><a name="r15"></a><span class="round">Final</span><div class="roundinfo">(<span title="Best of  frames">Best of 17</span>; Winner: <span title="Winner receives &pound;100,000">&pound;100,000</span>; Runner-up: <span title="Runner-up receives &pound;45,000">&pound;45,000</span>)</div></th></tr></thead>
{final_row}
<thead><tr><th colspan="11"><a name="r14"></a><span class="round">Semifinals</span><div class="roundinfo">(<span title="Best of  frames">Best of 11</span>; Losers receive <span title="Losers receive &pound;21,000">&pound;21,000</span>)</div></th></tr></thead>
{sf_rows}
<thead><tr><th colspan="11"><a name="r13"></a><span class="round">Quarterfinals</span><div class="roundinfo">(<span title="Best of  frames">Best of 9</span>; Losers receive <span title="Losers receive &pound;13,200">&pound;13,200</span>)</div></th></tr></thead>
{qf_rows}
<thead><tr><th colspan="11"><a name="r7"></a><span class="round">Round 1</span><div class="roundinfo">(Last 16; <span title="Best of  frames">Best of 9</span>; Losers receive <span title="Losers receive &pound;8,000">&pound;8,000</span>)</div></th></tr></thead>
{r1_rows}
</table></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''


def schedule_matches_html(generated: str = "2026-12-21 08:19:00Z") -> str:
    """Synthetic snooker.org template=24 upcoming-matches page (Championship League style)."""

    def row(p1, p2, sched, *, s1="", s2="", delim="v", live=False, done=False):
        if done:
            score = f'<td class="score first-score" colspan="1">{s1}</td><td class="score-delim">-</td><td class="last-score">{s2}</td>'
            tr_cls = "gradeA even oneonone round19"
        elif live:
            score = f'<td class="score first-score" colspan="1">{s1}</td><td class="score-delim">-</td><td class="last-score">{s2}</td>'
            tr_cls = "gradeA even oneonone round19 unfinished"
        else:
            score = '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            tr_cls = "gradeA even oneonone round19"

        def pcell(p):
            return (
                f'<td class="nationality"><img src="/res/scorekeeper/gfx/flags/16/England.png" alt="England" /></td>'
                f'<td class="player"><a class="eng" href="/res/index.asp?player={p[0]}" title="{p[2]}">{p[2]}</a>'
                f' <span class="seeding">[{p[3]}]</span></td>'
            )

        return f'''<tr class="{tr_cls}" valign="top">
<td class="round" rowspan="1"><a href="/res/index.asp?event=2794#r19" title="Group A">Grp A</a> <span class="roundinfo">(<span title="Best of 5 frames">5</span>)</span></td>
{pcell(p1)}
{score}
{pcell(p2)}
<td class="player h2h" rowspan="1">&nbsp;</td>
<td class="scheduled editcell" rowspan="1" title=""><span class="scheduled" data-localtime-format="ddd dd MMM HH:mm">{sched}</span></td></tr>'''

    P = {
        101: (101, "eng", "Alpha One", 1),
        102: (102, "cn", "Beta Two", 2),
        103: (103, "sco", "Gamma Three", 3),
        104: (104, "wal", "Delta Four", 4),
    }
    rows = [
        '<tr class="eventinfo"><td colspan="10">All matches are streamed</td></tr>',
        row(P[101], P[102], "2026-12-21 11:00:00Z"),
        row(P[103], P[104], "2026-12-21 12:30:00Z", live=True, s1="2", s2="1", delim="-"),
        row(P[101], P[103], "2026-12-21 14:00:00Z", done=True, s1="3", s2="1", delim="-"),
        row(P[102], P[104], "2026-12-22 11:00:00Z"),
    ]
    return f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Upcoming Matches (Championship League - Group 1 2026)  - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain">Upcoming Matches [ - ] [ + ]</h1>
<p class="info">Upcoming matches (4) in Championship League - Group 1 ordered by scheduled time.</p>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="latest">
<thead><tr><th>Championship League - Group 1 (21&#8209;22&nbsp;Dec&nbsp;2026)</th></tr></thead>
<tbody>
{chr(10).join(rows)}
</tbody>
</table></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''


def cl_event_page_html(generated: str = "2026-12-22 05:19:00Z") -> str:
    """Synthetic Championship League event page with Results + Upcoming.

    Mirrors snooker.org's post-start layout: TBD Final/Semifinals rows, a
    ``tbody.leaguetable`` standings block (must be ignored), then a plain ``tbody`` with
    group fixtures — completed rows carry scores but no kickoff time span, upcoming rows
    carry ``data-localtime-format`` kickoff times.
    """
    players = {
        101: ("eng", "Alpha One", 1),
        102: ("cn", "Beta Two", 2),
        103: ("sco", "Gamma Three", 3),
        104: ("wal", "Delta Four", 4),
    }

    def pcell(pid: int) -> str:
        cls, name, seed = players[pid]
        return (
            '<td class="nationality"><img src="/res/scorekeeper/gfx/flags/icondrawer/16/England.png" alt="England" /></td>'
            f'<td class="player"><a class="{cls}" href="/res/index.asp?player={pid}" title="{name}">{name}</a>'
            f' <span class="seeding">[{seed}]</span></td>'
        )

    def tbd_row() -> str:
        return (
            '<tr class="gradeA even oneonone round15 firstinround" valign="top">'
            '<td class="number" title="Match No.  in this round"></td><td class="nationality"></td>'
            '<td class="player"><em>To be decided</em></td>'
            '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            '<td class="nationality"></td><td class="player"><em>To be decided</em></td>'
            '<td class="player h2h" rowspan="1">&nbsp;</td><td class="void" rowspan="1"> </td></tr>'
        )

    def done_row(no: int, p1: int, s1: int, s2: int, p2: int) -> str:
        return (
            '<tr class="gradeA even oneonone round19" valign="top">'
            f'<td class="number" title="Match No. {no} in this round">{no}</td>'
            f'{pcell(p1)}'
            f'<td class="score first-score" colspan="1" title="Last modified: Mon 21 Dec 17:18">{s1}</td>'
            '<td class="score-delim" title="Last modified: Mon 21 Dec 17:18">-</td>'
            f'<td class="last-score" title="Last modified: Mon 21 Dec 17:18">{s2}</td>'
            f'{pcell(p2)}'
            '<td class="player h2h" rowspan="1">&nbsp;</td>'
            '<td class="scheduled" rowspan="1"><a class="scores" href="https://www.wst.tv/match-centre/synthetic" '
            'target="_blank" title="Frame details">Details</a></td></tr>'
        )

    def pending_row(no: int, p1: int, p2: int, sched: str) -> str:
        return (
            '<tr class="gradeA even oneonone round19" valign="top">'
            f'<td class="number" title="Match No. {no} in this round">{no}</td>'
            f'{pcell(p1)}'
            '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            f'{pcell(p2)}'
            '<td class="player h2h" rowspan="1">&nbsp;</td>'
            '<td class="scheduled editcell" rowspan="1" title=""><span class="scheduled" '
            f'data-localtime-format="ddd dd MMM HH:mm">{sched}</span> </td></tr>'
        )

    rows = "\n".join([
        done_row(1, 102, 3, 2, 101),      # Beta Two 3-2 Alpha One (reversed vs template=24)
        done_row(2, 103, 3, 1, 104),      # Gamma Three 3-1 Delta Four
        pending_row(3, 101, 103, "2026-12-22 11:00:00Z"),
        pending_row(4, 102, 104, "2026-12-22 12:30:00Z"),
        done_row(5, 102, 3, 0, 103),      # page-only completed row without kickoff time
    ])
    return f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Championship League - Group 1 2026 - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain"><span class="name">Championship League - Group 1</span> [ - ] [ + ]</h1>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="event">
<thead><tr><th colspan="11"><a name="r15"></a><span class="round">Final</span><div class="roundinfo">( <span title="Best of 5 frames">Best of 5</span> )</div></th></tr></thead>
{tbd_row()}
<thead><tr><th colspan="11"><a name="r14"></a><span class="round">Semifinals</span><div class="roundinfo">( <span title="Best of 5 frames">Best of 5</span> )</div></th></tr></thead>
{tbd_row()}
{tbd_row()}
<thead><tr><th colspan="11"><a name="r19"></a><span class="round">Group</span></th></tr></thead>
<tbody class="leaguetable"><tr><td colspan="11">
<table class="league">
<thead><tr><th class="pos">#</th><th class="lplayer">Player</th><th class="matches">Matches</th></tr></thead>
<tbody>
<tr class="advancing"><td class="pos">1</td><td class="lplayer"><a href="/res/index.asp?player=102" class="cn">Beta Two</a></td><td class="mwon">2</td></tr>
<tr><td class="pos">2</td><td class="lplayer"><a href="/res/index.asp?player=103" class="sco">Gamma Three</a></td><td class="mwon">1</td></tr>
</tbody></table>
</td></tr></tbody>
<tbody>
{rows}
</tbody>
</table></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''


def live_scores_html(generated: str = "2026-12-22 12:30:00Z") -> str:
    """Synthetic snooker.org ``template=21`` Live Scores page (recent + ongoing + imminent).

    Rows mirror the real table: imminent rows carry an ``Est.`` UTC span, live rows use the
    ``unfinished`` class with partial scores (no kickoff span), completed rows mark the
    winner via ``td.player.winner`` (no kickoff span).  A bare server-local stamp
    (``span.this-moddate`` "22.12.2026 13:12:26") and score titles ("Last modified: ...")
    are present to prove they are never parsed as kickoff times.
    """
    players = {
        101: ("eng", "Alpha One"),
        102: ("cn", "Beta Two"),
        103: ("sco", "Gamma Three"),
        104: ("wal", "Delta Four"),
    }

    def pcell(pid: int, is_winner: bool = False) -> str:
        cls, name = players[pid]
        return (
            '<td class="nationality"><img src="/res/scorekeeper/gfx/flags/icondrawer/16/England.png" alt="England" /></td>'
            f'<td class="player{" winner" if is_winner else ""}"><a class="{cls}" href="/res/index.asp?player={pid}" title="{name}">{name}</a></td>'
        )

    def row(p1: int, p2: int, *, s1: str = "", s2: str = "", live: bool = False, winner: int | None = None,
            sched: str | None = None) -> str:
        if live:
            tr_cls = "gradeA even unfinished oneonone round19 latestmod"
            score = (f'<td class="score first-score" colspan="1" title="Last modified: Today 13:12">{s1}</td>'
                     '<td class="score-delim" title="Last modified: Today 13:12">-</td>'
                     f'<td class="last-score" title="Last modified: Today 13:12">{s2}</td>')
            right = ('<td class="scheduled" rowspan="1"><a class="scores" href="https://www.wst.tv/match-centre/synthetic" '
                     'target="_blank" title="Live scores">Live</a></td>')
            info = '<span class="roundinfo">(<span title="Best of 5 frames">5</span>)</span>'
        elif sched:
            tr_cls = "gradeA even oneonone round19"
            score = '<td class="score first-score" colspan="1"></td><td class="score-delim">v</td><td class="last-score"></td>'
            right = ('<td class="scheduled editcell" rowspan="1" title="Estimated time">Est. <span class="scheduled" '
                     f'data-localtime-format="ddd dd MMM HH:mm">{sched}</span> </td>')
            info = '<span class="roundinfo">(<span title="Best of 5 frames">5</span>)</span>'
        else:
            tr_cls = "gradeA even oneonone round19"
            score = (f'<td class="score first-score" colspan="1" title="Last modified: Today 12:08">{s1}</td>'
                     '<td class="score-delim" title="Last modified: Today 12:08">-</td>'
                     f'<td class="last-score" title="Last modified: Today 12:08">{s2}</td>')
            right = ('<td class="scheduled" rowspan="1"><a class="scores" href="https://www.wst.tv/match-centre/synthetic" '
                     'target="_blank" title="Frame details">Details</a></td>')
            info = ""
        return f'''<tr class="{tr_cls}" valign="top">
<td class="round" rowspan="1"><a href="/res/index.asp?event=2794#r19" title="Group A">Grp A</a> {info}</td>
{pcell(p1, winner == p1)}
{score}
{pcell(p2, winner == p2)}
<td class="player h2h" rowspan="1">&nbsp;</td>
{right}</tr>'''

    rows = "\n".join([
        '<tr class="event"><td colspan="10">Championship League - Group 1 (21&#8209;22 Dec 2026)</td></tr>',
        '<tr class="eventinfo"><td colspan="10">All matches are streamed</td></tr>',
        row(101, 104, sched="2026-12-22 14:00:00Z"),        # imminent (Est., explicit UTC span)
        row(101, 103, s1="2", s2="1", live=True),           # live: A vs C
        row(104, 102, s1="1", s2="2", live=True),           # live reversed: D vs B -> B 2-1 D
        row(102, 101, s1="3", s2="2", winner=102),          # completed: B 3-2 A (reversed vs event page)
        row(103, 104, s1="3", s2="1", winner=103),          # completed: C 3-1 D
    ])
    return f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Live Scores (Championship League - Group 1 2026)  - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain">Live Scores [ - ] [ + ]</h1>
<p class="info">Recent, ongoing and imminent matches (5) in <a href="/res/index.asp?event=2794">Championship League - Group 1</a>. Last updated scores in bold. All times in timezone <strong>UTC</strong>.</p>
<table cellpadding="0" cellspacing="0" border="0" class="display matches" id="ongoing">
<thead><tr><th>Championship League - Group 1 (21&#8209;22&nbsp;Dec&nbsp;2026)</th></tr></thead>
<tbody>
{rows}
</tbody>
</table>
<span class="this-moddate">22.12.2026 13:12:26</span></div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''


def live_scores_empty_html(generated: str = "2026-12-22 12:30:00Z") -> str:
    """Synthetic template=21 page for an event with no ongoing/imminent matches (no #ongoing table)."""
    return f'''<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Live Scores (German Masters 2027)  - snooker.org</title></head><body>
<div id="content"><h1 class="tourMain">Live Scores [ - ] [ + ]</h1>
<p class="info">Recent, ongoing and imminent matches (0) in German Masters . Last updated scores in bold.</p>
</div>
<footer><p>Generated: <span data-localtime-format="ddd dd MMM yyyy HH:mm">{generated}</span></p></footer>
</body></html>'''


def write_fixture_set(dest: Path, *, tamper_floor=None) -> None:
    """Write the complete synthetic fixture set using the offline naming convention."""
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "template35.html").write_text(t35_html(), encoding="utf-8")
    (dest / "template42.html").write_text(t42_html(tamper=tamper_floor), encoding="utf-8")
    (dest / "template43.html").write_text(t43_html(), encoding="utf-8")
    (dest / f"t42_s{SEASON - 2}.html").write_text(t42_prev_html(), encoding="utf-8")
    (dest / f"t42_s{SEASON - 1}.html").write_text(t42_prev1_html(), encoding="utf-8")
    (dest / f"t43_s{SEASON - 1}.html").write_text(t43_html(n=12, season=2025, generated="2025-12-21 21:17:00Z", prev1=True), encoding="utf-8")
    (dest / f"t31_s{SEASON}.html").write_text(t31_html(), encoding="utf-8")
    (dest / f"calendar_s{SEASON}.html").write_text(calendar_s2026_html(), encoding="utf-8")
    (dest / f"calendar_s{SEASON + 1}.html").write_text(calendar_s2027_html(), encoding="utf-8")
    (dest / f"event{EV_SO}.html").write_text(event_html(), encoding="utf-8")
    (dest / "players_zh.json").write_text(
        '{"players": {"101": {"zh": "阿尔法", "en": "Alpha One"}, "102": {"zh": "贝塔", "en": "Beta Two"}}}',
        encoding="utf-8",
    )
    (dest / "overrides.json").write_text(
        '{ "carryoverDeductions": { "104": { "world-championship": { "season": 2026, "points": 50000, "note": "synthetic carry-over" } } } }',
        encoding="utf-8",
    )


if __name__ == "__main__":
    out = Path(__file__).resolve().parent / "fixtures"
    write_fixture_set(out)
    print("wrote fixtures to", out)
