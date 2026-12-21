import json
import sys
from pathlib import Path

import pytest

TESTS_DIR = Path(__file__).resolve().parent
PIPELINE_DIR = TESTS_DIR.parent
FIXTURES = TESTS_DIR / "fixtures"

if str(TESTS_DIR) not in sys.path:
    sys.path.insert(0, str(TESTS_DIR))

import fixture_factory  # noqa: E402
from snooker_tracker import build  # noqa: E402

PROJECT_ROOT = PIPELINE_DIR.parent
DATA_DIR = PROJECT_ROOT / "data"
SCHEMAS_DIR = PROJECT_ROOT / "schemas"


@pytest.fixture(scope="session")
def fixtures_dir() -> Path:
    return FIXTURES


@pytest.fixture(scope="session")
def built(tmp_path_factory) -> Path:
    """Run the offline build on the synthetic fixture set once per test session."""
    base = tmp_path_factory.mktemp("built")
    out = base / "data"
    rc = build.main([
        "--offline", "--fixtures", str(FIXTURES), "--out", str(out),
        "--failed-dir", str(base / "failed"), "--today", "2026-12-14", "--min-players", "6", "--min-one-year", "6",
        "--overrides", str(FIXTURES / "overrides.json"), "--players-zh", str(FIXTURES / "players_zh.json"),
    ])
    assert rc == 0
    return out


@pytest.fixture(scope="session")
def built_docs(built):
    docs = {}
    for name in ("rankings", "one_year", "schedule", "meta", "history", "invitationals", "draws", "matches", "odds"):
        docs[name] = json.loads((built / f"{name}.json").read_text(encoding="utf-8"))
    return docs


@pytest.fixture(scope="session")
def real_data():
    return {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in DATA_DIR.glob("*.json")}


@pytest.fixture(scope="session")
def schema():
    import json as _json
    return lambda n: _json.loads((SCHEMAS_DIR / n).read_text(encoding="utf-8"))


@pytest.fixture()
def synthetic_fixture_dir(tmp_path) -> Path:
    d = tmp_path / "fx"
    fixture_factory.write_fixture_set(d)
    return d
