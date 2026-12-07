"""The `joinery` command's entry point.

Every agent tool call runs `joinery hook` as its own process (the per-call gate in
`joinery.hook`). Importing the whole command line for it (`joinery.cli` imports
nearly all of Joinery) took about 0.55 s of each call's 0.65 s; the gate itself
needs a fifth of that. So `joinery hook` goes straight to the gate, judging every
call exactly as before, and every other command loads the full command line.
"""

from __future__ import annotations

import sys


def _hook_agent(args: list[str]) -> tuple[bool, str | None]:
    """``(True, agent)`` for exactly ``hook [--agent ID]``; ``(False, None)`` for any
    other shape, which the full command line parses (and refuses) as before."""
    if not args or args[0] != "hook":
        return False, None
    rest = args[1:]
    if not rest:
        return True, None
    if len(rest) == 2 and rest[0] == "--agent":
        agent = rest[1]
    elif len(rest) == 1 and rest[0].startswith("--agent="):
        agent = rest[0].removeprefix("--agent=")
    else:
        return False, None
    from joinery.agents import all_agents

    if agent not in {a.id for a in all_agents()}:
        return False, None
    return True, agent


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else list(argv)
    if args[:1] != ["hook"]:
        return _run(args, argv)
    try:
        return _run(args, argv)
    except Exception as exc:  # noqa: BLE001 - a gate that can't load must block.
        # The gate's own errors already exit 2 (joinery.hook.main); this is one that
        # came before it, such as a module that failed to import. A traceback would
        # exit 1, which an agent reads as a hook error and runs the call anyway.
        print(f"Joinery policy check failed: {exc}", file=sys.stderr)
        return 2


def _run(args: list[str], argv: list[str] | None) -> int:
    fast, agent = _hook_agent(args)
    if fast:
        from joinery import hook

        return hook.main(agent)
    from joinery.cli import main as cli_main

    return cli_main(argv)
