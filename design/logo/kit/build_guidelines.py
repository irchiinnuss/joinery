"""Write design/logo/guidelines.html: the one-page usage guide for the Joinery mark (inline SVG from the kit masters)."""
import re
from pathlib import Path

KIT = Path(__file__).parent
M = KIT / "masters"


def inner(name):
    s = (M / name).read_text()
    vb = re.search(r'viewBox="([^"]+)"', s).group(1)
    body = "".join(re.findall(r"<(?:path|rect)[^>]*/>", s))
    return vb, body


def art(name, h, fill="currentColor", extra=""):
    vb, body = inner(name)
    w = float(vb.split()[2]) / float(vb.split()[3]) * h
    return f'<svg viewBox="{vb}" width="{w:.1f}" height="{h}" fill="{fill}" {extra} aria-hidden="true">{body}</svg>'


def build():
    sym, small, word, lh, ls = "symbol.svg", "symbol-small.svg", "wordmark.svg", "lockup-horizontal.svg", "lockup-stacked.svg"
    vb_h, body_h = inner(lh)
    # clear-space diagram: lockup with an X-unit frame (X = one corner's thickness = 46 units)
    W, H = [float(v) for v in vb_h.split()[2:]]
    x = 46
    clear = (f'<svg viewBox="{-x} {-x} {W + 2 * x} {H + 2 * x}" width="520" aria-label="Clear space">'
             f'<rect x="{-x}" y="{-x}" width="{W + 2 * x}" height="{H + 2 * x}" fill="none" stroke="#E6B66B" stroke-width="3" stroke-dasharray="10 8"/>'
             f'<rect x="0" y="0" width="{W}" height="{H}" fill="none" stroke="#E6B66B" stroke-width="2" opacity=".5"/>'
             f'<g fill="currentColor">{body_h}</g>'
             f'<rect x="32" y="{-x}" width="46" height="{x}" fill="#E6B66B" opacity=".35"/><text x="55" y="{-x / 2 + 8}" font-size="26" text-anchor="middle" fill="#8A5F22" font-family="Inter, sans-serif">X</text>'
             f'<rect x="{-x}" y="32" width="{x}" height="46" fill="#E6B66B" opacity=".35"/></svg>')
    colours = [("Brass", "#E6B66B", "230 182 107", "The mark on charcoal and in dark UI. Never as text on light backgrounds."),
               ("Bench brass", "#8A5F22", "138 95 34", "Brass on light backgrounds; 5.3:1 on white."),
               ("Charcoal", "#1F1D1A", "31 29 26", "The app tile and one-colour ink. 9.4:1 against brass."),
               ("Paper", "#FAF9F7", "250 249 247", "Light background (Workshop surface)."),
               ("Black / white", "#000000 / #FFFFFF", "", "One-colour reproduction: print, engraving, embroidery.")]
    sw = "".join(f'<div class="sw"><i style="background:{c.split(" / ")[0]}"></i><div><b>{n}</b><code>{c}</code>{f"<code>RGB {r}</code>" if r else ""}<p>{u}</p></div></div>' for n, c, r, u in colours)
    sizes = [("Symbol, full cut", "48 px and up", "12 mm"), ("Symbol, small cut", "16–32 px (favicon, title bar, sidebar, editor icon)", "6 mm"),
             ("Horizontal lockup", "18 px tall and up", "8 mm tall"), ("Stacked lockup", "64 px tall and up", "20 mm tall"), ("Wordmark alone", "12 px tall and up", "5 mm tall")]
    rows = "".join(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>" for a, b, c in sizes)
    donts = [
        ("Don't rotate or flip it", f'<g transform="rotate(90 128 128)">{inner(sym)[1]}</g>'),
        ("Don't redraw the key as a bow tie", None),
        ("Don't add shadows, glows or gradients", "shadow"),
        ("Don't recolour outside the palette", "colour"),
        ("Don't stretch or squash it", "stretch"),
        ("Don't set the name in another font", "font"),
    ]
    def dont_art(kind, body):
        b = inner(sym)[1]
        if kind == "shadow":
            return f'<svg viewBox="0 0 256 256" width="96"><defs><filter id="ds"><feDropShadow dx="6" dy="8" stdDeviation="6" flood-opacity=".5"/></filter><linearGradient id="gr"><stop offset="0" stop-color="#ff7a59"/><stop offset="1" stop-color="#7a5cff"/></linearGradient></defs><g fill="url(#gr)" filter="url(#ds)">{b}</g></svg>'
        if kind == "colour":
            return f'<svg viewBox="0 0 256 256" width="96"><g fill="#2f9ee0">{b}</g></svg>'
        if kind == "stretch":
            return f'<svg viewBox="0 0 256 256" width="130" height="80" preserveAspectRatio="none"><g fill="currentColor">{b}</g></svg>'
        if kind == "font":
            return '<div class="fakefont">Joinery</div>'
        if body is None:  # bow tie: the old key shape, horizontal and pinched
            return ('<svg viewBox="0 0 256 256" width="96" fill="currentColor"><path d="M32 32H120V78H78V120H32Z"/><path d="M224 224H136V178H178V136H224Z"/>'
                    '<path d="M82 98L128 122L174 98V158L128 134L82 158Z"/></svg>')
        return f'<svg viewBox="0 0 256 256" width="96" fill="currentColor">{body}</svg>'
    dont_html = "".join(f'<figure class="dont">{dont_art(k if isinstance(k, str) and k in ("shadow","colour","stretch","font") else None, k if k not in ("shadow","colour","stretch","font") else None)}<figcaption>{t}</figcaption></figure>' for t, k in donts)
    html = f'''<!doctype html>
<html lang="en" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Joinery logo guidelines</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
  :root {{ --bg:#FAF9F7; --raised:#fff; --line:#e6e3dd; --text:#1F1D1A; --t2:#57524b; --t3:#6b665e; --brass:#E6B66B; --bench:#8A5F22; color-scheme:light; }}
  [data-theme="dark"] {{ --bg:#121110; --raised:#181715; --line:#2d2b28; --text:#efebe4; --t2:#b3ada3; --t3:#8f897f; color-scheme:dark; }}
  * {{ box-sizing:border-box; }} body {{ margin:0; background:var(--bg); color:var(--text); font:400 14px/1.55 Inter, system-ui, sans-serif; -webkit-font-smoothing:antialiased; }}
  .wrap {{ max-width:1080px; margin:0 auto; padding:40px 32px 72px; }}
  header {{ display:flex; align-items:center; gap:16px; margin-bottom:32px; }} header .sp {{ flex:1; }}
  button {{ font:inherit; color:inherit; background:var(--raised); border:1px solid var(--line); border-radius:6px; height:28px; padding:0 10px; cursor:pointer; font-size:12.5px; font-weight:500; }}
  h1 {{ font-size:15px; font-weight:600; margin:0; }} h2 {{ font-size:18px; letter-spacing:-.01em; margin:44px 0 12px; }}
  p {{ color:var(--t2); max-width:720px; }} code {{ font:12px/1.4 "JetBrains Mono", ui-monospace, monospace; color:var(--t2); }} .sw code {{ display:block; }}
  .hero {{ display:grid; grid-template-columns:1fr 1fr; gap:16px; }}
  .card {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:28px; display:grid; place-items:center; gap:12px; min-height:200px; }}
  .card.dark {{ background:#1F1D1A; color:#efebe4; }} .card small {{ color:var(--t3); font-size:12px; }} .card.dark small {{ color:#a39c91; }}
  .versions {{ display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:12px; }}
  .versions .card {{ min-height:150px; padding:18px; }}
  .sws {{ display:grid; grid-template-columns:repeat(auto-fill,minmax(300px,1fr)); gap:12px; }}
  .sw {{ display:flex; gap:12px; background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:12px; }}
  .sw i {{ width:56px; height:56px; border-radius:8px; flex:none; border:1px solid var(--line); }} .sw b {{ font-weight:600; }} .sw p {{ margin:4px 0 0; font-size:12.5px; }}
  table {{ border-collapse:collapse; width:100%; background:var(--raised); border:1px solid var(--line); border-radius:12px; overflow:hidden; }}
  td, th {{ text-align:left; padding:10px 14px; border-bottom:1px solid var(--line); font-size:13px; }} th {{ color:var(--t3); font-weight:500; font-size:12px; }}
  .clear {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:24px; display:flex; gap:28px; align-items:center; flex-wrap:wrap; }}
  .dos {{ display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; }}
  .dont {{ margin:0; background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:18px; display:flex; flex-direction:column; align-items:center; gap:10px; position:relative; min-height:170px; justify-content:center; }}
  .dont::after {{ content:"✕"; position:absolute; top:10px; right:12px; width:20px; height:20px; border-radius:50%; background:#c24444; color:#fff; font-size:11px; font-weight:700; display:grid; place-items:center; }}
  .dont figcaption {{ font-size:12.5px; color:var(--t2); text-align:center; }}
  .fakefont {{ font-family: Georgia, serif; font-style:italic; font-size:34px; }}
  .do {{ background:var(--raised); border:1px solid var(--line); border-radius:12px; padding:16px; }}
  .do ul {{ margin:0; padding-left:18px; color:var(--t2); }}
  .files code {{ display:inline; }}
  @media (max-width:900px) {{ .hero, .versions, .dos {{ grid-template-columns:1fr 1fr; }} }}
</style></head>
<body><div class="wrap">
<header>{art(lh, 24)}<h1>Logo guidelines</h1><span class="sp"></span><button id="t">Dark / light</button></header>

<div class="hero"><div class="card">{art(lh, 72)}<small>Horizontal lockup, the default</small></div>
<div class="card dark"><svg viewBox="0 0 1024 1024" width="150">{inner("app-tile.svg")[1]}</svg><small>App icon: brass on charcoal</small></div></div>

<h2>The idea</h2>
<p><b>Selected key.</b> Two selection corners, the first thing you do in Joinery, hold a butterfly key: the woodworker's joint that keeps two boards together. You pick something; it gets joined in properly. The key is short with a wide waist, as a joiner cuts it, and sits on the open diagonal.</p>

<h2>Versions</h2>
<div class="versions">
  <div class="card">{art(sym, 88)}<small>Symbol, full cut</small></div>
  <div class="card">{art(small, 32, extra='style="image-rendering:pixelated"')}<small>Small cut, 16–32 px</small></div>
  <div class="card">{art(word, 36)}<small>Wordmark</small></div>
  <div class="card">{art(ls, 110)}<small>Stacked lockup</small></div>
  <div class="card dark">{art(lh, 30, "#E6B66B")}<small>Brass on charcoal</small></div>
</div>
<p>The wordmark is drawn, not typeset: geometric letters with 26-unit stems, flat terminals and a square tittle that echoes the corners. Don't retype it. The small cut is a separate drawing on a 16-unit pixel grid; use it whenever the mark is 32 px or smaller.</p>

<h2>Clear space</h2>
<div class="clear">{clear}<p style="margin:0;max-width:340px">Keep at least <b>X</b> clear on every side, where X is the thickness of one corner (18 % of the symbol's height). In the lockups, the gap between symbol and wordmark is also X; don't change it.</p></div>

<h2>Minimum sizes</h2>
<table><tr><th>Version</th><th>Screen</th><th>Print</th></tr>{rows}</table>

<h2>Colour</h2>
<div class="sws">{sw}</div>
<p>The mark is one colour. Approved pairings:
<ul><li>charcoal on paper or white;</li><li>white on charcoal or black;</li><li>brass on charcoal (the app icon);</li><li>bench brass on paper.</li></ul>
On photos, use the brass-on-charcoal tile. The reversed (light on dark) artwork is thinned 2 % against irradiation: use <code style="display:inline">symbol-reversed.svg</code> for white or brass on dark.</p>

<h2>Do</h2>
<div class="dos"><div class="do"><ul><li>Use the small cut at 32 px and below.</li><li>Use the app tile wherever an OS shows icons.</li></ul></div>
<div class="do"><ul><li>Keep the key on the open diagonal (bottom-left to top-right).</li><li>Let the game's art be the colour; keep the mark quiet.</li></ul></div>
<div class="do"><ul><li>Use <code style="display:inline">currentColor</code> SVGs in the app, so the mark follows the theme.</li><li>Pair it with Inter in UI copy.</li></ul></div></div>

<h2>Don't</h2>
<div class="dos">{dont_html}</div>

<h2>Files</h2>
<p class="files">Everything is in <code>design/logo/kit/</code>:
<ul>
<li><code>masters/</code>: symbol, reversed, small cut, wordmark, lockups and tiles.</li>
<li><code>macos/Joinery.icns</code>, <code>linux/hicolor/</code>, <code>windows/joinery.ico</code>.</li>
<li><code>web/</code>: favicon, touch and PWA icons, plus the manifest.</li>
<li><code>godot/</code>: the editor icon, splash and <code>JoineryLogo.svg</code>.</li>
<li><code>app/</code>: the Tauri icons, plus the sidebar mark and start wordmark as <code>currentColor</code> SVGs.</li>
<li><code>variants/</code>: one-colour lockups.</li>
</ul>
Rebuild with <code>python3 design/logo/kit/build_kit.py</code>. Run a trademark search and a reverse image search before public launch.</p>
</div>
<script>const r=document.documentElement;document.getElementById("t").onclick=()=>r.dataset.theme=r.dataset.theme==="dark"?"light":"dark";</script>
</body></html>
'''
    (KIT.parent / "guidelines.html").write_text(html)
    print("wrote guidelines.html")


if __name__ == "__main__":
    build()
