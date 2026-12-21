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

SNOOKER_RES_URL = "https://www.snooker.org/res/index.asp"
SNOOKER_API_URL = "https://api.snooker.org/"

# Identify the crawler politely; override via env if you deploy your own instance.
USER_AGENT = os.environ.get(
    "SNOOKER_TRACKER_UA",
    "SnookerRankingsTracker/1.0 (personal non-commercial; low-frequency; snooker.org data)",
)

# Minimum delay (seconds) between two live requests to snooker.org.
MIN_REQUEST_INTERVAL = float(os.environ.get("SNOOKER_REQUEST_INTERVAL", "2.0"))
REQUEST_TIMEOUT = float(os.environ.get("SNOOKER_REQUEST_TIMEOUT", "30"))

# Official API requires an approved X-Requested-By value (contact webmaster@snooker.org).
API_REQUESTED_BY_ENV = "SNOOKER_API_REQUESTED_BY"
API_REQUESTED_BY = os.environ.get(API_REQUESTED_BY_ENV, "").strip()

# Sanity thresholds: abort instead of overwriting good data with garbage.
MIN_PLAYERS = 64
MIN_ONE_YEAR_PLAYERS = 64

DATA_FILES = ("rankings.json", "schedule.json", "one_year.json", "meta.json", "invitationals.json", "draws.json", "matches.json", "odds.json")
