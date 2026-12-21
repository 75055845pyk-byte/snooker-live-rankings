"""Tiny static file server for the built site (dist/) — local launcher companion.

* binds 127.0.0.1 only (no external exposure)
* explicit MIME types (JSON / SVG / JS / fonts / ico) independent of the Windows registry
* silent: request logging is disabled and errors are swallowed, so a hidden parent
  process can never block on a full stdout/stderr pipe
* writes its own PID to --pid-file so stop.ps1 can terminate exactly this process

Launched by scripts/launcher/start.ps1 (never exposes anything beyond 127.0.0.1).
"""

from __future__ import annotations

import argparse
import functools
import http.server
import os
import sys
from pathlib import Path


class Handler(http.server.SimpleHTTPRequestHandler):
    # Explicit MIME map — Windows registry sometimes maps .js to text/plain.
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".html": "text/html; charset=utf-8",
        ".htm": "text/html; charset=utf-8",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".webmanifest": "application/manifest+json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".ico": "image/x-icon",
        ".woff": "font/woff",
        ".woff2": "font/woff2",
        ".txt": "text/plain; charset=utf-8",
    }

    def log_message(self, format, *args):  # noqa: A002 - silence request logs
        pass

    def end_headers(self):
        # Data files are refreshed by the pipeline; make the app window pick them up on reload.
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def handle_one_request(self):
        try:
            super().handle_one_request()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            self.close_connection = True


class Server(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def main() -> int:
    ap = argparse.ArgumentParser(description="Static server for the snooker tracker dist/ folder")
    ap.add_argument("--root", required=True, help="directory to serve (dist/)")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=4173)
    ap.add_argument("--pid-file", default=None)
    args = ap.parse_args()

    root = Path(args.root).resolve()
    if not (root / "index.html").exists():
        print(f"index.html not found under {root}", file=sys.stderr)
        return 2

    handler = functools.partial(Handler, directory=str(root))
    try:
        httpd = Server((args.host, args.port), handler)
    except OSError as exc:
        print(f"cannot bind {args.host}:{args.port}: {exc}", file=sys.stderr)
        return 3

    if args.pid_file:
        try:
            Path(args.pid_file).parent.mkdir(parents=True, exist_ok=True)
            Path(args.pid_file).write_text(str(os.getpid()), encoding="utf-8")
        except OSError:
            pass

    try:
        httpd.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
