"""Build the Joinery logo kit (direction B4, "Selected key") from hand-chosen geometry.

    python3 design/logo/kit/build_kit.py [--skill-scripts <logo-design-skill/scripts>]

Masters are written as plain SVG; rasters come from rsvg-convert, the .icns from iconutil, and the web set from
the logo-design skill's export_variants.py when --skill-scripts is given. No generative tools; nothing traced.
"""
import argparse
import json
import shutil
import struct
import subprocess
import sys
from math import cos, radians, sin, tan
from pathlib import Path

KIT = Path(__file__).parent
M = KIT / "masters"

# ---- palette (DESIGN.md + the Workshop proposal) ----
BRASS = "#E6B66B"        # mark on dark tiles; Workshop accent-dark
BENCH = "#8A5F22"        # brass for light backgrounds (5.3:1 on white); Workshop accent
CHARCOAL = "#1F1D1A"     # tile and one-colour ink; Workshop primary
PAPER = "#FAF9F7"        # Workshop surface


def f(v):
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def poly(pts, dx=0.0, dy=0.0, k=1.0):
    return "M" + "L".join(f"{f(x * k + dx)} {f(y * k + dy)}" for x, y in pts) + "Z"


def rot(pts, deg, cx, cy):
    a = radians(deg)
    return [(cx + (x - cx) * cos(a) - (y - cy) * sin(a), cy + (x - cx) * sin(a) + (y - cy) * cos(a)) for x, y in pts]


def key(cx, cy, half_len, half_end, flank=15, axis=-45):
    waist = half_end - half_len * tan(radians(flank))
    pts = [(cx - half_len, cy - half_end), (cx, cy - waist), (cx + half_len, cy - half_end),
           (cx + half_len, cy + half_end), (cx, cy + waist), (cx - half_len, cy + half_end)]
    return rot(pts, axis, cx, cy)


def corners(o, arm, t, size):
    tl = [(o, o), (o + arm, o), (o + arm, o + t), (o + t, o + t), (o + t, o + arm), (o, o + arm)]
    return [tl, [(size - x, size - y) for x, y in tl]]


# ---- the symbol, three cuts ----
def symbol_parts(reversed_=False):
    """Full mark on a 256 grid. The reversed cut is thinned ~2 % against irradiation (light on dark)."""
    t, hl, he = (45, 49.5, 29.4) if reversed_ else (46, 50, 30)
    return corners(32, 88, t, 256) + [key(128, 128, hl, he)]


def small_parts():
    """16-unit cut for 16-32 px with no tile: corners 3 units thick on whole pixels."""
    tl = [(1, 1), (7, 1), (7, 4), (4, 4), (4, 7), (1, 7)]
    return [tl, [(16 - x, 16 - y) for x, y in tl], key(8, 8, 3.4, 2.1)]


def tile_small_parts():
    """16-unit cut inside a full-bleed tile: corners 2 units thick, 3-unit margin, whole pixels."""
    tl = [(3, 3), (8, 3), (8, 5), (5, 5), (5, 8), (3, 8)]
    return [tl, [(16 - x, 16 - y) for x, y in tl], key(8, 8, 2.6, 1.55)]


# ---- the wordmark: geometric letters, stems 26, flat terminals, baseline 180, cap 40, x-height 76 ----
def wordmark_paths(dx=0.0, dy=0.0, k=1.0):
    X = lambda x: f(x * k + dx)
    Y = lambda y: f(y * k + dy)
    R = lambda r: f(r * k)
    out = []  # (d, evenodd)
    x = 0.0
    # J  (84 wide): stem 58..84, hook outer r 42 / inner r 16 centred (42,138)
    out.append((f"M{X(x+58)} {Y(40)}H{X(x+84)}V{Y(138)}A{R(42)} {R(42)} 0 0 1 {X(x)} {Y(138)}H{X(x+26)}"
                f"A{R(16)} {R(16)} 0 0 0 {X(x+58)} {Y(138)}Z", False))
    x += 84 + 14
    # o  (108 wide): ring R 54 / r 28, centre y 128 (2-unit overshoot top and bottom)
    cx, cy = x + 54, 128
    out.append((f"M{X(cx+54)} {Y(cy)}A{R(54)} {R(54)} 0 1 1 {X(cx-54)} {Y(cy)}A{R(54)} {R(54)} 0 1 1 {X(cx+54)} {Y(cy)}Z"
                f"M{X(cx+28)} {Y(cy)}A{R(28)} {R(28)} 0 1 0 {X(cx-28)} {Y(cy)}A{R(28)} {R(28)} 0 1 0 {X(cx+28)} {Y(cy)}Z", True))
    x += 108 + 18
    # i  (26 wide): stem + square tittle at cap height
    out.append((poly([(x, 76), (x + 26, 76), (x + 26, 180), (x, 180)], dx, dy, k)
                + poly([(x, 40), (x + 26, 40), (x + 26, 66), (x, 66)], dx, dy, k), False))
    x += 26 + 20
    # n  (92 wide): arch centre (46,120), R 46 / r 20, overshoot to y 74
    ya = 120 - (46 ** 2 - 20 ** 2) ** 0.5
    out.append((f"M{X(x)} {Y(180)}V{Y(76)}H{X(x+26)}V{Y(ya)}A{R(46)} {R(46)} 0 0 1 {X(x+92)} {Y(120)}V{Y(180)}H{X(x+66)}"
                f"V{Y(120)}A{R(20)} {R(20)} 0 0 0 {X(x+26)} {Y(120)}V{Y(180)}Z", False))
    x += 92 + 16
    # e  (108 wide): ring R 54 / r 28, bar 117..139, aperture cut radially at 35 degrees
    cx, cy, Ro, Ri = x + 54, 128, 54, 28
    ax = (Ro ** 2 - 11 ** 2) ** 0.5
    ix = (Ri ** 2 - 11 ** 2) ** 0.5
    c35, s35 = cos(radians(35)), sin(radians(35))
    out.append((f"M{X(cx+ax)} {Y(cy+11)}A{R(Ro)} {R(Ro)} 0 1 0 {X(cx+Ro*c35)} {Y(cy+Ro*s35)}"
                f"L{X(cx+Ri*c35)} {Y(cy+Ri*s35)}A{R(Ri)} {R(Ri)} 0 0 1 {X(cx-ix)} {Y(cy+11)}H{X(cx+ix)}Z"
                f"M{X(cx-ix)} {Y(cy-11)}A{R(Ri)} {R(Ri)} 0 0 1 {X(cx+ix)} {Y(cy-11)}Z", True))
    x += 108 + 18
    # r  (60 wide): stem + quarter arch + flat terminal
    out.append((f"M{X(x)} {Y(180)}V{Y(76)}H{X(x+26)}V{Y(ya)}A{R(46)} {R(46)} 0 0 1 {X(x+46)} {Y(74)}H{X(x+60)}V{Y(100)}"
                f"H{X(x+46)}A{R(20)} {R(20)} 0 0 0 {X(x+26)} {Y(120)}V{Y(180)}Z", False))
    x += 60 + 4
    # y  (92 wide): arms at 22.8 degrees from vertical, descender to 228
    pts = [(0, 76), (28, 76), (46, 118.75), (64, 76), (92, 76), (28, 228), (0, 228), (32, 152)]
    out.append((poly([(x + px, py) for px, py in pts], dx, dy, k), False))
    x += 92
    return out, x  # x = advance width (664)


WORD_W = 664


def svg_doc(view_w, view_h, body, title="Joinery", extra=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(view_w)} {f(view_h)}"{extra}>\n'
            f"  <title>{title}</title>\n{body}</svg>\n")


def paths_el(parts, fill=None, dx=0, dy=0, k=1.0):
    fa = f' fill="{fill}"' if fill else ""
    return "".join(f'  <path{fa} d="{poly(p, dx, dy, k)}"/>\n' for p in parts)


def word_el(fill=None, dx=0, dy=0, k=1.0):
    fa = f' fill="{fill}"' if fill else ""
    ps, _ = wordmark_paths(dx, dy, k)
    return "".join(f'  <path{fa}{" fill-rule=\"evenodd\"" if eo else ""} d="{d}"/>\n' for d, eo in ps)


def tile_doc(size, rx, inset, parts, grid, bg=CHARCOAL, fg=BRASS, title="Joinery"):
    """A rounded tile of `size` with the mark (drawn on a `grid`-unit canvas) scaled into the tile minus `inset`."""
    body_w = size - 2 * inset
    k = body_w / grid
    body = f'  <rect x="{f(inset)}" y="{f(inset)}" width="{f(body_w)}" height="{f(body_w)}" rx="{f(rx)}" fill="{bg}"/>\n'
    body += paths_el(parts, fg, inset, inset, k)
    return svg_doc(size, size, body, title)


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    return path


def masters():
    M.mkdir(parents=True, exist_ok=True)
    out = {}
    out["symbol"] = write(M / "symbol.svg", svg_doc(256, 256, paths_el(symbol_parts())))
    out["symbol-reversed"] = write(M / "symbol-reversed.svg", svg_doc(256, 256, paths_el(symbol_parts(True), "#FFFFFF"), extra=' style="background:#000"'))
    out["symbol-small"] = write(M / "symbol-small.svg", svg_doc(16, 16, paths_el(small_parts())))
    out["wordmark"] = write(M / "wordmark.svg", svg_doc(WORD_W + 0, 256, word_el(dy=8)))  # cap 48..188, descender to 236
    # Horizontal lockup: mark 192 tall (1.37 x cap height); cap height centred on the mark; gap = one corner (46).
    gap = 46
    hx = 224 + gap
    h_body = paths_el(symbol_parts()) + word_el(dx=hx, dy=-12)  # cap 28..168? -> centre the cap on y 128
    # cap 40..180 shifted by -12 -> 28..168, centre 98: move to centre 128 instead
    h_body = paths_el(symbol_parts()) + word_el(dx=hx, dy=18)   # cap 58..198, centre 128; descender to 246
    out["lockup-horizontal"] = write(M / "lockup-horizontal.svg", svg_doc(hx + WORD_W + 32, 256, h_body))
    # Stacked lockup: mark centred above, gap = one corner (46) between mark and cap height.
    sw = WORD_W + 64
    sx = (sw - 256) / 2
    s_body = paths_el(symbol_parts(), dx=sx) + word_el(dx=32, dy=224 + gap - 40)
    out["lockup-stacked"] = write(M / "lockup-stacked.svg", svg_doc(sw, 224 + gap + 140 + 48 + 32, s_body))
    # Tiles
    out["tile"] = write(M / "app-tile.svg", tile_doc(1024, 228, 0, symbol_parts(True), 256))
    out["tile-macos"] = write(M / "app-tile-macos.svg", tile_doc(1024, 185.4, 100, symbol_parts(True), 256))
    out["tile-small"] = write(M / "app-tile-small.svg", tile_doc(16, 3.5, 0, tile_small_parts(), 16))
    return out


def rsvg(svg, size, out, height=None):
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(height or size), str(svg), "-o", str(out)], check=True)
    return out


def ico(pngs, out):
    """A .ico with one PNG entry per size (read by Windows Vista and later)."""
    data = [(s, p.read_bytes()) for s, p in sorted(pngs.items())]
    header = struct.pack("<HHH", 0, 1, len(data))
    offset = 6 + 16 * len(data)
    entries, blobs = b"", b""
    for s, b in data:
        entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(b), offset + len(blobs))
        blobs += b
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(header + entries + blobs)
    return out


def app_png(size, out, macos=False):
    """Pick the right cut for a size: the small tile up to 32 px, the full tile above."""
    if size <= 32:
        return rsvg(M / "app-tile-small.svg", size, out)
    return rsvg(M / ("app-tile-macos.svg" if macos else "app-tile.svg"), size, out)


def platform_sets(skill_scripts):
    files = []
    # macOS .icns via iconutil
    iconset = KIT / "macos" / "Joinery.iconset"
    if iconset.exists():
        shutil.rmtree(iconset)
    for base in (16, 32, 128, 256, 512):
        files.append(app_png(base, iconset / f"icon_{base}x{base}.png", macos=True))
        files.append(app_png(base * 2, iconset / f"icon_{base}x{base}@2x.png", macos=True))
    subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(KIT / "macos" / "Joinery.icns")], check=True)
    files.append(KIT / "macos" / "Joinery.icns")
    # Linux hicolor
    for s in (16, 22, 24, 32, 48, 64, 128, 256, 512):
        files.append(app_png(s, KIT / "linux" / "hicolor" / f"{s}x{s}" / "apps" / "joinery.png"))
    sc = KIT / "linux" / "hicolor" / "scalable" / "apps" / "joinery.svg"
    sc.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(M / "app-tile.svg", sc)
    files.append(sc)
    # Windows .ico
    wp = {s: app_png(s, KIT / "windows" / "png" / f"joinery-{s}.png") for s in (16, 24, 32, 48, 64, 128, 256)}
    files.append(ico(wp, KIT / "windows" / "joinery.ico"))
    # Godot editor (same names and sizes as release/icon/build_icons.py and patch 0027)
    g = KIT / "godot"
    files.append(app_png(256, g / "main" / "app_icon_editor.png"))
    files.append(app_png(256, g / "main" / "app_icon_editor_macos.png", macos=True))
    splash = write(KIT / "godot" / "_splash.svg", svg_doc(800, 600, f'  <rect width="800" height="600" fill="{CHARCOAL}"/>\n'
                                                       + paths_el(symbol_parts(True), BRASS, 400 - 96, 300 - 96, 192 / 256)))
    files.append(rsvg(splash, 800, g / "main" / "splash_editor.png", 600))
    splash.unlink()
    shutil.copy(KIT / "windows" / "joinery.ico", (g / "platform" / "windows").mkdir(parents=True, exist_ok=True) or g / "platform" / "windows" / "godot.ico")
    files.append(g / "platform" / "windows" / "godot.ico")
    # The Project Manager's logo: an editor icon the editor rasterises at 24 px (100 %), so it uses the small tile cut.
    files.append(write(g / "editor" / "icons" / "JoineryLogo.svg",
                       tile_doc(16, 3.5, 0, tile_small_parts(), 16).replace('viewBox="0 0 16 16"', 'width="24" height="24" viewBox="0 0 16 16"')))
    # Desktop app (Tauri) icon slots, same names as app/src-tauri/icons
    t = KIT / "app" / "tauri"
    for name, s in (("32x32.png", 32), ("64x64.png", 64), ("128x128.png", 128), ("128x128@2x.png", 256), ("icon.png", 512)):
        files.append(app_png(s, t / name, macos=True))
    shutil.copy(KIT / "macos" / "Joinery.icns", t / "icon.icns")
    shutil.copy(KIT / "windows" / "joinery.ico", t / "icon.ico")
    files += [t / "icon.icns", t / "icon.ico"]
    # In-app SVGs: currentColor so they follow the theme
    a = KIT / "app"
    cc = lambda doc: doc.replace("<svg ", '<svg fill="currentColor" ', 1)
    files.append(write(a / "sidebar-mark.svg", cc(svg_doc(16, 16, paths_el(small_parts())))))
    files.append(write(a / "mark.svg", cc(svg_doc(256, 256, paths_el(symbol_parts())))))
    files.append(write(a / "start-wordmark.svg", cc((M / "lockup-horizontal.svg").read_text())))
    files.append(write(a / "wordmark.svg", cc((M / "wordmark.svg").read_text())))
    shutil.copy(M / "app-tile-macos.svg", a / "joinery.svg")  # replaces app/public/joinery.svg
    files.append(a / "joinery.svg")
    # Web icons + colour variants via the skill
    if skill_scripts:
        ev = Path(skill_scripts) / "export_variants.py"
        web = KIT / "web"
        subprocess.run([sys.executable, "-I", str(ev), str(M / "symbol.svg"), "--out-dir", str(web), "--name", "joinery",
                        "--title", "Joinery", "--icon-bg", CHARCOAL, "--icon-fg", BRASS, "--mono", BENCH, "--mono", CHARCOAL,
                        "--favicon-source", str(M / "symbol-small.svg"), "--web-icons"], check=True)
        for lock in ("lockup-horizontal", "lockup-stacked", "wordmark"):
            subprocess.run([sys.executable, "-I", str(ev), str(M / f"{lock}.svg"), "--out-dir", str(KIT / "variants"),
                            "--title", "Joinery", "--only", "black", "white", "mono", "--mono", BENCH, "--mono", BRASS, "--png", "1200"], check=True)
        files += sorted(web.glob("*")) + sorted((KIT / "variants").glob("*"))
    return files


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--skill-scripts")
    a = ap.parse_args()
    ms = masters()
    files = list(ms.values()) + platform_sets(a.skill_scripts)
    (KIT / "manifest.json").write_text(json.dumps(sorted(str(p.relative_to(KIT)) for p in files if p.exists()), indent=1))
    print(f"{len(files)} files")
