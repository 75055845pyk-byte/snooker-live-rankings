"""Tests for the CI helper scripts (scripts/ci/diff_data.py, scripts/ci/notify.py)
and the GitHub Actions workflow files."""

from __future__ import annotations

import importlib.util
import json
import re
from pathlib import Path

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
CI_DIR = REPO_ROOT / "scripts" / "ci"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


diff_data = _load_module("diff_data", CI_DIR / "diff_data.py")
notify = _load_module("notify", CI_DIR / "notify.py")


# ---------------------------------------------------------------------------
# diff_data.py — substantive-change detection
# ---------------------------------------------------------------------------

def _write(path: Path, doc):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")


def _sample_docs():
    return {
        "rankings.json": {
            "schemaVersion": 1,
            "season": {"code": 2026, "label": "2026/27"},
            "snapshot": {"generatedAtUtc": "2026-12-20T09:18:00Z", "generatedAtBeijing": "2026-12-20T17:18:00+08:00", "prevSnapshot": None},
            "currentEvent": {"slug": "scottish-open", "nameZh": "苏格兰公开赛", "pendingMatches": []},
            "events": [],
            "players": [
                {"id": 2469, "nameEn": "Wu Yize", "nameZh": "吴宜泽", "provisionalRank": 1, "liveTotal": 1340900},
                {"id": 12, "nameEn": "Judd Trump", "nameZh": "贾德·特鲁姆普", "provisionalRank": 3, "liveTotal": 1122550},
            ],
        },
        "one_year.json": {"generatedAtUtc": "2026-12-20T09:18:00Z",
                          "players": [{"id": 12, "rank": 1, "total": 407200}]},
        "schedule.json": {"today": "2026-12-20", "remaining": [{"id": 2763, "nameEn": "German Masters"}]},
        "history.json": {"snapshots": [{"generatedAtUtc": "2026-12-20T09:18:00Z", "season": 2026, "players": [[2469, 1, 1340900]]}]},
        "meta.json": {"updatedAtUtc": "2026-12-20T10:00:00Z", "snapshot": {"generatedAtUtc": "2026-12-20T09:18:00Z"}},
    }


def test_diff_ignores_timestamps_and_meta(tmp_path):
    old = {k: json.loads(json.dumps(v)) for k, v in _sample_docs().items()}
    new = {k: json.loads(json.dumps(v)) for k, v in _sample_docs().items()}
    # only timestamp-ish fields move
    new["rankings.json"]["snapshot"]["generatedAtUtc"] = "2026-12-20T15:17:00Z"
    new["rankings.json"]["snapshot"]["generatedAtBeijing"] = "2026-12-20T23:17:00+08:00"
    new["rankings.json"]["snapshot"]["prevSnapshot"] = {"generatedAtUtc": "2026-12-20T09:18:00Z"}
    new["one_year.json"]["generatedAtUtc"] = "2026-12-20T15:17:00Z"
    new["schedule.json"]["today"] = "2026-12-21"
    new["history.json"]["snapshots"][0]["generatedAtUtc"] = "2026-12-20T15:17:00Z"
    new["meta.json"] = {"updatedAtUtc": "2026-12-20T16:00:00Z", "anything": "changed"}
    for name, doc in old.items():
        _write(tmp_path / "old" / name, doc)
    for name, doc in new.items():
        _write(tmp_path / "new" / name, doc)

    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and summary == "" and files == []


def test_diff_detects_real_change_and_summarizes(tmp_path):
    old = _sample_docs()
    new = _sample_docs()
    new["rankings.json"]["players"][0]["liveTotal"] = 1395900  # Wu wins the final (+55,000)
    new["history.json"]["snapshots"].append({"generatedAtUtc": "2026-12-20T15:17:00Z", "season": 2026, "players": [[2469, 1, 1395900]]})
    new["schedule.json"]["today"] = "2026-12-21"  # timestamp-only, must not be reported
    new["meta.json"]["updatedAtUtc"] = "2026-12-20T16:00:00Z"
    for name, doc in old.items():
        _write(tmp_path / "old" / name, doc)
    for name, doc in new.items():
        _write(tmp_path / "new" / name, doc)

    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True
    assert files == ["rankings.json", "history.json"]
    assert "吴宜泽" in summary and "£1,395,900" in summary and "1 人变动" in summary
    assert "\n" not in summary and "meta" not in summary


def test_diff_treats_missing_old_file_as_changed(tmp_path):
    (_sample_docs() and None)
    for name, doc in _sample_docs().items():
        _write(tmp_path / "new" / name, doc)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and "rankings.json" in summary or "rankings.json" in files
    assert files == ["rankings.json", "one_year.json", "schedule.json", "history.json"]


def test_diff_main_emits_github_output_lines(tmp_path, capsys):
    for name, doc in _sample_docs().items():
        _write(tmp_path / "old" / name, doc)
        _write(tmp_path / "new" / name, doc)
    rc = diff_data.main(["--old", str(tmp_path / "old"), "--new", str(tmp_path / "new")])
    out = capsys.readouterr().out
    assert rc == 0 and "changed=false" in out and "summary=" not in out
    # make a change and check both lines
    doc = _sample_docs()["rankings.json"]
    doc["players"][1]["liveTotal"] = 1160000
    _write(tmp_path / "new" / "rankings.json", doc)
    rc = diff_data.main(["--old", str(tmp_path / "old"), "--new", str(tmp_path / "new")])
    out = capsys.readouterr().out
    assert rc == 0 and "changed=true" in out and "summary=" in out and "1 人变动" in out


def test_diff_detects_invitationals_business_change(tmp_path):
    inv = {
        "schemaVersion": 1, "builtAtUtc": "2026-12-21T04:00:00Z",
        "tripleCrown": {"events": [{"key": "masters", "pageGeneratedAt": "2026-12-20T21:00:00Z", "status": "upcoming"}]},
        "invitationals": {"honours": [{"id": 2764, "pageGeneratedAt": "2026-08-15T20:12:00Z", "status": "completed"}]},
    }
    _write(tmp_path / "old" / "invitationals.json", inv)
    inv2 = json.loads(json.dumps(inv))
    inv2["builtAtUtc"] = "2026-12-21T05:00:00Z"
    inv2["tripleCrown"]["events"][0]["pageGeneratedAt"] = "2026-12-21T05:00:00Z"
    inv2["invitationals"]["honours"][0]["pageGeneratedAt"] = "2026-12-21T05:00:00Z"
    _write(tmp_path / "new" / "invitationals.json", inv2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and files == []
    inv2["tripleCrown"]["events"][0]["status"] = "in_progress"
    _write(tmp_path / "new" / "invitationals.json", inv2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["invitationals.json"] and "邀请赛" in summary


def test_diff_detects_draws_business_change(tmp_path):
    base = {
        "schemaVersion": 1, "builtAtUtc": "2026-12-21T08:00:00Z", "mode": "bracket", "parsed": True,
        "event": {"slug": "german-masters", "pageGeneratedAt": "2026-11-27T15:47:00Z"},
        "rounds": [{"name": "Final", "matches": [{"slot": "F1", "status": "pending"}]}],
    }
    _write(tmp_path / "old" / "draws.json", base)
    same = json.loads(json.dumps(base))
    same["builtAtUtc"] = "2026-12-21T09:00:00Z"
    same["event"]["pageGeneratedAt"] = "2026-12-21T09:00:00Z"
    _write(tmp_path / "new" / "draws.json", same)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and files == []
    same["rounds"][0]["matches"][0]["status"] = "completed"
    _write(tmp_path / "new" / "draws.json", same)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["draws.json"] and "签表" in summary


def test_diff_detects_matches_and_odds_business_change(tmp_path):
    m = {
        "schemaVersion": 1, "generatedAtUtc": "2026-12-21T08:55:00Z", "today": "2026-12-21",
        "events": [{"id": 2794, "pageGeneratedAt": "2026-12-21T08:19:00Z", "status": "today_start"}],
        "matches": [{"id": "2794:M1", "status": "pending", "score1": None}],
    }
    _write(tmp_path / "old" / "matches.json", m)
    m2 = json.loads(json.dumps(m))
    m2["generatedAtUtc"] = "2026-12-21T14:55:00Z"
    m2["events"][0]["pageGeneratedAt"] = "2026-12-21T14:00:00Z"
    _write(tmp_path / "new" / "matches.json", m2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and files == []
    m2["matches"][0]["status"] = "completed"
    m2["matches"][0]["score1"] = 3
    _write(tmp_path / "new" / "matches.json", m2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["matches.json"] and "对阵" in summary and "1 场" in summary
    # restore matches.json so the odds sub-check starts from an unchanged baseline
    _write(tmp_path / "new" / "matches.json", m)

    # live in-play score updates are substantive (trigger commit/deploy); timestamp-only moves are not
    m_live = {
        "schemaVersion": 1, "generatedAtUtc": "2026-12-22T12:30:00Z", "today": "2026-12-22",
        "events": [{"id": 2794, "pageGeneratedAt": "2026-12-22T12:18:00Z", "status": "in_progress"}],
        "matches": [{"id": "2794:15", "status": "live", "score1": 1, "score2": 1}],
    }
    _write(tmp_path / "old" / "matches.json", m_live)
    m_live2 = json.loads(json.dumps(m_live))
    m_live2["generatedAtUtc"] = "2026-12-22T12:45:00Z"
    m_live2["events"][0]["pageGeneratedAt"] = "2026-12-22T12:45:00Z"
    _write(tmp_path / "new" / "matches.json", m_live2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and files == []
    m_live2["matches"][0]["score1"] = 2
    _write(tmp_path / "new" / "matches.json", m_live2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["matches.json"] and "对阵" in summary
    # live -> completed transition with 3-x final also triggers
    m_live3 = json.loads(json.dumps(m_live2))
    m_live3["matches"][0].update({"status": "completed", "score1": 3, "score2": 0})
    _write(tmp_path / "new" / "matches.json", m_live3)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["matches.json"]
    # restore both sides so the odds sub-check starts from an unchanged matches baseline
    _write(tmp_path / "old" / "matches.json", m)
    _write(tmp_path / "new" / "matches.json", m)

    o = {
        "schemaVersion": 1, "generatedAtUtc": "2026-12-21T08:55:00Z", "updatedAtUtc": "2026-12-21T08:55:00Z",
        "enabled": True, "requestsUsedToday": 2, "matches": [{"matchKey": "k1", "player1Odds": 1.65, "player2Odds": 2.2, "fetchedAtUtc": "2026-12-21T08:55:00Z"}],
        "outrights": [{"eventSlug": "masters", "odds": 5.5, "fetchedAtUtc": "2026-12-21T08:55:00Z"}],
    }
    _write(tmp_path / "old" / "odds.json", o)
    o2 = json.loads(json.dumps(o))
    o2["generatedAtUtc"] = o2["updatedAtUtc"] = o2["matches"][0]["fetchedAtUtc"] = o2["outrights"][0]["fetchedAtUtc"] = "2026-12-21T14:55:00Z"
    o2["requestsUsedToday"] = 4
    _write(tmp_path / "new" / "odds.json", o2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is False and files == []
    o2["matches"][0]["player1Odds"] = 1.72
    _write(tmp_path / "new" / "odds.json", o2)
    changed, summary, files = diff_data.diff_and_summarize(tmp_path / "old", tmp_path / "new")
    assert changed is True and files == ["odds.json"] and "赔率" in summary


# ---------------------------------------------------------------------------
# notify.py — policy + payload adapters
# ---------------------------------------------------------------------------

def test_notify_policy_update_silent_failure():
    upd = notify.build_messages("success", True, "排名 吴宜泽 £1,395,900（1 人变动）", "2026-12-20T15:17:00Z", "https://example.invalid/run/1", "schedule")
    assert upd is not None and upd[0] == "update" and "已更新" in upd[1]
    assert "2026-12-20T15:17:00Z" in upd[2] and "1 人变动" in upd[2] and "https://example.invalid/run/1" in upd[2]
    # no substantive change -> silent (also when force_deploy redeployed without changes)
    assert notify.build_messages("success", False, "", "snap", "url", "workflow_dispatch") is None
    # any non-success refresh result -> failure alert
    for status in ("failure", "cancelled"):
        fail = notify.build_messages(status, False, "", "", "https://example.invalid/run/2", "repository_dispatch")
        assert fail is not None and fail[0] == "failure" and "已保留上一次成功快照" in fail[2]
    # data updated but Pages deploy failed -> alert instead of the happy message
    dep = notify.build_messages("success", True, "x", "snap", "url", "schedule", deploy_result="failure")
    assert dep is not None and dep[0] == "failure" and "部署失败" in dep[1]


@pytest.mark.parametrize("url,expected_keys", [
    ("https://api.day.app/KEY/title", {"title", "body", "group", "url"}),
    ("https://open.feishu.cn/open-apis/bot/v2/hook/abc", {"msg_type", "content"}),
    ("https://hooks.slack.com/services/T/B/X", {"text"}),
    ("https://oapi.dingtalk.com/robot/send?access_token=x", {"msgtype", "text"}),
    ("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=x", {"msgtype", "text"}),
    ("https://webhook.example.com/hook", {"source", "event", "title", "text", "url"}),
])
def test_notify_payload_matches_host(url, expected_keys):
    payload = notify.build_payload(url, "update", "标题", "正文", "https://example.invalid/run/1")
    assert set(payload.keys()) == expected_keys
    assert "标题" in json.dumps(payload, ensure_ascii=False)


def test_notify_main_skips_when_not_configured(monkeypatch, capsys):
    monkeypatch.delenv("NOTIFY_WEBHOOK_URL", raising=False)
    assert notify.main() == 0
    assert "skipping" in capsys.readouterr().out


def test_notify_main_dry_run_and_send(monkeypatch, capsys):
    monkeypatch.setenv("NOTIFY_WEBHOOK_URL", "https://webhook.example.com/hook")
    monkeypatch.setenv("NOTIFY_STATUS", "success")
    monkeypatch.setenv("NOTIFY_CHANGED", "true")
    monkeypatch.setenv("NOTIFY_SUMMARY", "排名 吴宜泽 £1,395,900（1 人变动）")
    monkeypatch.setenv("NOTIFY_SNAPSHOT", "2026-12-20T15:17:00Z")
    monkeypatch.setenv("NOTIFY_RUN_URL", "https://example.invalid/run/1")
    monkeypatch.setenv("NOTIFY_EVENT", "schedule")
    monkeypatch.setenv("NOTIFY_DRY_RUN", "1")
    assert notify.main() == 0
    out = capsys.readouterr().out
    assert '"event": "update"' in out and '"title"' in out and "吴宜泽" in out

    # no change -> nothing sent even on dry-run
    monkeypatch.setenv("NOTIFY_CHANGED", "false")
    assert notify.main() == 0
    assert "nothing to send" in capsys.readouterr().out

    # inject transport and verify a real send call
    sent = {}
    def fake_send(url, payload, timeout=12.0):
        sent["url"] = url
        sent["payload"] = payload
        return 200, "ok"
    monkeypatch.setenv("NOTIFY_CHANGED", "true")
    monkeypatch.delenv("NOTIFY_DRY_RUN", raising=False)
    monkeypatch.setattr(notify, "send", fake_send)
    assert notify.main() == 0
    assert sent["url"] == "https://webhook.example.com/hook" and sent["payload"]["event"] == "update"
    assert "sent update notification" in capsys.readouterr().out


# ---------------------------------------------------------------------------
# workflow files — structure & logic assertions
# ---------------------------------------------------------------------------

class _GhLoader(yaml.SafeLoader):
    """YAML 1.2-ish loader: keep `on` / `off` as strings instead of booleans (GitHub Actions uses `on:`)."""


_GhLoader.yaml_implicit_resolvers = {
    k: [(tag, regexp) for tag, regexp in v if tag != "tag:yaml.org,2002:bool"]
    for k, v in yaml.SafeLoader.yaml_implicit_resolvers.items()
}
_GhLoader.add_implicit_resolver("tag:yaml.org,2002:bool", re.compile(r"^(?:true|false)$"), list("tf"))


def _load_workflow(name: str) -> dict:
    return yaml.load((REPO_ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8"), Loader=_GhLoader)


def test_update_workflow_triggers_and_guards():
    wf = _load_workflow("update-data.yml")
    on = wf["on"]
    # schedule: single low-frequency cron every 6 hours (no high-frequency match-window cron;
    # snooker.org API is limited to 2 req/min with a global >=32 s client-side throttle)
    crons = [c["cron"] for c in on["schedule"]]
    assert crons == ["23 */6 * * *"]
    minute, hour, dom, month, dow = crons[0].split()
    assert minute.isdigit() and hour == "*/6" and dom == month == dow == "*"
    # workflow_dispatch: optional boolean inputs with required defaults
    inputs = on["workflow_dispatch"]["inputs"]
    assert inputs["force_deploy"]["type"] == "boolean" and inputs["force_deploy"]["default"] is False
    assert inputs["notify"]["type"] == "boolean" and inputs["notify"]["default"] is True
    assert inputs["force_deploy"].get("required", False) is False and inputs["notify"].get("required", False) is False
    # repository_dispatch hook
    assert on["repository_dispatch"]["types"] == ["refresh-rankings"]
    # minimal permissions & concurrency
    assert wf["permissions"] == {"contents": "write", "pages": "write", "id-token": "write"}
    assert wf["concurrency"]["cancel-in-progress"] is False and wf["concurrency"]["group"] == "pages"


def test_update_workflow_jobs_and_chaining():
    wf = _load_workflow("update-data.yml")
    jobs = wf["jobs"]
    assert set(jobs) == {"refresh", "deploy", "notify"}
    refresh = jobs["refresh"]
    steps = refresh["steps"]
    runs = "\n".join(str(s.get("run", "")) for s in steps)
    ids = {s.get("id") for s in steps if s.get("id")}
    assert {"flags", "diff", "commit", "ref"} <= ids
    # build runs before tests, diff after tests, commit guarded by changed == 'true'
    def step_pos(pred) -> int:
        for i, st in enumerate(steps):
            if pred(st):
                return i
        raise AssertionError("expected step not found")

    i_build = step_pos(lambda st: str(st.get("name", "")).startswith("Fetch api.snooker.org"))
    i_tests = step_pos(lambda st: str(st.get("name", "")).startswith("Run pipeline tests"))
    i_diff = step_pos(lambda st: st.get("id") == "diff")
    i_commit = step_pos(lambda st: st.get("id") == "commit")
    assert i_build < i_tests < i_diff < i_commit
    diff_step = next(s for s in steps if s.get("id") == "diff")
    assert "scripts/ci/diff_data.py" in diff_step["run"] and "should_deploy" in diff_step["run"]
    commit_step = next(s for s in steps if s.get("id") == "commit")
    assert commit_step["if"] == "success() && steps.diff.outputs.changed == 'true'"
    assert "git add data/rankings.json data/one_year.json data/schedule.json data/meta.json data/history.json data/invitationals.json data/draws.json data/matches.json data/odds.json" in commit_step["run"]
    # optional OddsPapi key is passed through from Secrets only (never hardcoded)
    build_step = next(s for s in steps if str(s.get("name", "")).startswith("Fetch api.snooker.org"))
    assert build_step["env"]["ODDSPAPI_API_KEY"] == "${{ secrets.ODDSPAPI_API_KEY }}"
    assert build_step["env"]["SNOOKER_ORG_X_REQUESTED_BY"] == "${{ secrets.SNOOKER_ORG_X_REQUESTED_BY }}"
    assert "--source api" in build_step["run"]
    # force_deploy=true & changed=false: commit is skipped, ref step falls back to HEAD so deploy still runs safely
    ref_step = next(s for s in steps if s.get("id") == "ref")
    assert ref_step["if"] == "success()"
    assert 'if [ -z "$REF" ]' in ref_step["run"] and "git rev-parse HEAD" in ref_step["run"]
    assert 'REF="${{ steps.commit.outputs.deploy_ref }}"' in ref_step["run"]
    assert 'echo "deploy_ref=$REF" >> "$GITHUB_OUTPUT"' in ref_step["run"]
    assert "steps.diff.outputs.changed == 'true'" in commit_step["if"]  # no empty commit when only force_deploy
    # should_deploy is true when changed OR force_deploy
    assert 'if [ "$CHANGED" = "true" ] || [ "$FORCE_DEPLOY" = "true" ]; then SHOULD="true"; fi' in diff_step["run"]
    # failed build never reaches commit/deploy: build step is a normal (failing) step, later steps guarded by success()
    assert all(("if" not in s) or ("success()" in s["if"] or "failure()" in s["if"]) for s in steps)
    # secrets are referenced, never literal values
    envs = "\n".join(json.dumps(s.get("env", {}), ensure_ascii=False) for s in steps)
    assert "secrets.SNOOKER_ORG_X_REQUESTED_BY" in envs
    assert "secrets.NOTIFY_WEBHOOK_URL" in "\n".join(json.dumps(s.get("env", {}), ensure_ascii=False) for s in jobs["notify"]["steps"])
    # deploy is a chained reusable-workflow call, only after a successful refresh with should_deploy
    deploy = jobs["deploy"]
    assert deploy["uses"] == "./.github/workflows/deploy.yml"
    assert deploy["needs"] == ["refresh"]
    assert "should_deploy == 'true'" in deploy["if"] and "result == 'success'" in deploy["if"]
    assert deploy["with"]["ref"] == "${{ needs.refresh.outputs.deploy_ref }}"
    assert deploy["permissions"] == {"contents": "read", "pages": "write", "id-token": "write"}
    # notify waits for deploy, respects notify=false, and is silent-safe (script exits 0 without URL)
    notify_job = jobs["notify"]
    assert notify_job["needs"] == ["refresh", "deploy"]
    assert "always()" in notify_job["if"] and "notify != 'false'" in notify_job["if"]
    assert any(s.get("continue-on-error") is True for s in notify_job["steps"])
    assert "scripts/ci/notify.py" in runs or "scripts/ci/notify.py" in json.dumps(notify_job)
    # failed builds always leave evidence: the upload step runs on failure and warns if evidence is missing
    upload = next(s for s in steps if "upload-artifact" in str(s.get("uses", "")))
    assert upload["if"] == "failure()"
    assert upload["with"]["path"] == "tmp/failed-build"
    assert upload["with"]["if-no-files-found"] == "warn"
    # raw API cache (intermediate only; gitignored locally, actions/cache in CI) is restored
    # across runs: raw payloads, 7-day player cache, t=6/t=21 signatures and throttle state
    cache_step = next((s for s in steps if str(s.get("uses", "")).startswith("actions/cache")), None)
    assert cache_step is not None
    assert cache_step["with"]["path"] == "tmp/api-cache"
    # dynamic save key (unique per run) + restore-keys prefix: a fixed key would hit exactly
    # and stop saving refreshed signatures / 7-day player cache / throttle timestamp
    key = cache_step["with"]["key"]
    assert key.startswith("snooker-api-cache-${{") and ("github.run_id" in key or "github.run_number" in key)
    assert "snooker-api-cache-" in cache_step["with"]["restore-keys"]
    # job timeout must cover >=32 s/request throttle + 429/5xx backoff on a cold cache
    assert refresh["timeout-minutes"] == 30


def test_deploy_workflow_supports_push_dispatch_and_workflow_call():
    wf = _load_workflow("deploy.yml")
    on = wf["on"]
    assert "push" in on and "workflow_dispatch" in on and "workflow_call" in on
    assert on["push"]["branches"] == ["main"]
    assert "src/**" in on["push"]["paths"] and "data/**" in on["push"]["paths"]
    ref_input = on["workflow_call"]["inputs"]["ref"]
    assert ref_input["type"] == "string" and ref_input["required"] is False
    assert wf["permissions"] == {"contents": "read", "pages": "write", "id-token": "write"}
    # call-safe concurrency: direct runs use the shared "pages" group; when called from update-data.yml
    # the group becomes unique per run so caller & called workflow never queue/cancel each other.
    group = wf["concurrency"]["group"]
    assert wf["concurrency"]["cancel-in-progress"] is False
    assert "github.workflow == 'Refresh data & deploy'" in group
    assert "format('pages-called-{0}', github.run_id)" in group
    assert group.endswith("|| 'pages' }}")
    # the name literal above must stay in sync with update-data.yml's top-level name (documented coupling)
    update_wf = _load_workflow("update-data.yml")
    assert update_wf["name"] == "Refresh data & deploy"
    assert update_wf["concurrency"] == {"group": "pages", "cancel-in-progress": False}
    steps = wf["jobs"]["build-deploy"]["steps"]
    checkout = next(s for s in steps if str(s.get("uses", "")).startswith("actions/checkout"))
    assert checkout["with"]["ref"] == "${{ inputs.ref || github.sha }}"
    used = [str(s.get("uses", "")) for s in steps]
    assert any("actions/configure-pages" in u for u in used)
    upload = next(s for s in steps if "actions/upload-pages-artifact" in str(s.get("uses", "")))
    assert upload["with"]["path"] == "dist"  # only Vite's aggregated dist/ is published, never tmp/api-cache
    assert any("actions/deploy-pages" in u for u in used)
    assert wf["jobs"]["build-deploy"]["environment"]["name"] == "github-pages"
    # update-data.yml must not trigger on push (no duplicate data-refresh run after pushing to main)
    update_on = _load_workflow("update-data.yml")["on"]
    assert "push" not in update_on


def test_workflows_contain_no_hardcoded_secrets_or_local_paths():
    # token-like prefixes are assembled at runtime so this guard itself never looks like a secret to scanners
    token_prefixes = ("gh" + "p_", "gh" + "o_", "gh" + "s_", "gh" + "r_", "github" + "_pat_")
    token_rx = re.compile("(?:" + "|".join(map(re.escape, token_prefixes)) + r")[A-Za-z0-9_]{16,}")
    slack_hook_rx = re.compile("hooks[.]" + "slack[.]com/services/" + r"[A-Za-z0-9/]{12,}")
    for name in ("update-data.yml", "deploy.yml"):
        text = (REPO_ROOT / ".github" / "workflows" / name).read_text(encoding="utf-8")
        assert "C:\\Users" not in text and "C:/Users" not in text and "/home/" not in text
        assert not token_rx.search(text) and not slack_hook_rx.search(text)
        # every secret usage is via the secrets context
        assert "secrets." in text or name == "deploy.yml"
