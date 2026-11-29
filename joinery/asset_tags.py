"""Automatic tags for the Assets view: where an asset sits, its family and what it is.

Every tag comes from facts already in the project (the asset's path, the app that made
it, its recipe's note), so they need no upkeep and read the same on every machine. The
editor groups each section by :func:`folder` and :func:`family`, shows the kind tag as a
chip and lets the search match any tag (``tag:plant``). The user's own tags live beside
the categories in ``design/asset_tags.toml``, kept by the editor.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from pathlib import PurePosixPath

#: What an asset is, from one word of its name or note. The first match wins.
KIND_WORDS: dict[str, frozenset[str]] = {
    "character": frozenset(
        {
            "character", "worker", "person", "player", "npc", "yardie", "body",
            "hand", "arm", "leg", "head", "glove", "face",
        }
    ),
    "cosmetic": frozenset(
        {
            "beard", "hair", "hairstyle", "hat", "cap", "beanie", "glasses",
            "goggles", "shades", "sunglasses", "specs", "moustache", "mustache",
            "tattoo", "outfit", "shirt", "helmet",
        }
    ),
    "plant": frozenset(
        {
            "plant", "tree", "bush", "shrub", "hedge", "flower", "grass", "weed",
            "scrub", "leaf", "leaves", "vine", "thorn", "stump", "log", "moss",
            "cactus", "fern", "foliage",
        }
    ),
    "critter": frozenset(
        {
            "critter", "animal", "alligator", "crow", "raccoon", "bird", "cat",
            "dog", "frog", "fish", "snake", "rat", "mouse", "squirrel", "possum",
            "insect", "bug", "bee", "duck",
        }
    ),
    "tool": frozenset(
        {
            "tool", "hammer", "saw", "rake", "shovel", "spade", "mower", "trimmer",
            "blower", "weeder", "hose", "ladder", "scythe", "shears", "wrench",
            "drill", "axe", "brush", "skimmer", "pliers", "trowel",
        }
    ),
    "decor": frozenset(
        {
            "decor", "gnome", "flamingo", "bench", "chair", "fence", "gate",
            "statue", "lamp", "sign", "planter", "ornament", "shed", "table",
            "fountain", "birdbath",
        }
    ),
}

#: Body words that name a character only in a file name: a note's "held in the hand"
#: says nothing about what the asset is.
BODY_WORDS = frozenset({"body", "hand", "arm", "leg", "head", "face", "glove"})

#: Kinds of asset a kind tag fits; a sound named "step_grass" is not a plant.
TAGGED_KINDS = frozenset({"model", "material", "image", "scene", "other", ""})

#: Folders that only say "these are sources", never how the user sorts things.
PLUMBING = frozenset({"sources"})


def words(text: str) -> list[str]:
    """Lower-case words of a file stem or a sentence; digits and single letters dropped."""
    return [
        w for w in re.split(r"[^a-z0-9]+", text.lower()) if len(w) > 1 and not w.isdigit()
    ]


def folder(path: str) -> list[str]:
    """The folders the user sorted ``path`` into, under art/ or audio/ and sources/.

    ``art/sources/kits/backdrop_bush_a.blend`` → ``["kits"]``; an imported kit's own
    ``kits/<name>/art/…`` starts with the kit's name.
    """
    parts = list(PurePosixPath(path).parts[:-1])
    lead: list[str] = []
    if len(parts) > 2 and parts[0] == "kits":
        lead, parts = [parts[1]], parts[2:]
    if parts and parts[0] in {"art", "audio"}:
        parts = parts[1:]
    return lead + [p for p in parts if p not in PLUMBING]


def stem_word(path: str) -> str:
    """The first word of the file name: ``beard_goatee.blend`` → ``beard``."""
    found = words(PurePosixPath(path).stem)
    return found[0] if found else ""


def families(paths: Iterable[str]) -> dict[str, str]:
    """Each path's first name word, kept only when two or more paths share it."""
    stems = {path: stem_word(path) for path in paths}
    shared = Counter(stem for stem in stems.values() if stem)
    return {path: stem for path, stem in stems.items() if stem and shared[stem] > 1}


def _kind_of_word(word: str, *, body: bool = True) -> str:
    for candidate in (word, word.removesuffix("s")):
        if not body and candidate in BODY_WORDS:
            continue
        for kind, known in KIND_WORDS.items():
            if candidate in known:
                return kind
    return ""


def kind_tag(path: str, note: str = "", asset_kind: str = "") -> str:
    """What the asset is (character, cosmetic, plant, critter, tool, decor, prop), or "".

    The name's last word is read first (``hedge_trimmer`` is a trimmer, a tool), then the
    note's first clause in order (``Buzz cut hairstyle for the yard worker``). A model
    nothing else names is a prop. Sounds get none.
    """
    if asset_kind not in TAGGED_KINDS:
        return ""
    for word in reversed(words(PurePosixPath(path).stem)):
        if found := _kind_of_word(word):
            return found
    clause = re.split(r"[.:;,(]", note, maxsplit=1)[0]
    for word in words(clause):
        if found := _kind_of_word(word, body=False):
            return found
    if "props" in folder(path) or asset_kind == "model":
        return "prop"
    return ""


def auto_tags(
    path: str, *, tool: str = "", note: str = "", family: str = "", asset_kind: str = ""
) -> list[str]:
    """The asset's automatic tags, most telling first: kind, folders, family, app."""
    found = [
        kind_tag(path, note, asset_kind),
        *folder(path),
        family,
        tool,
    ]
    return list(dict.fromkeys(tag.lower() for tag in found if tag))
