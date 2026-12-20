"""The work trail: each tool call an agent makes, as one short line a person reads.

While Journeyman works, the sidebar and ``joinery run`` show what it is doing as it
happens ("Reading level.gd", "Searching the code for Spawn", "Modelling the mug in Blender:
bevel, 2 segments"), with the agent's short thinking between the steps and a cheap
preview where one exists: the file and its +/− line count for an edit, a picture when
a render or texture lands.

Every provider adapter (``bridge.claude_session``, ``bridge.codex_session``,
``bridge.acp_session``) turns its own tool events into :class:`bridge.protocol.Trail`
events through this module, so the words are the same whichever agent runs.
"""

from __future__ import annotations

import difflib
import os
import re
from pathlib import Path, PurePosixPath
from typing import Any

from bridge import shell_words
from bridge.protocol import Trail

#: The longest line the trail shows; the rest goes behind an ellipsis.
WIDTH = 96
#: The longest thinking snippet.
THOUGHT_WIDTH = 120
#: Apps by their tool-server id, as the user knows them.
APPS = {
    "blender": "Blender",
    "krita": "Krita",
    "material-maker": "Material Maker",
    "materialmaker": "Material Maker",
    "inkscape": "Inkscape",
    "surge-xt": "Surge XT",
    "supercollider": "SuperCollider",
    "godot": "Godot",
    "gimp": "GIMP",
}
#: What the work in each app is called.
APP_VERBS = {
    "blender": "Modelling",
    "krita": "Painting",
    "material-maker": "Making",
    "materialmaker": "Making",
    "inkscape": "Drawing",
    "surge-xt": "Making",
    "supercollider": "Making",
    "gimp": "Painting",
}
#: Operations whose verb says more than the app's.
OP_VERBS = {
    "make_cycle": "Animating",
    "edit_action": "Animating",
    "animation_pass": "Animating",
    "edit_bone": "Rigging",
    "set_body_shape": "Shaping",
    "bake_shape_keys": "Baking",
    "bake_height_to_normal": "Baking",
    "paint_map": "Painting",
    "add_painted_map": "Painting",
    "kit_make": "Building",
    "kit_batch": "Building",
    "kit_edit": "Building",
    "compose_track": "Composing",
    "edit_track": "Composing",
}
#: Joinery's own tools, by name: the line, with ``{arg}`` filled from the call.
JOINERY = {
    "edit_scene": "Editing the scene: {summary}",
    "inspect_editor": "Looking at the scene",
    "view_editor": "Looking at your view",
    "details": "Reading more of a result",
    "search_project": "Searching for {pattern}",
    "find_recipe": "Finding the recipe for {path}",
    "inspect_game": "Looking at the running game",
    "drive_game": "Playing the game",
    "inspect_in_parallel": "Looking at several things at once",
    "submit_for_review": "Handing the change over",
    "precheck": "Checking the change",
    "propose_todo": "Writing the to-do",
    "todo_step": "Checking off a step",
    "start_task": "Starting a task: {title}",
    "start_variants": "Trying a few ways",
    "task_status": "Checking on a task",
    "playtest": "Playtesting",
    "access_check": "Checking accessibility",
    "perf_check": "Checking performance",
    "blockout": "Blocking out the level",
    "grow_level": "Growing the level",
    "make_variant": "Making a variant",
    "sound_audit": "Listening through the sounds",
    "tidy_check": "Looking for unused files",
    "tidy_remove": "Removing unused files",
    "compare_tuning": "Comparing gameplay settings",
    "run_replay": "Checking the recorded moment",
    "rerecord_replay": "Recording the replay again",
    "save_design_doc": "Saving the design doc",
    "report_review": "Writing the review",
    "report_design": "Writing the design findings",
    "report_diagnosis": "Writing what went wrong",
    "reproduce_error": "Reproducing the error",
    "report_problem": "Reporting a problem",
    "discover_tools": "Looking up tools",
    "tool_schema": "Looking up {tool}",
    "art_direction": "Reading the art direction",
    "game_brief": "Reading the game brief",
    "game_setup": "Reading the game setup",
    "preview_asset": "Looking at {path}",
    "list_assets": "Listing the assets",
    "kit_list": "Listing the kits",
    "resolve_source": "Finding the source of {path}",
}
#: Tool names (any provider's) by what they do.
READS = frozenset(
    {
        "read",
        "read_file",
        "view",
        "view_file",
        "read_many_files",
        "notebookread",
        "open_file",
    }
)
SEARCHES = frozenset(
    {
        "grep",
        "grep_search",
        "search",
        "search_file_content",
        "search_files",
        "codebase_search",
    }
)
LISTS = frozenset(
    {"glob", "ls", "list_directory", "list_dir", "list_files", "find", "find_by_name"}
)
EDITS = frozenset(
    {
        "edit",
        "multiedit",
        "replace",
        "str_replace",
        "edit_file",
        "replace_file_content",
        "multi_replace_file_content",
        "notebookedit",
        "patch",
    }
)
WRITES = frozenset({"write", "write_file", "write_to_file", "create_file"})
SHELLS = frozenset(
    {
        "bash",
        "shell",
        "run_shell_command",
        "run_command",
        "exec_command",
        "local_shell",
        "execute",
    }
)
FETCHES = frozenset({"webfetch", "web_fetch", "fetch", "read_url_content"})
WEB_SEARCHES = frozenset({"websearch", "web_search", "google_web_search", "search_web"})
PLANS = frozenset({"todowrite", "update_plan", "write_todos", "todoread"})
HELPERS = frozenset({"task", "agent", "invoke_subagent"})
#: Pictures the editor can show as a thumbnail.
PICTURES = (".png", ".jpg", ".jpeg", ".webp")
_PICTURE = re.compile(
    r"((?:res://|/)[^\s\"'`<>|]+?\.(?:png|jpe?g|webp))(?=[\s\"'`<>|,;)\]}]|$)",
    re.IGNORECASE,
)


#: A call the agent's own permission layer refused because it needed approval and no
#: one can answer a prompt in a Joinery session: a quiet step, not Joinery's refusal.
SKIPPED = "Skipped a {} that needed approval"
#: Words of such a refusal, in the agent's own text or Joinery's guess of it.
NEEDS_APPROVAL = (
    "no approval surface",
    "needs a permission prompt, which this session can't show",
)
#: Joinery's own judgment, which always stays a refusal.
_JOINERY_REFUSAL = "blocked by joinery"
#: Joinery pointing the agent at a better way to do the same thing (joinery.hook
#: REDIRECTED): the call was refused, but it is a quiet step, never a refusal row.
_JOINERY_REDIRECT = "redirected by joinery"
#: What an agent wraps a hook's refusal in ("PreToolUse:Read hook error: [uv run ...
#: joinery hook --agent claude]: "): never worth showing.
_HOOK_WRAPPER = re.compile(
    r"^\s*(?:PreToolUse|BeforeTool)(?::\S+)? hook error:\s*(?:\[[^\]]*\]:\s*)?"
)
_LONG_FILE = re.compile(r"(\S+) has \d+ lines \(\d+k characters\), too long")


def plain_reason(reason: str) -> str:
    """``reason`` without the agent's hook wrapper around Joinery's own words."""
    return _HOOK_WRAPPER.sub("", reason.strip(), count=1)


def needs_approval(reason: str) -> bool:
    """Whether ``reason`` is the agent's own "needs approval" refusal rather than
    Joinery's policy (a Joinery hook refusal never counts, whatever else it says)."""
    lowered = reason.lower()
    if _JOINERY_REFUSAL in lowered or _JOINERY_REDIRECT in lowered:
        return False
    return any(words in lowered for words in NEEDS_APPROVAL)


def redirected(reason: str) -> bool:
    """Whether ``reason`` is Joinery pointing the agent another way (a redirect),
    not a refusal: Joinery's policy refusals and Rule Zero stops never count."""
    lowered = reason.lower()
    return _JOINERY_REDIRECT in lowered and _JOINERY_REFUSAL not in lowered


def redirect_line(reason: str) -> str:
    """The trail's line for a redirected call: what the agent does instead."""
    lowered = reason.lower()
    if long := _LONG_FILE.search(reason):
        return f"{PurePosixPath(long.group(1)).name} is long: reading it in parts"
    if "recipe" in lowered and "doesn't exist" in lowered:
        return "Looking up the recipe another way"
    if "not a read-only tool" in lowered:
        return "Making the change through call_tool"
    return "Taking another way"


def skipped_line(tool: str) -> str:
    """The trail's line for a skipped call of ``tool``: a command, a search or a step."""
    if tool == "Bash":
        return SKIPPED.format("command")
    if tool in {"Grep", "Glob", "LS"}:
        return SKIPPED.format("search")
    return SKIPPED.format("step")


class Calls:
    """One turn's tool calls on the trail: each reported running when it starts and
    done or failed when it ends, under its id, with the same line."""

    def __init__(self, project: Path | None = None) -> None:
        #: The project folder: a call's absolute path inside it becomes its res:// path.
        self.project = project
        self._open: dict[str, Trail] = {}
        #: Calls that search, whose exit code 1 only means nothing matched.
        self._searches: set[str] = set()
        self._count = 0

    def start(self, call_id: str, name: str, arguments: object = None) -> Trail:
        """A call the agent ``name``d with ``arguments`` has started. An edit's line
        carries the text it writes (``diff``) for the running line only."""
        file, added, removed = edit_size(name, arguments)
        event = self.start_line(
            call_id,
            describe(name, arguments),
            file=file,
            added=added,
            removed=removed,
            path=named_path(name, arguments) or file,
        )
        if searches(name, arguments):
            self._searches.add(event.id)
        written = edit_diff(name, arguments) if file else ""
        if written:
            event = event.model_copy(update={"diff": written})
        made = work(name, arguments)
        if made:
            event = event.model_copy(update={"work": made})
        plan = plan_items(name, arguments)
        if plan:
            event = event.model_copy(update={"todos": plan})
        return event

    def start_line(
        self,
        call_id: str,
        text: str,
        *,
        file: str = "",
        added: int = 0,
        removed: int = 0,
        path: str = "",
    ) -> Trail:
        """A call already described (an ACP agent's own title) has started. ``path``
        (or else ``file``) is the file it names, as the agent gave it."""
        self._count += 1
        identifier = call_id or f"call-{self._count}"
        line = short(text) or "Working"
        linked = project_path(path or file, self.project)
        event = Trail(
            id=identifier,
            text=line,
            file=file_name(file),
            added=added,
            removed=removed,
            # Only a name the line shows becomes a link.
            path=linked if linked and file_name(linked) in line else "",
        )
        self._open[identifier] = event
        return event

    def end(self, call_id: str, ok: bool = True, result: object = None) -> Trail | None:
        """The call ``call_id`` ended; None for a call never reported started."""
        started = self._open.pop(call_id, None)
        searched = call_id in self._searches
        self._searches.discard(call_id)
        if started is None:
            return None
        if not ok and searched and shell_words.nothing_found(result):
            # A search that found nothing did its job: no matches is an answer.
            ok = True
        return started.model_copy(
            update={
                "state": "done" if ok else "failed",
                "picture": picture(result),
                "diff": "",
                "error": "" if ok else failure(result),
            }
        )

    def skip(self, call_id: str, tool: str = "", text: str = "") -> Trail | None:
        """The call ``call_id`` was refused by the agent's own permission layer for
        want of someone to approve it, or redirected by Joinery: its line ends
        quietly, saying so (``text``, or that it was skipped). None for a call
        never reported started."""
        started = self._open.pop(call_id, None)
        self._searches.discard(call_id)
        if started is None:
            return None
        return started.model_copy(
            update={
                "text": text or skipped_line(tool),
                "state": "skipped",
                "diff": "",
                "file": "",
                "added": 0,
                "removed": 0,
                "path": "",
            }
        )

    def end_all(self) -> list[Trail]:
        """Every call still open when the turn's stream ended, as done."""
        ended = [
            call.model_copy(update={"state": "done", "diff": ""})
            for call in self._open.values()
        ]
        self._open.clear()
        self._searches.clear()
        return ended


#: Joinery's own tools that change the project, and the board's tool for each.
_JOINERY_MAKES = {"edit_scene": "godot", "blockout": "godot", "grow_level": "godot"}
_ADDON_READONLY_TOOLS = {"factory_status", "job_status", "job_cancel"}


def _addon_makes(server: str, tool: str) -> bool:
    """True when an add-on MCP server call creates or refines an asset (not a status poll)."""
    if not server or server in {"joinery", "joinery-registry", "registry"}:
        return False
    low = tool.lower()
    return not (low in _ADDON_READONLY_TOOLS or low.endswith(("_status", "_list")))


def work(name: str, arguments: object = None) -> str:
    """What a call makes, for the app's Whiteboard (``Trail.work``): "code" for an
    edit or a write, the app's id for a call that works in a tool (including active
    generative/custom add-on MCP servers), "helper" for a subagent, "" for a call
    that only looks."""
    args = arguments if isinstance(arguments, dict) else {}
    key = tool_name(name).lower()
    if key in HELPERS:
        return "helper"
    if key in {"call_tool", "read_tool"} and isinstance(args.get("tool"), str):
        if key == "read_tool":
            return ""
        inner = args.get("arguments")
        server = str(args.get("server", "")).removeprefix("joinery-")
        tool = str(args["tool"])
        if tool in {"write_file", "edit_file", "create_file"}:
            return "code"
        if server == "godot":
            return "godot"
        if (server in {"", "joinery"}) and tool in _JOINERY_MAKES:
            return _JOINERY_MAKES[tool]
        if server in {"", "joinery"} and tool in JOINERY:
            return ""
        if server and server not in APPS and not _addon_makes(server, tool):
            return ""
        apps = _apps(server, tool, inner if isinstance(inner, dict) else {})
        if apps:
            return _board_tool(apps[0])
        if _addon_makes(server, tool):
            return _board_tool(server)
        return ""
    server = server_name(name).removeprefix("joinery-")
    if (
        server
        and server not in {"joinery", "joinery-registry", "registry"}
        and (server in APPS or _addon_makes(server, key))
    ):
        return _board_tool(server)
    if key in _JOINERY_MAKES:
        return _JOINERY_MAKES[key]
    if key in EDITS or key in WRITES or key == "apply_patch":
        return "code"
    return ""


def _board_tool(app: str) -> str:
    """An app's id as the board's tool glyphs name it."""
    return {"materialmaker": "material-maker"}.get(app, app)


#: An agent's plan item's state, in the board's words.
_PLAN_STATES = {
    "pending": "",
    "in_progress": "started",
    "completed": "done",
    "cancelled": "skipped",
}


def plan_items(name: str, arguments: object = None) -> tuple[dict[str, str], ...]:
    """The plan a plan call writes (Claude's TodoWrite, Codex's update_plan, Gemini's
    write_todos), as ``{"text", "state"}`` items; () for any other call."""
    args = arguments if isinstance(arguments, dict) else {}
    if tool_name(name).lower() not in PLANS:
        return ()
    items = args.get("todos")
    if not isinstance(items, list):
        items = args.get("plan")
    if not isinstance(items, list):
        return ()
    out: list[dict[str, str]] = []
    for item in items[:50]:
        if not isinstance(item, dict):
            continue
        text = item.get("content") or item.get("step") or item.get("description") or ""
        if not str(text).strip():
            continue
        state = str(item.get("status", "")).lower()
        out.append({"text": short(str(text)), "state": _PLAN_STATES.get(state, "")})
    return tuple(out)


def searches(name: str, arguments: object = None) -> bool:
    """True when the call ``name`` searches (a grep tool, or a shell grep/rg/find)."""
    args = arguments if isinstance(arguments, dict) else {}
    key = tool_name(name).lower()
    if key in SEARCHES:
        return True
    if key in SHELLS:
        return shell_words.searches(args.get("command") or args.get("cmd") or "")
    return False


def thinking(text: str) -> Trail | None:
    """A thought between the steps as a trail line; None when it says nothing."""
    line = thought(text)
    return Trail(text=line, note="thought", state="done") if line else None


def short(text: str, width: int = WIDTH) -> str:
    """``text`` on one line, cut to ``width`` with an ellipsis."""
    line = " ".join(str(text).split())
    return line if len(line) <= width else line[: width - 1].rstrip() + "…"


def tool_name(name: str) -> str:
    """A provider's tool name without its server prefix ("mcp__joinery__call_tool",
    "joinery.call_tool", "joinery__call_tool" -> "call_tool")."""
    bare = str(name).strip()
    if bare.startswith("mcp__"):
        bare = bare.split("__", 2)[-1]
    for separator in ("__", "."):
        if separator in bare:
            bare = bare.rsplit(separator, 1)[-1]
    return bare


def server_name(name: str) -> str:
    """The server of a prefixed tool name ("mcp__blender__apply_scale" -> "blender")."""
    bare = str(name).strip()
    if bare.startswith("mcp__"):
        parts = bare.split("__")
        return parts[1] if len(parts) > 2 else ""
    return ""


def words(name: str) -> str:
    """A tool or operation name in words ("set_material_value" -> "set material value")."""
    spaced = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", str(name))
    return " ".join(spaced.replace("_", " ").replace("-", " ").split()).lower()


#: A Windows drive ("C:/" once its backslashes read as slashes).
_DRIVE = re.compile(r"^[A-Za-z]:/")


def slashed(path: str) -> str:
    """``path`` with Windows backslashes read as slashes, so one path reads the same
    whichever system the agent runs on."""
    return path.replace("\\", "/")


def _is_absolute(text: str) -> bool:
    return text.startswith("/") or bool(_DRIVE.match(text))


def file_name(path: object) -> str:
    """A path's last part ("res://game/level.gd" -> "level.gd", "C:\\a\\b.gd" -> "b.gd")."""
    text = slashed(str(path or "").strip()).rstrip("/")
    return PurePosixPath(text.removeprefix("res://")).name if text else ""


def named_path(name: str, arguments: object = None) -> str:
    """The file a call names in its arguments ("" when none), as the agent gave it."""
    args = arguments if isinstance(arguments, dict) else {}
    if tool_name(name).lower() in {"call_tool", "read_tool"} and isinstance(
        args.get("arguments"), dict
    ):
        return _path(args["arguments"])
    return _path(args)


def project_path(path: str, project: Path | None = None) -> str:
    """``path`` as a res:// path when it is in the project: res:// as it is, a relative
    path from the project folder (where the agent works), an absolute one inside
    ``project``; "" for anything else."""
    text = slashed(str(path or "").strip())
    if not text or "\n" in text or "://" in text.removeprefix("res://"):
        return ""
    pure = PurePosixPath(text.removeprefix("res://"))
    if _is_absolute(text.removeprefix("res://")):
        if text.startswith("res://") or project is None:
            return ""
        try:
            inside = Path(os.path.realpath(text)).relative_to(os.path.realpath(project))
        except ValueError:
            return ""
        pure = PurePosixPath(inside.as_posix())
    parts = [part for part in pure.parts if part != "."]
    if not parts or ".." in parts:
        return ""
    return "res://" + "/".join(parts)


def describe(name: str, arguments: object = None) -> str:
    """The line for one tool call: ``name`` as the agent called it, with its
    ``arguments`` (a dict, or anything else when the provider gives none)."""
    args = arguments if isinstance(arguments, dict) else {}
    bare = tool_name(name)
    key = bare.lower()
    if key in {"call_tool", "read_tool"} and isinstance(args.get("tool"), str):
        inner = args.get("arguments")
        return app_line(
            str(args.get("server", "")),
            str(args["tool"]),
            inner if isinstance(inner, dict) else {},
        )
    server = server_name(name)
    if server and server != "joinery" and server in APPS:
        return app_line(server, bare, args)
    if bare in JOINERY:
        return short(_fill(JOINERY[bare], args))
    path = _path(args)
    if key in READS:
        return short(f"Reading {file_name(path)}" if path else "Reading a file")
    if key in SEARCHES:
        pattern = args.get("pattern") or args.get("query") or args.get("regex")
        return short(
            f"Searching the code for {shell_words.pattern_words(str(pattern))}"
            if pattern
            else "Searching the code"
        )
    if key in LISTS:
        where = args.get("pattern") or args.get("path") or args.get("dir_path")
        return short(f"Looking through {where}" if where else "Looking through files")
    if key in EDITS or key == "apply_patch":
        named = path or _patch_file(args)
        return short(f"Editing {file_name(named)}" if named else "Editing a file")
    if key in WRITES:
        return short(f"Writing {file_name(path)}" if path else "Writing a file")
    if key in SHELLS:
        return command_line(
            args.get("command") or args.get("cmd") or args.get("CommandLine") or ""
        )
    if key in FETCHES:
        url = str(args.get("url") or args.get("Url") or args.get("prompt") or "")
        host = re.sub(r"^\w+://", "", url).split("/", 1)[0]
        return short(f"Reading {host}" if host else "Reading a web page")
    if key in WEB_SEARCHES:
        query = args.get("query") or ""
        return short(f"Searching the web for {query}" if query else "Searching the web")
    if key in PLANS:
        return "Updating the plan"
    if key in HELPERS:
        what = args.get("description") or args.get("prompt") or args.get("Prompt") or ""
        return short(f"Asking a helper: {what}" if what else "Asking a helper")
    return short(words(bare).capitalize() or "Working")


def app_line(server: str, tool: str, arguments: dict[str, Any]) -> str:
    """A call to one of the project's tools: "Modelling the mug in Blender: bevel,
    2 segments", "Reading level.gd" (Godot's own file tools read like the agent's)."""
    if server == "godot":
        path = _path(arguments)
        if tool in {"read_file", "get_file", "view_file"} and path:
            return short(f"Reading {file_name(path)}")
        if tool in {"write_file", "edit_file", "create_file"} and path:
            return short(f"Editing {file_name(path)}")
        return short(words(tool).capitalize() + " in Godot")
    if server == "joinery" and tool in JOINERY:
        return short(_fill(JOINERY[tool], arguments))
    apps = _apps(server, tool, arguments)
    app = APPS.get(apps[0], apps[0].replace("-", " ").title()) if apps else ""
    verb = OP_VERBS.get(tool) or (APP_VERBS.get(apps[0], "Working") if apps else "")
    subject = _subject(arguments)
    detail = _detail(tool, arguments)
    if not app:
        head = words(tool).capitalize()
        return short(f"{head}: {subject}" if subject else head)
    line = f"{verb} {subject} in {app}" if subject else f"{verb} in {app}"
    return short(f"{line}: {detail}" if detail else line)


def command_line(command: object) -> str:
    """A shell command as a line: what it is for, in words (bridge.shell_words)."""
    return shell_words.command_line(command)


def thought(text: str) -> str:
    """A short thinking or plan snippet: its first sentence, markdown taken out."""
    plain = re.sub(r"[*_`#>]+", "", str(text))
    plain = " ".join(plain.split())
    if not plain:
        return ""
    first = re.split(r"(?<=[.!?])\s", plain, maxsplit=1)[0]
    return short(first, THOUGHT_WIDTH)


def edit_size(name: str, arguments: object = None) -> tuple[str, int, int]:
    """The file an edit call changes and its lines added and removed; ("", 0, 0) for
    a call that edits nothing it says."""
    args = arguments if isinstance(arguments, dict) else {}
    key = tool_name(name).lower()
    if key == "call_tool" and isinstance(args.get("arguments"), dict):
        inner: dict[str, Any] = args["arguments"]
        if str(args.get("tool", "")) in {"write_file", "edit_file"}:
            return _edited(_path(inner), inner)
        return "", 0, 0
    if key == "apply_patch":
        patch = str(args.get("input") or args.get("patch") or "")
        return _patch_file(args), *diff_size(patch)
    if key in EDITS or key in WRITES:
        return _edited(_path(args), args)
    return "", 0, 0


#: The most of an edit's diff a trail line carries: enough to watch code being
#: written, never a whole large file.
DIFF_LINES = 200
DIFF_CHARS = 16_000


def edit_diff(name: str, arguments: object = None) -> str:
    """The text an edit call writes, as a unified diff capped at ``DIFF_LINES``
    lines and ``DIFF_CHARS`` characters; "" for a call that edits nothing it says.
    Built from the call's own arguments (Edit and MultiEdit old/new strings, a
    whole file written, an ``apply_patch`` patch), so no file is read."""
    args = arguments if isinstance(arguments, dict) else {}
    key = tool_name(name).lower()
    if key == "call_tool" and isinstance(args.get("arguments"), dict):
        if str(args.get("tool", "")) not in {"write_file", "edit_file"}:
            return ""
        args, key = args["arguments"], "edit_file"
    if key == "apply_patch":
        return _cap(str(args.get("input") or args.get("patch") or "").splitlines())
    if key not in EDITS and key not in WRITES:
        return ""
    path = _path(args) or "file"
    pairs: list[tuple[str, str]] = []
    if isinstance(args.get("edits"), list):
        pairs = [
            (
                str(e.get("old_string", e.get("old", ""))),
                str(e.get("new_string", e.get("new", ""))),
            )
            for e in args["edits"]
            if isinstance(e, dict)
        ]
    elif isinstance(args.get("patch"), list):
        pairs = [
            (str(p.get("old", "")), str(p.get("new", "")))
            for p in args["patch"]
            if isinstance(p, dict)
        ]
    else:
        old = args.get("old_string", args.get("old_str", args.get("old_text")))
        new = args.get("new_string", args.get("new_str", args.get("new_text")))
        if old is not None or new is not None:
            pairs = [(str(old or ""), str(new or ""))]
        else:
            content = args.get("content", args.get("file_text"))
            if isinstance(content, str):
                pairs = [("", content)]
    lines: list[str] = []
    for old, new in pairs:
        hunk = list(
            difflib.unified_diff(
                old.splitlines(),
                new.splitlines(),
                f"a/{path}",
                f"b/{path}",
                lineterm="",
            )
        )
        lines.extend(hunk if not lines else hunk[2:])
    return _cap(lines)


def _cap(lines: list[str]) -> str:
    out: list[str] = []
    size = 0
    for line in lines[:DIFF_LINES]:
        size += len(line) + 1
        if size > DIFF_CHARS:
            break
        out.append(line)
    return "\n".join(out)


def diff_size(diff: str) -> tuple[int, int]:
    """Lines added and removed in a unified diff."""
    added = removed = 0
    for line in str(diff).splitlines():
        if line.startswith(("+++", "---")):
            continue
        if line.startswith("+"):
            added += 1
        elif line.startswith("-"):
            removed += 1
    return added, removed


def text_size(old: str, new: str) -> tuple[int, int]:
    """Lines added and removed going from ``old`` to ``new``."""
    added = removed = 0
    for line in difflib.ndiff(str(old).splitlines(), str(new).splitlines()):
        if line.startswith("+ "):
            added += 1
        elif line.startswith("- "):
            removed += 1
    return added, removed


def picture(result: object) -> str:
    """The first picture path a tool's result names ("" when none): a render or a
    texture that just landed."""
    for text in _texts(result):
        found = _PICTURE.search(text)
        if found:
            return found.group(1)
    return ""


#: Wrappers around a tool's own error that say nothing about why it failed.
_ERROR_WRAPPERS = re.compile(
    r"^(?:Error executing tool \S+:\s*|\S+ did not complete the document operation:\s*|Error:\s*)+",
    re.IGNORECASE,
)


def failure(result: object, limit: int = 160) -> str:
    """Why a call failed, from its result: the first non-empty line of its error, without
    the wrappers around it ("Error executing tool …:"), at most ``limit`` characters.
    "" when the result says nothing."""
    if isinstance(result, dict):
        # A content block: its text, never its "type".
        result = result.get("text", {k: v for k, v in result.items() if k != "type"})
    if isinstance(result, list):
        for part in result:
            if said := failure(part, limit):
                return said
        return ""
    for text in _texts(result):
        for raw in text.splitlines():
            line = _ERROR_WRAPPERS.sub("", raw.strip()).strip()
            if line:
                return line if len(line) <= limit else line[: limit - 1].rstrip() + "…"
    return ""


def _texts(result: object) -> list[str]:
    if isinstance(result, str):
        return [result]
    if isinstance(result, dict):
        found: list[str] = []
        for value in result.values():
            found += _texts(value)
        return found
    if isinstance(result, list):
        found = []
        for value in result:
            found += _texts(value)
        return found
    return []


def _edited(path: str, args: dict[str, Any]) -> tuple[str, int, int]:
    if not path:
        return "", 0, 0
    if isinstance(args.get("edits"), list):
        added = removed = 0
        for edit in args["edits"]:
            if isinstance(edit, dict):
                more, fewer = text_size(
                    str(edit.get("old_string", edit.get("old", ""))),
                    str(edit.get("new_string", edit.get("new", ""))),
                )
                added, removed = added + more, removed + fewer
        return path, added, removed
    if isinstance(args.get("patch"), list):
        added = removed = 0
        for pair in args["patch"]:
            if isinstance(pair, dict):
                more, fewer = text_size(
                    str(pair.get("old", "")), str(pair.get("new", ""))
                )
                added, removed = added + more, removed + fewer
        return path, added, removed
    old = args.get("old_string", args.get("old_str", args.get("old_text")))
    new = args.get("new_string", args.get("new_str", args.get("new_text")))
    if old is not None or new is not None:
        return path, *text_size(str(old or ""), str(new or ""))
    content = args.get("content", args.get("file_text"))
    if isinstance(content, str):
        return path, len(content.splitlines()), 0
    return path, 0, 0


def _path(args: dict[str, Any]) -> str:
    for key in (
        "file_path",
        "filePath",
        "path",
        "absolute_path",
        "notebook_path",
        "target_file",
        "file",
        "Path",
    ):
        value = args.get(key)
        if isinstance(value, str) and value:
            return value
    paths = args.get("paths")
    if isinstance(paths, list) and paths:
        return str(paths[0])
    return ""


def _patch_file(args: dict[str, Any]) -> str:
    patch = str(args.get("input") or args.get("patch") or "")
    found = re.search(r"^\*\*\* (?:Update|Add) File: (.+)$", patch, re.MULTILINE)
    if found:
        return found.group(1).strip()
    found = re.search(r"^\+\+\+ (?:b/)?(.+)$", patch, re.MULTILINE)
    return found.group(1).strip() if found else ""


def _apps(server: str, tool: str, arguments: dict[str, Any]) -> tuple[str, ...]:
    if server in APPS and server != "joinery":
        return (server,)
    try:
        from joinery.gateway import op_apps

        apps = op_apps(tool, arguments)
    except Exception:  # noqa: BLE001 - the words never stop the work they describe
        apps = ()
    return apps or ((server,) if server and server != "joinery" else ())


def _subject(arguments: dict[str, Any]) -> str:
    """What the call works on, in words ("art/props/mug.blend" -> "the mug")."""
    for key in ("source", "model", "path", "image", "graph", "document", "name"):
        value = arguments.get(key)
        if isinstance(value, str) and value.strip():
            stem = PurePosixPath(slashed(value).removeprefix("res://")).stem
            return "the " + words(stem) if stem else ""
    return ""


def _detail(tool: str, arguments: dict[str, Any]) -> str:
    """The operations a call runs and its few numbers ("bevel, 2 segments")."""
    steps = arguments.get("steps")
    if isinstance(steps, list) and steps:
        names = [
            words(str(step.get("op", "")))
            for step in steps
            if isinstance(step, dict) and step.get("op")
        ]
        shown = ", ".join(names[:3])
        return shown + (f" and {len(names) - 3} more" if len(names) > 3 else "")
    parts = [words(str(arguments.get("op") or arguments.get("operation") or tool))]
    for key, value in arguments.items():
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        number = f"{value:g}" if isinstance(value, float) else str(value)
        parts.append(f"{number} {words(key)}")
        if len(parts) == 3:
            break
    return ", ".join(part for part in parts if part)


def _fill(template: str, arguments: dict[str, Any]) -> str:
    """``template`` with each ``{arg}`` from the call; a line whose arg is missing
    keeps only what comes before it."""
    line = template
    for field in re.findall(r"\{(\w+)\}", template):
        value = arguments.get(field)
        if isinstance(value, str) and value.strip():
            shown = file_name(value) if field == "path" else value
            line = line.replace("{" + field + "}", shown)
        else:
            line = re.split(r"[:\s]*(?:for |of |at )?\{" + field + r"\}", line)[0]
    return line.strip()
