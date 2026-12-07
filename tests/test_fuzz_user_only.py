"""The user-only guards' raw-text form (``policy._guard_text``), for a line that
doesn't parse as shell, is linear in the line's length and matches exactly what the
earlier, searched patterns matched.

The earlier patterns are kept here as the oracle. Searched freely, they cost cubic
time on a long line of "joinery" words: a 12 kB line ran past the hook's 30 s
time-out, and a timed-out hook lets the call run.
"""

from __future__ import annotations

import re
import time

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from joinery import policy
from joinery.policy import user_only_violation

OLD = {
    "_USER_ONLY": r"\bjoinery\b(?:\s+\S+)*?\s+timeline\s+(?:restore|start)\b",
    "_USER_IMPORT": (
        r"\bjoinery\b(?:\s+\S+)*?\s+(?:references\s+add\b"
        r"|.*\s--(?:reference|design-doc)\b)"
    ),
    "_USER_PUBLISH": (
        r"\bjoinery\b(?:\s+\S+)*?\s+share\s+itch\b"
        r"|(?:^|[\s/\\\"'])butler(?:\.exe)?[\"']?\s+(?:\S+\s+)*?"
        r"(?:push|login|logout|upgrade)\b"
    ),
    "_USER_KITS": (
        r"\bjoinery(?:[\\/]cli\.py|\.cli)?\b(?:\s+\S+)*?\s+kit\s+"
        r"(?:import|export|remove)\b"
    ),
    "_USER_TIDY": (
        r"\bjoinery\b(?:\s+\S+)*?\s+tidy\b(?:\s+\S+)*?\s+"
        r"--(?:remove|yes|keep|unkeep|clear-caches)\b"
    ),
    "_USER_ANSWERS": r"\bjoinery\b(?:\s+\S+)*?\s+new\b.*\s--answers\b",
    "_USER_APPROVE": r"\bjoinery\b(?:\s+\S+)*?\s+approve\s+generation\b",
    "_USER_LOOK": r"\bjoinery\b(?:\s+\S+)*?\s+bible\b.*\s--approve\b",
    "_USER_ORIGIN": r"\bjoinery\b(?:\s+\S+)*?\s+origin\s+record\b",
    "_USER_REMOTE": (
        r"\bjoinery\b(?:\s+\S+)*?\s+remote\s+"
        r"(?:pair|confirm|scopes|projects|owner|expiry)\b"
    ),
    "_USER_ADDONS": (
        r"\bjoinery\b(?:\s+\S+)*?\s+addons\s+"
        r"(?:install|remove|enable|disable|configure)\b"
    ),
    "_USER_EDIT": r"\bjoinery\b(?:\s+\S+)*?\s+edit\s+save\b",
    "_USER_PLAYTEST": r"\bjoinery\b(?:\s+\S+)*?\s+playtest\b(?!.*--heatmap\b)",
}

WORDS = st.sampled_from(
    ["joinery", "JOINERY", "joinery.cli", "joinery/cli.py", "x/joinery", "xjoinery"]
    + ["tidy", "--remove", "--yes", "--keep", "--clear-caches", "new", "--answers"]
    + ["bible", "--approve", "references", "add", "--reference", "--design-doc"]
    + ["share", "itch", "butler", "butler.exe", "BUTLER", "push", "login", "kit"]
    + ["import", "timeline", "restore", "start", "origin", "record", "remote"]
    + ["pair", "addons", "install", "edit", "save", "playtest", "--heatmap"]
    + ["approve", "generation", "x", "'", '"', "/", ".", "-", "=", "--", "é"]
    # Whole guarded phrases, so the guards match often enough to compare.
    + ["timeline restore", "origin record", "approve generation", "edit save"]
    + ["addons install", "remote pair", "kit import", "share itch", "references add"]
    + ["joinery new", "joinery bible", "joinery tidy", "joinery playtest"]
)
#: Every separator but a newline: a guarded segment never holds one (_SEGMENTS).
GAPS = st.sampled_from([" ", " ", " ", "  ", "\t", "\r", "\x0b", "\x0c", "\xa0", ""])


@st.composite
def line(draw: st.DrawFn) -> str:
    parts = draw(st.lists(st.tuples(GAPS, WORDS), max_size=12))
    return "".join(gap + word for gap, word in parts) + draw(GAPS)


@settings(max_examples=3000, database=None, deadline=None)
@given(line())
def test_the_linear_guards_match_what_the_searched_ones_did(text: str) -> None:
    for name, old in OLD.items():
        flags = re.IGNORECASE if name == "_USER_PUBLISH" else 0
        before = re.search(old, text, flags) is not None
        after = getattr(policy, name).match(text) is not None
        assert before == after, (name, text)


@pytest.mark.parametrize(
    "unit", ["joinery ", "joinery x ", "joinery tidy ", "butler ", "joinery bible "]
)
def test_a_long_unparsable_line_is_judged_quickly(unit: str) -> None:
    text = unit * 20_000 + "'"  # 200 kB, and the open quote keeps it raw text.
    start = time.perf_counter()
    user_only_violation(text)
    assert time.perf_counter() - start < 2.0


def test_a_long_line_still_finds_its_guarded_command() -> None:
    text = "joinery x " * 20_000 + "joinery origin record art/a.png '"
    verdict = user_only_violation(text)
    assert verdict is not None
