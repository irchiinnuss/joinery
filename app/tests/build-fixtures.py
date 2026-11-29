"""Build the Playwright fixtures from raw, read-only CLI output of a real project.

Run once after capturing raw-*.json (see tests/README in this folder's parent):
    python3 tests/build-fixtures.py
It trims the big listings, swaps the home directory and e-mail addresses for
neutral ones, and writes the files the tests load. raw-*.json are deleted after.
"""

import json
import re
from pathlib import Path

HERE = Path(__file__).parent / "fixtures"
HOME = re.compile(r"/Users/[^/\"]+")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}")


def scrub(value):
    text = json.dumps(value)
    text = HOME.sub("/home/dev", text)
    text = EMAIL.sub("dev@example.com", text)
    text = re.sub(r'"author": "[^"]*"', '"author": "dev"', text)
    return json.loads(text)


def load(name):
    return json.loads((HERE / f"raw-{name}.json").read_text())


def write(name, value):
    (HERE / f"{name}.json").write_text(json.dumps(scrub(value), indent=1, ensure_ascii=False) + "\n")


txs = load("transactions")
keep = sorted(txs["transactions"], key=lambda t: t.get("decided") or t["created"], reverse=True)[:24]
ids = {t["id"] for t in keep}
for chat in ("chat-cigarette", "chat-small"):
    for e in load(chat)["entries"]:
        if e.get("type") == "change" and e["transaction_id"] not in ids:
            keep += [t for t in txs["transactions"] if t["id"] == e["transaction_id"]]
keep = list({t["id"]: t for t in keep}.values())
for t in keep:
    t["files"] = t.get("files", [])[:40]
write("transactions", {**txs, "transactions": keep})
write("chats", load("chats"))
write("chat-cigarette", load("chat-cigarette"))
write("chat-small", load("chat-small"))
write("timeline", load("timeline"))
write("connect", load("connect"))
ws = load("workspace")
by_kind = {}
for a in ws["assets"]:
    by_kind.setdefault(a["kind"], []).append(a)
assets = [a for items in by_kind.values() for a in items[:30]]
write("workspace", {"tools": ws["tools"], "assets": assets, "issues": [], "stamp": ws.get("stamp", "")})
for raw in HERE.glob("raw-*.json"):
    raw.unlink()
