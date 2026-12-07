"""The phone page rendering hostile text, in a real (headless) browser.

    uv run python tests/remote_page/xss.py

Markup, script URLs, attribute breakouts and template syntax are put everywhere the page
shows text it didn't write: the project's folder name, a saved chat's title and turns,
the live chat (request, reply, steps, a change's summary, notes, facts, diff and file
names, a to-do), asset file names, and events whose fields have the wrong type. The page
must show all of it as text: no element, attribute or script of the payloads' making, no
CSP violation, no uncaught error. A fresh Remote home, project and server on a free
loopback port (never the user's own); headless Chrome driven by xss.mjs.
"""

from __future__ import annotations

import asyncio
import json
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
for extra in (ROOT, ROOT / "tests/remote_page"):
    if str(extra) not in sys.path:
        sys.path.insert(0, str(extra))

from browse import chrome, free_port, host_loop, picture

from bridge.remote_channel import RemoteChannel
from joinery import chats
from joinery.remote.server import RemoteServer
from joinery.remote.store import Store, digest

#: Each carries data-pwn, so anything of its making is found in the DOM.
PAYLOADS = [
    '<img data-pwn src=x onerror="window.__pwn=1">',
    '"><svg data-pwn onload="window.__pwn=1"></svg>',
    "<script data-pwn>window.__pwn=1</script>",
    "javascript:window.__pwn=1",
    "' onmouseover='window.__pwn=1' data-pwn='",
    "&lt;b data-pwn&gt; &#60;i data-pwn&#62;",
    "<style data-pwn>*{display:none}</style>",
    "${window.__pwn=1} {{constructor.constructor('window.__pwn=1')()}}",
    "\u202e<a data-pwn href=javascript:window.__pwn=1>x</a>",
    "[x](javascript:window.__pwn=1) <b data-pwn>md</b>",
]
#: A folder name can't hold "/": the project's name is this one.
PROJECT_NAME = 'Harbour <img data-pwn src=x onerror="window.__pwn=1">'


def p(i: int) -> str:
    return PAYLOADS[i % len(PAYLOADS)]


def session(project: Path) -> list[dict[str, Any]]:
    tx = project / ".joinery/transactions/tx1"
    picture(tx / "original/art/hedge.png", (60, 110, 60))
    picture(tx / "stage/art/hedge.png", (90, 170, 80))
    return [
        {"kind": "connection", "state": "connected", "agent": "claude"},
        {"kind": "chat", "chat_id": "c1", "mode": "fresh", "message": p(0)},
        {"kind": "request", "chat_id": "c1", "text": p(1)},
        {"kind": "execution", "name": p(2)},
        {"kind": "trail", "text": p(3), "state": "done"},
        {"kind": "message_delta", "text": p(4), "new_message": True},
        {"kind": "message_delta", "text": " " + p(9)},
        {"kind": "notice", "text": p(5)},
        {
            "kind": "file_preview",
            "transaction_id": "tx1",
            "summary": p(6),
            "joinery_facts": [p(7), p(8)],
            "checks": [p(0)],
            "review_notes": [{"severity": "warn", "text": p(1)}],
            "diff": f"--- a/{p(2)}\n+++ b/{p(3)}\n@@ -1 +1 @@\n-{p(4)}\n+{p(5)}",
            "changes": [{"path": f"art/{p(6)}.png", "change": "modified"}],
            "media": [
                {
                    "path": f"art/{p(7)}.png",
                    "media": "image",
                    "before": str(tx / "original/art/hedge.png"),
                    "after": str(tx / "stage/art/hedge.png"),
                }
            ],
        },
        {"kind": "done", "ok": True},
        {
            "kind": "todo",
            "todo_id": "t1",
            "state": "waiting",
            "steps": [p(8), p(9)],
            "done_when": [{"id": "d1", "text": p(0), "status": ""}],
        },
        # Fields of the wrong type: the page shows what it can and goes on.
        {"kind": "trail", "text": 123, "state": ["x"]},
        {"kind": "message_delta", "text": {"a": 1}},
        {
            "kind": "todo",
            "todo_id": "t2",
            "state": "waiting",
            "steps": "abc",
            "step_states": 5,
            "done_when": "x",
        },
        {"kind": "notice", "text": None},
        {
            "kind": "file_preview",
            "transaction_id": "tx2",
            "summary": ["x"],
            "joinery_facts": 5,
            "checks": "lint",
            "review_notes": "x",
            "failed_checks": "abc",
            "not_as_asked": "abc",
            "keep_avoid": 3,
            "done_when": "x",
            "diff": 5,
            "changes": "x",
            "media": {"a": 1},
        },
    ]


def project_files(project: Path) -> None:
    (project / "project.godot").write_text("[application]\n")
    for i in (0, 1, 3, 6):
        name = p(i).replace("/", "|")
        picture(project / "art" / f"{name}.png", (20 * i, 90, 120))
    chat_id = chats.create(project, p(2), "claude")
    chats.append(project, chat_id, {"type": "user", "text": p(3)})
    chats.append(project, chat_id, {"type": "agent", "text": p(4)})
    chats.append(
        project,
        chat_id,
        {"type": "change", "transaction_id": "tx9", "summary": p(5)},
    )
    chats.append(project, chat_id, {"type": "turn", "outcome": p(6)})


def run(out: Path) -> dict[str, Any]:
    """Drive the page through every screen; returns {checks, error}."""
    browser = chrome()
    if not browser or not shutil.which("node"):
        raise SystemExit("Needs Chrome and node.")
    import uvicorn

    out.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="joinery-xss-"))
    home, project = work / "home", work / PROJECT_NAME
    home.mkdir(mode=0o700)
    project.mkdir()
    project_files(project)
    port = free_port()
    store = Store(home)
    store.set_config(enabled=True, port=port)
    made = store.new_code()
    token = "xss-token"
    request = store.redeem(made["code"], p(0), p(1), digest(token), digest("s"))
    store.answer(request["id"], True)
    server = RemoteServer(store, port=port, home=home)
    web = uvicorn.Server(
        uvicorn.Config(server.app(), host="127.0.0.1", port=port, log_level="warning")
    )
    loop = asyncio.new_event_loop()
    channel = RemoteChannel(
        project, "claude", editor=False, to_editor=lambda e: None, home=home
    )

    async def serve() -> None:
        await channel.start()
        for event in session(project):
            channel.publish(event)
        answering = asyncio.create_task(host_loop(channel))
        try:
            await web.serve()
        finally:
            answering.cancel()
            await channel.close()

    thread = threading.Thread(
        target=lambda: loop.run_until_complete(serve()), daemon=True
    )
    thread.start()
    for _ in range(100):
        if web.started:
            break
        time.sleep(0.05)
    try:
        done = subprocess.run(
            [
                "node",
                str(ROOT / "tests/remote_page/xss.mjs"),
                browser,
                f"http://127.0.0.1:{port}",
                token,
                str(out),
            ],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        lines = done.stdout.strip().splitlines()
        if not lines:
            return {"checks": [], "error": done.stderr[-2000:]}
        found: dict[str, Any] = json.loads(lines[-1])
        return found
    finally:
        web.should_exit = True
        thread.join(10)
        shutil.rmtree(work, ignore_errors=True)


def main() -> int:
    seen = run(ROOT / "out/remote-xss")
    for item in seen.get("checks", []):
        print(("pass " if item["ok"] else "FAIL ") + item["what"])
    if seen.get("error"):
        print("ERROR " + seen["error"])
    ok = all(i["ok"] for i in seen.get("checks", []))
    return 0 if ok and seen.get("checks") and not seen.get("error") else 1


if __name__ == "__main__":
    raise SystemExit(main())
