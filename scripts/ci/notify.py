#!/usr/bin/env python3
"""Optional webhook notification for the data-refresh workflow (stdlib only).

Controlled purely by environment variables (the workflow maps Secrets + step
outputs into them); nothing is hard-coded:

  NOTIFY_WEBHOOK_URL  Secret. If empty/unset -> exits 0 silently (no notification).
  NOTIFY_STATUS         success | failure   (result of the refresh job)
  NOTIFY_CHANGED        true | false        (substantive business-data change)
  NOTIFY_DEPLOYED       true | false        (Pages deploy job was triggered)
  NOTIFY_DEPLOY_RESULT  success | failure | skipped   (result of the chained deploy job)
  NOTIFY_SUMMARY      one-line change summary from scripts/ci/diff_data.py
  NOTIFY_SNAPSHOT     snapshot generated time (UTC)
  NOTIFY_RUN_URL      link to the Actions run
  NOTIFY_EVENT        github.event_name (schedule / workflow_dispatch / repository_dispatch)
  NOTIFY_DRY_RUN      "1" -> print the payload instead of sending (for local tests)

Message policy (per spec):
  * success + changed == true  -> short "updated" summary
  * anything not success       -> short "failed, previous snapshot kept" alert
  * success + no substantive change -> silent (nothing to notify)

Payload compatibility:
  * Bark     (host contains api.day.app)       -> {"title","body","group","url"}
  * Feishu / Lark (feishu.cn / larksuite.com)  -> {"msg_type":"text","content":{"text":...}}
  * Slack    (hooks.slack.com)                  -> {"text":"*title*\\ntext"}
  * DingTalk (oapi.dingtalk.com) / WeCom (qyapi.weixin.qq.com) -> {"msgtype":"text","text":{"content":...}}
  * anything else (generic webhook)             -> {"source","event","title","text","url"}
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request


def build_messages(status: str, changed: bool, summary: str, snapshot: str, run_url: str, event: str,
                   deploy_result: str = "success") -> tuple[str, str, str] | None:
    """Return (kind, title, text) or None when the notification should be skipped."""
    ok = (status or "").strip().lower() in ("success",)
    if ok:
        if not changed:
            # no substantive update -> stay silent (covers force_deploy without changes too)
            return None
        if (deploy_result or "").strip().lower() == "failure":
            title = "⚠️ 斯诺克数据已更新，但 Pages 部署失败"
            lines = ["数据已通过 £0 对账并提交到 data/，但后续 Pages 部署步骤失败，请查看运行日志。"]
            if snapshot:
                lines.append(f"快照：{snapshot}")
            if summary:
                lines.append(f"变更：{summary}")
            if run_url:
                lines.append(f"日志：{run_url}")
            return "failure", title, "\n".join(lines)
        title = "✅ 斯诺克数据已更新"
        lines = ["排名数据有实质更新，已提交并部署 Pages。"]
        if snapshot:
            lines.append(f"快照：{snapshot}")
        if summary:
            lines.append(f"变更：{summary}")
        if run_url:
            lines.append(f"详情：{run_url}")
        return "update", title, "\n".join(lines)
    title = "❌ 斯诺克数据刷新失败"
    lines = [
        "抓取 / £0 对账 / 校验未通过（或任务被取消）：已保留上一次成功快照（data/ 未覆盖、Pages 未部署）。",
        f"触发事件：{event or 'unknown'}",
    ]
    if summary:
        lines.append(f"摘要：{summary}")
    if run_url:
        lines.append(f"日志：{run_url}")
    return "failure", title, "\n".join(lines)


def build_payload(url: str, kind: str, title: str, text: str, run_url: str = "") -> dict:
    """Pick a payload shape from the webhook host (generic JSON as fallback)."""
    host = (urllib.parse.urlparse(url).hostname or "").lower()
    flat = f"{title}\n{text}"
    if host.endswith("day.app"):  # Bark
        payload = {"title": title, "body": text, "group": "snooker-tracker"}
        if run_url:
            payload["url"] = run_url
        return payload
    if "feishu.cn" in host or "larksuite.com" in host:  # Feishu / Lark custom bot
        return {"msg_type": "text", "content": {"text": flat}}
    if host == "hooks.slack.com" or host.endswith(".slack.com"):  # Slack incoming webhook
        return {"text": f"*{title}*\n{text}"}
    if "oapi.dingtalk.com" in host:  # DingTalk robot
        return {"msgtype": "text", "text": {"content": flat}}
    if "qyapi.weixin.qq.com" in host:  # WeCom (Enterprise WeChat) robot
        return {"msgtype": "text", "text": {"content": flat}}
    # generic webhook
    payload = {"source": "snooker-tracker", "event": kind, "title": title, "text": text}
    if run_url:
        payload["url"] = run_url
    return payload


def send(url: str, payload: dict, timeout: float = 12.0) -> tuple[int, str]:
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, method="POST", headers={
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "snooker-tracker-notify/1.0",
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read(400).decode("utf-8", errors="replace")
            return int(getattr(resp, "status", 200)), body
    except urllib.error.HTTPError as exc:
        return int(exc.code), exc.read(400).decode("utf-8", errors="replace")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return 0, str(exc)


def main() -> int:
    url = (os.environ.get("NOTIFY_WEBHOOK_URL") or "").strip()
    if not url:
        print("[notify] NOTIFY_WEBHOOK_URL is not configured — skipping notification.")
        return 0

    status = os.environ.get("NOTIFY_STATUS", "")
    changed = (os.environ.get("NOTIFY_CHANGED", "") or "").strip().lower() == "true"
    summary = (os.environ.get("NOTIFY_SUMMARY") or "").strip()
    snapshot = (os.environ.get("NOTIFY_SNAPSHOT") or "").strip()
    run_url = (os.environ.get("NOTIFY_RUN_URL") or "").strip()
    event = (os.environ.get("NOTIFY_EVENT") or "").strip()
    deploy_result = (os.environ.get("NOTIFY_DEPLOY_RESULT") or "success").strip()

    msg = build_messages(status, changed, summary, snapshot, run_url, event, deploy_result)
    if msg is None:
        print("[notify] no substantive update — nothing to send.")
        return 0
    kind, title, text = msg
    payload = build_payload(url, kind, title, text, run_url)

    if os.environ.get("NOTIFY_DRY_RUN") == "1":
        print("[notify] dry-run payload:")
        print(json.dumps(payload, ensure_ascii=False, indent=1))
        return 0

    status_code, body = send(url, payload)
    host = urllib.parse.urlparse(url).hostname or "?"
    if 200 <= status_code < 300:
        print(f"[notify] sent {kind} notification to {host} (HTTP {status_code})")
        return 0
    print(f"[notify] WARNING: webhook {host} returned {status_code or 'error'}: {body[:200]}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
