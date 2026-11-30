"""Write the three Joinery logo concepts as plain SVG (black on transparent, viewBox 0 0 256 256).

Geometry is chosen by hand; this script only does the arithmetic so the 15-degree dovetail
flanks and the 8-unit joint gaps are exact. Run: python3 build.py  (writes next to itself).
"""
from math import tan, cos, radians
from pathlib import Path

HERE = Path(__file__).parent
T15 = tan(radians(15))      # dovetail flank angle from vertical
GAP = 8                     # joint gap between parts, perpendicular
GX = GAP / cos(radians(15)) # the same gap measured horizontally across a 15-degree flank


def f(v):
    s = f"{v:.2f}".rstrip("0").rstrip(".")
    return "0" if s == "-0" else s


def svg(paths, note, title="Joinery"):
    body = "\n".join(f'  <path d="{d}"/>' for d in paths)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">\n  <title>{title}</title>\n'
            f'  <!-- {note} -->\n{body}\n</svg>\n')


def concept_a(dy=-4):
    """Dovetail J: a J whose top is a through-dovetail tail, set in a board."""
    top, board_h, stem_l, stem_w = 40 + dy, 52, 112, 44
    bot = top + board_h                         # underside of the board
    flare = board_h * T15                       # tail widens by this on each side at the top
    tl, tr = stem_l - flare, stem_l + stem_w + flare
    sl, sr = stem_l, stem_l + stem_w
    cy = 164 + dy                               # bowl centre line
    ro, ri = 60, 16                             # bowl radii (stroke = 44)
    cx = sr - ro
    j = (f"M{f(tl)} {f(top)}H{f(tr)}L{f(sr)} {f(bot)}V{f(cy)}"
         f"A{ro} {ro} 0 0 1 {f(cx - ro)} {f(cy)}H{f(cx - ri)}"
         f"A{ri} {ri} 0 0 0 {f(sl)} {f(cy)}V{f(bot)}Z")
    bl, br = 54, 214
    left = f"M{bl} {f(top)}H{f(tl - GX)}L{f(sl - GX)} {f(bot)}H{bl}Z"
    right = f"M{f(tr + GX)} {f(top)}H{br}V{f(bot)}H{f(sr + GX)}Z"
    return svg([left, j, right], "Concept A, Dovetail J: the J's head is a through-dovetail tail fitted into a board, 15-degree flanks, 8-unit joint gap.")


def concept_b():
    """Selected key: selection brackets built as mitred frame corners, a butterfly key between them."""
    o, arm, t = 36, 88, 34                      # outer corner, arm length, board thickness
    m = GAP / 2 * 2 ** 0.5                      # half gap measured along an axis for a 45-degree mitre
    # top-left corner, two mitred pieces
    h = f"M{f(o + m)} {o}H{o + arm}V{o + t}H{f(o + t + m)}Z"
    v = f"M{o} {f(o + m)}L{f(o + t)} {f(o + t + m)}V{o + arm}H{o}Z"
    # bottom-right corner = top-left rotated 180 degrees about (128,128)
    def rot(x, y):
        return 256 - x, 256 - y
    def rpath(pts):
        return "M" + "L".join(f"{f(x)} {f(y)}" for x, y in (rot(*p) for p in pts)) + "Z"
    h2 = rpath([(o + m, o), (o + arm, o), (o + arm, o + t), (o + t + m, o + t)])
    v2 = rpath([(o, o + m), (o + t, o + t + m), (o + t, o + arm), (o, o + arm)])
    # butterfly key, centred, 15-degree flanks
    half_w, half_h = 42, 32
    waist = half_h - half_w * T15
    key = (f"M{128 - half_w} {128 - half_h}L128 {f(128 - waist)}L{128 + half_w} {128 - half_h}"
           f"V{128 + half_h}L128 {f(128 + waist)}L{128 - half_w} {128 + half_h}Z")
    return svg([h, v, h2, v2, key], "Concept B, Selected key: selection brackets made as mitred frame corners (45 degrees, 8-unit gap) around a butterfly key (15-degree flanks).")


def offset_polyline(pts, d):
    """Offset an open polyline by d along (dy, -dx): for downward travel, positive d moves right."""
    def off(p, q):
        dx, dy = q[0] - p[0], q[1] - p[1]
        n = (dx * dx + dy * dy) ** 0.5
        nx, ny = dy / n * d, -dx / n * d
        return (p[0] + nx, p[1] + ny), (q[0] + nx, q[1] + ny)
    segs = [off(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
    out = [segs[0][0]]
    for (a1, a2), (b1, b2) in zip(segs, segs[1:]):
        x1, y1, x2, y2, x3, y3, x4, y4 = *a1, *a2, *b1, *b2
        den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
        t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den
        out.append((x1 + t * (x2 - x1), y1 + t * (y2 - y1)))
    out.append(segs[-1][1])
    return out


def concept_c():
    """Joined word: a speech bubble made of two pieces, joined by one dovetail."""
    x0, y0, x1, y1, r = 32, 44, 224, 172, 40
    sx, tail_end, flare = 112, 156, (156 - 112) * T15
    mid = (y0 + y1) / 2
    seam = [(sx, y0), (sx, mid - 24), (tail_end, mid - 24 - flare), (tail_end, mid + 24 + flare), (sx, mid + 24), (sx, y1)]
    g = 6                                        # half of a 12-unit gap
    left_seam = offset_polyline(seam, -g)        # travel is downward: +d moves right (x+dy), so -g is the left edge
    right_seam = offset_polyline(seam, g)
    pts = lambda ps: "".join(f"L{f(x)} {f(y)}" for x, y in ps)
    ls_top, ls_bot = left_seam[0], left_seam[-1]
    left = (f"M{f(ls_top[0])} {y0}H{x0 + r}A{r} {r} 0 0 0 {x0} {y0 + r}V{y1 - r}A{r} {r} 0 0 0 {x0 + r} {y1}"
            f"L{x0 + 22} {y1 + 44}L{x0 + 76} {y1}H{f(ls_bot[0])}" + pts(reversed(left_seam[:-1])) + "Z")
    rs_top, rs_bot = right_seam[0], right_seam[-1]
    right = (f"M{f(rs_top[0])} {y0}" + pts(right_seam[1:-1]) + f"L{f(rs_bot[0])} {y1}"
             f"H{x1 - r}A{r} {r} 0 0 0 {x1} {y1 - r}V{y0 + r}A{r} {r} 0 0 0 {x1 - r} {y0}Z")
    return svg([left, right], "Concept C, Joined word: a speech bubble made of two pieces (you and Journeyman) held by one dovetail, 15-degree flanks, 12-unit seam.")


if __name__ == "__main__":
    for name, fn in [("a-dovetail-j", concept_a), ("b-selected-key", concept_b), ("c-joined-word", concept_c)]:
        (HERE / f"{name}.svg").write_text(fn())
        print("wrote", name)
