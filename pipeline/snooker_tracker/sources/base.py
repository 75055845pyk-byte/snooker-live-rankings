"""Pluggable data-source adapter interfaces."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

from ..api_client import (
    ApiAuthError,
    ApiError,
    ApiNotConfigured,
    ApiResponseError,
    ApiUnavailable,
)


class SourceError(RuntimeError):
    pass


class ApiAdapterIncomplete(SourceError):
    """Legacy marker kept for backwards-compatible imports."""


@dataclass
class SourceBundle:
    """Everything the builder needs, already normalised by the adapter."""

    mode: str                                   # "html" | "api"
    season: int
    provisional: dict[str, Any]                 # template 35 / rt=ProjectedMoneyRankings
    end_of_season: dict[str, Any]               # template 42 / rt=ProjectedEndOfSeasonMoneySeedings
    one_year: dict[str, Any]                    # template 43 / rt=OneYearMoneyRankings
    prev2_end_of_season: dict[str, Any]         # template 42 for season-2
    prev1_one_year: dict[str, Any]              # template 43 for season-1
    official: dict[str, Any]                    # template 31 / rt=MoneyRankings
    calendar_current: dict[str, Any]
    calendar_next: dict[str, Any]
    current_event: dict[str, Any] | None
    current_event_id: int | None
    docs: list[dict[str, Any]] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    api_adapter: dict[str, Any] = field(default_factory=dict)
    # template 42 for season-1 (previous season end-of-season list) — late-season historical
    # columns for the next-season preview; optional (older callers / offline fixtures may omit it)
    prev1_end_of_season: dict[str, Any] | None = None
    # parsed event pages of the season's invitational events (key = str(event id)); best-effort,
    # missing pages simply degrade the invitational cards and never block the ranking refresh
    invitational_events: dict[str, dict[str, Any]] = field(default_factory=dict)
    # parsed page of the next/active ranking event (for the optional data/draws.json tree);
    # best-effort: missing / unparseable pages degrade to quota-only constraints
    draw_event: dict[str, Any] | None = None
    draw_event_id: int | None = None
    draw_error: str | None = None
    # parsed template=24 upcoming-matches pages for active/near-term events (data/matches.json)
    match_events: dict[str, dict[str, Any]] = field(default_factory=dict)
    # parsed main event pages (completed results + upcoming) for the same events, merged
    # with template=24 by player pair + round so finished scores survive the next refresh
    match_event_pages: dict[str, dict[str, Any]] = field(default_factory=dict)
    # parsed template=21 live-scores pages (recent + ongoing + imminent) for events active
    # today; overlaid on the base rows with completed > live > pending priority
    match_live_events: dict[str, dict[str, Any]] = field(default_factory=dict)


class DataSource(ABC):
    name: str = "base"

    @abstractmethod
    def collect(self, fetcher) -> SourceBundle:
        raise NotImplementedError


def pick_in_progress_event(calendar: dict[str, Any], today_iso: str) -> dict[str, Any] | None:
    """Return the in-progress Main Tour ranking event, if any."""
    ranking = [e for e in calendar.get("events", []) if e.get("type") == "Ranking"]
    current = [
        e for e in ranking
        if e.get("status") == "current" or (e["start"] <= today_iso <= e["end"])
    ]
    if not current:
        return None
    current.sort(key=lambda e: (e["start"], e.get("seq", 0)))
    return current[0]


def pick_draw_event(calendar: dict[str, Any], provisional: dict[str, Any], today_iso: str) -> dict[str, Any] | None:
    """Return the ranking event whose draw feeds What-If constraints.

    Priority: the template=35 active column event (in progress or next stop already
    settled in T35) -> the in-progress ranking event -> the earliest upcoming ranking event.
    """
    ranking = [e for e in calendar.get("events", []) if e.get("type") == "Ranking" and e.get("id")]
    header = (provisional.get("events") or [None])[0]
    active_slug = None
    if header and header.get("nameEn"):
        from ..catalog import event_slug
        active_slug = event_slug(header["nameEn"])
    if active_slug:
        hit = next((e for e in ranking if event_slug(e.get("name", "")) == active_slug), None)
        if hit is not None:
            return hit
    cur = pick_in_progress_event(calendar, today_iso)
    if cur is not None and cur.get("id"):
        return cur
    upcoming = sorted(
        [e for e in ranking if e.get("start", "") >= today_iso],
        key=lambda e: (e.get("start", ""), e.get("seq", 0)),
    )
    return upcoming[0] if upcoming else None
