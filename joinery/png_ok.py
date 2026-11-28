"""Whole-PNG check shared by every writer of review and preview pictures.

A render that was cut short is still a file, but Godot logs it as a corrupt
image (Yard Day). Writers check it here before they cache, copy or present it.
"""

from __future__ import annotations

from pathlib import Path

#: A PNG starts with this and ends with an empty IEND chunk.
PNG_HEAD = b"\x89PNG\r\n\x1a\n"
PNG_END = b"\x00\x00\x00\x00IEND\xaeB`\x82"


def png_ok(path: Path) -> bool:
    """Whether [param path] holds a whole PNG, not a partial render."""
    try:
        with path.open("rb") as image:
            if image.read(len(PNG_HEAD)) != PNG_HEAD:
                return False
            image.seek(-len(PNG_END), 2)
            return image.read(len(PNG_END)) == PNG_END
    except (OSError, ValueError):
        return False
