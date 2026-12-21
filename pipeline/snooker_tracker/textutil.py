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
