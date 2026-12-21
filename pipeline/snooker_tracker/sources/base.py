"""Pluggable data-source adapter interfaces."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any


class SourceError(RuntimeError):
    pass


class ApiNotConfigured(SourceError):
    pass


class ApiUnavailable(SourceError):
    pass


class ApiAdapterIncomplete(SourceError):
    """API responded, but the JSON shape has not been mapped to our normalised docs yet."""


@dataclass
class SourceBundle:
    """Everything the builder needs, already normalised by the adapter."""

    mode: str                                   # "html" | "api"
    season: int
    provisional: dict[str, Any]                 # template 35 / rt=MoneyRankings
    end_of_season: dict[str, Any]               # template 42
    one_year: dict[str, Any]                    # template 43
    prev2_end_of_season: dict[str, Any]         # template 42 for season-2
    prev1_one_year: dict[str, Any]              # template 43 for season-1
    official: dict[str, Any]                    # template 31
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
