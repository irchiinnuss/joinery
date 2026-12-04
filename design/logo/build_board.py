"""Build design/logo/index.html: the concept checkpoint board (inline SVG, no network except Google Fonts)."""
import re
from pathlib import Path

HERE = Path(__file__).parent
CONCEPTS = [
    ("a", "a-dovetail-j", "Dovetail J", "Letterform",
     "The J of Joinery and Journeyman, with a head cut as a through-dovetail fitted into a board.",
     ["Ties the mark to the name and the agent; it identifies Joinery, not woodwork in general.",
      "Keeps the dovetail equity of the current icon, now read through negative space, so it works in one colour.",
      "A J with a crossbar is a familiar letter shape, so the letter reads at once; the joint is the ownable detail."],
     "The joint gaps fade below 24 px. At 16 px it is a bold J, which is still right but loses the craft detail. A pixel-grid small cut would fix that.",
     {"audit": "100/100", "s16": "Pass (bold J)", "mono": "Pass", "shelf": "Distinct"}),
    ("b", "b-selected-key", "Selected key", "Abstract",
     "Selection corners, the thing you do first in Joinery, built as mitred frame joints around a butterfly key.",
     ["Speaks the product's core gesture (select something, then say what to change).",
      "Pure joinery vocabulary: mitre and butterfly key, no letters.",
      "Seeds a system: corners can frame screenshots, previews and loading states."],
     "Busy at 32 px and mush at 16 px (five parts). The key can read as a bow tie. It needs a two-part small cut.",
     {"audit": "100/100", "s16": "Weak", "mono": "Pass", "shelf": "Distinct"}),
    ("c", "c-joined-word", "Joined word", "Pictorial / combination",
     "A speech bubble made of two pieces, you and Journeyman, that hold together because they are dovetailed.",
     ["Names the product's interface (a conversation) and its promise (parts fitted by hand) in one shape.",
      "The strongest silhouette at small sizes: the bubble survives 16 px, and the seam survives from 24 px.",
      "Warm and approachable without a mascot."],
     "Chat bubbles are common in AI and messaging products. The dovetail seam is what makes it ours, and it disappears at 16 px.",
     {"audit": "100/100", "s16": "Pass (bubble)", "mono": "Pass", "shelf": "Distinct"}),
]
LONGLIST = [
    ("Dovetail J", "The J's head is a through-dovetail fitted into a board.", "built"),
    ("Selected key", "Selection corners made as mitred frame joints around a butterfly key.", "built"),
    ("Joined word", "A speech bubble in two pieces, held by one dovetail.", "built"),
    ("Dry fit", "The tail hovers above its socket: the change waiting for your yes (a refresh of today's icon).", "close to today"),
    ("Finger-joint J", "Box-joint fingers form the corner of a J.", "busy at 16 px"),
    ("Butterfly key", "A bow-tie inlay stitching a crack between two boards.", "generic, reads as an hourglass"),
    ("Cabinetmaker's triangle", "The triangle drawn across boards so each part goes back in its place.", "abstract, hard to own"),
    ("Tenon cursor", "A pointer arrow whose tip is a tenon entering a mortise.", "cursor cliché"),
    ("Shaving J", "A plane shaving curling into a J.", "literal craft cliché"),
    ("j–y ligature", "The wordmark's j and y share one dovetailed descender.", "wordmark only, weak at 16 px"),
    ("Six-board hex", "Six joined boards, one per tool.", "busy; hexagons are common in engine marks"),
]


def paths(name):
    s = (HERE / "concepts" / f"{name}.svg").read_text()
    return "".join(re.findall(r"<path[^>]*/>", s))


CURRENT = ('<rect width="1024" height="1024" rx="228" fill="#202123"/>'
           '<path fill="#e6b66b" d="M212 240H812V440H612L682 640H342L412 440H212Z"/>'
           '<path fill="#b07d36" d="M212 476H361.2L291.2 676H732.8L662.8 476H812V784H212Z"/>')


def mark(cid, size, cls=""):
    return f'<svg class="mk {cls}" width="{size}" height="{size}" viewBox="0 0 256 256" aria-hidden="true"><use href="#m-{cid}"/></svg>'


def tile(cid, size, cls=""):
    # macOS-style tile: charcoal squircle, brass mark at ~62 %
    return (f'<svg class="tile {cls}" width="{size}" height="{size}" viewBox="0 0 256 256" aria-hidden="true">'
            f'<rect width="256" height="256" rx="57" fill="#202123"/><g transform="translate(48.6 48.6) scale(.62)" fill="#e6b66b"><use href="#m-{cid}"/></g></svg>')


def concept_section(c):
    cid, file, name, kind, idea, why, risk, t = c
    sizes = "".join(f'<figure>{mark(cid, s)}<figcaption>{s}px</figcaption></figure>' for s in (16, 20, 24, 32, 48, 64, 128))
    swatches = (f'<div class="sw w">{mark(cid, 72)}</div><div class="sw k">{mark(cid, 72)}</div>'
                f'<div class="sw g">{mark(cid, 72)}</div><div class="sw b">{tile(cid, 72)}</div>')
    dock_neighbours = "".join('<span class="ph"></span>' for _ in range(3))
    def ctx(theme):
        return f'''<div class="ctx {theme}">
          <div class="dock"><div class="dock-row">{dock_neighbours[:len(dock_neighbours)//3*2]}{tile(cid, 56, "dk")}<span class="ph"></span></div><span class="cap">Dock</span></div>
          <div class="titlebar"><span class="lights"><i></i><i></i><i></i></span>{mark(cid, 16, "tb")}<span class="tt">Joinery — Yard Day</span></div>
          <div class="tab"><span>{mark(cid, 16, "fav")}</span><span class="tl">Getting started · Joinery</span><span class="x">×</span></div>
          <div class="side"><div class="wm">{mark(cid, 20, "wmk")}<b>Joinery</b></div><div class="nc">+ New chat</div><div class="row on"><span class="dot"></span>Back yard props</div><div class="row"><span class="dot"></span>Rolling lawns</div></div>
        </div>'''
    tests = "".join(f"<li><span>{k}</span><b>{v}</b></li>" for k, v in [("Audit", t["audit"]), ("16 px", t["s16"]), ("One colour / reversed", t["mono"]), ("Shelf test", t["shelf"])])
    rec = ' <span class="rec">Recommended</span>' if cid == "a" else ""
    return f'''<section class="concept" id="c-{cid}">
      <div class="c-head"><span class="letter">{cid.upper()}</span><div><h2>{name}{rec}</h2><p class="kind">{kind}</p></div></div>
      <div class="c-grid">
        <div class="hero">{mark(cid, 300)}</div>
        <div class="c-text"><p class="idea">{idea}</p><h3>Why it fits</h3><ul>{"".join(f"<li>{w}</li>" for w in why)}</ul><h3>Honest risk</h3><p class="risk">{risk}</p><h3>Tests</h3><ul class="tests">{tests}</ul></div>
      </div>
      <h3>Small sizes (real pixels)</h3><div class="ladder">{sizes}</div>
      <h3>One colour, reversed, greyscale, icon tile</h3><div class="swatches">{swatches}</div>
      <h3>In context: dark and light</h3><div class="ctxs">{ctx("dark")}{ctx("light")}</div>
    </section>'''


B_ITER = [
    ("b1", "b1-fewer-parts", "B1 · Fewer parts", None,
     "Two solid selection corners and one butterfly key: three parts instead of five.",
     "Fixes busy-at-32: the corners lose their mitre cuts. The key is shorter, wider at the waist and laid on the open diagonal, so it reads as a woodworker's key wedged between two corners, not a bow tie.",
     "The mitre, the strongest craft detail, is gone. At 16 px the key softens into a blob.",
     {"audit": "100/100", "s16": "Fair", "s32": "Pass", "mono": "Pass", "shelf": "Distinct"}),
    ("b2", "b2-joint-key", "B2 · Joint key", None,
     "Mitred corners kept; the key is two dovetail tails meeting at a seam.",
     "Fixes the bow-tie reading most directly: a bow tie is never cut in half, but a joint always shows its seam.",
     "Still six parts, so it's busy at 32 px and mush at 16 px. The two halves can read as arrows pointing at each other.",
     {"audit": "100/100", "s16": "Weak", "s32": "Fair", "mono": "Pass", "shelf": "Distinct"}),
    ("b3", "b3-negative", "B3 · Negative space", None,
     "One solid square with the key cut out and two mitre slits at its corners.",
     "Fixes the small sizes completely: a single silhouette that holds at 16 px and sits naturally in an app tile.",
     "The selection-corner idea becomes subtle (only two slits). A square with a diagonal white shape can read as an 'edit' or 'open externally' icon, and the hole can read as a dog-bone.",
     {"audit": "100/100", "s16": "Pass", "s32": "Pass", "mono": "Pass", "shelf": "Familiar UI shape"}),
    ("b4", "b4-full", "B4 · Full mark + small cut", "b4s",
     "B1 drawn heavier, paired with a dedicated 16-unit pixel-grid cut that's used at 16 to 32 px.",
     "Fixes all three risks: three parts, a joint-shaped key, and corners that land on whole pixels at 16 and 32 px. The large mark and the small cut share proportions, so they read as one mark.",
     "Two files to maintain, a normal cost for an app icon. At 16 px the key is still only about 4 px across.",
     {"audit": "100/100", "s16": "Pass (small cut)", "s32": "Pass (small cut)", "mono": "Pass", "shelf": "Distinct"}),
]


def ctx2(cid, small, theme):
    tiny = small or cid
    neighbours = '<span class="ph"></span><span class="ph"></span>'
    return f"""<div class="ctx {theme}">
      <div class="dock"><div class="dock-row">{neighbours}{tile(cid, 56, "dk")}<span class="ph"></span></div><span class="cap">Dock</span></div>
      <div class="titlebar"><span class="lights"><i></i><i></i><i></i></span>{mark(tiny, 16, "tb")}<span class="tt">Joinery — Yard Day</span></div>
      <div class="tab"><span>{mark(tiny, 16, "fav")}</span><span class="tl">Getting started · Joinery</span><span class="x">×</span></div>
      <div class="side"><div class="wm">{mark(tiny, 20, "wmk")}<b>Joinery</b></div><div class="nc">+ New chat</div><div class="row on"><span class="dot"></span>Back yard props</div><div class="row"><span class="dot"></span>Rolling lawns</div></div>
    </div>"""


def iter_section():
    cards = ""
    for cid, file, name, small, idea, fixes, risk, t in B_ITER:
        rec = ' <span class="rec">Recommended</span>' if cid == "b4" else ""
        tests = "".join(f"<li><span>{k}</span><b>{v}</b></li>" for k, v in [("Audit", t["audit"]), ("16 px", t["s16"]), ("32 px", t["s32"]), ("One colour / reversed", t["mono"]), ("Shelf / familiarity", t["shelf"])])
        smallnote = f'<div class="pair">{mark(small, 64)}<span>small cut, 16-unit grid</span></div>' if small else ""
        cards += f"""<article class="it{' recd' if cid == 'b4' else ''}"><div class="it-hero">{mark(cid, 168)}{smallnote}</div>
          <h3 class="it-t">{name}{rec}</h3><p class="idea2">{idea}</p><p><b>Fixes:</b> {fixes}</p><p class="risk"><b>Risk:</b> {risk}</p><ul class="tests">{tests}</ul></article>"""
    rows = ""
    for cid, file, name, small, *_ in B_ITER:
        cells = "".join(f'<figure>{mark(small if (small and sz <= 32) else cid, sz)}<figcaption>{sz}</figcaption></figure>' for sz in (16, 20, 24, 32, 48, 64, 128))
        rows += f'<div class="lrow"><span class="ln">{name.split(" · ")[0]}</span>{cells}</div>'
    mono = ""
    for cid, file, name, small, *_ in B_ITER:
        mono += f'<div class="mrow"><span class="ln">{name.split(" · ")[0]}</span><div class="sw w">{mark(cid, 56)}</div><div class="sw k">{mark(cid, 56)}</div><div class="sw g">{mark(cid, 56)}</div><div class="sw sq">{mark(cid, 56)}</div><div class="sw b">{tile(cid, 64)}</div></div>'
    ctxs = "".join(f'<h3>{name}</h3><div class="ctxs">{ctx2(cid, small, "dark")}{ctx2(cid, small, "light")}</div>' for cid, file, name, small, *_ in B_ITER)
    return f"""<section class="round2" id="round2">
      <p class="kicker">Round 2 · you picked B</p>
      <h2 class="r2t">Refining Selected key</h2>
      <p class="lead">Round 1 found three risks in B: busy at 32 px, mush at 16 px, and a key that reads as a bow tie. Each iteration below attacks them differently. All are one-colour first, with brass on charcoal for the app tile, and were re-run through the audit, the 16–128 px ladder, the real-pixel 16/32/48 test, one-colour, reversed, squint, mirror and the shelf test.</p>
      <div class="its">{cards}</div>
      <h3>Size ladder in real pixels (B4 uses its small cut up to 32 px)</h3><div class="ladder2">{rows}</div>
      <h3>Black, white, greyscale, squint (blurred), brass tile</h3><div class="mono2">{mono}</div>
      <h3 style="margin-top:36px">In context, dark and light</h3>{ctxs}
      <div class="reco" id="reco2"><h2>Recommendation: B4</h2>
        <p>B4 keeps what made B worth choosing: the selection corners and a butterfly key. It drops to three parts, reshapes the key into the short, wide-waisted form a woodworker would cut, and adds a pixel-grid small cut, so the title bar, favicon and sidebar get a crisp mark instead of a blur. B3 is the strongest at 16 px, but it drifts toward a generic UI icon. B2 says "joint" most clearly, but it stays busy.</p>
        <p><b>Next:</b> pick an iteration, or mix (for example B4 with B2's split key in the large size only). After that, the full kit: optical refinement, a drawn wordmark, lockups, the brass/charcoal palette with one-colour and reversed versions, the macOS/Windows/Linux icon set, favicon and web icons, the Godot editor icon, and a one-page usage guide.</p>
        <p class="note">Hand-built SVG: <code>design/logo/concepts/build_b.py</code>. Comparison sheet: <code>design/logo/b-iterations.png</code>. Audit results: <code>design/logo/tests-audit-b.txt</code>.</p></div>
    </section>"""


def kit_section():
    def img(src, h, extra=""):
        return f'<img src="{src}" height="{h}" alt="" {extra}>'
    icons = "".join(f'<figure>{img("kit/linux/hicolor/%dx%d/apps/joinery.png" % (z, z), z, "style=\'image-rendering:pixelated\'" if z <= 32 else "")}<figcaption>{z}</figcaption></figure>' for z in (16, 24, 32, 48, 64, 128))
    files = [("Masters", "kit/masters/", "symbol, symbol-reversed (thinned 2 %), symbol-small (16-unit grid), wordmark, lockups, tiles"),
             ("macOS", "kit/macos/Joinery.icns", "all 10 slots on Apple's 824/1024 grid; 16 and 32 use the small cut"),
             ("Linux", "kit/linux/hicolor/", "16 22 24 32 48 64 128 256 512 px PNG, plus scalable SVG"),
             ("Windows", "kit/windows/joinery.ico", "16 24 32 48 64 128 256"),
             ("Web", "kit/web/", "favicon.ico/svg, 16/32/48, apple-touch, 192/512, maskable, site.webmanifest, head snippet"),
             ("Godot editor", "kit/godot/", "main/app_icon_editor(_macos).png, main/splash_editor.png, platform/windows/godot.ico, editor/icons/JoineryLogo.svg (same names as patch 0027)"),
             ("Desktop app", "kit/app/", "tauri/ icon slots, joinery.svg, sidebar-mark.svg and start-wordmark.svg (currentColor)"),
             ("One-colour", "kit/variants/", "lockups and wordmark in black, white, brass and bench brass")]
    rows = "".join(f"<tr><td>{a}</td><td><code>{b}</code></td><td>{c}</td></tr>" for a, b, c in files)
    def side(theme, bg, fg, sel):
        return (f'<div class="side" style="background:{bg};color:{fg};border-color:rgba(127,127,127,.25);width:240px">'
                f'<div class="wm">{img("kit/app/sidebar-mark.svg", 16, "style=\'filter:" + ("invert(1)" if theme == "dark" else "none") + "\'")}<b>Joinery</b></div>'
                f'<div class="row on" style="background:{sel}"><span class="dot"></span>Back yard props</div><div class="row"><span class="dot"></span>Rolling lawns</div></div>')
    return f"""<section class="kit" id="kit">
      <p class="kicker">Chosen: B4 · kit built</p>
      <h2 class="r2t">Selected key: the Joinery mark</h2>
      <p class="lead">B4, refined: the reversed artwork is thinned 2 % for light-on-dark; the small cut is redrawn for the tile (2-unit corners on whole pixels); the wordmark is drawn to match (26-unit stems, flat terminals, a square tittle); the palette is aligned with DESIGN.md and the Workshop proposal. Usage rules: <a href="guidelines.html">guidelines.html</a>.</p>
      <div class="kit-hero"><div class="kc">{img("kit/masters/lockup-horizontal.svg", 64)}</div><div class="kc dark">{img("kit/variants/lockup-horizontal-mono-e6b66b.svg", 64)}</div>
        <div class="kc">{img("kit/masters/lockup-stacked.svg", 150)}</div><div class="kc dark">{img("kit/masters/app-tile-macos.svg", 150)}</div></div>
      <h3>App icon at real sizes (small cut at 16–32 px)</h3><div class="ladder">{icons}<figure>{img("kit/godot/main/splash_editor.png", 96)}<figcaption>editor splash</figcaption></figure></div>
      <h3>Palette</h3><div class="pal"><span><i style="background:#E6B66B"></i>Brass #E6B66B</span><span><i style="background:#8A5F22"></i>Bench brass #8A5F22</span><span><i style="background:#1F1D1A"></i>Charcoal #1F1D1A</span><span><i style="background:#FAF9F7"></i>Paper #FAF9F7</span></div>
      <h3>In the app sidebar</h3><div style="display:flex;gap:12px">{side("light", "#f3f2ef", "#1f1d1a", "#e3e1dc")}{side("dark", "#0d0c0b", "#efebe4", "#1f1d1b")}</div>
      <h3>Files</h3><table class="kt">{rows}</table>
      <p class="note">Rebuild everything: <code>python3 design/logo/kit/build_kit.py --skill-scripts &lt;logo-design-skill&gt;/scripts</code>. All artwork is hand-built SVG; rasters come from rsvg-convert, the .icns from iconutil, and the web set from the skill's export_variants.py.</p>
    </section>
    <h2 class="r1">How we got here</h2>"""


def build():
    symbols = "".join(f'<symbol id="m-{c[0]}" viewBox="0 0 256 256">{paths(c[1])}</symbol>' for c in CONCEPTS)
    symbols += "".join(f'<symbol id="m-{c[0]}" viewBox="0 0 256 256">{paths(c[1])}</symbol>' for c in B_ITER)
    symbols += f'<symbol id="m-b4s" viewBox="0 0 16 16">{paths("b4-small")}</symbol>'
    longlist = "".join(f'<li class="{"b" if s == "built" else ""}"><b>{n}</b> {d} <span class="why">{"Built" if s == "built" else s}</span></li>' for n, d, s in LONGLIST)
    html = f'''<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Joinery logo concepts</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root {{ --bg:#fafafa; --raised:#fff; --sunk:#ececec; --line:#e4e4e6; --text:#1b1c22; --text2:#50525d; --text3:#62646e; --brass:#e6b66b; --char:#202123; color-scheme: light; }}
  [data-theme="dark"] {{ --bg:#101010; --raised:#171717; --sunk:#080808; --line:#2a2a2a; --text:#e8e9ed; --text2:#a9abb5; --text3:#868893; color-scheme: dark; }}
  * {{ box-sizing: border-box; }}
  body {{ margin:0; font:400 14px/1.55 Inter, -apple-system, system-ui, sans-serif; font-feature-settings:"cv11","ss01"; background:var(--bg); color:var(--text); -webkit-font-smoothing:antialiased; }}
  .wrap {{ max-width:1180px; margin:0 auto; padding:0 32px 80px; }}
  header {{ position:sticky; top:0; z-index:5; background:color-mix(in srgb, var(--bg) 92%, transparent); backdrop-filter:blur(8px); border-bottom:1px solid var(--line); }}
  header .in {{ max-width:1180px; margin:0 auto; padding:12px 32px; display:flex; align-items:center; gap:16px; }}
  header b {{ font-weight:600; }} header nav {{ display:flex; gap:4px; margin-left:12px; }}
  header nav a {{ color:var(--text2); text-decoration:none; font-size:13px; padding:4px 8px; border-radius:6px; }} header nav a:hover {{ background:var(--sunk); color:var(--text); }}
  .sp {{ flex:1; }}
  button {{ font:inherit; color:inherit; background:var(--raised); border:1px solid var(--line); border-radius:6px; height:28px; padding:0 10px; cursor:pointer; font-size:12.5px; font-weight:500; }}
  button:hover {{ background:var(--sunk); }} button:active {{ transform:scale(.97); }}
  h1 {{ font-size:28px; letter-spacing:-.02em; margin:40px 0 6px; }} .lead {{ color:var(--text2); max-width:760px; margin:0; }}
  h2 {{ font-size:20px; letter-spacing:-.015em; margin:0; display:flex; align-items:center; gap:10px; }}
  h3 {{ font-size:12px; font-weight:500; color:var(--text3); margin:28px 0 10px; letter-spacing:.01em; }}
  .block {{ margin-top:40px; padding:24px; background:var(--raised); border:1px solid var(--line); border-radius:12px; }}
  .brief {{ display:grid; grid-template-columns:repeat(3, minmax(0,1fr)); gap:16px 28px; }}
  .brief div b {{ display:block; font-size:12px; font-weight:500; color:var(--text3); margin-bottom:2px; }}
  .current {{ display:grid; grid-template-columns:160px 1fr; gap:28px; align-items:start; }}
  .current .score {{ font-size:32px; font-weight:600; letter-spacing:-.02em; }}
  .current ol {{ margin:8px 0 0; padding-left:18px; }}
  ul.long {{ list-style:none; padding:0; margin:0; columns:2; column-gap:32px; }}
  ul.long li {{ break-inside:avoid; padding:7px 0; border-bottom:1px solid var(--line); color:var(--text2); }}
  ul.long li b {{ color:var(--text); font-weight:600; }} ul.long li.b b::before {{ content:"● "; color:var(--brass); }}
  ul.long .why {{ display:block; font-size:12px; color:var(--text3); }}
  .overview img {{ width:100%; border-radius:12px; border:1px solid var(--line); display:block; }}
  .concept {{ margin-top:48px; padding-top:32px; border-top:1px solid var(--line); scroll-margin-top:60px; }}
  .c-head {{ display:flex; gap:14px; align-items:center; margin-bottom:20px; }}
  .letter {{ width:36px; height:36px; border-radius:9px; display:grid; place-items:center; font-weight:600; background:var(--text); color:var(--bg); }}
  .kind {{ margin:0; color:var(--text3); font-size:13px; }}
  .rec {{ font-size:11.5px; font-weight:600; padding:2px 8px; border-radius:99px; background:var(--brass); color:#2a1d08; letter-spacing:.01em; }}
  .c-grid {{ display:grid; grid-template-columns:380px 1fr; gap:32px; }}
  .hero {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; display:grid; place-items:center; aspect-ratio:1; color:var(--text); }}
  .idea {{ font-size:17px; line-height:1.45; margin:0; font-weight:500; letter-spacing:-.005em; }}
  .c-text ul {{ margin:0; padding-left:18px; color:var(--text2); }} .c-text li {{ margin:4px 0; }}
  .risk {{ margin:0; color:var(--text2); }}
  ul.tests {{ list-style:none; padding:0; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:6px 16px; }}
  ul.tests li {{ display:flex; justify-content:space-between; border-bottom:1px solid var(--line); padding:4px 0; margin:0; }} ul.tests b {{ font-weight:500; color:var(--text); }}
  .mk {{ fill:currentColor; display:block; }}
  .ladder {{ display:flex; align-items:flex-end; gap:20px; padding:20px; background:var(--raised); border:1px solid var(--line); border-radius:12px; }}
  figure {{ margin:0; display:flex; flex-direction:column; align-items:center; gap:6px; }} figcaption {{ font-size:11.5px; color:var(--text3); font-variant-numeric:tabular-nums; }}
  .swatches {{ display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }}
  .sw {{ height:120px; border-radius:12px; display:grid; place-items:center; border:1px solid var(--line); }}
  .sw.w {{ background:#fff; color:#000; }} .sw.k {{ background:#000; color:#fff; }} .sw.g {{ background:#d9d9d9; color:#555; }} .sw.b {{ background:#f3efe7; }}
  .ctxs {{ display:grid; grid-template-columns:1fr 1fr; gap:12px; }}
  .ctx {{ border-radius:12px; padding:16px; display:grid; grid-template-columns:1fr 1fr; gap:12px; border:1px solid var(--line); }}
  .ctx.dark {{ background:#101010; color:#e8e9ed; --cl:#2a2a2a; --cr:#171717; --c3:#868893; --side:#0b0b0b; --sel:#1d1d1d; }}
  .ctx.light {{ background:#fafafa; color:#1b1c22; --cl:#e4e4e6; --cr:#fff; --c3:#62646e; --side:#f3f3f3; --sel:#e2e2e3; }}
  .ctx .mk {{ color:currentColor; }}
  .dock {{ grid-column:1 / -1; display:flex; flex-direction:column; align-items:center; gap:6px; padding:14px 0 8px; border-radius:10px; background:linear-gradient(180deg, #6d8fb3, #c9a27b); }}
  .dock-row {{ display:flex; gap:8px; align-items:flex-end; padding:8px 10px; border-radius:18px; background:rgba(255,255,255,.28); border:1px solid rgba(255,255,255,.35); }}
  .ph {{ width:48px; height:48px; border-radius:11px; background:rgba(255,255,255,.55); }}
  .tile.dk {{ filter:drop-shadow(0 4px 6px rgba(0,0,0,.25)); }}
  .dock .cap {{ font-size:11px; color:#fff; text-shadow:0 1px 2px rgba(0,0,0,.4); }}
  .titlebar, .tab {{ display:flex; align-items:center; gap:8px; height:36px; padding:0 10px; border-radius:8px; background:var(--cr); border:1px solid var(--cl); font-size:12.5px; }}
  .titlebar {{ grid-column:1 / -1; }}
  .titlebar .tt {{ flex:1; text-align:center; margin-right:60px; font-weight:500; }}
  .lights {{ display:flex; gap:6px; margin-right:6px; }} .lights i {{ width:11px; height:11px; border-radius:50%; background:#ff5f57; }} .lights i:nth-child(2) {{ background:#febc2e; }} .lights i:nth-child(3) {{ background:#28c840; }}
  .tab .tl {{ flex:1; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }} .tab .x {{ color:var(--c3); }}
  .side {{ background:var(--side); border:1px solid var(--cl); border-radius:8px; padding:10px; font-size:12.5px; }}
  .wm {{ display:flex; align-items:center; gap:8px; font-size:14px; margin-bottom:8px; }} .wm b {{ font-weight:600; }}
  .nc {{ height:26px; border:1px solid var(--cl); background:var(--cr); border-radius:7px; display:flex; align-items:center; padding:0 8px; margin-bottom:6px; color:var(--c3); }}
  .row {{ display:flex; align-items:center; gap:8px; height:26px; padding:0 8px; border-radius:6px; }} .row.on {{ background:var(--sel); }}
  .dot {{ width:7px; height:7px; border-radius:50%; background:#e0a43a; }}
  .reco {{ margin-top:56px; padding:28px; border-radius:12px; background:var(--raised); border:1px solid var(--line); }}
  .reco p {{ max-width:820px; }} .note {{ color:var(--text3); font-size:12.5px; }}
  .currentmark {{ width:160px; height:160px; }}


  .kit {{ margin-top:24px; }} .kit a, .reco a {{ color:var(--text); text-underline-offset:2px; }}
  .kit-hero {{ display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-top:20px; }}
  .kc {{ background:#fff; border:1px solid var(--line); border-radius:12px; display:grid; place-items:center; padding:28px; min-height:160px; }} .kc.dark {{ background:#1F1D1A; }}
  .pal {{ display:flex; gap:16px; flex-wrap:wrap; }} .pal span {{ display:flex; align-items:center; gap:8px; font-size:13px; }} .pal i {{ width:28px; height:28px; border-radius:6px; border:1px solid var(--line); }}
  table.kt {{ width:100%; border-collapse:collapse; background:var(--raised); border:1px solid var(--line); border-radius:12px; overflow:hidden; font-size:13px; }}
  table.kt td {{ padding:8px 12px; border-bottom:1px solid var(--line); vertical-align:top; color:var(--text2); }} table.kt td:first-child {{ color:var(--text); font-weight:500; white-space:nowrap; }}
  table.kt code {{ font-size:12px; }}
  .round2 {{ margin-top:32px; }}
  .kicker {{ font-size:12px; font-weight:600; color:var(--text3); margin:0 0 4px; letter-spacing:.02em; }}
  .r2t {{ font-size:24px; margin-bottom:8px; }}
  .r1 {{ font-size:22px; margin-top:72px; padding-top:28px; border-top:2px solid var(--line); }}
  .its {{ display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; margin-top:24px; }}
  .it {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:16px; display:flex; flex-direction:column; gap:8px; font-size:13px; color:var(--text2); }}
  .it.recd {{ border-color:var(--text); box-shadow:0 0 0 1px var(--text); }}
  .it-hero {{ display:grid; place-items:center; aspect-ratio:1; color:var(--text); position:relative; }}
  .pair {{ position:absolute; right:0; bottom:0; display:flex; align-items:center; gap:6px; font-size:11px; color:var(--text3); background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:6px 8px; }}
  .pair .mk {{ width:32px; height:32px; }}
  .it-t {{ font-size:15px; font-weight:600; color:var(--text); margin:4px 0 0; display:flex; gap:8px; align-items:center; flex-wrap:wrap; letter-spacing:-.01em; }}
  .idea2 {{ color:var(--text); font-weight:500; margin:0; }} .it p {{ margin:0; line-height:1.5; }} .it ul.tests {{ grid-template-columns:1fr; margin-top:4px; }}
  .ladder2, .mono2 {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:12px 20px; }}
  .lrow, .mrow {{ display:flex; align-items:flex-end; gap:20px; padding:10px 0; border-bottom:1px solid var(--line); }} .lrow:last-child, .mrow:last-child {{ border-bottom:0; }}
  .mrow {{ align-items:center; gap:10px; }} .mrow .sw {{ height:76px; flex:1; }}
  .sw.sq {{ background:#fff; color:#000; }} .sw.sq .mk {{ filter:blur(2.2px); }}
  .ln {{ width:40px; font-weight:600; color:var(--text); flex:none; font-size:13px; }}
  .lrow .mk, .mono2 .mk {{ color:var(--text); }} .mono2 .sw .mk {{ color:inherit; }}
  @media (max-width:1100px) {{ .its {{ grid-template-columns:1fr 1fr; }} }}
  @media (max-width:1000px) {{ .c-grid, .current, .ctxs {{ grid-template-columns:1fr; }} .brief {{ grid-template-columns:1fr 1fr; }} ul.long {{ columns:1; }} }}
</style>
</head>
<body>
<svg width="0" height="0" style="position:absolute" aria-hidden="true">{symbols}</svg>
<header><div class="in"><b>Joinery logo</b><span class="note">concept checkpoint</span><nav><a href="#kit">Kit (B4)</a><a href="guidelines.html">Guidelines</a><a href="#round2">Round 2 (B)</a><a href="#reco2">B pick</a><a href="#brief">Brief</a><a href="#current">Current mark</a><a href="#longlist">Longlist</a><a href="#c-a">A</a><a href="#c-b">B</a><a href="#c-c">C</a><a href="#reco">Recommendation</a></nav><span class="sp"></span><button id="theme">Dark / light</button></div></header>
<div class="wrap">
  <h1>The Joinery mark</h1>
  <p class="lead">Built by hand in SVG from the brief below, tested at real sizes, in one colour and reversed, on a shelf of developer-tool logos, and in the places Joinery's mark actually lives. Pick a direction (or tell me what you like in each), and I'll make the full kit for it.</p>
  {kit_section()}
  {iter_section()}
  <h2 class="r1">Round 1 · three directions</h2>

  <section class="block" id="brief"><div class="brief">
    <div><b>What Joinery is</b>A desktop game studio on Godot where you say what to change and the work happens in the real tools: Godot, Blender, Krita, Material Maker, SuperCollider, Surge XT.</div>
    <div><b>Promise</b>Parts fitted together by hand. Every change can be inspected and taken apart (accept, discard, revert). Made, not generated.</div>
    <div><b>Feel</b>Crafted · calm · precise · trustworthy · open. Not magic, toy-like or corporate.</div>
    <div><b>Avoid</b>Godot's robot, Blender's orbit, cubes, sparkles, gradients, tech blue.</div>
    <div><b>Must work</b>16 px title bar and favicon, the Dock tile, one colour (the app is greyscale), reversed on dark, the Godot editor icon.</div>
    <div><b>Full brief</b><code>design/logo/brief.md</code></div>
  </div></section>

  <section class="block current" id="current">
    <svg class="currentmark" viewBox="0 0 1024 1024" aria-label="Current Joinery icon">{CURRENT}</svg>
    <div><h2>Today's mark: a through-dovetail <span class="note" style="font-weight:400">34 / 50</span></h2>
      <p class="lead">A true, well-crafted idea (the dovetail is joinery's emblem). But at a glance it reads as a brass funnel or a download tray, it depends on two brass tones and the tile, and there is no wordmark to pair with it.</p>
      <ol><li>Tie the mark to the name or the product, so it identifies Joinery and not woodworking in general.</li><li>Make one colour the master, with the joint read from negative space.</li><li>Design the symbol and wordmark as a pair.</li></ol></div>
  </section>

  <section class="block" id="longlist"><h2>Longlist</h2><p class="note">Eleven one-line ideas, scored for clarity, distinction, simplicity, relevance and 16 px strength. The three strongest and most different were built.</p><ul class="long">{longlist}</ul></section>

  <section class="block overview"><h2 style="margin-bottom:14px">Overview</h2><img src="concepts.png" alt="The three concepts side by side at large size and at 64, 32 and 16 pixels"></section>

  {"".join(concept_section(c) for c in CONCEPTS)}

  <section class="reco" id="reco">
    <h2>Round 1 recommendation: A, Dovetail J (you chose B)</h2>
    <p>It's the only direction that identifies <em>Joinery</em> rather than joinery. The J belongs to the name and to Journeyman, and the through-dovetail carries the equity of today's icon into a one-colour mark that holds at 16 px. B has the most interesting idea and the weakest small sizes. C is the warmest and the most legible tiny, but its base shape, a chat bubble, is the most crowded in the category.</p>
    <p><b>Next:</b> pick a direction, or tell me what you like in each. I'll then make the full kit: refined geometry with optical corrections, a pixel-grid small cut, the brass/charcoal palette with one-colour and reversed versions, a wordmark drawn to match, horizontal and stacked lockups, the macOS/Windows/Linux icon set, favicon and web icons, the Godot editor icon, and a one-page usage guide.</p>
    <p class="note">Wordmarks on this board use live Inter text for exploration only; the final wordmark will be drawn as outlines. Before launch, run a professional trademark search and a reverse image search: these tests can't give legal clearance. No generative tools were used. Every mark is hand-built SVG (<code>design/logo/concepts/build.py</code>).</p>
  </section>
</div>
<script>
  const b = document.getElementById("theme"), r = document.documentElement;
  try {{ const t = localStorage.getItem("joinery-logo-theme"); if (t) r.dataset.theme = t; }} catch (e) {{}}
  b.onclick = () => {{ r.dataset.theme = r.dataset.theme === "dark" ? "light" : "dark"; try {{ localStorage.setItem("joinery-logo-theme", r.dataset.theme); }} catch (e) {{}} }};
</script>
</body>
</html>
'''
    (HERE / "index.html").write_text(html)
    print("wrote index.html")


if __name__ == "__main__":
    build()
