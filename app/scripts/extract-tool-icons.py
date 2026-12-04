#!/usr/bin/env python3
"""Bundle each tool's own icon into src/assets/tools/, unaltered.

    python3 -I app/scripts/extract-tool-icons.py [--out DIR]

Where an icon comes from:
  * the file the tool itself installs inside one of Joinery's local worker
    images (sandbox/*.Dockerfile), read with
    `docker run --rm --network none --entrypoint cat`. An image that isn't
    built here is skipped and named; the script never builds or pulls one.
  * for a tool whose image holds no good icon (Godot: none as a file;
    SuperCollider: 48 px at most), the official icon from the project's own
    source repository, at a pinned tag and a pinned SHA-256. Nothing else is
    ever downloaded, and never from an icon collection.

The artwork is never changed:
  * PNG: copied byte for byte.
  * SVG: kept byte for byte except for removals that cannot draw anything -
    XML comments, <metadata>, the editor's <sodipodi:namedview>, and
    sodipodi:/inkscape: attributes - plus a viewBox when the root has only a
    width and height. No coordinate is rounded and no element, gradient,
    clip path, mask, filter, transform or style is touched. The script then
    renders the original and the cleaned file with `rsvg-convert` and fails
    unless the two pictures are identical.

Licences are recorded by hand in src/assets/tools/NOTICE.txt; sources.json
records where each file came from and the hashes this script saw.
"""


from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path
from typing import NamedTuple

APP = Path(__file__).resolve().parent.parent
# The images that hold each tool, in the order they are tried (sandbox/*.Dockerfile).
CREATIVE = ["joinery-creative-worker", "joinery-inkscape-worker", "joinery-audacity-worker", "joinery-mcp-worker"]
BLENDERS = ["joinery-blender-worker", "joinery-creative-worker", "joinery-mcp-worker", "joinery-sandbox-runtime"]
HICOLOR = "/usr/share/icons/hicolor"


class InImage(NamedTuple):
    """A file the tool installs inside a local worker image."""

    images: list[str]
    path: str
    kind: str  # svg | svgz | png


class Official(NamedTuple):
    """A file in the project's own source repository, at a pinned tag and hash."""

    url: str
    sha256: str
    kind: str  # svg | png


ICONS: dict[str, InImage | Official] = {
    "blender": InImage(BLENDERS, "/opt/blender/blender.svg", "svg"),
    "krita": InImage(CREATIVE, f"{HICOLOR}/scalable/apps/krita.svgz", "svgz"),
    "gimp": InImage(CREATIVE, f"{HICOLOR}/scalable/apps/gimp.svg", "svg"),
    "inkscape": InImage(CREATIVE, f"{HICOLOR}/scalable/apps/org.inkscape.Inkscape.svg", "svg"),
    "audacity": InImage(["joinery-audacity-worker"], f"{HICOLOR}/scalable/apps/audacity.svg", "svg"),
    "surge-xt": InImage(["joinery-creative-worker", "joinery-inkscape-worker"], "/usr/share/icons/scalable/apps/surge-xt.svg", "svg"),
    # Material Maker is a Godot export with no desktop icon; its bundled manual carries the app icon (256 px).
    "material-maker": InImage(["joinery-creative-worker", "joinery-blender-worker", "joinery-mcp-worker"], "/opt/material-maker/doc/_static/icon.png", "png"),
    # The SuperCollider package installs its cube at 48 px only; the project's repository has it at 128 px.
    "supercollider": Official(
        "https://raw.githubusercontent.com/supercollider/supercollider/Version-3.13.0/icons/sc_cube_128x128.png",
        "6a8354fe5d9e3a13ee9435e2779cd63c9ffbfac09bbae5451344da3dd7941cd8",
        "png",
    ),
    # Godot's binary holds its icon only as an embedded 128 px PNG; the repository has the vector original.
    "godot": Official(
        "https://raw.githubusercontent.com/godotengine/godot/4.6-stable/icon.svg",
        "1443ae974842b81765d5b50e6a729ebbf41eba2e9e515ab0919f2ea5c8b8f475",
        "svg",
    ),
}

# What may be removed from an SVG: none of it can draw anything.
COMMENT = re.compile(rb"<!--.*?-->", re.DOTALL)
METADATA = re.compile(rb"<(?:svg:)?metadata\b[^>]*?(?:/>|>.*?</(?:svg:)?metadata\s*>)", re.DOTALL)
NAMEDVIEW = re.compile(rb"<sodipodi:namedview\b[^>]*?(?:/>|>.*?</sodipodi:namedview\s*>)", re.DOTALL)
EDITOR_ATTR = re.compile(rb"""\s+(?:sodipodi|inkscape):[\w.-]+\s*=\s*(?:"[^"]*"|'[^']*')""")
ROOT_TAG = re.compile(rb"<(?:svg:)?svg\b[^>]*>", re.DOTALL)


def have_image(image: str) -> bool:
    return subprocess.run(["docker", "image", "inspect", image], check=False, capture_output=True).returncode == 0


def read_from(image: str, path: str) -> bytes | None:
    r = subprocess.run(
        ["docker", "run", "--rm", "--network", "none", "--entrypoint", "cat", image, path],
        check=False,
        capture_output=True,
    )
    return r.stdout if r.returncode == 0 and r.stdout else None


def download(url: str, sha256: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "icon-fetch"}), timeout=60) as r:
        data: bytes = r.read()
    got = hashlib.sha256(data).hexdigest()
    if got != sha256:
        raise SystemExit(f"{url}: SHA-256 is {got}, expected {sha256}")
    return data


def clean_svg(data: bytes) -> bytes:
    """The same SVG without editor leftovers; every byte that draws is kept as it was."""
    out = COMMENT.sub(b"", data)
    out = METADATA.sub(b"", out)
    out = NAMEDVIEW.sub(b"", out)
    # Editor attributes only inside tags (never inside text or CDATA).
    out = re.sub(rb"<[^<>!?][^<>]*>", lambda m: EDITOR_ATTR.sub(b"", m.group(0)), out)
    # An <img> scales an SVG reliably only when it has a viewBox.
    root = ROOT_TAG.search(out)
    if root and b"viewBox" not in root.group(0):
        w = re.search(rb"""\swidth\s*=\s*["']([\d.]+)(?:px)?["']""", root.group(0))
        h = re.search(rb"""\sheight\s*=\s*["']([\d.]+)(?:px)?["']""", root.group(0))
        if w and h:
            tag = root.group(0)
            end = len(tag) - (2 if tag.endswith(b"/>") else 1)
            tag = tag[:end] + b' viewBox="0 0 ' + w.group(1) + b" " + h.group(1) + b'"' + tag[end:]
            out = out[: root.start()] + tag + out[root.end() :]
    return out


def render(svg: Path, px: int) -> bytes:
    """The SVG's picture as librsvg draws it (PNG; the same pixels give the same bytes)."""
    r = subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), "-f", "png", str(svg)], capture_output=True, check=True)
    return r.stdout


def assert_same_picture(tool: str, original: bytes, cleaned: bytes, tmp: Path) -> None:
    a, b = tmp / f"{tool}.original.svg", tmp / f"{tool}.cleaned.svg"
    a.write_bytes(original)
    b.write_bytes(cleaned)
    for px in (24, 256):
        if render(a, px) != render(b, px):
            raise SystemExit(f"{tool}: the cleaned SVG does not render like the original at {px} px; nothing was written for it")


def main() -> int:
    ap = argparse.ArgumentParser(description=(__doc__ or "").split("\n", 1)[0])
    ap.add_argument("--out", type=Path, default=APP / "src" / "assets" / "tools")
    args = ap.parse_args()
    if not shutil.which("rsvg-convert"):
        print("rsvg-convert is needed to check that the SVGs still render as the originals (librsvg)", file=sys.stderr)
        return 2
    args.out.mkdir(parents=True, exist_ok=True)
    present = {img: have_image(img) for spec in ICONS.values() if isinstance(spec, InImage) for img in spec.images}
    sources: dict[str, dict[str, str]] = {}
    missing: list[str] = []
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        for tool, spec in ICONS.items():
            entry: dict[str, str]
            if isinstance(spec, Official):
                data = download(spec.url, spec.sha256)
                entry = {"url": spec.url}
                where = spec.url
            else:
                found = next(((img, d) for img in spec.images if present[img] and (d := read_from(img, spec.path))), None)
                if found is None:
                    here = ", ".join(i for i in spec.images if present[i]) or "no local image"
                    absent = [i for i in spec.images if not present[i]]
                    missing.append(f"{tool}: {spec.path} not found in {here}" + (f" (not built here: {', '.join(absent)})" if absent else ""))
                    continue
                image, data = found
                entry = {"image": image, "path": spec.path}
                where = f"{image}:{spec.path}"
            raw_sha = hashlib.sha256(data).hexdigest()
            if spec.kind == "svgz":
                data = gzip.decompress(data)
            if spec.kind in ("svg", "svgz"):
                cleaned = clean_svg(data)
                assert_same_picture(tool, data, cleaned, tmp)
                dst = args.out / f"{tool}.svg"
                dst.write_bytes(cleaned)
            else:
                dst = args.out / f"{tool}.png"
                dst.write_bytes(data)
            sources[tool] = {**entry, "source_sha256": raw_sha, "file": dst.name, "sha256": hashlib.sha256(dst.read_bytes()).hexdigest()}
            print(f"{tool:15} {where} -> {dst.name} ({dst.stat().st_size} bytes)")
    # A tool whose image isn't here keeps the icon and the record it already has.
    record = args.out / "sources.json"
    kept = json.loads(record.read_text()) if record.is_file() else {}
    sources = {**{t: e for t, e in kept.items() if t in ICONS and (args.out / str(e.get("file"))).is_file()}, **sources}
    record.write_text(json.dumps(sources, indent=2, sort_keys=True) + "\n")
    for m in missing:
        print(f"missing  {m}", file=sys.stderr)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
