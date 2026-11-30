"""Three-way merge of Godot's text scenes and resources, per node (ADR 0100 §6).

A ``.tscn``/``.tres`` file is read as sections: the ``[gd_scene]`` or
``[gd_resource]`` header, ``[ext_resource]`` and ``[sub_resource]`` (keyed by
``id``), ``[node]`` (keyed by its path, ``parent`` + ``name``), ``[connection]``
(signal, from, to, method), ``[editable]`` and ``[resource]``. A property value
may span lines (arrays, dictionaries, strings with newlines); a ``[`` inside one
is never taken for a section.

The merge, per section and per property:

* only one side changed it: take that side; both made the same change: take it;
* both changed it differently: a *pick*. The user's value stays in the merged
  text (0071's rule) and the pick is listed ``{section, label, key, base, mine,
  theirs}`` for Journeyman or the scene resolver to decide;
* sections either side added are kept, in order, after their siblings;
* a resource both sides added under one ``id`` with different content: the
  teammate's gets a fresh id and its references are rewritten; a ``uid=``
  collision keeps the user's uid;
* Godot's section order is kept (header, external, sub-resources, resource,
  nodes parents first, connections), and ``load_steps`` is counted again.

``joinery merge-driver scene %O %A %B %P`` runs this from plain git (registered
in the project's own ``.git/config`` by ``team connect``); it exits 1 while picks
remain, which leaves a normal conflict for git users. ``godot_loads`` asks Godot
itself whether the merged text loads.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

_TAGS = (
    "gd_scene",
    "gd_resource",
    "ext_resource",
    "sub_resource",
    "resource",
    "node",
    "connection",
    "editable",
)
_RANK = {
    "gd_scene": 0,
    "gd_resource": 0,
    "ext_resource": 1,
    "sub_resource": 2,
    "resource": 3,
    "node": 4,
    "connection": 5,
    "editable": 6,
}
_HEADER = re.compile(r"^\[(\w+)((?:\s.*)?)\]\s*$")
_PROP = re.compile(r"^([A-Za-z_][\w/:.\-]*) = ")
_REFERENCE = re.compile(r'\b(ExtResource|SubResource)\(\s*"([^"]*)"\s*\)')
#: Environment for every Godot run: silent, never in front (memory: silent tests).
GODOT_ENV = {"JOINERY_BACKGROUND": "1"}


class SceneError(ValueError):
    """The text isn't a Godot text scene or resource Joinery can read."""


@dataclass
class Section:
    tag: str
    attrs: list[tuple[str, str]]
    props: list[tuple[str, str]]
    #: The section's own text, byte for byte, while it is unchanged.
    raw: str = ""

    def attr(self, key: str) -> str:
        for name, value in self.attrs:
            if name == key:
                return _unquote(value)
        return ""

    def set_attr(self, key: str, value: str) -> None:
        for index, (name, _old) in enumerate(self.attrs):
            if name == key:
                self.attrs[index] = (key, value)
                break
        else:
            self.attrs.append((key, value))
        self.raw = ""

    @property
    def key(self) -> str:
        if self.tag in {"gd_scene", "gd_resource", "resource"}:
            return self.tag
        if self.tag in {"ext_resource", "sub_resource"}:
            return f"{self.tag}:{self.attr('id')}"
        if self.tag == "node":
            return "node:" + node_path(
                self.attr("parent"), self.attr("name"), self.has("parent")
            )
        if self.tag == "connection":
            return "connection:" + "|".join(
                self.attr(k) for k in ("signal", "from", "to", "method")
            )
        if self.tag == "editable":
            return "editable:" + self.attr("path")
        return f"{self.tag}:{self.raw}"

    def has(self, key: str) -> bool:
        return any(name == key for name, _value in self.attrs)

    @property
    def label(self) -> str:
        """How the resolver names it: a node path, or the resource it is."""
        if self.tag == "node":
            return self.key.removeprefix("node:")
        if self.tag in {"ext_resource", "sub_resource"}:
            kind = "ExtResource" if self.tag == "ext_resource" else "SubResource"
            return (
                f"{kind} {self.attr('id')} ({self.attr('type') or self.attr('path')})"
            )
        if self.tag == "connection":
            return (
                f"{self.attr('signal')} from {self.attr('from')} to {self.attr('to')}"
            )
        return self.tag

    def text(self) -> str:
        if self.raw:
            return self.raw
        head = "[" + " ".join([self.tag, *(f"{k}={v}" for k, v in self.attrs)]) + "]\n"
        return head + "".join(f"{k} = {v}\n" for k, v in self.props)


def node_path(parent: str, name: str, has_parent: bool = True) -> str:
    if not has_parent:
        return "."
    if parent in {"", "."}:
        return name
    return f"{parent}/{name}"


def _unquote(value: str) -> str:
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] == '"':
        return value[1:-1].replace('\\"', '"').replace("\\\\", "\\")
    return value


def _quote(text: str) -> str:
    return '"' + text.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _depth(text: str, depth: int, in_string: bool) -> tuple[int, bool]:
    """Bracket depth and whether a string is still open after ``text``."""
    escaped = False
    for char in text:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "([{":
            depth += 1
        elif char in ")]}":
            depth = max(0, depth - 1)
    return depth, in_string


def _attrs(text: str) -> list[tuple[str, str]]:
    """``key=value`` pairs of a header; values may be quoted, bracketed or calls."""
    found: list[tuple[str, str]] = []
    index, size = 0, len(text)
    while index < size:
        while index < size and text[index].isspace():
            index += 1
        start = index
        while index < size and text[index] not in "= \t":
            index += 1
        key = text[start:index]
        if not key:
            break
        if index >= size or text[index] != "=":
            raise SceneError(f"Can't read the header attribute {key!r}.")
        index += 1
        begin = index
        depth, in_string = 0, False
        while index < size:
            char = text[index]
            if not in_string and depth == 0 and char.isspace():
                break
            depth, in_string = _depth(char, depth, in_string)
            index += 1
        found.append((key, text[begin:index]))
    return found


@dataclass
class Document:
    sections: list[Section] = field(default_factory=list)
    #: Anything before the header (normally nothing).
    preamble: str = ""

    def text(self) -> str:
        out = self.preamble
        previous: Section | None = None
        for section in self.sections:
            body = section.text()
            if previous is not None and not out.endswith("\n\n"):
                together = previous.tag == section.tag == "ext_resource"
                if not together:
                    out += "\n"
            out += body if body.endswith("\n") else body + "\n"
            previous = section
        return out

    def by_key(self) -> dict[str, Section]:
        return {section.key: section for section in self.sections}


def parse(text: str) -> Document:
    """Read a ``.tscn``/``.tres`` text. Raises SceneError when it isn't one."""
    if "\r\n" in text:
        text = text.replace("\r\n", "\n")
    lines = text.splitlines(keepends=True)
    document = Document()
    current: Section | None = None
    raw: list[str] = []
    depth, in_string = 0, False
    key, value = "", ""

    def close_prop() -> None:
        nonlocal key, value
        if current is not None and key:
            current.props.append((key, value.rstrip("\n")))
        key, value = "", ""

    def close_section() -> None:
        if current is not None:
            current.raw = "".join(raw)
            document.sections.append(current)

    for line in lines:
        if depth == 0 and not in_string:
            header = _HEADER.match(line.rstrip("\n"))
            if header and header.group(1) in _TAGS:
                close_prop()
                close_section()
                current = Section(header.group(1), _attrs(header.group(2).strip()), [])
                raw = [line]
                continue
            comment = line.lstrip().startswith(";")
            if current is None:
                if line.strip() and not comment:
                    raise SceneError(
                        "A Godot scene starts with [gd_scene] or [gd_resource]."
                    )
                document.preamble += line
                continue
            raw.append(line)
            match = _PROP.match(line)
            if match:
                close_prop()
                key, value = match.group(1), line[match.end() :]
                depth, in_string = _depth(value, 0, False)
            elif line.strip() and not comment:
                raise SceneError(f"Can't read the line {line.strip()[:60]!r}.")
            continue
        raw.append(line)
        value += line
        depth, in_string = _depth(line, depth, in_string)
    if depth or in_string:
        raise SceneError("A value is never closed.")
    close_prop()
    close_section()
    if not document.sections or document.sections[0].tag not in {
        "gd_scene",
        "gd_resource",
    }:
        raise SceneError("A Godot scene starts with [gd_scene] or [gd_resource].")
    return document


def check_text(text: str) -> str:
    """ "" when ``text`` reads as a Godot scene with each node's parent before it."""
    try:
        document = parse(text)
    except SceneError as exc:
        return str(exc)
    seen: set[str] = set()
    ids: set[str] = set()
    for section in document.sections:
        if section.tag in {"ext_resource", "sub_resource"}:
            ident = f"{section.tag}:{section.attr('id')}"
            if ident in ids:
                return f"Two resources share the id {section.attr('id')}."
            ids.add(ident)
        if section.tag != "node":
            continue
        if section.has("parent"):
            parent = section.attr("parent")
            if parent != "." and parent not in seen:
                return f"{section.label} comes before its parent {parent}."
        path = section.key.removeprefix("node:")
        if path in seen:
            return f"Two nodes are both {path}."
        seen.add(path)
    for section in document.sections:
        for _key, value in section.props + section.attrs:
            for kind, ident in _REFERENCE.findall(value):
                tag = "ext_resource" if kind == "ExtResource" else "sub_resource"
                if f"{tag}:{ident}" not in ids:
                    return (
                        f'{section.label} uses {kind}("{ident}"), which isn\'t there.'
                    )
    return ""


# --- Merging ---------------------------------------------------------------------------


@dataclass
class Pick:
    """One property both sides changed differently."""

    section: str  # the section key
    label: str
    key: str  # a property name, an "@attr" header attribute, or "@section"
    base: str | None
    mine: str | None
    theirs: str | None

    def as_dict(self) -> dict[str, Any]:
        return {
            "section": self.section,
            "label": self.label,
            "key": self.key,
            "base": self.base,
            "mine": self.mine,
            "theirs": self.theirs,
        }


@dataclass
class Merged:
    text: str
    picks: list[Pick]
    #: Sections settled from one side (for "6 nodes taken as they are").
    settled: list[str]
    renamed: dict[str, str]


def _fresh_id(taken: set[str], old: str) -> str:
    stem = old.rsplit("_", 1)[0] if "_" in old else old
    number = 2
    while f"{stem}_{number}" in taken:
        number += 1
    return f"{stem}_{number}"


def _rewrite(section: Section, kind: str, old: str, new: str) -> None:
    pattern = re.compile(rf'\b{kind}\(\s*"{re.escape(old)}"\s*\)')
    changed = False
    props = []
    for key, value in section.props:
        replaced = pattern.sub(f'{kind}("{new}")', value)
        changed = changed or replaced != value
        props.append((key, replaced))
    attrs = []
    for key, value in section.attrs:
        replaced = pattern.sub(f'{kind}("{new}")', value)
        changed = changed or replaced != value
        attrs.append((key, replaced))
    if changed:
        section.props, section.attrs, section.raw = props, attrs, ""


def _renumber(base: Document, mine: Document, theirs: Document) -> dict[str, str]:
    """Theirs' new resources whose id the user's side also took for another one."""
    base_keys = base.by_key()
    mine_keys = mine.by_key()
    renamed: dict[str, str] = {}
    for tag, kind in (("ext_resource", "ExtResource"), ("sub_resource", "SubResource")):
        taken = {
            s.attr("id")
            for d in (base, mine, theirs)
            for s in d.sections
            if s.tag == tag
        }
        for section in theirs.sections:
            if section.tag != tag or section.key in base_keys:
                continue
            other = mine_keys.get(section.key)
            if other is None or _same(other, section):
                continue
            old = section.attr("id")
            new = _fresh_id(taken, old)
            taken.add(new)
            section.set_attr("id", _quote(new))
            for each in theirs.sections:
                _rewrite(each, kind, old, new)
            renamed[f"{tag}:{old}"] = f"{tag}:{new}"
    return renamed


def _same(a: Section, b: Section) -> bool:
    return a.attrs == b.attrs and a.props == b.props


def _merge_values(
    base: Mapping[str, str],
    mine: Mapping[str, str],
    theirs: Mapping[str, str],
    order: list[str],
    section: Section,
    prefix: str,
    picks: list[Pick],
    choose: Mapping[tuple[str, str], str],
) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    for key in order:
        b, m, t = base.get(key), mine.get(key), theirs.get(key)
        if m == t:
            value = m
        elif m == b:
            value = t
        elif t == b:
            value = m
        else:
            pick = Pick(section.key, section.label, prefix + key, b, m, t)
            choice = choose.get((section.key, prefix + key))
            if choice is None:
                picks.append(pick)
                value = m
            else:
                value = t if choice == "theirs" else m
        if value is not None:
            out.append((key, value))
    return out


def _order(*lists: list[tuple[str, str]]) -> list[str]:
    keys: list[str] = []
    for items in lists:
        for key, _value in items:
            if key not in keys:
                keys.append(key)
    return keys


def _merge_section(
    base: Section | None,
    mine: Section,
    theirs: Section,
    picks: list[Pick],
    choose: Mapping[tuple[str, str], str],
) -> Section:
    if _same(mine, theirs):
        return mine
    if base is not None and _same(base, mine):
        return theirs
    if base is not None and _same(base, theirs):
        return mine
    empty: list[tuple[str, str]] = []
    base_attrs = dict(base.attrs) if base else {}
    base_props = dict(base.props) if base else {}
    attrs = _merge_values(
        base_attrs,
        dict(mine.attrs),
        dict(theirs.attrs),
        _order(mine.attrs, theirs.attrs, base.attrs if base else empty),
        mine,
        "@",
        picks,
        choose,
    )
    if mine.tag in {"gd_scene", "gd_resource"}:
        # A uid collision keeps the user's uid; load_steps is counted afresh.
        picks[:] = [
            p
            for p in picks
            if not (p.section == mine.key and p.key in {"@uid", "@load_steps"})
        ]
        attrs = [
            (k, dict(mine.attrs).get(k, v)) if k in {"uid", "load_steps"} else (k, v)
            for k, v in attrs
        ]
    props = _merge_values(
        base_props,
        dict(mine.props),
        dict(theirs.props),
        _order(mine.props, theirs.props, base.props if base else empty),
        mine,
        "",
        picks,
        choose,
    )
    return Section(mine.tag, attrs, props)


def merge(
    base_text: str,
    mine_text: str,
    theirs_text: str,
    choose: Mapping[tuple[str, str], str] | None = None,
) -> Merged:
    """The three-way merge. ``choose`` decides picks: ``{(section, key): "mine" |
    "theirs"}``; the picks it leaves open keep the user's value and are listed."""
    choose = choose or {}
    base = parse(base_text) if base_text.strip() else Document()
    mine = parse(mine_text)
    theirs = parse(theirs_text)
    renamed = _renumber(base, mine, theirs)
    base_keys, mine_keys, theirs_keys = base.by_key(), mine.by_key(), theirs.by_key()
    picks: list[Pick] = []
    settled: list[str] = []
    out: list[Section] = []
    placed: set[str] = set()
    for section in mine.sections:
        key = section.key
        b, t = base_keys.get(key), theirs_keys.get(key)
        if t is None:
            if b is not None:
                # Theirs removed it: gone, unless the user changed it meanwhile.
                if _same(b, section):
                    settled.append(key)
                    continue
                choice = choose.get((key, "@section"))
                if choice == "theirs":
                    continue
                if choice is None:
                    picks.append(
                        Pick(
                            key, section.label, "@section", "kept", "changed", "removed"
                        )
                    )
            out.append(section)
            placed.add(key)
            continue
        merged = _merge_section(b, section, t, picks, choose)
        if merged is t and not _same(section, t):
            settled.append(key)
        out.append(merged)
        placed.add(key)
    # The user removed it: gone, unless the teammate changed it meanwhile.
    previous = ""
    for section in theirs.sections:
        key = section.key
        if key in placed:
            previous = key
            continue
        b = base_keys.get(key)
        if b is not None and key not in mine_keys:
            if _same(b, section):
                continue
            choice = choose.get((key, "@section"))
            if choice != "theirs":
                if choice is None:
                    picks.append(
                        Pick(
                            key, section.label, "@section", "kept", "removed", "changed"
                        )
                    )
                continue
        index = next((i for i, s in enumerate(out) if s.key == previous), -1)
        out.insert(index + 1, section)
        placed.add(key)
        settled.append(key)
        previous = key
    out = _godot_order(out)
    header = out[0] if out else None
    resources = {"ext_resource", "sub_resource"}
    count = sum(1 for s in out if s.tag in resources)
    if (
        header is not None
        and header.has("load_steps")
        and count != sum(1 for s in mine.sections if s.tag in resources)
    ):
        steps = count + 1
        if header.attr("load_steps") != str(steps):
            header = Section(header.tag, list(header.attrs), list(header.props))
            header.set_attr("load_steps", str(steps))
            out[0] = header
    document = Document(out, mine.preamble)
    return Merged(_tidy(document.text()), picks, settled, renamed)


def _godot_order(sections: list[Section]) -> list[Section]:
    """Godot's order: by kind, keeping each kind's order; nodes after their parent."""
    ranked = sorted(
        enumerate(sections), key=lambda pair: (_RANK.get(pair[1].tag, 9), pair[0])
    )
    ordered = [section for _index, section in ranked]
    nodes = [s for s in ordered if s.tag == "node"]
    if not nodes:
        return ordered
    placed: list[Section] = []
    seen: set[str] = set()
    waiting = list(nodes)
    while waiting:
        progressed = False
        for section in list(waiting):
            parent = section.attr("parent")
            if not section.has("parent") or parent == "." or parent in seen:
                placed.append(section)
                seen.add(section.key.removeprefix("node:"))
                waiting.remove(section)
                progressed = True
        if not progressed:
            placed.extend(waiting)
            break
    first = ordered.index(nodes[0])
    rest = [s for s in ordered if s.tag != "node"]
    return rest[:first] + placed + rest[first:]


def _tidy(text: str) -> str:
    """One blank line between sections, none doubled, one newline at the end."""
    text = re.sub(r"\n{3,}(?=\[)", "\n\n", text)
    return text.rstrip("\n") + "\n"


def pick_key(pick: Mapping[str, Any]) -> tuple[str, str]:
    return str(pick.get("section", "")), str(pick.get("key", ""))


# --- Godot's own load check ------------------------------------------------------------


def godot_binary() -> str:
    """The Godot editor binary for load checks: ``JOINERY_GODOT``, else on PATH."""
    named = os.environ.get("JOINERY_GODOT", "")
    if named and Path(named).is_file():
        return named
    for name in ("godot", "godot4"):
        found = shutil.which(name)
        if found:
            return found
    return ""


_LOADER = """extends SceneTree
func _init() -> void:
\tvar path := OS.get_environment("JOINERY_SCENE")
\tvar res := ResourceLoader.load(path, "", ResourceLoader.CACHE_MODE_IGNORE)
\tif res == null:
\t\tprinterr("JOINERY_LOAD_FAILED")
\t\tquit(1)
\t\treturn
\tif res is PackedScene:
\t\tvar node: Node = (res as PackedScene).instantiate()
\t\tif node == null:
\t\t\tprinterr("JOINERY_LOAD_FAILED")
\t\t\tquit(1)
\t\t\treturn
\t\tnode.free()
\tprint("JOINERY_LOAD_OK")
\tquit(0)
"""


def godot_loads(
    project: Path, path: str, text: str, timeout: float = 120.0
) -> tuple[bool, str]:
    """Whether Godot loads ``text`` as ``path`` inside ``project``.

    ``(True, "")`` when it loads, ``(False, why)`` when it doesn't, and
    ``(True, "no Godot")`` when no Godot binary is configured (the check is skipped,
    and says so). Runs silent and in the background: ``--audio-driver Dummy``,
    ``--headless``, ``JOINERY_BACKGROUND=1``. The file is written next to ``path``
    under a temporary name, never over the user's file.
    """
    binary = godot_binary()
    if not binary:
        return True, "no Godot"
    target = project / path
    suffix = target.suffix
    folder = target.parent
    folder.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(prefix=".joinery-merge-", suffix=suffix, dir=folder)
    loader_handle, loader = tempfile.mkstemp(
        prefix=".joinery-load-", suffix=".gd", dir=project
    )
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as stream:
            stream.write(text)
        with os.fdopen(loader_handle, "w", encoding="utf-8") as stream:
            stream.write(_LOADER)
        relative = Path(name).relative_to(project).as_posix()
        env = {**os.environ, **GODOT_ENV, "JOINERY_SCENE": f"res://{relative}"}
        try:
            got = subprocess.run(
                [
                    binary,
                    "--headless",
                    "--audio-driver",
                    "Dummy",
                    "--path",
                    str(project),
                    "--script",
                    Path(loader).name,
                ],
                cwd=project,
                env=env,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                timeout=timeout,
                check=False,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            return False, f"Godot didn't finish loading it: {exc}"
        output = (got.stdout + got.stderr).decode("utf-8", "replace")
        if got.returncode == 0 and "JOINERY_LOAD_OK" in output:
            return True, ""
        lines = [
            line.strip()
            for line in output.splitlines()
            if "ERROR" in line or "JOINERY_LOAD_FAILED" in line
        ]
        return False, (lines[0] if lines else "Godot couldn't load it.")[:300]
    finally:
        for leftover in (name, loader, name + ".uid", loader + ".uid"):
            Path(leftover).unlink(missing_ok=True)


# --- git merge driver ------------------------------------------------------------------


def merge_driver(base: Path, mine: Path, theirs: Path, label: str = "") -> int:
    """``joinery merge-driver scene %O %A %B %P``: write the merge into ``mine``.

    Exit 0 when every property settled; 1 when picks remain (the user's values
    are kept in the file, as git's "ours" would, and git reports a conflict); 2
    when a side isn't a scene Joinery can read (git's own text merge is not
    attempted: the file is left as the user's side).
    """
    try:
        result = merge(
            base.read_text(encoding="utf-8") if base.is_file() else "",
            mine.read_text(encoding="utf-8"),
            theirs.read_text(encoding="utf-8"),
        )
    except (OSError, UnicodeDecodeError, SceneError) as exc:
        print(f"joinery scene merge: {label or mine}: {exc}", file=sys.stderr)
        return 2
    mine.write_text(result.text, encoding="utf-8")
    if result.picks:
        print(
            f"joinery scene merge: {label or mine}: {len(result.picks)} "
            "propert"
            + ("y" if len(result.picks) == 1 else "ies")
            + " changed on both sides; your values are kept. Choose in Joinery's Team tab.",
            file=sys.stderr,
        )
        return 1
    return 0
