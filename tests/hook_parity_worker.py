"""A long-lived `joinery hook` runner for the gate's parity fuzz (test_fuzz_gate.py).

Started as ``python hook_parity_worker.py fast|full``. Each line on stdin is one call:
``{"argv": [...], "stdin": <base64 bytes>, "env": {...}}``; each answer line is
``{"code": int, "out": str, "err": str, "cli": bool}``. ``fast`` runs the command the
way the installed script does (``joinery.entry.main``) and never imports the full
command line; ``full`` runs ``joinery.cli.main``, the path every other command takes.
Running many calls in one process keeps a fuzz run quick; a fresh process per call
would spend half a second importing.
"""

from __future__ import annotations

import base64
import contextlib
import io
import json
import os
import sys
import traceback


def _run(mode: str, request: dict[str, object]) -> dict[str, object]:
    argv = [str(a) for a in request["argv"]]  # type: ignore[attr-defined]
    data = base64.b64decode(str(request["stdin"]))
    env = request.get("env") or {}
    saved = dict(os.environ)
    os.environ.update({str(k): str(v) for k, v in env.items()})  # type: ignore[attr-defined]
    out, err = io.StringIO(), io.StringIO()
    stdin = io.TextIOWrapper(io.BytesIO(data), encoding="utf-8")
    real_stdin = sys.stdin
    sys.stdin = stdin
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                if mode == "fast":
                    from joinery.entry import main
                else:
                    from joinery.cli import main
                code = main(argv)
            except SystemExit as exc:
                code = exc.code if isinstance(exc.code, int) else 1
            except BaseException:  # noqa: BLE001 - an escaped error is what we look for.
                traceback.print_exc()
                code = 1  # What the console script's traceback exits with.
    finally:
        sys.stdin = real_stdin
        os.environ.clear()
        os.environ.update(saved)
    return {
        "code": code,
        "out": out.getvalue(),
        "err": err.getvalue(),
        "cli": "joinery.cli" in sys.modules,
    }


def main() -> None:
    mode = sys.argv[1]
    if mode == "full":
        import joinery.cli  # noqa: F401 - the full path, imported as it is in use.
    for line in sys.stdin:
        answer = _run(mode, json.loads(line))
        sys.stdout.write(json.dumps(answer) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    main()
