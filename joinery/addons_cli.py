"""`joinery addons`: list, read, install, enable, disable, configure, remove.

``list`` and ``info`` read only and are open to agents, so Journeyman can say
an installed add-on exists. Everything else is the user's own act: the Add-ons
hub runs these with ``--json`` after showing the review, or the user types them
in a terminal. They refuse under any agent (``joinery.addons``), and the shared
hook refuses them in every agent's shell (``joinery.policy``).

Local manifest files only for now: ``install`` takes a path, never a URL.
``configure`` reads one JSON object from stdin, so no secret is ever in argv.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from joinery import addons

ACTIONS = ("list", "info", "install", "remove", "enable", "disable", "configure")


def add_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("action", choices=ACTIONS)
    parser.add_argument(
        "target",
        nargs="?",
        default="",
        help="install/info: a local manifest file; others: the add-on id",
    )
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--by", default="", help="install: who is installing")
    parser.add_argument(
        "--yes",
        action="store_true",
        help="install: the permissions were reviewed (the hub passes this)",
    )
    parser.add_argument(
        "--allow-example", action="store_true", help="install a documentation example"
    )
    parser.add_argument("--json", action="store_true")


def _describe(info: dict[str, Any]) -> list[str]:
    label = "Generative" if info["generative"] else info["kind"].capitalize()
    lines = [
        f"{info['name']} {info['version']}  [{label}]"
        + ("  (example)" if info.get("example") else ""),
        f"  {info['summary']}",
        f"  By {info['author']} · {info['homepage']} · licence {info['licence']}",
        "  Contacts: " + (", ".join(info["hosts"]) or "nothing (works offline)"),
        "  Writes: " + (", ".join(info["writes"]) or "nothing"),
    ]
    if info.get("mcp_server"):
        lines.append(f"  Agents can call it as: {info['mcp_server']}")
    if info["generative"]:
        cost = info["cost"]
        lines += [
            f"  Sends: {info['sends']}",
            f"  To: {info['sends_to']}",
            f"  Cost: {cost['model']}"
            + (f" ({cost['note']})" if cost.get("note") else ""),
            (
                f"  Installing lets Journeyman use {info['name']} to generate in "
                "this project without asking each time, while it stays turned "
                "on. Turn it off or remove it to stop that."
            ),
        ]
    if info["kind"] == "library":
        lines.append(
            f"  Items carry: {', '.join(info['library_licences'])}; "
            f"credit needed: {info['attribution']}. Only you import from it."
        )
    lines.append(f"  Recorded as: {info['origin']}")
    return lines


def _confirm(info: dict[str, Any]) -> bool:
    if not sys.stdin.isatty():
        return False
    print("\n".join(_describe(info)))
    answer = input(f"Type {info['id']} to install it: ").strip()
    return answer == str(info["id"])


def _run(args: argparse.Namespace) -> dict[str, Any]:
    project: Path = args.project
    if args.action == "list":
        return {
            "addons": [
                {
                    "id": row.id,
                    "version": row.version,
                    "kind": row.kind,
                    "enabled": row.enabled,
                    "active": row.active,
                    "installed_by": row.installed_by,
                    "problem": row.problem,
                }
                for row in addons.installed(project)
            ]
        }
    if not args.target:
        raise addons.AddonError("Name an add-on (or a manifest file to install).")
    if args.action == "info":
        path = Path(args.target)
        if path.suffix == ".json" and path.is_file():
            return addons.summary(addons.load_manifest(path))
        row = addons.find(project, args.target)
        if row.manifest is None:
            return {"id": row.id, "enabled": row.enabled, "problem": row.problem}
        return {**addons.summary(row.manifest), "enabled": row.enabled}
    if args.action == "install":
        manifest = addons.load_manifest(Path(args.target))
        info = addons.summary(manifest)
        if not args.yes and not _confirm(info):
            raise addons.AddonError(
                "Not installed. Review the permissions and confirm (the Add-ons hub, "
                "or this command in a terminal)."
            )
        return addons.install(
            project, Path(args.target), args.by, allow_example=args.allow_example
        )
    if args.action in ("enable", "disable"):
        return addons.set_enabled(project, args.target, args.action == "enable")
    if args.action == "remove":
        return addons.remove(project, args.target)
    try:
        values = json.loads(sys.stdin.readline() or "{}")
    except ValueError:
        raise addons.AddonError(
            "Could not read the settings (one JSON object on stdin)."
        ) from None
    return addons.configure(project, args.target, values)


def main(args: argparse.Namespace) -> int:
    try:
        data = _run(args)
    except (OSError, addons.AddonError) as exc:
        if args.json:
            print(json.dumps({"error": str(exc)}))
        else:
            print(f"addons: {exc}", file=sys.stderr)
        return 1
    if args.json:
        print(json.dumps(data))
    elif args.action == "list":
        rows = data["addons"]
        if not rows:
            print("No add-ons in this project.")
        for row in rows:
            state = (
                "on"
                if row["active"]
                else ("off" if not row["problem"] else row["problem"])
            )
            print(f"{row['id']} {row['version']}  {row['kind']}  {state}")
    elif "name" in data and "kind" in data:
        print("\n".join(_describe(data)))
        if data.get("installed"):
            print("Installed and enabled.")
    else:
        print(json.dumps(data))
    return 0
