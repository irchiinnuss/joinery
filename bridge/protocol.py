"""The agent-neutral contract between the Journeyman sidebar and a coding agent.

Joinery's sidebar must speak to whichever agent the user runs — Claude Code,
Codex, Gemini CLI, opencode or Antigravity CLI — without caring which. It does that by talking
this one protocol to a `bridge.Bridge`; a per-agent adapter (`bridge.adapters`)
translates to and from the agent's own interface. The messages here are the
stable surface the sidebar codes against.

Only the message schema and direction live here, so both the sidebar (Godot
side, over framed stdio) and the host (Python side) agree on the wire format.
The transport is in `bridge.stdio`; the agent-specific translation is in
`bridge.adapters`.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from bridge.models import ModelChoice, Selection


class _Msg(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# ---- sidebar -> agent -------------------------------------------------------


class Prompt(_Msg):
    """A user instruction, with the editor targets it refers to (chips)."""

    kind: Literal["prompt"] = "prompt"
    text: str
    # Resolved selection chips, e.g. "@hero > Coat", "@Door.material".
    targets: tuple[str, ...] = ()
    # The game project this turn operates on; the gate reads its joinery.toml.
    project_dir: str
    target_context: tuple[dict[str, str], ...] = ()
    editor_context: dict[str, str] = {}
    selection: Selection = Selection()
    model: str = ""
    effort: str = ""
    # Images the user attached (absolute paths under .joinery/attachments): context only.
    attachments: tuple[str, ...] = ()
    # A summary of the conversation so far, on the first prompt of a fresh session.
    primer: str = ""
    # The fixed rules of the role this turn runs (its brief, the art bible, the game
    # brief): the same bytes on every run of the role, so they go ahead of the
    # project map and the turn (ADR 0056). "" for the chat's own turns.
    rules: str = ""
    # The request itself, at the end of ``text``, when Joinery's notes go ahead of it
    # there (the chat's digest, a change carried on, a headless run's time limit).
    # "" when ``text`` is all request.
    request: str = ""

    def routed_text(self) -> str:
        """What Auto routing judges: the request, never Joinery's notes ahead of it,
        which would make every such request long and so thorough. A later prompt
        of the turn that replaced the text (a fix, a step) is judged whole."""
        if self.request and self.text.endswith(self.request):
            return self.request
        return self.text


class Decision(_Msg):
    """The user's accept/reject on a proposed before/after transaction."""

    kind: Literal["decision"] = "decision"
    transaction_id: str
    accept: bool


class Cancel(_Msg):
    """Stop the current turn."""

    kind: Literal["cancel"] = "cancel"


SidebarMessage = Prompt | Decision | Cancel


# ---- agent -> sidebar -------------------------------------------------------


class Step(_Msg):
    """One planned or in-progress step, shown in the sidebar step list."""

    kind: Literal["step"] = "step"
    text: str
    tool: str = ""  # Owning tool, e.g. "blender", if this step drives one.
    status: Literal["planned", "running", "done", "failed"] = "planned"


class ToolActivity(_Msg):
    """A tool call the agent is about to make, surfaced for transparency.

    `allowed` mirrors the creation-only gate's verdict, so the sidebar can show
    a blocked call and its reason rather than failing silently.
    """

    kind: Literal["tool_activity"] = "tool_activity"
    server: str
    tool: str
    allowed: bool = True
    reason: str = ""
    #: The provider's id for the call, when it has one. A call with an id is
    #: reported once, with the outcome it really had.
    call_id: str = ""


class Trail(_Msg):
    """One line of the work trail (``bridge.trail``): a tool call as it starts and
    ends, or a short thought between the steps.

    A call is reported running, then done or failed under the same ``id``; the
    later events repeat its ``text`` and may add a ``picture`` that landed. A call
    the agent's own permission layer refused for want of someone to approve it
    ends ``skipped``, its line saying so (``bridge.trail.SKIPPED``). An
    edit says its ``file`` and the lines ``added`` and ``removed``; a line about a
    project file carries its ``path`` too.
    """

    kind: Literal["trail"] = "trail"
    id: str = ""
    text: str
    state: Literal["running", "done", "failed", "skipped"] = "running"
    note: Literal["tool", "thought"] = "tool"
    file: str = ""
    added: int = 0
    removed: int = 0
    #: A render or texture the call made: an absolute path or res://.
    picture: str = ""
    #: The project file the line names (res://), for a link that opens it; "" for a
    #: file outside the project or none. ``file`` stays the name the line shows.
    path: str = ""
    #: The text an edit writes, as a unified diff (capped, ``bridge.trail.edit_diff``),
    #: on its running line only: the app's Whiteboard streams it as code being
    #: written. "" for any other call; readers that don't know it ignore it.
    diff: str = ""
    #: What the call makes, for the app's Whiteboard (a tile of its own), on its
    #: running line: "code" for an edit or a write, an app's id ("blender",
    #: "krita", "material-maker", "surge-xt", "supercollider", "godot", ...) for a
    #: call that works in that tool, "helper" for a subagent. "" for a call that
    #: only looks (reads, searches, plans, commands): a step of the request.
    work: str = ""
    #: The agent's own plan when the call writes one (Claude's TodoWrite, Codex's
    #: update_plan, Gemini's write_todos): each item's ``text`` and ``state``
    #: ("" to do, "started", "done", "skipped"), on its running line only.
    todos: tuple[dict[str, str], ...] = ()
    #: The helper (subagent) call this line is part of: that call's ``id``; "" for
    #: the agent's own work. The app groups a helper's lines under it.
    parent: str = ""
    #: Why a failed call failed: the first line of its error, short; "" otherwise.
    #: The Whiteboard shows it on the call's tile instead of the step it was on.
    error: str = ""


class AssetProgress(_Msg):
    """One live frame of an asset being made in its tool (``joinery.asset_progress``,
    ADR 0096): the owning tool's own small render of the document between steps.

    Frames of one tool call share ``call``; the sidebar shows the newest on the
    running trail line with a filmstrip of the steps. ``image`` is an absolute
    path in the session's frame folder, deleted when the session ends.
    """

    kind: Literal["asset_progress"] = "asset_progress"
    call: str
    tool: str
    app: str = ""
    step: str = ""
    index: int = 0
    image: str
    source: str = ""
    transaction_id: str = ""


class Preview(_Msg):
    """A before/after artifact for review: image path, clip, or audio A/B."""

    kind: Literal["preview"] = "preview"
    transaction_id: str
    before: str  # Path/URI to the "before" evidence.
    after: str  # Path/URI to the "after" evidence.
    media: Literal["image", "clip", "audio", "scene"] = "image"


class Message(_Msg):
    """Free-text from the agent to the user (explanations, honest refusals)."""

    kind: Literal["message"] = "message"
    text: str
    level: Literal["info", "warn", "refuse"] = "info"
    #: The provider's own error output behind a warning (secrets removed), for the
    #: editor's Output panel.
    details: str = ""


class Done(_Msg):
    """The turn finished."""

    kind: Literal["done"] = "done"
    ok: bool = True


class MessageDelta(_Msg):
    kind: Literal["message_delta"] = "message_delta"
    text: str
    new_message: bool = False


class Execution(_Msg):
    kind: Literal["execution"] = "execution"
    model: str
    name: str
    effort: str = ""
    mode: str


class Models(_Msg):
    kind: Literal["models"] = "models"
    models: list[ModelChoice]


class SlashCommand(_Msg):
    """One of the agent's own slash commands or skills ("review", "pdf")."""

    name: str
    description: str = ""
    #: What its argument is, when it takes one ("<file>").
    hint: str = ""


class AgentCommands(_Msg):
    """The slash commands and skills the agent itself offers, as it reports them
    (Claude Code's init event, an ACP agent's available commands). The app lists
    them in its slash menu and sends a chosen one as text the agent understands."""

    kind: Literal["agent_commands"] = "agent_commands"
    commands: list[SlashCommand]


class UsageLimit(_Msg):
    """One of the account's plan limits, as the provider reports it: `window` is
    "five_hour" or "seven_day", `used` the share of it used (0 to 1), `resets_at` when
    it starts over (Unix seconds, 0 = not said)."""

    window: str
    used: float
    resets_at: int = 0


class Usage(_Msg):
    """Token use as the provider reports it; 0 means not reported.

    `context_used` is what the conversation holds now and `context_window` the
    model's limit. The token counts are this session's totals: `input_tokens`
    includes the `cached_tokens` read from the provider's cache. `cost_usd` is
    what the session's calls cost at the provider's list price, and `limits` the
    account's plan limits, where the provider says (the composer's usage ring).
    """

    kind: Literal["usage"] = "usage"
    model: str = ""
    context_used: int = 0
    context_window: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cached_tokens: int = 0
    cost_usd: float = 0.0
    limits: tuple[UsageLimit, ...] = ()


class EditorAction(_Msg):
    kind: Literal["editor_action"] = "editor_action"
    request_id: str
    payload: dict[str, object]
    context: dict[str, str]
    targets: tuple[str, ...]
    #: The parallel task making this live edit ("" for the chat's own request).
    owner: str = ""
    #: Files the edit loads that only the turn's staged change has: project path
    #: (res://…) to the stage's loadable copy (absolute), so a model made in this
    #: change is placed in the same change (ADR 0055).
    staged: dict[str, str] = Field(default_factory=dict)


AgentEvent = (
    Step
    | ToolActivity
    | Trail
    | AssetProgress
    | Preview
    | Message
    | MessageDelta
    | EditorAction
    | Execution
    | Models
    | AgentCommands
    | Usage
    | Done
)


class Envelope(_Msg):
    """What actually crosses the socket: a session id plus one message."""

    session_id: str
    body: SidebarMessage | AgentEvent = Field(discriminator="kind")
