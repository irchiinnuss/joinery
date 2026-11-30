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


# Items the Assets view tests name (an item is a top-level asset: no part_of).
KEEP_ITEMS = ("alligator.blend", "cigarette.blend", "green_waste_bin.blend")
ITEMS_PER_KIND = {"model": 12, "sound": 10, "material": 14, "image": 4}


def trim_workspace(ws):
    """Whole items: a spread of each kind's items, every one with all its parts."""
    by_path = {a["path"]: a for a in ws["assets"]}
    top = [a for a in ws["assets"] if not a.get("part_of")]
    keep = []
    for kind, count in ITEMS_PER_KIND.items():
        items = [a for a in top if a["kind"] == kind]
        step = max(1, len(items) // count)
        keep += [a for i, a in enumerate(items) if i % step == 0][:count]
    keep += [a for a in top if a["path"].endswith(KEEP_ITEMS) and a not in keep]
    assets = []
    for item in keep:
        assets.append(item)
        assets += [by_path[p] for p in item.get("parts", []) if p in by_path]
    return {"tools": ws["tools"], "assets": assets, "issues": [], "stamp": ws.get("stamp", "")}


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
write("workspace", trim_workspace(load("workspace")))
for raw in HERE.glob("raw-*.json"):
    raw.unlink()
