"""Smoke-test a Godot Web export in a local Chromium browser."""

from __future__ import annotations

import functools
import json
import os
import shutil
import subprocess
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


class ExportHandler(SimpleHTTPRequestHandler):
    def guess_type(self, path: str | os.PathLike[str]) -> str:
        return (
            "application/wasm" if os.fspath(path).endswith(".wasm") else super().guess_type(path)
        )

    def end_headers(self) -> None:
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def log_message(self, format: str, *args: Any) -> None:
        pass


def chromium() -> str | None:
    configured = os.environ.get("JOINERY_CHROMIUM")
    if configured:
        return shutil.which(configured)
    candidates = [
        "google-chrome",
        "chromium",
        "chromium-browser",
        "chrome",
        "msedge",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ]
    for variable in ("ProgramFiles", "PROGRAMFILES(X86)", "LOCALAPPDATA"):
        if root := os.environ.get(variable):
            candidates.append(str(Path(root) / "Google/Chrome/Application/chrome.exe"))
    return next((path for name in candidates if (path := shutil.which(name))), None)


def check(export: Path) -> dict[str, Any]:
    browser, node = chromium(), shutil.which("node")
    if not browser or not node:
        return {
            "ran": False,
            "ok": None,
            "detail": "Web smoke test needs Chromium and Node.js 22 or later.",
        }
    handler = functools.partial(ExportHandler, directory=str(export))
    try:
        with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                runner = Path(__file__).with_name("share_web.mjs")
                result = subprocess.run(
                    [
                        node,
                        str(runner),
                        browser,
                        f"http://127.0.0.1:{server.server_port}/index.html",
                    ],
                    capture_output=True,
                    text=True,
                    timeout=55,
                    check=False,
                )
            finally:
                server.shutdown()
                worker.join()
        if result.returncode:
            return {
                "ran": True,
                "ok": False,
                "detail": (result.stderr or result.stdout).strip()[-600:],
            }
        data = json.loads(result.stdout)
        if not isinstance(data, dict) or "ok" not in data:
            raise TypeError("Chromium returned no smoke test result.")
        ok = data["ok"]
        if ok is not None and not isinstance(ok, bool):
            raise TypeError("Chromium returned an invalid smoke test result.")
        return {"ran": ok is not None, "ok": ok, "detail": str(data["detail"])}
    except (OSError, ValueError, TypeError, KeyError, subprocess.TimeoutExpired) as exc:
        return {
            "ran": False,
            "ok": None,
            "detail": f"Could not run the web smoke test. {exc}",
        }
