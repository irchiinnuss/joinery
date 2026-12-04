"""Iterations of concept B (Selected key). Hand-chosen geometry; this script only rotates and offsets points.

B1  Fewer parts: two solid selection corners + one slender butterfly key on the open diagonal (3 parts).
B2  Joint key: mitred corners (8-unit gaps) + the key split into two dovetail tails meeting at a seam.
B3  Negative space: a solid square with the key cut out and mitre slits at two corners (1 part).
B4  Small-size pair: a heavier full mark plus a 16-unit pixel-grid cut used at 16 and 32 px.
"""
from math import tan, radians, cos, sin
from pathlib import Path

HERE = Path(__file__).parent
C = 128


def f(v):
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def rot(pts, deg, cx=C, cy=C):
    a = radians(deg)
    return [(cx + (x - cx) * cos(a) - (y - cy) * sin(a), cy + (x - cx) * sin(a) + (y - cy) * cos(a)) for x, y in pts]


def poly(pts):
    return "M" + "L".join(f"{f(x)} {f(y)}" for x, y in pts) + "Z"


def svg(paths, note, title, vb=256, evenodd=False):
    fr = ' fill-rule="evenodd"' if evenodd else ""
    body = "\n".join(f'  <path{fr} d="{d}"/>' for d in paths)
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vb} {vb}">\n  <title>{title}</title>\n  <!-- {note} -->\n{body}\n</svg>\n'


def key_pts(half_len, half_end, flank_deg=15, cx=C, cy=C, axis_deg=-45, split=0.0):
    """Butterfly key along an axis. Returns one polygon, or two tails if split > 0 (gap width)."""
    waist = half_end - half_len * tan(radians(flank_deg))
    if not split:
        pts = [(cx - half_len, cy - half_end), (cx, cy - waist), (cx + half_len, cy - half_end),
               (cx + half_len, cy + half_end), (cx, cy + waist), (cx - half_len, cy + half_end)]
        return [rot(pts, axis_deg, cx, cy)]
    g = split / 2
    wg = half_end - (half_len - g) * tan(radians(flank_deg))  # half-height at the seam edge
    left = [(cx - half_len, cy - half_end), (cx - g, cy - wg), (cx - g, cy + wg), (cx - half_len, cy + half_end)]
    right = [(cx + g, cy - wg), (cx + half_len, cy - half_end), (cx + half_len, cy + half_end), (cx + g, cy + wg)]
    return [rot(left, axis_deg, cx, cy), rot(right, axis_deg, cx, cy)]


def corners_solid(o, arm, t, size=256):
    tl = [(o, o), (o + arm, o), (o + arm, o + t), (o + t, o + t), (o + t, o + arm), (o, o + arm)]
    br = [(size - x, size - y) for x, y in tl]
    return [tl, br]


def corners_mitred(o, arm, t, gap=8, size=256):
    m = gap / 2 * 2 ** 0.5
    h = [(o + m, o), (o + arm, o), (o + arm, o + t), (o + t + m, o + t)]
    v = [(o, o + m), (o + t, o + t + m), (o + t, o + arm), (o, o + arm)]
    out = [h, v]
    return out + [[(size - x, size - y) for x, y in p] for p in out]


def b1():
    parts = corners_solid(36, 86, 40) + key_pts(48, 26)
    return svg([poly(p) for p in parts], "B1 Fewer parts: two solid selection corners (t 40) and a slender butterfly key (15-degree flanks) on the open diagonal.", "Joinery")


def b2():
    parts = corners_mitred(36, 86, 36) + key_pts(50, 26, split=10)
    return svg([poly(p) for p in parts], "B2 Joint key: mitred selection corners (45 degrees, 8-unit gap) and a key split into two dovetail tails meeting at a 10-unit seam.", "Joinery")


def b3():
    o, s_, w, L = 40, 176, 10, 40           # square, slit width, slit depth along the diagonal
    e = w / 2 * 2 ** 0.5                     # where a slit edge meets the square's side
    d = L / 2 ** 0.5                         # slit depth as an x/y offset
    q = w / 2 / 2 ** 0.5                     # half the slit width as an x/y offset
    a, b = o, o + s_
    outline = [(a + e, a), (b, a), (b, b - e), (b - d + q, b - d - q), (b - d - q, b - d + q), (b - e, b),
               (a, b), (a, a + e), (a + d - q, a + d + q), (a + d + q, a + d - q)]
    holes = key_pts(58, 32)
    path = "".join(poly(p) for p in [outline] + holes)
    return svg([path], "B3 Negative space: a solid square with the butterfly key cut out (15-degree flanks) and 10-unit mitre slits cut 40 units in from the top-left and bottom-right corners.", "Joinery", evenodd=True)


def b4_full():
    parts = corners_solid(32, 88, 46) + key_pts(50, 30, flank_deg=15)
    return svg([poly(p) for p in parts], "B4 full mark: B1 drawn heavier (corner t 46, key 140 x 56) so it shares proportions with the 16-unit cut.", "Joinery")


def b4_small():
    # 16-unit grid: corners 3 units thick, key 2 units at the waist; used at 16 and 32 px
    tl = [(1, 1), (7, 1), (7, 4), (4, 4), (4, 7), (1, 7)]
    br = [(16 - x, 16 - y) for x, y in tl]
    k = key_pts(3.4, 2.1, flank_deg=15, cx=8, cy=8, axis_deg=-45)
    return svg([poly(p) for p in [tl, br] + k], "B4 small cut: the same mark on a 16-unit grid, corners on whole pixels, for 16 and 32 px.", "Joinery", vb=16)


if __name__ == "__main__":
    for name, fn in [("b1-fewer-parts", b1), ("b2-joint-key", b2), ("b3-negative", b3), ("b4-full", b4_full), ("b4-small", b4_small)]:
        (HERE / f"{name}.svg").write_text(fn())
        print("wrote", name)
