"""Primary data source: public snooker.org HTML pages (low-frequency, cached)."""

from __future__ import annotations

from datetime import datetime, timezone

from .. import parse
from ..config import SNOOKER_RES_URL
from ..fetch import Fetcher, FetchError
from .base import DataSource, SourceBundle, pick_draw_event, pick_in_progress_event


def res_url(**params) -> str:
    query = "&".join(f"{k}={v}" for k, v in params.items())
    return f"{SNOOKER_RES_URL}?{query}"


class HtmlSource(DataSource):
    """Fetches template=35/42/43/31/2 pages plus the in-progress event page."""

    name = "html"

    def __init__(self, today: str | None = None, notes: list[str] | None = None):
        self.today = today or datetime.now(timezone.utc).strftime("%Y-%m-%d")
        self.notes = notes or []

    def collect(self, fetcher: Fetcher) -> SourceBundle:
        docs: list[dict] = []
        offline = fetcher.offline_dir is not None

        def get(key: str, url: str, offline_name: str | None = None, allow_cache_fallback: bool = False):
            if offline and offline_name:
                fetcher.offline_names[key] = offline_name
            doc = fetcher.get(key, url, allow_cache_fallback=allow_cache_fallback)
            docs.append(doc.meta())
            if doc.from_cache:
                self.notes.append(f"{key}: live fetch failed, served from last successful cache (last fetched {doc.fetched_at_utc})")
            return doc.read_html()

        # 1) current season is discovered from the provisional page itself
        html = get("provisional", res_url(template=35), "template35.html")
        provisional = parse.parse_provisional(html)
        season = provisional.get("season")
        if not season:
            raise FetchError("Could not determine current season from template=35 page")

        official = parse.parse_official(get("official", res_url(template=31, season=season), f"t31_s{season}.html"))
        end_of_season = parse.parse_rank_list(
            get("end_of_season", res_url(template=42, season=season), "template42.html"),
            "provisionalmoneyseedings",
        )
        one_year = parse.parse_rank_list(
            get("one_year", res_url(template=43, season=season), "template43.html"),
            "provisionalmoneyrankings",
        )
        prev2 = parse.parse_rank_list(
            get("prev2_end_of_season", res_url(template=42, season=season - 2), f"t42_s{season - 2}.html"),
            "provisionalmoneyseedings",
        )
        prev1 = parse.parse_rank_list(
            get("prev1_one_year", res_url(template=43, season=season - 1), f"t43_s{season - 1}.html"),
            "provisionalmoneyrankings",
        )
        # previous-season end-of-season list: late-season historical columns (the one-year
        # snapshot above may be frozen early, so both are combined for the next-season preview)
        prev1_eos = None
        try:
            prev1_eos = parse.parse_rank_list(
                get(
                    "prev1_end_of_season", res_url(template=42, season=season - 1), f"t42_s{season - 1}.html",
                    allow_cache_fallback=True,
                ),
                "provisionalmoneyseedings",
            )
        except FetchError as exc:
            self.notes.append(f"prev1 end-of-season list (season {season - 1}) unavailable: {exc}")
        cal_cur = parse.parse_calendar(
            get("calendar_current", res_url(template=2, season=season), f"calendar_s{season}.html")
        )
        cal_next = parse.parse_calendar(
            get("calendar_next", res_url(template=2, season=season + 1), f"calendar_s{season + 1}.html")
        )

        # 2) in-progress ranking event (for the What-If view)
        current_event = None
        current_event_id = None
        cur = pick_in_progress_event(cal_cur, self.today)
        if cur and cur.get("id"):
            current_event_id = int(cur["id"])
            try:
                current_event = parse.parse_event(
                    get(f"event_{current_event_id}", res_url(event=current_event_id), f"event{current_event_id}.html",
                        allow_cache_fallback=True)
                )
            except FetchError as exc:  # the event page is nice-to-have; ranking data must not fail because of it
                self.notes.append(f"event page {current_event_id} unavailable: {exc}")

        # 2b) next/active ranking event page for optional data/draws.json (What-If constraints).
        #     Best-effort with cache fallback; failures only degrade to quota-only validation.
        draw_event = None
        draw_event_id = None
        draw_error = None
        draw_cal = pick_draw_event(cal_cur, provisional, self.today)
        if draw_cal and draw_cal.get("id"):
            draw_event_id = int(draw_cal["id"])
            from ..catalog import event_slug
            from ..draws import RANDOM_DRAW_SLUGS
            draw_slug = event_slug(draw_cal.get("name", ""))
            if draw_slug in RANDOM_DRAW_SLUGS:
                draw_event_id = None  # quota-only by format; no page fetch needed
            elif draw_event_id == current_event_id and current_event is not None:
                draw_event = current_event
            else:
                try:
                    draw_event = parse.parse_event(
                        get(f"event_{draw_event_id}", res_url(event=draw_event_id), f"event{draw_event_id}.html",
                            allow_cache_fallback=True)
                    )
                except FetchError as exc:
                    draw_error = f"签表页面暂不可用（仅按名额上限校验）：{exc}"
                    draw_event_id = int(draw_cal["id"])
                    self.notes.append(f"draw event page {draw_cal['id']} ({draw_cal.get('name')}) unavailable: {exc}")

        # 3) invitational event pages (Masters bracket, Championship League groups, completed
        #    invitational honours) — best-effort, cache-fallback, never fatal
        invitational_events = {}
        for ev in cal_cur.get("events", []):
            if ev.get("type") != "Invitational" or not ev.get("id"):
                continue
            eid = int(ev["id"])
            try:
                invitational_events[str(eid)] = parse.parse_event(
                    get(f"inv_event_{eid}", res_url(event=eid), f"event{eid}.html", allow_cache_fallback=True)
                )
            except FetchError as exc:
                self.notes.append(f"invitational event page {eid} ({ev.get('name')}) unavailable: {exc}")

        # 4) concrete fixtures (template=24 upcoming) + results/upcoming from the main event
        #    page (completed scores survive after matches drop off the upcoming list) +
        #    template=21 Live Scores for events active today (in_progress / today_start),
        #    one fetch per source per event, cache-fallback; the provider abstraction keeps
        #    api.snooker.org t=6/7/14/15 pluggable later. Failures never block the refresh.
        match_events: dict[str, dict] = {}
        match_event_pages: dict[str, dict] = {}
        match_live_events: dict[str, dict] = {}
        from ..matches import (HTML_EVENT_PAGE_PROVIDER, HTML_LIVE_PROVIDER, HTML_MATCH_PROVIDER,
                               event_active_today, merge_event_matches, pick_match_events)
        for ev in pick_match_events(cal_cur, self.today):
            eid = int(ev["id"])
            try:
                provider = HTML_MATCH_PROVIDER
                html_m = get(provider.cache_key(eid), provider.url(eid), provider.offline_name(eid), allow_cache_fallback=True)
                match_events[str(eid)] = provider.parse(html_m, eid)
            except FetchError as exc:
                self.notes.append(f"match schedule page {eid} ({ev.get('name')}) unavailable: {exc}")
            except Exception as exc:  # malformed optional page must never abort the main fetch
                self.notes.append(f"match schedule page {eid} ({ev.get('name')}) unparseable: {exc}")
            page_doc = None
            if str(eid) in invitational_events:
                page_doc = invitational_events[str(eid)]
            elif eid == current_event_id and current_event is not None:
                page_doc = current_event
            elif eid == draw_event_id and draw_event is not None:
                page_doc = draw_event
            else:
                try:
                    page_provider = HTML_EVENT_PAGE_PROVIDER
                    html_p = get(page_provider.cache_key(eid), page_provider.url(eid), page_provider.offline_name(eid),
                                 allow_cache_fallback=True)
                    page_doc = page_provider.parse(html_p, eid)
                except FetchError as exc:
                    self.notes.append(f"match event page {eid} ({ev.get('name')}) unavailable: {exc}")
                except Exception as exc:
                    self.notes.append(f"match event page {eid} ({ev.get('name')}) unparseable: {exc}")
            if page_doc:
                match_event_pages[str(eid)] = page_doc
            # template=21 live scores: only request for events active today (in_progress/today_start)
            if event_active_today(ev, merge_event_matches(match_events.get(str(eid)), page_doc), self.today):
                try:
                    live_provider = HTML_LIVE_PROVIDER
                    html_l = get(live_provider.cache_key(eid), live_provider.url(eid), live_provider.offline_name(eid),
                                 allow_cache_fallback=True)
                    match_live_events[str(eid)] = live_provider.parse(html_l, eid)
                except FetchError as exc:
                    self.notes.append(f"live scores page {eid} ({ev.get('name')}) unavailable: {exc}")
                except Exception as exc:
                    self.notes.append(f"live scores page {eid} ({ev.get('name')}) unparseable: {exc}")

        return SourceBundle(
            mode="html",
            season=int(season),
            provisional=provisional,
            end_of_season=end_of_season,
            one_year=one_year,
            prev2_end_of_season=prev2,
            prev1_one_year=prev1,
            official=official,
            calendar_current=cal_cur,
            calendar_next=cal_next,
            current_event=current_event,
            current_event_id=current_event_id,
            docs=docs,
            notes=list(self.notes),
            prev1_end_of_season=prev1_eos,
            invitational_events=invitational_events,
            draw_event=draw_event,
            draw_event_id=draw_event_id,
            draw_error=draw_error,
            match_events=match_events,
            match_event_pages=match_event_pages,
            match_live_events=match_live_events,
        )
