"""Configuration and paths for the data pipeline."""

from __future__ import annotations

import os
from pathlib import Path

PIPELINE_DIR = Path(__file__).resolve().parent.parent
PROJECT_ROOT = PIPELINE_DIR.parent
DATA_DIR = PROJECT_ROOT / "data"
SCHEMAS_DIR = PROJECT_ROOT / "schemas"
DEFAULT_FIXTURES_DIR = PROJECT_ROOT / "tmp" / "fixtures"
DEFAULT_CACHE_DIR = PROJECT_ROOT / "tmp" / "cache"
# Raw official-API responses + throttle state: intermediate cache only (gitignored, actions/cache).
API_CACHE_DIR = PROJECT_ROOT / "tmp" / "api-cache"

SNOOKER_RES_URL = "https://www.snooker.org/res/index.asp"
SNOOKER_API_URL = "https://api.snooker.org/"

# Identify the crawler politely; override via env if you deploy your own instance.
USER_AGENT = os.environ.get(
    "SNOOKER_TRACKER_UA",
    "SnookerRankingsTracker/1.0 (personal non-commercial; low-frequency; snooker.org data)",
)

# Legacy HTML fetcher interval (kept for offline/legacy helpers; the API client enforces 32 s).
MIN_REQUEST_INTERVAL = float(os.environ.get("SNOOKER_REQUEST_INTERVAL", "2.0"))
REQUEST_TIMEOUT = float(os.environ.get("SNOOKER_REQUEST_TIMEOUT", "30"))

# Official API requires an approved X-Requested-By value (contact webmaster@snooker.org).
API_REQUESTED_BY_ENV = "SNOOKER_ORG_X_REQUESTED_BY"
# Minimum seconds between two real api.snooker.org requests (2 req/min limit -> >= 32 s).
API_MIN_INTERVAL = max(32.0, float(os.environ.get("SNOOKER_API_MIN_INTERVAL", "32")))


def requested_by_from_env() -> str:
    """Read the approved X-Requested-By value from the environment (never logged)."""
    return os.environ.get(API_REQUESTED_BY_ENV, "").strip()


# Sanity thresholds: abort instead of overwriting good data with garbage.
MIN_PLAYERS = 64
MIN_ONE_YEAR_PLAYERS = 64

DATA_FILES = ("rankings.json", "schedule.json", "one_year.json", "meta.json", "invitationals.json", "draws.json", "matches.json", "odds.json")
