"""Creation-only rules applied to tool calls, commands and URLs.

A refusal carries a severity, because the two cases deserve different handling:

* ``STOP`` — a Rule Zero violation: something tried to *generate* an asset. The
  whole turn halts and the user is told, rather than the agent quietly probing
  for another route. Everything in ``policy/denylist.toml`` is of this kind:
  generative services and asset sites. A generative stop names its ``target``,
  so the user's own ``joinery approve generation <target>`` can release exactly
  that one call (joinery.generative_approval); an asset site has no target and
  no way on: assets are never fetched.
* ``DENY`` — not available here, which is a configuration state, not a
  violation: an MCP server the project did not enable, or a narrow escape-hatch
  tool on a server that is otherwise fine. The call is refused and the agent is
  free to pick another path.

No tool is disabled or removed; everything stays callable and is judged per call.
"""

from __future__ import annotations

import itertools
import re
import shlex
import tomllib
import unicodedata
from dataclasses import dataclass
from enum import StrEnum
from pathlib import Path
from urllib.parse import unquote, urlparse

from joinery.catalog import ROOT
from joinery.shell_words import ShellParseError, invocations, program_name

DENYLIST_PATH = ROOT / "policy" / "denylist.toml"


class Severity(StrEnum):
    """How hard a refusal lands."""

    STOP = "stop"  # Rule Zero violation: halt the turn and tell the user.
    DENY = "deny"  # Not available here: refuse the call, the turn continues.
    # The call is refused just as a deny is, but it is no judgment of the project:
    # Joinery points the agent at a better way to do the same thing (a long file read
    # in parts, the recipe file that exists, call_tool for a write).
    REDIRECT = "redirect"


@dataclass(frozen=True)
class Verdict:
    """A refusal: why, and how hard."""

    severity: Severity
    reason: str
    #: The stopped target, spelled as `joinery approve generation` takes it: a
    #: denylisted host, a normalised package, or a ``server/tool``. The user's
    #: approval of exactly this releases the stop; "" is a stop with no way on
    #: (an asset site: never fetched, whatever is approved).
    target: str = ""

    def __str__(self) -> str:
        return self.reason


_SEGMENTS = re.compile(r"&&|\|\||[;|\n]")
_INSTALLERS = re.compile(
    r"^(?:\S+=\S+\s+)*(?:sudo\s+)?"
    r"(?:(?:python3?\s+-m\s+)?pip3?\s+install"
    r"|uv\s+(?:add|pip\s+install|tool\s+(?:install|run))|uvx"
    r"|npm\s+(?:i|install|add)|pnpm\s+(?:i|install|add)|yarn\s+add|npx"
    r"|pipx\s+(?:install|run)|brew\s+install|conda\s+install)\b"
)
#: What follows a package's name in a requirement: a version, extras (``x[a]``), a
#: marker. ``@`` only after the first character (``@scope/pkg`` is one npm name).
_VERSION_SUFFIX = re.compile(r"(?<=.)(?:[=<>!~]=?|[@\[\s;,]).*$", re.DOTALL)
#: A versioned installer's own name: ``pip3.12``, ``python3.12``.
_VERSIONED = re.compile(r"^(pip|python|pipx)\d+(?:\.\d+)*$")


def _as_run(argv: tuple[str, ...]) -> str:
    """``argv`` as the installer check reads it: the program by its bare name
    (``/usr/local/bin/pip`` and ``pip3.12`` are pip)."""
    name = _VERSIONED.sub(r"\1", program_name(argv[0]))
    return shlex.join((name, *argv[1:]))


def normalise(package: str) -> str:
    return re.sub(r"[-_.]+", "-", package).lower()


@dataclass(frozen=True)
class Denylist:
    packages: frozenset[str]
    #: Generative services: a call to one stops, and the user's approval of the
    #: target releases it.
    hosts: tuple[str, ...]
    #: Asset sites: assets are never fetched, and no approval releases the stop.
    assets: tuple[str, ...] = ()


def load_denylist(path: Path = DENYLIST_PATH) -> Denylist:
    with path.open("rb") as f:
        raw = tomllib.load(f)
    return Denylist(
        packages=frozenset(normalise(p) for p in raw["packages"]),
        hosts=tuple(h.lower() for h in raw["hosts"]),
        assets=tuple(h.lower() for h in raw.get("assets", ())),
    )


def _host_matches(host: str, denied: str) -> bool:
    return host == denied or host.endswith("." + denied)


def generative_names(denylist: Denylist) -> frozenset[str]:
    """Names that identify a blocked creation-only service, for judging MCP names.

    Built from the denylist: package names as written, and the leading label of
    each denied host and asset site (``meshy.ai`` -> ``meshy``). Matching is
    exact, so an unrecognised name reads as an ordinary ``DENY`` rather than a
    false alarm; the sandbox and the CI asset gate are the backstop for that.
    """
    names = set(denylist.packages)
    for host in (*denylist.hosts, *denylist.assets):
        names.add(normalise(host.split(".", 1)[0]))
    return frozenset(names)


def asset_names(denylist: Denylist) -> frozenset[str]:
    """The leading labels of asset sites: a server named for one fetches assets,
    and that stop has no approval (assets are never fetched)."""
    return frozenset(normalise(h.split(".", 1)[0]) for h in denylist.assets)


def _after(rest: str, program: str = r"\bjoinery") -> re.Pattern[str]:
    """``program``, whitespace, then ``rest`` somewhere after: for ``.match`` on a line.

    These guard the raw text of a line that doesn't parse as shell, which an agent
    writes and may make long. Searched freely, ``joinery`` followed by any words
    costs cubic time on a line of many "joinery" words, past the hook's time-out,
    and a timed-out hook lets the call run. Every guard here allows any words
    between ``program`` and ``rest``, so the first ``program`` before whitespace
    matches whenever a later one would: the atomic group commits to it, and the
    rest commits likewise to the first word it needs. Linear in the line's length.
    """
    return re.compile(rf"(?>.*?{program}(?=\s)){rest}", re.DOTALL)


#: `joinery timeline restore` and `start` are the user's own choices in the
#: Timeline tab: an agent asks for a change and the user reviews it instead.
_USER_ONLY = _after(r".*\stimeline\s+(?:restore|start)\b")


#: Adding reference images and design documents records them as the user's own
#: import (`human-import`), so only the user does it: in the new-project wizard
#: or Project apps (/setup), never an agent's shell command.
_USER_IMPORT = _after(
    r"(?:.*\sreferences\s+add\b|\s.*\s--(?:reference|design-doc)\b)"
)


#: Publishing a game is the user's own act: the Share page's Publish button, or
#: their terminal. An agent never runs `joinery share itch`, nor butler itself.
_USER_PUBLISH = re.compile(
    _after(r".*\sshare\s+itch\b").pattern
    + r"|(?>.*?(?:^|(?<=[\s/\\\"']))butler(?:\.exe)?[\"']?(?=\s))"
    r".*\s(?:push|login|logout|upgrade)\b",
    re.IGNORECASE | re.DOTALL,
)


#: Sharing kits between projects is the user's own act: Export kit… and Import
#: kit… in the Kits section, or their terminal. Agents use imported kits only.
_USER_KITS = _after(
    r".*\skit\s+(?:import|export|remove)\b",
    program=r"\bjoinery(?:[\\/]cli\.py|\.cli)?",
)


#: `joinery tidy` reads freely; removing (or accepting a removal at once), the keep
#: list and clearing caches are the user's. An agent removes with tidy_remove, which
#: stages a reviewed change.
_USER_TIDY = _after(
    r"(?>.*?\stidy\s)(?:.*\s)?--(?:remove|yes|keep|unkeep|clear-caches)\b"
)


#: The wizard's answers given at creation draft the look, which is then approved as
#: the user's own (art_approval): only the user passes them, never an agent.
_USER_ANSWERS = _after(r"(?>.*?\snew\b).*\s--answers\b")


#: Approving a stopped generative call is the user's own act, from their own
#: terminal (`running_agent` refuses it too): the agent asks, the user decides.
_USER_APPROVE = _after(r".*\sapprove\s+generation\b")


#: Approving the look (art/bible.md) is the user's own act: Approve in /art, the
#: chat's Review the look, or their paired phone (art_approval). `joinery bible
#: --approve` in an agent's shell is refused, like the generative approval above.
_USER_LOOK = _after(r"(?>.*?\sbible\b).*\s--approve\b")


#: Recording where files with no recorded origin came from is the user's own
#: declaration (joinery.origin_record): the app, their phone or their terminal.
_USER_ORIGIN = _after(r".*\sorigin\s+record\b")


#: Pairing a device with Joinery Remote, and widening what one may do or reach, is
#: the user's (ADR 0093): a device with the decide scope approves the look and
#: records origins, so an agent never pairs, confirms or re-scopes one.
_USER_REMOTE = _after(
    r".*\sremote\s+(?:pair|confirm|scopes|projects|owner|expiry)\b"
)
_REMOTE_GRANTS = frozenset({"pair", "confirm", "scopes", "projects", "owner", "expiry"})


#: Installing, enabling, disabling, configuring and removing an add-on is the
#: user's own act (joinery.addons): the Add-ons hub or their terminal. Listing
#: and reading one stay open, so an agent may say an installed add-on exists.
_USER_ADDONS = _after(
    r".*\saddons\s+(?:install|remove|enable|disable|configure)\b"
)
_ADDON_ACTS = frozenset({"install", "remove", "enable", "disable", "configure"})


#: Saving a file edited by hand is the user's own act, in the Files view (joinery.
#: user_edit): it is accepted at once. An agent changes files with its own tools, as
#: a change the user reviews; `joinery edit check` only reads.
_USER_EDIT = _after(r".*\sedit\s+save\b")


#: A playtest is the user's choice (joinery.playtest_gate): an agent asked for one
#: calls the gated ``playtest`` tool, never ``joinery playtest`` in its shell. Reading
#: the recent runs' heatmap plays nothing.
_USER_PLAYTEST = _after(r"(?>.*\splaytest\b)(?!.*--heatmap\b)")


_TIDY_FLAGS = ("--remove", "--yes", "--keep", "--unkeep", "--clear-caches")
_IMPORT_FLAGS = ("--reference", "--design-doc")


def _flag(args: tuple[str, ...], flags: tuple[str, ...]) -> bool:
    """A flag given as ``--flag``, ``--flag=value`` (or a longer ``--flag-…``), or
    shortened: the command line reads ``--appr`` as ``--approve`` (argparse takes
    any prefix of one option alone), so any ``--x…`` a flag starts with counts."""
    for arg in args:
        name = arg.split("=", 1)[0]
        for flag in flags:
            if arg.startswith(flag + "-"):
                return True
            if len(name) > 2 and name.startswith("--") and flag.startswith(name):
                return True
    return False


def _follows(args: tuple[str, ...], word: str, then: frozenset[str]) -> bool:
    # argparse reads `remote -- pair` as `remote pair`: a bare `--` joins nothing apart.
    words = [a for a in args if a != "--"]
    return any(a == word and b in then for a, b in itertools.pairwise(words))


def _is_joinery(word: str) -> bool:
    name = program_name(word)
    return name in {"joinery", "joinery.cli"} or word.replace("\\", "/").endswith(
        "joinery/cli.py"
    )


#: Each guard's message, in the order they are judged.
_MESSAGES = {
    "tidy": (
        "Removing unused content is a reviewed change: call tidy_remove with "
        "the findings' ids (tidy_check lists them), and the user reviews it. "
        "The keep list and Joinery's caches are the user's, in /tidy."
    ),
    "publish": (
        "Publishing to itch.io is the user's own choice: they press Publish on "
        "the Share page. Tell the user the builds are ready instead."
    ),
    "timeline": (
        "Restoring a file from the Timeline, or starting one, is the user's "
        "choice in the Timeline tab. Ask the user, or make the change as a "
        "reviewed edit."
    ),
    "kits": (
        "Importing, exporting and removing shared kits is the user's choice: "
        "Export kit… and Import kit… in the asset workspace's Kits section. "
        "Use the kits already in the project (kit_list) instead."
    ),
    "import": (
        "Only the user adds reference images and design documents, from "
        "Project apps (/setup): they are recorded as the user's own import. "
        "Ask the user to add the file there, or to paste the document into the "
        "chat and ask you to save it: save_design_doc stages it for their review."
    ),
    "playtest": (
        "Playtests run only when the user asks for one, and then through the "
        "playtest tool, not the shell. If playing the game would help, tell the "
        "user they can run /playtest."
    ),
    "answers": (
        "Answers given when a project is made count as the user's own approval of "
        "its look, so only the user passes them: in the new-project wizard, or "
        "`joinery new --answers` in their own terminal. Ask the user to run it."
    ),
    "approve": (
        "Approving a stopped generative call is the user's own choice: they run "
        "`joinery approve generation <target> --by <name>` in their own terminal. "
        "Tell them the target the stop named; agents never approve."
    ),
    "look": (
        "Approving the look is the user's own choice: they click Review the look in "
        "the chat (or type /art) and then Approve, in the app or on their paired "
        "phone. Tell them it waits for their approval; agents never approve."
    ),
    "origin": (
        "Only the user says where a file came from: Record where they came from, in "
        "the app or on their paired phone, or `joinery origin record` in their own "
        "terminal. Tell them which files have no recorded origin (`joinery origin "
        "list`)."
    ),
    "remote": (
        "Pairing a device with Joinery Remote, and changing what a device may do or "
        "reach, is the user's own choice, in Settings → Remote or their own terminal."
    ),
    "addons": (
        "Installing, enabling, configuring and removing add-ons is the user's own "
        "choice, in the Add-ons hub. You may say which add-ons are installed "
        "(`joinery addons list`), never install, enable or suggest one."
    ),
    "edit": (
        "Saving a file edited by hand is the user's own act, in the Files view, and "
        "is accepted at once. Change files with your own tools instead: the user "
        "reviews the change."
    ),
}


def _guard(argv: tuple[str, ...]) -> str | None:
    """Which user-only guard an actual invocation trips, if any."""
    if program_name(argv[0]) == "butler":
        verbs = {"push", "login", "logout", "upgrade"}
        return "publish" if any(a.lower() in verbs for a in argv[1:]) else None
    if not _is_joinery(argv[0]):
        return None
    args = argv[1:]
    if "tidy" in args and _flag(args[args.index("tidy") :], _TIDY_FLAGS):
        return "tidy"
    if _follows(args, "share", frozenset({"itch"})):
        return "publish"
    if _follows(args, "timeline", frozenset({"restore", "start"})):
        return "timeline"
    if _follows(args, "kit", frozenset({"import", "export", "remove"})):
        return "kits"
    if _follows(args, "references", frozenset({"add"})) or _flag(args, _IMPORT_FLAGS):
        return "import"
    if "new" in args and _flag(args[args.index("new") :], ("--answers",)):
        return "answers"
    if "playtest" in args and not _flag(args, ("--heatmap",)):
        return "playtest"
    if _follows(args, "approve", frozenset({"generation"})):
        return "approve"
    if "bible" in args and _flag(args[args.index("bible") :], ("--approve",)):
        return "look"
    if _follows(args, "origin", frozenset({"record"})):
        return "origin"
    if _follows(args, "remote", _REMOTE_GRANTS):
        return "remote"
    if _follows(args, "addons", _ADDON_ACTS):
        return "addons"
    if _follows(args, "edit", frozenset({"save"})):
        return "edit"
    return None


def _guard_text(segment: str) -> str | None:
    """The raw-text form, kept for a line that doesn't parse as shell."""
    for name, pattern in (
        ("tidy", _USER_TIDY),
        ("publish", _USER_PUBLISH),
        ("timeline", _USER_ONLY),
        ("kits", _USER_KITS),
        ("import", _USER_IMPORT),
        ("answers", _USER_ANSWERS),
        ("playtest", _USER_PLAYTEST),
        ("approve", _USER_APPROVE),
        ("look", _USER_LOOK),
        ("origin", _USER_ORIGIN),
        ("remote", _USER_REMOTE),
        ("addons", _USER_ADDONS),
        ("edit", _USER_EDIT),
    ):
        if pattern.match(segment):  # Each looks along the line itself (_after).
            return name
    return None


def user_only_violation(command: str) -> Verdict | None:
    """Refuse commands only the user runs, from the editor.

    Judged on what the line actually runs (:mod:`joinery.shell_words`), so a heredoc,
    an ``echo`` or a file's content that merely names one of these commands passes.
    A line that doesn't parse is judged on its raw text, as before.
    """
    try:
        names = [_guard(argv) for argv in invocations(command)]
    except ShellParseError:
        names = [_guard_text(segment) for segment in _SEGMENTS.split(command)]
    order = list(_MESSAGES)
    hits = sorted((n for n in names if n), key=order.index)
    return Verdict(Severity.DENY, _MESSAGES[hits[0]]) if hits else None


#: Coding agents' own built-in tools that run a generative model, each with the
#: target its stop names (``agent/tool``). Nothing is disabled: every call is judged
#: and stops the turn as a Rule Zero hit, and only the user's approval of exactly
#: that target releases it (joinery.generative_approval), as for a generative MCP
#: tool. Antigravity CLI's generate_image runs Google's image model.
NATIVE_GENERATIVE: dict[str, str] = {"generate_image": "antigravity/generate_image"}


def native_violation(native: str) -> Verdict | None:
    """The verdict on a call of an agent's own tool named ``native``: a stop when
    the tool runs a generative model built into the agent, else None."""
    target = NATIVE_GENERATIVE.get(native.strip().lower())
    if target is None:
        return None
    return Verdict(
        Severity.STOP,
        f"{native} runs a generative model built into the agent (Rule Zero)",
        target,
    )


#: Dots a fetcher reads as ".": the ideographic and full-width full stops (IDNA).
_DOTS = str.maketrans({"。": ".", "．": ".", "｡": "."})


def host_text(text: str) -> str:
    """``text`` with host names spelt as a resolver reads them: percent-escapes
    decoded, compatibility forms folded (NFKC: full-width letters and dots), every
    kind of full stop a dot, lower case. Judged beside the text as written, so this
    only ever finds more."""
    decoded = unquote(text, errors="replace")
    return unicodedata.normalize("NFKC", decoded).translate(_DOTS).lower()


def url_host(url: str) -> str:
    """The host ``url`` reaches, as a resolver reads it (:func:`host_text`), without
    the root's trailing dot (``host.`` is ``host``)."""
    return host_text(urlparse(url).hostname or "").rstrip(".")


def url_violation(url: str, denylist: Denylist) -> Verdict | None:
    host = url_host(url)
    if not host:
        # No scheme ("host/v1"), or a fetch tool's prompt that holds the address
        # (Gemini CLI's web_fetch): judged as text, like a command.
        return _named_host(url, denylist)
    for denied in denylist.hosts:
        if _host_matches(host, denied):
            return Verdict(
                Severity.STOP, f"{denied} is a blocked generative host", denied
            )
    for denied in denylist.assets:
        if _host_matches(host, denied):
            # No target: the user's approval never covers fetching an asset.
            return Verdict(
                Severity.STOP, f"{denied} is an asset site: assets are never fetched"
            )
    return None


def _named_host(text: str, denylist: Denylist) -> Verdict | None:
    """The stop for a denied host or asset site ``text`` names, if it names one:
    as written, or as a resolver reads it (:func:`host_text`)."""
    spellings = (text.lower(), host_text(text))
    for denied in denylist.hosts:
        if any(_mentions(lowered, denied) for lowered in spellings):
            return Verdict(
                Severity.STOP, f"{denied} is a blocked generative host", denied
            )
    for denied in denylist.assets:
        if any(_mentions(lowered, denied) for lowered in spellings):
            return Verdict(
                Severity.STOP, f"{denied} is an asset site: assets are never fetched"
            )
    return None


def command_violation(command: str, denylist: Denylist) -> Verdict | None:
    try:
        runs: list[tuple[str, ...]] | None = invocations(command)
    except ShellParseError:
        runs = None
    # The words as the shell passes them too: quotes and backslashes taken out, so
    # a host spelt ``ho""st`` or ``ho\st`` is the host it reaches.
    words = " ".join(" ".join(argv) for argv in runs or ())
    named = _named_host(command, denylist) or _named_host(words, denylist)
    if named is not None:
        return named
    if runs is not None:
        segments = [_as_run(argv) for argv in runs]
    else:
        segments = [segment.strip() for segment in _SEGMENTS.split(command)]
    for segment in segments:
        if not _INSTALLERS.match(segment):
            continue
        try:
            tokens = shlex.split(segment)
        except ValueError:
            tokens = segment.split()
        for token in tokens:
            name = normalise(_VERSION_SUFFIX.sub("", token))
            if name in denylist.packages:
                return Verdict(
                    Severity.STOP, f"{name} is a denied generative package", name
                )
    return None


def _mentions(lowered: str, host: str) -> bool:
    return re.search(rf"(?<![\w-]){re.escape(host)}(?![\w-])", lowered) is not None


def mentions_host(lowered: str, host: str) -> bool:
    """Whether a lower-cased command names this host (or a subdomain of it), as
    the denylist's host check judges it; used for the stops add-ons add."""
    return _mentions(lowered, host)
