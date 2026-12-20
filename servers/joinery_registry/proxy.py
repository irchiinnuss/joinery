"""Provider-neutral MCP tools that connect to the current editor's project gateway."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Annotated, Any, Literal

from mcp.server import MCPServer
from mcp.types import CallToolResult, ImageContent, TextContent, ToolAnnotations
from pydantic import BaseModel, BeforeValidator, Field

from joinery import chat_attachments, project_search, read_access, roles
from joinery.blockout.layout import Layout
from joinery.editor_ops import SceneEdit
from joinery.gateway_rpc import rpc
from servers.errors import tool_errors


class ReviewNoteArgument(BaseModel):
    """One finding of a review."""

    severity: Literal["info", "warn", "block"]
    text: Annotated[str, Field(min_length=1, max_length=4000)]
    file: str | None = None
    rule: (
        Literal["request", "art_bible", "brief", "broken", "work_lost", "other"] | None
    ) = None


class DoneWhenArgument(BaseModel):
    """One item of a to-do's "done when": what done means, and what checks it."""

    text: Annotated[str, Field(min_length=1, max_length=1000)]
    kind: Literal["reach", "no_errors", "test", "check", "replay", "look"] = "look"
    target: Annotated[str, Field(max_length=200)] | None = None
    seconds: Annotated[float, Field(ge=10, le=300)] | None = None


class StepArgument(BaseModel):
    """One step of a to-do: the short line the user sees and what the build needs."""

    title: Annotated[str, Field(min_length=1, max_length=1000)]
    detail: Annotated[str, Field(max_length=4000)] | None = None


class DesignEvidenceArgument(BaseModel):
    """One place in the project a design finding rests on."""

    path: Annotated[str, Field(min_length=1, max_length=300)]
    line: Annotated[int, Field(ge=0)] = 0
    node: Annotated[str, Field(max_length=200)] = ""
    quote: Annotated[str, Field(max_length=300)] = ""


class DesignFindingArgument(BaseModel):
    """One design finding: what breaks the game or goes against its own brief."""

    severity: Literal["high", "medium", "low"]
    title: Annotated[str, Field(min_length=1, max_length=140)]
    player: Annotated[str, Field(min_length=1, max_length=400)]
    why: Annotated[str, Field(min_length=1, max_length=600)]
    basis: Literal["brief", "gdd", "broken"]
    evidence: Annotated[list[DesignEvidenceArgument], Field(min_length=1, max_length=6)]
    fix: Annotated[str, Field(max_length=600)] = ""


class InputStepArgument(BaseModel):
    """One timed input to the running game."""

    do: Literal["tap", "hold", "release", "wait"]
    action: Annotated[str, Field(max_length=80)] | None = None
    key: Annotated[str, Field(max_length=32)] | None = None
    button: Annotated[int, Field(ge=0, le=20)] | None = None
    axis: Annotated[int, Field(ge=0, le=9)] | None = None
    value: Annotated[float, Field(ge=-1, le=1)] = 1.0
    device: Annotated[int, Field(ge=0, le=7)] = 0
    seconds: Annotated[float, Field(ge=0, le=10)] | None = None


def _with_picture(data: dict[str, Any], path: str) -> CallToolResult:
    result = CallToolResult(content=[TextContent(type="text", text=json.dumps(data))])
    if path:
        try:
            media, encoded = chat_attachments.encoded(Path(path))
        except (OSError, ValueError):
            return result
        result.content.append(ImageContent(type="image", data=encoded, mime_type=media))
    return result


class VariantOverrideArgument(BaseModel):
    """One property a scene variant sets on a node of its base."""

    node: Annotated[str, Field(max_length=200)] = "."
    property: Annotated[str, Field(min_length=1, max_length=120)]
    value: str | float | bool


#: The server's instructions: the same bytes for every agent of a role.
WRITER_INSTRUCTIONS = (
    "discover_tools finds connected tools with their arguments; tool_schema gives a full schema when those are unclear. "
    "read_tool runs a read-only tool (several at once); call_tool runs the rest. "
    "Mutations are staged; call submit_for_review when the change is complete. "
    "Never claim staged changes are accepted or saved."
)
READER_INSTRUCTIONS = (
    "discover_tools finds connected tools with their arguments; tool_schema gives a full schema when those are unclear. "
    "This agent only reads: read_tool (and call_tool) reach read-only project tools."
)


def _project_result(data: dict[str, Any]) -> CallToolResult:
    """A project tool's result as the gateway sent it, with Joinery's notes."""
    result = CallToolResult.model_validate(data)
    if "details" in data:
        result.content.append(
            TextContent(type="text", text="Joinery: " + json.dumps(data["details"]))
        )
    if "joinery" in data:
        result.content.append(
            TextContent(type="text", text="Joinery: " + str(data["joinery"]))
        )
    return result


def _target(
    server: str, tool: str, name: str, arguments: dict[str, Any] | str | None
) -> dict[str, Any]:
    """call_tool and read_tool's request, in the spelling the policy hook judged
    (``read_access.call_target``); a call naming no tool or server is refused with
    what to pass."""
    values: dict[str, Any] = {"server": server, "tool": tool, "arguments": arguments}
    if name:
        values["name"] = name
    target = read_access.call_target(values)
    missing = read_access.missing_target(target)
    if missing:
        raise ValueError(missing)
    if target.get("arguments") is None:
        target["arguments"] = {}
    return {k: target[k] for k in ("server", "tool", "arguments")}


def _unset(value: Any) -> Any:
    """An empty string, the old way to leave a choice to the project, reads as None."""
    return value or None


#: Optional choices offer no empty string: Gemini's API refuses a request whose
#: tool enum holds one, which failed every turn of an agent on a Gemini model. An
#: empty string is still accepted from callers that send it.
PerfTarget = Annotated[
    Literal["high", "mid", "low", "steam-deck", "web"] | None,
    BeforeValidator(_unset),
]
LevelMode = Annotated[
    Literal["3d", "2d-topdown", "2d-side"] | None, BeforeValidator(_unset)
]


def make_server(
    socket: Path, role: str | None = None, *, hide_focused_gameplay: bool = False
) -> MCPServer[Any]:
    """The proxy's tools. With ``role`` (joinery.roles), only what that role may call
    is listed, so a read-only agent never carries a writer's schemas; None lists all."""
    reader = role is not None and roles.spec(role).read_only
    server: MCPServer[Any] = MCPServer(
        "joinery-registry",
        instructions=READER_INSTRUCTIONS if reader else WRITER_INSTRUCTIONS,
    )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def discover_tools(query: str = "") -> dict[str, Any]:
        """Find installed and connected project tools by purpose, with each tool's arguments (name: type, * required), readiness and missing-tool reasons."""
        return await rpc(socket, "inventory", {"query": query})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def tool_schema(server: str, tool: str) -> dict[str, Any]:
        """The full MCP input schema of a project tool, when the arguments discover_tools lists are not enough."""
        return await rpc(socket, "schema", {"server": server, "tool": tool})

    @server.tool()
    @tool_errors
    async def edit_scene(edit: SceneEdit) -> dict[str, Any]:
        """Preview native changes in the current live Godot editor, including unsaved scenes. Reusable create/delete/duplicate/rename/reparent/property operations. Uses stable context identities. instantiate_scene places a model by its res:// path, also one you made earlier in this change: it is reviewed together with the model, in one change. To swap a placeholder, pass replace (the placeholder's identity; the model takes its parent and transform) and fit_size true to keep its size. To put it on something (a mug on a table), pass on (that node's identity): it rests on the node's top, centred, under the node's parent; at [x, z] shifts it in metres, as_child true puts it under the node. On an instanced scene (a placed model or .tscn, or a node inside one) it always goes beside the instance, under the instance's parent. Node names: letters, digits, underscores; never '#', '.', ':', '@', '/', '"' or '%'. The user accepts or rejects; never claim it is saved."""
        return await rpc(socket, "editor_edit", edit.model_dump(mode="json"))

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def inspect_editor(
        node: Annotated[str, Field(max_length=300)] = "",
    ) -> dict[str, Any]:
        """Read the current project's live editor scene as an outline (one line per node: path, type, position, script), node identities, selection and unsaved scene context. Use these identities for edit_scene. node: a node's id, path or name to get its properties. Saved-file MCP tools and game_* runtime tools are different targets."""
        return await rpc(socket, "editor_context", {"node": node} if node else {})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def details(
        ref: Annotated[str, Field(max_length=20)],
        path: Annotated[str, Field(max_length=300)] = "",
        offset: Annotated[int, Field(ge=0)] = 0,
        paths: Annotated[
            list[Annotated[str, Field(max_length=300)]], Field(max_length=8)
        ]
        | None = None,
    ) -> dict[str, Any]:
        """Read more of a long tool result that came back as a summary (it has details.ref). path: one part of it, keys and list indexes joined by '/' ('content/0/text', 'problems/12'). paths: up to 8 parts at once in one call ('problems/0/message', 'problems/1/message'). offset: the line to start from (next_offset of the last page). Ask only for what you need."""
        params: dict[str, Any] = {"ref": ref, "path": path, "offset": offset}
        if paths:
            params["paths"] = paths
        return await rpc(socket, "details", params)

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def search_project(
        pattern: Annotated[str, Field(max_length=300)] = "",
        path: Annotated[str, Field(max_length=300)] = "",
        glob: Annotated[str, Field(max_length=200)] = "",
        regex: bool = True,
        ignore_case: bool = False,
        # A larger limit is cut to the cap rather than refused.
        limit: Annotated[int, Field(ge=1)] = project_search.DEFAULT_LIMIT,
        query: Annotated[str, Field(max_length=300)] = "",
    ) -> dict[str, Any]:
        """Search the project's text files (scripts, scenes, resources, docs, settings) for a regex or plain text; returns matching lines grouped by file ('line: text' under each path, with how many more each file has), at most 60. path: a folder or file; glob: '*.gd'. Your change's own edits included. Use it before reading files."""
        pattern = pattern or query
        if not pattern:
            raise ValueError("Give a pattern to search for.")
        return await rpc(
            socket,
            "search",
            {
                "pattern": pattern,
                "path": path,
                "glob": glob,
                "regex": regex,
                "ignore_case": ignore_case,
                "limit": limit,
            },
        )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def find_recipe(
        request: Annotated[str, Field(max_length=400)] = "",
        limit: Annotated[int, Field(ge=1, le=5)] = 3,
        recipe: Annotated[str, Field(max_length=300)] = "",
    ) -> dict[str, Any]:
        """Before making a new asset: find this project's accepted recipes closest to the request (by what they made, their notes, operations and parameters), so you can start from one and change its parameters. Returns each recipe's file, op log script, outputs, operations and parameters. recipe: a recipe id, recipes/ path or output path instead of a request, for a short summary of that recipe's operations (names, counts, targets, the last few as written); use it rather than reading the op log. Changes nothing."""
        params: dict[str, Any] = {"request": request, "limit": limit}
        if recipe:
            params["recipe"] = recipe
        return await rpc(socket, "find_recipe", params)

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def view_editor() -> CallToolResult:
        """See the editor's current 3D or 2D viewport exactly as the user sees it, with the camera position. Use it when the user asks you to look at something. The screenshot is context only, never an asset."""
        data = await rpc(socket, "editor_view", {})
        media, encoded = chat_attachments.encoded(Path(str(data["path"])))
        return CallToolResult(
            content=[
                ImageContent(type="image", data=encoded, mime_type=media),
                TextContent(type="text", text=json.dumps(data)),
            ]
        )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def inspect_game(
        node: Annotated[str, Field(max_length=300)] = "",
        properties: Annotated[list[str], Field(max_length=12)] | None = None,
        tree: bool | None = None,
        ui: bool = False,
        screenshot: bool = False,
    ) -> CallToolResult:
        """Look into the game running for this agent (started with godot run_project): its scene tree (tree, the default without a node), one node's details (node, a path like /root/Main/Player) and properties of it (properties: names like position, health), the visible UI (ui) and a screenshot (screenshot). Only reads; the running game is not the project, nothing is saved, and a screenshot is context only, never an asset."""
        params: dict[str, Any] = {
            "node": node,
            "properties": properties or [],
            "ui": ui,
            "screenshot": screenshot,
        }
        if tree is not None:
            params["tree"] = tree
        data = await rpc(socket, "inspect_game", params)
        return _with_picture(data, str(data.get("screenshot", "") or ""))

    @server.tool()
    @tool_errors
    async def drive_game(
        steps: Annotated[list[InputStepArgument], Field(min_length=1, max_length=64)],
        screenshot_after: bool = False,
    ) -> CallToolResult:
        """Play the game running for this agent with timed input, in order: each step names one input (action: an input-map action like jump; key: a key like Space; button: a gamepad button index; axis: a stick axis index with value -1..1; device: the gamepad) and does tap (press, hold for seconds, default 0.1, release), hold (press and keep it down, then wait seconds; a later release lets go), release, or wait (seconds). Up to 64 steps and 30 seconds; whatever is still held at the end is released. Returns when each input landed against its plan. screenshot_after: a picture once it's done (context only). Changes no file."""
        data = await rpc(
            socket,
            "drive_game",
            {
                "steps": [s.model_dump(exclude_none=True) for s in steps],
                "screenshot_after": screenshot_after,
            },
        )
        return _with_picture(data, str(data.get("screenshot", "") or ""))

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def inspect_in_parallel(tasks: list[dict[str, str]]) -> dict[str, Any]:
        """Delegate one or two independent read-only inspection/validation questions to fast specialist agents. Each task has name and question. No edits or nested delegation; use the main agent for all changes. Results can fail independently and must be checked."""
        return await rpc(socket, "delegate", {"tasks": tasks})

    @server.tool()
    @tool_errors
    async def submit_for_review(
        summary: Annotated[str, Field(min_length=1, max_length=160)],
        facts: Annotated[list[str], Field(max_length=3)] | None = None,
        done: Annotated[list[str], Field(max_length=8)] | None = None,
        guessed: Annotated[list[str], Field(max_length=4)] | None = None,
        not_as_asked: Annotated[list[str], Field(max_length=4)] | None = None,
    ) -> dict[str, Any]:
        """Hand your finished change to Joinery. Joinery checks it (art bible rules, Godot import, missing res:// files, asset provenance, project tests). status 'in_review': the user now sees it; make no more changes this turn. 'failed' and not final: fix every problem listed and submit again (attempts_left). 'needs_user', or final: stop and tell the user plainly what failed. summary: one short line in the user's words naming what changed. facts: optional, up to 3 tiny plain phrases of what visibly changed, with numbers when known ('door 20% wider', 'wood darker'). done: each part of the user's request and what you did about it, one short line each ('Made the mug in Blender', 'Put it on Table in kitchen.tscn'); a part you couldn't do is listed too, saying so, never dropped. The request's card shows the list. guessed: optional, what you assumed that the user didn't say, one short line each ('Made it oak; no wood was named'). not_as_asked: optional, where you departed from the request and why, one short line each ('Door 1.2 m, not 3 m: the wall is only 2.5 m high'); a change with one waits for the user. Fill both honestly and briefly; leave them empty when there's nothing to say. notes in the result: say them in your reply."""
        return await rpc(
            socket,
            "submit",
            {
                "summary": summary,
                "facts": facts or [],
                "done": done or [],
                "guessed": guessed or [],
                "not_as_asked": not_as_asked or [],
            },
        )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def precheck() -> dict[str, Any]:
        """Run the checks submit_for_review runs (protected files, missing res:// files, objects built from placeholder shapes, asset provenance, dependencies, art bible rules, Godot import, project tests) on your change as it is now, without submitting: no reviewer, no submit attempt used, nothing changed. status 'clean', 'problems', 'needs_user' (stop and tell the user), 'nothing_to_check' or 'error'. Each problem has items {rule, file, node, measured, expected, fix}: fix them, then submit. Call it once before submit_for_review when your change touched assets, scenes or code."""
        return await rpc(socket, "precheck", {})

    @server.tool()
    @tool_errors
    async def propose_todo(
        steps: Annotated[list[StepArgument | str], Field(min_length=1, max_length=8)],
        done_when: Annotated[list[DoneWhenArgument], Field(max_length=6)] | None = None,
        after: Annotated[list[list[int]], Field(max_length=8)] | None = None,
    ) -> dict[str, Any]:
        """For a request that takes several steps, before changing anything: show the user your to-do. steps: 1 to 8 {title, detail}: title a short line in the user's words (8 words at most, 'Mower: pull-cord handle and fuel cap'), detail what building it needs (names, sizes, files, placement), shown when the user opens the step; a step said twice is kept once. done_when: up to 6 items that say when the request is done, each checked by Joinery after your change passes its checks, with its result shown in the review; a failed item comes back to you once to fix. Each item is {text, kind, target?, seconds?}: kind 'reach' (target: a place named like its node, 'key room'; the playtest bot must get there), 'no_errors' (seconds of play with no crash or script error, default 60), 'test' (target: the res:// test you write in the change, e.g. that the door opens when the lever is pulled: a GUT test when the project has GUT, otherwise res://tests/test_<name>.gd extending SceneTree that checks in _initialize() and calls quit(0) on pass, or prints 'FAIL: <why>' and calls quit(1); both run with the project's tests), 'check' (target: tests, godot_import, art_bible, references, provenance or dependencies), or 'look' (only the user can judge). after: optional, one list per step of the earlier step numbers it needs done first ([] for a step that needs nothing, such as a second separate model); omitted, each step needs the one before. status 'waiting_for_go': end your turn now without changing anything; the user's Go starts the work. status 'running_steps': Joinery runs the independent steps as parallel tasks; end your turn now, you hear back when they are done. status 'go': carry on. Skip it for small, one-step requests."""
        return await rpc(
            socket,
            "propose_todo",
            {
                "steps": [
                    step.model_dump(exclude_none=True)
                    if isinstance(step, StepArgument)
                    else step
                    for step in steps
                ],
                "done_when": [
                    item.model_dump(exclude_none=True) for item in done_when or []
                ],
                **({"after": after} if after is not None else {}),
            },
        )

    @server.tool()
    @tool_errors
    async def todo_step(
        step: Annotated[int, Field(ge=1, le=8)],
        state: Literal["started", "done", "skipped"],
        note: Annotated[str, Field(max_length=2000)] | None = None,
    ) -> dict[str, Any]:
        """While building your to-do after Go: say a step (its number) is 'started', 'done' or 'skipped' (note: why, one line; past 160 characters it is cut short). The user's to-do card checks it off at once."""
        return await rpc(
            socket,
            "todo_step",
            {"step": step, "state": state, **({"note": note} if note else {})},
        )

    @server.tool()
    @tool_errors
    async def start_task(
        title: Annotated[str, Field(min_length=1, max_length=80)],
        request: Annotated[str, Field(min_length=1, max_length=4000)],
        targets: list[str] | None = None,
    ) -> dict[str, Any]:
        """Hand an independent part of the user's request to a parallel agent. It works in its own staged change on different files (another asset, another scene) and the user reviews its change separately. request must be complete on its own: the task does not see this conversation. targets: project paths the task will create or change (res://… or relative); they are reserved for it. Returns the task id. Don't split dependent steps or work on the same files; tasks can't start tasks."""
        return await rpc(
            socket,
            "start_task",
            {"title": title, "request": request, "targets": targets or []},
        )

    @server.tool()
    @tool_errors
    async def start_variants(
        title: Annotated[str, Field(min_length=1, max_length=80)],
        request: Annotated[str, Field(min_length=1, max_length=4000)],
        directions: Annotated[list[str], Field(min_length=2, max_length=4)],
        targets: list[str] | None = None,
    ) -> dict[str, Any]:
        """Make the user's request a few different ways side by side, one parallel agent per direction, so the user can compare and keep one. Only when the user asked for options or accepted your offer. request must be complete on its own. directions: 2 to 4 short, clearly different notes ('chunky and worn', 'slim and clean'). targets: project paths every way will change. The user picks one way and the others are discarded; don't make the request yourself as well."""
        return await rpc(
            socket,
            "start_variants",
            {
                "title": title,
                "request": request,
                "directions": directions,
                "targets": targets or [],
            },
        )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def task_status(id: str) -> dict[str, Any]:
        """How a parallel task started with start_task is doing: state (working, in_review, accepted, discarded, done, failed, stopped), its current step, and its change. Check now and then; never wait in a loop."""
        return await rpc(socket, "task_status", {"id": id})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def playtest(
        minutes: Annotated[float | None, Field(ge=0.25, le=10)] = None,
        seed: Annotated[int | None, Field(ge=0)] = None,
        focus: Annotated[str, Field(max_length=200)] = "",
        reach: Annotated[list[str], Field(max_length=8)] | None = None,
    ) -> CallToolResult:
        """Only when the user asked for a playtest in their request (or /playtest): never call it on your own to check your work; it refuses otherwise, and you suggest /playtest to the user instead. Play the game headless in stock Godot with a bot that uses the game's own controls, for `minutes` of game time (default from the project), and report what went wrong: script errors, crashes, freezes, softlocks, falls out of the world, frame hitches, broken save/load and text that doesn't fit, plus balance notes from timings and deaths. The bot explores toward the parts of the level it hasn't seen: coverage says what share of the floor it reached and where the biggest unreached areas are, and a map marks them. Each item has a severity and repro steps with the seed; pass the same seed to replay a run exactly. focus: words naming what to aim for. reach: places to head for first, each a node's whole name ('key room' finds KeyRoom, not KeyRoomDoor) or a glob with * ('key room*' finds both); reach in the result says whether and when each was reached. Changes nothing. Screenshots and the map are context only, never assets."""
        data = await rpc(
            socket,
            "playtest",
            {"minutes": minutes, "seed": seed, "focus": focus, "reach": reach or []},
        )
        result = CallToolResult(
            content=[TextContent(type="text", text=json.dumps(data))]
        )
        pictures = [str(p) for p in data.get("screenshots", [])][:3]
        picture = str((data.get("coverage") or {}).get("map") or "")
        if picture:
            pictures.append(picture)
        for shot in pictures:
            try:
                media, encoded = chat_attachments.encoded(Path(shot))
            except (OSError, ValueError):
                continue
            result.content.append(
                ImageContent(type="image", data=encoded, mime_type=media)
            )
        return result

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def access_check(areas: list[str] | None = None) -> dict[str, Any]:
        """Check the game's accessibility (not the editor's): stock Godot plays it headless and reads every text and control on the HUD and menus. Returns scores per area (contrast, colour, text size, subtitles, controls, motion, pause, assists, screen readers, and translations: every screen again with text 30% longer and right-to-left) and findings, each with what was measured, what it should be, where it was seen (scene, node, seed) and how it gets fixed (typed, agent or feature); facts.xag names the Xbox Accessibility Guidelines with findings. areas: only these. Changes nothing."""
        return await rpc(socket, "access_check", {"areas": areas or []})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def perf_check(
        target: PerfTarget = None,
    ) -> dict[str, Any]:
        """Measure how the game runs: stock Godot plays a seeded run headless and in a background window, and returns frame times (p50/p95/p99, scaled to the target machine), draw calls, primitives, texture memory, shader compilations, nodes, physics bodies, load time, memory growth and each script's cost, with findings that say where (scene, node, seed) and how each is fixed. target: the project's own by default. Changes nothing."""
        return await rpc(socket, "perf_check", {"target": target or ""})

    @server.tool()
    @tool_errors
    async def blockout(
        layout: Layout,
        scene: Annotated[str, Field(max_length=200)] = "",
        blueprint: Annotated[str, Field(max_length=40)] = "",
        sketch: Annotated[str, Field(max_length=1000)] = "",
    ) -> CallToolResult:
        """Build a greybox level from a layout: rooms, walls with doors and windows, corridors, stairs, platforms, a spawn and markers: goal or exit, coin, pickup, key, door (key = the key marker's id), checkpoint, hazard, enemy (where one stands). Each marker's id names its node Markers/<id>; put what the game places for it (an enemy, a door, a model) under that node: rebuilding keeps placed nodes and changed materials, by node path. Read the user's sketch (an attached image; a reference only) and write the layout: plan x right (east), y down (south); 3D in metres (plan x,y become Godot X,Z; heights in metres), 2D in tiles (2d-side for platformers, 2d-topdown). Rect = [x, y, width, height]; rooms that touch share an edge line; a corridor cuts the room walls it crosses; openings sit on a room wall (north/east/south/west, or e0.. for polygons) at a distance from its west or north end. No size given: a door gap is about 1 m (3D) or 2 tiles (2D). Joinery checks the layout (closed rooms, sizes, every goal, key and door reachable from the spawn by the game's own player: its collider, step and jump) and returns problems to fix and a picture of the plan; when sound it stages design/blockouts/<name>.toml (the source to edit for changes; call again with the whole layout) and the scene (default res://game/<name>_blockout.tscn), walks spawn to goals in Godot, and returns facts for submit_for_review. scene: another res:// target. blueprint: the starting point whose player to check with (default the project's). sketch: the attachment path shown beside the plan in the review (default the message's first image)."""
        data = await rpc(
            socket,
            "blockout",
            {
                "layout": layout.model_dump(mode="json", exclude_none=True),
                "scene": scene,
                "blueprint": blueprint,
                "sketch": sketch,
            },
        )
        result = CallToolResult(
            content=[TextContent(type="text", text=json.dumps(data))]
        )
        picture = str(data.get("picture", "") or "")
        if picture:
            try:
                media, encoded = chat_attachments.encoded(Path(picture))
            except (OSError, ValueError):
                return result
            result.content.append(
                ImageContent(type="image", data=encoded, mime_type=media)
            )
        return result

    @server.tool()
    @tool_errors
    async def grow_level(
        sample: Annotated[str, Field(min_length=1, max_length=1000)],
        size: Annotated[
            list[Annotated[int, Field(ge=6, le=64)]], Field(min_length=2, max_length=2)
        ],
        seed: Annotated[int, Field(ge=0, le=2**31 - 1)] = 1,
        name: Annotated[str, Field(max_length=32)] = "grown",
        mode: LevelMode = None,
        scene: Annotated[str, Field(max_length=200)] = "",
        blueprint: Annotated[str, Field(max_length=40)] = "",
    ) -> CallToolResult:
        """Grow a new level from the user's own example with Wave Function Collapse: a small map they painted (dark wall, light floor, blue spawn, green goal, yellow coin, cyan pickup, magenta checkpoint, red hazard), a grid TOML (grid = '''...''': # wall, . floor, S spawn, G goal, c coin, p pickup, k checkpoint, ! hazard) or one of their blockout layouts. Only the user's own examples in the project (an attached picture counts), never a downloaded one. size: [width, height] in cells (2 m in 3D, 2 tiles top-down, 1 tile side-on). seed: another seed grows another level; the same seed grows the same one. Joinery checks the spawn reaches every goal (dropping tries that don't), stages design/blockouts/<name>.toml (its [grown] table records the sample's hash and the seed) and the scene, walks it in Godot like blockout, and returns facts for submit_for_review; the review shows the grown plan beside the sample. mode: default the sample's or the project's. To change a grown level, edit its layout and call blockout."""
        data = await rpc(
            socket,
            "grow_level",
            {
                "sample": sample,
                "size": size,
                "seed": seed,
                "name": name,
                "mode": mode or "",
                "scene": scene,
                "blueprint": blueprint,
            },
        )
        result = CallToolResult(
            content=[TextContent(type="text", text=json.dumps(data))]
        )
        picture = str(data.get("picture", "") or "")
        if picture:
            try:
                media, encoded = chat_attachments.encoded(Path(picture))
            except (OSError, ValueError):
                return result
            result.content.append(
                ImageContent(type="image", data=encoded, mime_type=media)
            )
        return result

    @server.tool()
    @tool_errors
    async def make_variant(
        base: Annotated[str, Field(min_length=1, max_length=300)],
        path: Annotated[str, Field(max_length=300)] = "",
        overrides: Annotated[list[VariantOverrideArgument], Field(max_length=40)]
        | None = None,
    ) -> dict[str, Any]:
        """Make a variant of a scene: a Godot inherited scene whose root is the base scene, keeping only what differs, so later edits to the base reach every variant. base: the res:// .tscn to inherit. path: the new res:// .tscn (default beside the base, <name>_variant.tscn). overrides: properties to set, each {node ('.' for the root, else a node path in the base), property, value (a Godot value as text: 'Color(1, 0.3, 0.3, 1)', 'Vector2(2, 2)', '1.5', 'true', or plain words for a string)}. Use it whenever the user wants a version of an existing scene (a red goblin, a bigger crate) rather than copying the scene. It is staged in your change; the review shows only the overrides. Change resources or add nodes on the staged variant with edit_scene afterwards."""
        return await rpc(
            socket,
            "make_variant",
            {
                "base": base,
                "path": path,
                "overrides": [o.model_dump() for o in overrides or []],
            },
        )

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def sound_audit(
        scene: Annotated[str, Field(max_length=300)] = "",
    ) -> dict[str, Any]:
        """Listen to the game without playing it: which sounds the level and its player are missing (footsteps per floor surface, jump and land, pickups, hits, doors and switches, ambience, UI clicks), what is already there, the sound Joinery's kit would make for each and where it would go, ranked by the latest playtest. scene: a level as res://…, default the project's level. Changes nothing."""
        return await rpc(socket, "sound_audit", {"scene": scene})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def tidy_check() -> dict[str, Any]:
        """What the game never uses: models, textures, materials, sounds, music, scripts, scenes, resources, fonts, shaders, input actions, autoloads, and nodes in scenes that do nothing (hidden and never shown, disabled, empty) or attached scripts that add nothing. Each finding has an id, why Joinery thinks it is unused, its size with what goes with it (sidecars, textures only it uses, native source, recipe, joinery.lock entry), and a confidence: 'unused', or 'maybe' when a script builds a path that could name it. Files only tests load, files a game feature owns and the user's keep list are left out. Changes nothing."""
        return await rpc(socket, "tidy_check", {})

    @server.tool()
    @tool_errors
    async def tidy_remove(
        ids: Annotated[
            list[Annotated[str, Field(min_length=1, max_length=40)]],
            Field(min_length=1, max_length=200),
        ],
    ) -> dict[str, Any]:
        """Only when the user asked to clean up: stage the removal of tidy_check findings (by id) in your change, as one reviewed change: the files go with their .import, .uid, native sources, recipes and joinery.lock entries; an unused input action or autoload leaves project.godot; a dead node leaves its scene; an empty script is taken off its nodes. Refused when a file that stays would still load one that goes. Never remove a 'maybe' finding without the user's word. Then call submit_for_review; the user reviews what goes and the space it frees."""
        return await rpc(socket, "tidy_remove", {"ids": ids})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def compare_tuning(after: dict[str, float]) -> dict[str, Any]:
        """Try a few numeric 2D platformer settings in disposable offline copies from the same spawn and seed. Set coyote_time (seconds), jump_velocity (px/s) or look_ahead (px). Reports original and candidate jump height, air time, camera lead, run distance and effective coyote time. Changes nothing; if you edit the controller afterward, use the existing staging workflow."""
        return await rpc(socket, "compare_tuning", {"after": after})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def run_replay(
        name: Annotated[str, Field(min_length=1, max_length=87)],
        source: Literal["auto", "current", "staged"] = "auto",
        frame: Annotated[int | None, Field(ge=0)] = None,
        probe: bool = False,
    ) -> dict[str, Any]:
        """Reproduce one saved tests/replays recording or an editor capture named capture:<id> on a disposable offline copy. Before editing, use current; after editing, use staged. Auto uses the stage when there is one. Pass frame to check a short prefix at a known checkpoint, or omit it to verify the whole replay. Optional probe=true samples ground contact, jump input, controller acceptance when supported and vertical velocity around frame. Returns the first divergence, exact snapshot, and nearby input and logs. Does not change the project or consume a submit attempt."""
        return await rpc(
            socket,
            "run_replay",
            {
                "name": name,
                "source": source,
                "frame": frame,
                "probe": probe,
            },
        )

    @server.tool()
    @tool_errors
    async def rerecord_replay(
        names: Annotated[
            list[Annotated[str, Field(min_length=1, max_length=80)]],
            Field(max_length=20),
        ]
        | None = None,
    ) -> dict[str, Any]:
        """Only when your change is meant to alter what a kept replay (tests/replays/) sees, and the submit's replay check says it no longer plays the same: play each named replay's recorded input (default: all) on the game as your change makes it, and keep its new checkpoints in your change. Refused when the replay then hits errors. Say in your reply which replays you re-recorded and why; the user reviews the new recordings with the change. Never re-record to hide a regression."""
        return await rpc(socket, "rerecord_replay", {"names": names or []})

    @server.tool()
    @tool_errors
    async def save_design_doc(
        name: Annotated[str, Field(max_length=120)],
        text: Annotated[str, Field(min_length=1, max_length=400_000)],
    ) -> dict[str, Any]:
        """Only when the user pasted a design document (GDD) into the chat and asked you to save it: stage it in your change, word for word, as design/docs/<name>.md, listed in the game brief (Markdown headings that name a still-open brief section draft it). text: exactly what the user pasted, never your summary or your own words. name: a short file name, e.g. 'gdd'. It joins the project when the user accepts the change, and every later session reads it with game_brief. Then call submit_for_review."""
        return await rpc(socket, "save_design_doc", {"name": name, "text": text})

    @server.tool()
    @tool_errors
    async def team_conflicts() -> dict[str, Any]:
        """Only when asked to settle a merge with a teammate's changes: the files git, the scene merge and the joinery.lock union left open, each with base, mine and theirs (text and scenes) or both sides' sizes and asset records (binaries), and both sides' change titles. The art bible and the game brief are never yours to settle. Then decide every file with team_settle."""
        return await rpc(socket, "team_conflicts", {})

    @server.tool()
    @tool_errors
    async def team_settle(
        picks: Annotated[
            list[dict[str, Any]],
            Field(min_length=1, max_length=200),
        ],
    ) -> dict[str, Any]:
        """Settle every file team_conflicts listed, in one call. picks: [{path, outcome, reason, text?}]. outcome: keep-mine, keep-theirs, merged (text and scenes only; text is the whole merged file) or replayed (binary assets only: first replay the other side's recipe on the kept version in its owning tool through its typed ops; this call checks the file changed). reason: one line naming what you kept from whom. Binary assets are never blended. Staged in your change with checks; failed checks come back to fix. Then submit_for_review. Never commit, merge or push."""
        return await rpc(socket, "team_settle", {"picks": picks})

    @server.tool()
    @tool_errors
    async def report_review(notes: list[ReviewNoteArgument]) -> dict[str, Any]:
        """Reviewer agents only: report your review of the submitted change, once, then end your turn. notes: up to 12 findings, most important first, each {severity, text, file?, rule?}. severity 'block': the change is wrong and the author must fix it (breaks the request, the art bible, the game brief or the game); 'warn': a real risk the user should decide on before the change is kept (it can hold an automatic accept); 'info': a note shown with the change that never holds it (style, polish, things not made yet). rule: what a block or warn is about: request, art_bible, brief, broken (the game), work_lost, or other. An empty list means nothing to note."""
        return await rpc(
            socket,
            "report_review",
            {"notes": [note.model_dump(exclude_none=True) for note in notes]},
        )

    @server.tool()
    @tool_errors
    async def report_design(findings: list[DesignFindingArgument]) -> dict[str, Any]:
        """Design check agents only: report what breaks the game or goes against its own brief or design document, then end your turn. findings: up to 8, most serious first, each {severity high|medium|low, title (one short line), player (what the player experiences), why, basis 'brief'|'gdd'|'broken', evidence [{path, line?, node?, quote?}], fix (a request Journeyman could act on)}. Evidence must hold: the file exists, the line is in it, the quoted words are on it, the node is in the scene; a finding resting on the brief or a design document cites its line under design/. Findings that don't hold are dropped and listed back. Never report taste."""
        return await rpc(
            socket,
            "report_design",
            {"findings": [f.model_dump() for f in findings]},
        )

    @server.tool()
    @tool_errors
    async def report_diagnosis(
        cause: Annotated[str, Field(min_length=1, max_length=1000)],
        fix: Annotated[str, Field(max_length=4000)] = "",
        targets: list[str] | None = None,
        reproduced: bool = False,
    ) -> dict[str, Any]:
        """Debugger agents only: report what causes the error, once, then end your turn. cause: what goes wrong and why, in plain words. fix: the complete change a worker agent should make (it does not see this conversation); empty when no project change fixes it. targets: project paths the fix changes. reproduced: you saw the error in reproduce_error's run."""
        return await rpc(
            socket,
            "report_diagnosis",
            {
                "cause": cause,
                "fix": fix,
                "targets": targets or [],
                "reproduced": reproduced,
            },
        )

    @server.tool()
    @tool_errors
    async def report_problem(
        what: Annotated[str, Field(min_length=1, max_length=600)],
        where: Annotated[str, Field(max_length=200)] = "",
    ) -> dict[str, Any]:
        """When the task or its environment looks broken and nothing in your change can fix it: a file or node the request names isn't there, a tool fails or returns nothing when it shouldn't, a check can't run, the project contradicts the request. what: what is broken and what you saw, in one or two plain sentences; never a secret value or a file's contents. where: the tool, file or setting involved. It changes nothing in the project and nobody answers during the run; the people who run Joinery read it afterwards. Not for problems your own change caused, which you fix, nor for a refused call."""
        return await rpc(socket, "report_problem", {"what": what, "where": where})

    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def reproduce_error(scene: str = "") -> dict[str, Any]:
        """Debugger agents only: run the project headless in Joinery's offline worker (no network, a throwaway copy) for a few seconds and return the errors and output it printed. scene: a res:// scene to run, or empty for the main scene."""
        return await rpc(socket, "reproduce", {"scene": scene})

    # read_tool is call_tool for audited reads only. Marked read-only, an agent
    # (Claude Code) runs several side by side and beside its other read-only
    # calls; it runs a call_tool alone, so four validate_script calls through
    # call_tool waited for one another. The gateway and the policy hook refuse
    # anything that isn't a read (joinery.read_access).
    @server.tool(annotations=ToolAnnotations(read_only_hint=True))
    @tool_errors
    async def read_tool(
        server: str = "",
        tool: str = "",
        arguments: dict[str, Any] | str | None = None,
        name: str = "",
    ) -> CallToolResult:
        """Run a read-only project tool (discover_tools marks them read: validate_script, read_file, inspect_document, ...). Calls run side by side, so send independent reads together. Anything else is refused: use call_tool."""
        return _project_result(
            await rpc(socket, "read", _target(server, tool, name, arguments))
        )

    @server.tool()
    @tool_errors
    async def call_tool(
        server: str = "",
        tool: str = "",
        arguments: dict[str, Any] | str | None = None,
        name: str = "",
    ) -> CallToolResult:
        """Operate a connected project tool; changes are staged, policy-checked, and require user review. For a read-only tool, read_tool runs beside other calls."""
        return _project_result(
            await rpc(socket, "call", _target(server, tool, name, arguments))
        )

    offered = (
        set(roles.REGISTRY_TOOLS) if role is None else set(roles.offered_tools(role))
    )
    if hide_focused_gameplay or not roles.focused_replay_enabled():
        offered.difference_update(roles.FOCUSED_GAMEPLAY_TOOLS)
    for name in roles.REGISTRY_TOOLS:
        if name not in offered:
            server.remove_tool(name)
    preload(server)
    return server


#: The registry tools nearly every turn calls. Claude Code defers MCP schemas behind
#: ToolSearch, and in recorded sessions the first call of most turns was a
#: ToolSearch loading these: they are sent up front instead. Other agents ignore
#: the mark (it is MCP ``_meta``), and a role not offered one never lists it.
PRELOADED_TOOLS = (
    "discover_tools",
    "read_tool",
    "call_tool",
    "search_project",
    "details",
    "todo_step",
    "precheck",
    "submit_for_review",
    "report_review",
    "report_diagnosis",
)
#: Claude Code's MCP tool ``_meta`` key: never defer this tool behind ToolSearch.
ALWAYS_LOAD = "anthropic/alwaysLoad"


def preload(server: MCPServer[Any]) -> None:
    """Mark the PRELOADED_TOOLS the server lists as always loaded."""
    for name in PRELOADED_TOOLS:
        tool = server._tool_manager.get_tool(name)
        if tool is not None:
            tool.meta = {**(tool.meta or {}), ALWAYS_LOAD: True}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--socket", type=Path, required=True)
    parser.add_argument("--role", choices=roles.ROLES, default=None)
    parser.add_argument("--hide-focused-gameplay", action="store_true")
    args = parser.parse_args()
    make_server(
        args.socket, args.role, hide_focused_gameplay=args.hide_focused_gameplay
    ).run()


if __name__ == "__main__":
    main()
