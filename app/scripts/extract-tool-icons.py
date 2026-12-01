#!/usr/bin/env python3
"""Copy each tool's own icon out of Joinery's local worker images into src/assets/tools/.

    python3 -I app/scripts/extract-tool-icons.py [--out DIR]

Nothing is downloaded: every icon is a file the tool itself installs inside an
image already built on this machine (sandbox/*.Dockerfile), read with
`docker run --rm --network none --entrypoint cat`. An image that isn't built
here is skipped and named; the script never builds or pulls one.

Optimisation, so the icons stay small and crisp at 14-28 px:
  * SVG: editor metadata (sodipodi/inkscape/rdf), comments and whitespace are
    stripped and a viewBox is made sure of; the artwork itself is untouched.
  * PNG: scaled down to 64 px (2x the largest 28 px glyph) with macOS `sips`
    and quantised with `pngquant` when they're installed; copied as is otherwise.

The licence of each icon is recorded by hand in src/assets/tools/NOTICE.txt,
from the copyright files inside the same images; sources.json records the
source image, path and hashes this script saw.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

APP = Path(__file__).resolve().parent.parent
# The images that hold each tool, in the order they are tried (sandbox/*.Dockerfile).
CREATIVE = ["joinery-creative-worker", "joinery-inkscape-worker", "joinery-audacity-worker", "joinery-mcp-worker"]
BLENDERS = ["joinery-blender-worker", "joinery-creative-worker", "joinery-mcp-worker", "joinery-sandbox-runtime"]
HICOLOR = "/usr/share/icons/hicolor"

# tool id -> (images to try, path inside the image, kind)
ICONS: dict[str, tuple[list[str], str, str]] = {
    "blender": (BLENDERS, "/opt/blender/blender.svg", "svg"),
    "krita": (CREATIVE, f"{HICOLOR}/scalable/apps/krita.svgz", "svgz"),
    "gimp": (CREATIVE, f"{HICOLOR}/scalable/apps/gimp.svg", "svg"),
    "inkscape": (CREATIVE, f"{HICOLOR}/scalable/apps/org.inkscape.Inkscape.svg", "svg"),
    "audacity": (["joinery-audacity-worker"], f"{HICOLOR}/scalable/apps/audacity.svg", "svg"),
    # SuperCollider ships no scalable icon; 48 px is its largest.
    "supercollider": (CREATIVE, f"{HICOLOR}/48x48/apps/supercollider.png", "png"),
    "surge-xt": (["joinery-creative-worker", "joinery-inkscape-worker"], "/usr/share/icons/scalable/apps/surge-xt.svg", "svg"),
    # Material Maker is a Godot export with no desktop icon; its bundled manual carries the app icon.
    "material-maker": (["joinery-creative-worker", "joinery-blender-worker", "joinery-mcp-worker"], "/opt/material-maker/doc/_static/icon.png", "png"),
    # Godot's official binary embeds its app icon (main/app_icon.png) as a PNG.
    "godot": (["joinery-godot-worker"], "/usr/local/bin/godot", "png-embedded"),
}

STRIP_NS = (
    "http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd",
    "http://www.inkscape.org/namespaces/inkscape",
    "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "http://purl.org/dc/elements/1.1/",
    "http://creativecommons.org/ns#",
    "http://web.resource.org/cc/",
    "http://ns.adobe.com/AdobeIllustrator/10.0/",
    "http://ns.adobe.com/Graphs/1.0/",
    "http://ns.adobe.com/SaveForWeb/1.0/",
    "http://ns.adobe.com/Extensibility/1.0/",
)
SVG = "http://www.w3.org/2000/svg"
XLINK = "http://www.w3.org/1999/xlink"


def have_image(image: str) -> bool:
    return subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0


def read_from(image: str, path: str) -> bytes | None:
    r = subprocess.run(
        ["docker", "run", "--rm", "--network", "none", "--entrypoint", "cat", image, path],
        capture_output=True,
    )
    return r.stdout if r.returncode == 0 and r.stdout else None


def ns_of(name: str) -> str:
    return name[1:].split("}", 1)[0] if name.startswith("{") else ""


def minify_svg(data: bytes) -> bytes:
    ET.register_namespace("", SVG)
    ET.register_namespace("xlink", XLINK)
    root = ET.fromstring(data)
    # Drop editor-only elements and attributes.
    for parent in root.iter():
        for child in list(parent):
            tag = child.tag if isinstance(child.tag, str) else ""
            if ns_of(tag) in STRIP_NS or tag in (f"{{{SVG}}}metadata", f"{{{SVG}}}title", f"{{{SVG}}}desc"):
                parent.remove(child)
        for attr in list(parent.attrib):
            if ns_of(attr) in STRIP_NS:
                del parent.attrib[attr]
        if parent.text and not parent.text.strip():
            parent.text = None
        if parent.tail and not parent.tail.strip():
            parent.tail = None
    # An <img> only scales an SVG that has a viewBox.
    if "viewBox" not in root.attrib:
        w = re.match(r"[\d.]+", root.attrib.get("width", ""))
        h = re.match(r"[\d.]+", root.attrib.get("height", ""))
        if w and h:
            root.set("viewBox", f"0 0 {w.group(0)} {h.group(0)}")
    for a in ("width", "height"):
        root.attrib.pop(a, None)
    # Path coordinates to a precision far below a pixel at glyph sizes
    # (1/100 of a unit in a <=256-unit viewBox, 1/10 above).
    vb = [float(v) for v in re.split(r"[\s,]+", root.attrib.get("viewBox", "0 0 1024 1024").strip())]
    places = 2 if max(vb[2], vb[3]) <= 256 else 1
    num = re.compile(r"-?\d*\.\d+(?:[eE][-+]?\d+)?")

    def rounded(m: re.Match[str]) -> str:
        s = f"{round(float(m.group(0)), places):.{places}f}".rstrip("0").rstrip(".")
        return "0" if s in ("-0", "") else s

    for el in root.iter():
        for a in ("d", "points"):
            if a in el.attrib:
                el.set(a, num.sub(rounded, el.attrib[a]))
    out = ET.tostring(root, encoding="unicode")
    out = re.sub(r">\s+<", "><", out)
    return out.encode()


def carve_png(binary: bytes) -> bytes | None:
    """The first square PNG of 64 px or more inside a binary (Godot's app icon)."""
    sig = b"\x89PNG\r\n\x1a\n"
    i = 0
    while (i := binary.find(sig, i)) >= 0:
        w, h = struct.unpack(">II", binary[i + 16 : i + 24])
        end = binary.find(b"IEND", i)
        if w == h and 64 <= w <= 1024 and end > 0:
            return binary[i : end + 8]
        i += len(sig)
    return None


def shrink_png(src: Path, dst: Path) -> None:
    w = struct.unpack(">I", src.read_bytes()[16:20])[0]
    shutil.copyfile(src, dst)
    if w > 64 and shutil.which("sips"):
        subprocess.run(["sips", "-Z", "64", str(dst)], capture_output=True, check=True)
    if shutil.which("pngquant"):
        subprocess.run(["pngquant", "--force", "--skip-if-larger", "--quality", "80-100", "--ext", ".png", str(dst)], capture_output=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    ap.add_argument("--out", type=Path, default=APP / "src" / "assets" / "tools")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    present = {img: have_image(img) for spec in ICONS.values() for img in spec[0]}
    sources: dict[str, dict[str, str]] = {}
    missing: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        for tool, (images, path, kind) in ICONS.items():
            data = image = None
            for img in images:
                if present[img] and (data := read_from(img, path)):
                    image = img
                    break
            if data is None or image is None:
                missing.append(f"{tool}: {path} not found in {', '.join(i for i in images if present[i]) or 'no local image'}"
                               + (f" (not built here: {', '.join(i for i in images if not present[i])})" if not all(present[i] for i in images) else ""))
                continue
            raw_sha = hashlib.sha256(data).hexdigest()
            if kind == "png-embedded":
                data = carve_png(data)
                if data is None:
                    missing.append(f"{tool}: no embedded PNG icon in {path}")
                    continue
            if kind == "svgz":
                data = gzip.decompress(data)
            if kind in ("svg", "svgz"):
                dst = args.out / f"{tool}.svg"
                dst.write_bytes(minify_svg(data))
            else:
                staged = Path(tmp) / f"{tool}.png"
                staged.write_bytes(data)
                dst = args.out / f"{tool}.png"
                shrink_png(staged, dst)
            sources[tool] = {
                "image": image,
                "path": path,
                "source_sha256": raw_sha,
                "file": dst.name,
                "sha256": hashlib.sha256(dst.read_bytes()).hexdigest(),
            }
            print(f"{tool:15} {image}:{path} -> {dst.name} ({dst.stat().st_size} bytes)")
    (args.out / "sources.json").write_text(json.dumps(sources, indent=2, sort_keys=True) + "\n")
    for m in missing:
        print(f"missing  {m}", file=sys.stderr)
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
