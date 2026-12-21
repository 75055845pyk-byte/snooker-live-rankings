"""Small text / date helpers shared by the builder."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone


def parse_iso(d: str) -> date:
    return date.fromisoformat(d[:10])


def format_date_range_zh(start_iso: str, end_iso: str) -> str:
    s, e = parse_iso(start_iso), parse_iso(end_iso)
    if s == e:
        return f"{s.year}年{s.month}月{s.day}日"
    if s.year == e.year and s.month == e.month:
        return f"{s.year}年{s.month}月{s.day}日–{e.day}日"
    if s.year == e.year:
        return f"{s.year}年{s.month}月{s.day}日–{e.month}月{e.day}日"
    return f"{s.year}年{s.month}月{s.day}日–{e.year}年{e.month}月{e.day}日"


def format_date_zh(iso: str) -> str:
    d = parse_iso(iso)
    return f"{d.year}年{d.month}月{d.day}日"


def beijing_from_utc(iso_z: str) -> str:
    """'2026-12-20T09:18:00Z' -> '2026-12-20T17:18:00+08:00'."""
    dt = datetime.strptime(iso_z, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    bj = dt + timedelta(hours=8)
    return bj.strftime("%Y-%m-%dT%H:%M:%S+08:00")


def beijing_hm(iso_z: str) -> str:
    """'2026-12-20T13:00:00Z' -> '2026-12-20 21:00'."""
    if not iso_z:
        return ""
    dt = datetime.strptime(iso_z, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    bj = dt + timedelta(hours=8)
    return bj.strftime("%Y-%m-%d %H:%M")


def strip_title_suffix(title: str) -> str:
    return re.sub(r"\s*\[\s*-\s*\]\s*\[\s*\+\s*\]\s*$", "", (title or "").strip())


def season_label(code: int) -> str:
    return f"{code}/{str(code + 1)[-2:]}"


def norm_name(name: str) -> str:
    return re.sub(r"\s+", " ", (name or "").strip()).lower()


_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def add_years_iso(iso: str, years: int) -> str:
    d = date.fromisoformat(iso[:10])
    try:
        out = d.replace(year=d.year + years)
    except ValueError:  # Feb 29 -> Feb 28
        out = d.replace(year=d.year + years, day=28)
    return out.isoformat()


def parse_date_label_range(date_label: str) -> tuple[str, str] | None:
    """Parse snooker.org column date labels like '8-16 Aug 2025' / '30 Jun - 23 Jul 2025'.

    Returns ISO (start, end) or None when the label cannot be understood.
    """
    s = (date_label or "").replace("\u2011", " ").replace("\u2010", " ").replace("\xa0", " ")
    s = re.sub(r"\s+", " ", s).strip()
    if not s:
        return None
    if " - " in s:
        left, right = s.split(" - ", 1)
    elif "-" in s:
        left, right = s.split("-", 1)
    else:
        return None
    mr = re.search(r"(\d{1,2})\s+([A-Za-z]{3})[A-Za-z]*\s+(\d{4})", right)
    if not mr:
        return None
    end_day, end_mon, end_year = int(mr.group(1)), _MONTHS.get(mr.group(2).lower()[:3]), int(mr.group(3))
    ml = re.match(r"\s*(\d{1,2})(?:\s+([A-Za-z]{3})[A-Za-z]*)?(?:\s+(\d{4}))?", left)
    if not ml:
        return None
    start_day = int(ml.group(1))
    start_mon = _MONTHS.get(ml.group(2).lower()[:3]) if ml.group(2) else end_mon
    start_year = int(ml.group(3)) if ml.group(3) else end_year
    if not ml.group(2) and not ml.group(3) and start_day > end_day:
        start_mon = end_mon
    if not ml.group(3) and ml.group(2) and start_mon is not None and end_mon is not None and start_mon > end_mon:
        start_year = end_year - 1
    if not (start_mon and end_mon):
        return None
    try:
        start = date(start_year, start_mon, start_day)
        end = date(end_year, end_mon, end_day)
    except ValueError:
        return None
    return start.isoformat(), end.isoformat()


def estimated_expiry(date_label: str, years: int = 2) -> dict[str, str] | None:
    """Original date label -> estimated two-year cut-off window (start + years, end + years)."""
    rng = parse_date_label_range(date_label)
    if not rng:
        return None
    start_iso, end_iso = rng
    return {
        "origStart": start_iso,
        "origEnd": end_iso,
        "estStart": add_years_iso(start_iso, years),
        "expiry": add_years_iso(end_iso, years),
    }
