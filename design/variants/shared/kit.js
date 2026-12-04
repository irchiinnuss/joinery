/* Shared prototype kit: icons, status glyphs, scenes, store, palette, theme, toasts. */
(function () {
  const D = window.YD;

  /* ---------- icons ---------- */
  const P = {
    inbox: '<path d="M2.5 9.5h3l1 2h3l1-2h3"/><path d="M3.8 3.5h8.4l1.3 6v3a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-3z"/>',
    chat: '<path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"/>',
    cube: '<path d="M8 1.8 13.5 5v6L8 14.2 2.5 11V5z"/><path d="M2.5 5 8 8.2 13.5 5M8 8.2v6"/>',
    clock: '<circle cx="8" cy="8" r="5.8"/><path d="M8 4.8V8l2.2 1.4"/>',
    viewport: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><path d="M2 5.5h12"/><path d="m6.5 8 3 1.8-3 1.8z"/>',
    settings: '<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.6M8 12.6v1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M1.8 8h1.6M12.6 8h1.6M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1"/>',
    search: '<circle cx="7.2" cy="7.2" r="4.4"/><path d="m10.5 10.5 3 3"/>',
    plus: '<path d="M8 3v10M3 8h10"/>',
    check: '<path d="m3.5 8.5 3 3 6-7"/>',
    x: '<path d="m4 4 8 8M12 4l-8 8"/>',
    undo: '<path d="M5.5 4 2.5 7l3 3"/><path d="M2.5 7h7a3.5 3.5 0 0 1 0 7H8"/>',
    chevR: '<path d="m6 3.5 4.5 4.5L6 12.5"/>',
    chevD: '<path d="m3.5 6 4.5 4.5L12.5 6"/>',
    sun: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9"/>',
    moon: '<path d="M13 9.6A5.5 5.5 0 0 1 6.4 3a5.5 5.5 0 1 0 6.6 6.6z"/>',
    file: '<path d="M4 1.8h5l3 3v9.4H4z"/><path d="M9 1.8v3h3"/>',
    play: '<path d="M5 3.2v9.6L12.5 8z"/>',
    stop: '<rect x="4" y="4" width="8" height="8" rx="1"/>',
    pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
    send: '<path d="M8 13V3.5M3.8 7.5 8 3.2l4.2 4.3"/>',
    paperclip: '<path d="m13 7.5-5 5a3.2 3.2 0 0 1-4.5-4.5l5.3-5.3a2.1 2.1 0 0 1 3 3L6.6 11a1 1 0 0 1-1.5-1.5l4.6-4.6"/>',
    target: '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.6"/>',
    grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
    list: '<path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"/>',
    filter: '<path d="M2.5 4h11M4.5 8h7M6.5 12h3"/>',
    branch: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/>',
    expand: '<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/>',
    collapse: '<path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5l4-4M6.5 9.5l-4 4"/>',
    panel: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><path d="M10 2.8v10.4"/>',
    sidebar: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><path d="M6 2.8v10.4"/>',
    more: '<circle cx="3.5" cy="8" r=".6"/><circle cx="8" cy="8" r=".6"/><circle cx="12.5" cy="8" r=".6"/>',
    revert: '<path d="M3 8a5 5 0 1 0 1.5-3.5"/><path d="M3 2.5v2.8h2.8"/>',
    move: '<path d="M8 2v12M2 8h12M8 2 6.5 3.5M8 2l1.5 1.5M8 14l-1.5-1.5M8 14l1.5-1.5M2 8l1.5-1.5M2 8l1.5 1.5M14 8l-1.5-1.5M14 8l-1.5 1.5"/>',
    rotate: '<path d="M13 8A5 5 0 1 1 8 3h3"/><path d="m9.5 1.5 1.5 1.5-1.5 1.5"/>',
    scale: '<rect x="2.5" y="8" width="5.5" height="5.5" rx="1"/><path d="M8 8l5.5-5.5M10 2.5h3.5V6"/>',
    cursor: '<path d="m3.5 2.5 8.5 4-3.7 1.3-1.3 3.7z"/>',
    camera: '<rect x="2" y="4.5" width="9" height="7" rx="1.2"/><path d="m11 7 3-1.8v5.6L11 9"/>',
    layers: '<path d="M8 2 14 5 8 8 2 5z"/><path d="m2 8 6 3 6-3M2 11l6 3 6-3"/>',
    sound: '<path d="M2.5 6v4h2.5L8.5 13V3L5 6z"/><path d="M11 5.5a3.5 3.5 0 0 1 0 5"/>',
    image: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><circle cx="6" cy="6.5" r="1.2"/><path d="m2.5 12 4-3.5 3 2.5 2-1.5 2.5 2"/>',
    sparkle: '<path d="M8 2.5 9.2 6.8 13.5 8l-4.3 1.2L8 13.5 6.8 9.2 2.5 8l4.3-1.2z"/>',
    bolt: '<path d="M9 1.8 3.5 9h4L7 14.2 12.5 7h-4z"/>',
    user: '<circle cx="8" cy="5.5" r="2.7"/><path d="M2.8 14a5.2 5.2 0 0 1 10.4 0"/>',
    folder: '<path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z"/>',
    dock: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><path d="M2 9.5h12"/>',
    split: '<rect x="2" y="2.8" width="12" height="10.4" rx="1.5"/><path d="M8 2.8v10.4"/>',
    warn: '<path d="M8 2.5 14 13H2z"/><path d="M8 6.5v3M8 11.3v.01"/>',
    keyboard: '<rect x="1.8" y="4" width="12.4" height="8" rx="1.3"/><path d="M4.5 6.5h.01M7 6.5h.01M9.5 6.5h.01M12 6.5h.01M5 9.5h6"/>'
  };
  function icon(name, cls) { return `<svg class="ico ${cls || ""}" viewBox="0 0 16 16" aria-hidden="true">${P[name] || ""}</svg>`; }

  function status(s) {
    const map = {
      pending: '<circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-dasharray="2.2 1.6"/><path d="M7 3.6v3.4l2.2 1.4" stroke="currentColor" stroke-linecap="round"/>',
      making: '<circle cx="7" cy="7" r="5.5" stroke="currentColor" opacity=".35"/><path class="spin" d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" stroke-linecap="round"/><circle cx="7" cy="7" r="2.2" fill="currentColor" stroke="none" style="fill:currentColor"/>',
      accepted: '<circle cx="7" cy="7" r="6" fill="currentColor" stroke="none" style="fill:currentColor"/><path d="m4.4 7.2 1.8 1.8 3.5-3.8" stroke="var(--bg-raised)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
      discarded: '<circle cx="7" cy="7" r="5.5" stroke="currentColor"/><path d="m4.5 9.5 5-5" stroke="currentColor" stroke-linecap="round"/>',
      waiting: '<circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-dasharray="2.2 1.6"/><path d="M7 3.6v3.4l2.2 1.4" stroke="currentColor" stroke-linecap="round"/>',
      working: '<circle cx="7" cy="7" r="5.5" stroke="currentColor" opacity=".35"/><path class="spin" d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" stroke-linecap="round"/>'
    };
    const c = s === "waiting" ? "pending" : s === "working" ? "making" : s;
    return `<svg class="st ${c}" viewBox="0 0 14 14" aria-label="${s}">${map[s] || map.pending}</svg>`;
  }
  function tool(key, withName) {
    const t = D.tools[key];
    const g = `<span class="tool-glyph ${t.cls}" aria-hidden="true">${t.glyph}</span>`;
    return withName ? `<span class="tool-badge">${g}${t.name}</span>` : `<span title="${t.name}">${g}</span>`;
  }

  /* ---------- scenes (stylised yard, SVG, no images) ---------- */
  function sky(id) {
    return `<defs><linearGradient id="sky${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fd0ee"/><stop offset="1" stop-color="#e2f1f7"/></linearGradient>
      <linearGradient id="lawn${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7fbf5a"/><stop offset="1" stop-color="#4f9a3b"/></linearGradient>
      <pattern id="stripe${id}" width="80" height="360" patternUnits="userSpaceOnUse" patternTransform="skewX(-28)"><rect width="40" height="360" fill="rgba(255,255,255,.07)"/></pattern></defs>
      <rect width="640" height="360" fill="url(#sky${id})"/>`;
  }
  function tree(x, y, s) {
    return `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-9 0 L-6 -95 L6 -95 L9 0z" fill="#7a5532"/><path d="M0 -70 L34 -100" stroke="#7a5532" stroke-width="7" stroke-linecap="round"/>
      <circle cx="-30" cy="-120" r="44" fill="#3f7f39"/><circle cx="28" cy="-128" r="48" fill="#4a8c40"/><circle cx="0" cy="-160" r="42" fill="#559a47"/></g>`;
  }
  function hive(x, y) {
    return `<g transform="translate(${x} ${y})"><path d="M0 -22 V-8" stroke="#5b4026" stroke-width="2"/>
      <ellipse cx="0" cy="0" rx="13" ry="9" fill="#e0ac45"/><ellipse cx="0" cy="9" rx="16" ry="9" fill="#d29a35"/><ellipse cx="0" cy="18" rx="15" ry="8" fill="#c48a2c"/><ellipse cx="0" cy="26" rx="11" ry="6" fill="#b47b25"/>
      <ellipse cx="0" cy="17" rx="3.5" ry="3" fill="#3a2812"/>
      <g fill="#2a2a2a"><circle cx="24" cy="4" r="1.6"/><circle cx="-22" cy="18" r="1.6"/><circle cx="30" cy="22" r="1.6"/></g></g>`;
  }
  function hammer(x, y, good) {
    if (!good) return `<g transform="translate(${x} ${y}) rotate(-20)"><rect x="-3" y="0" width="6" height="58" rx="3" fill="#b88a5a"/><circle cx="0" cy="-6" r="13" fill="#9aa0a7"/></g>`;
    return `<g transform="translate(${x} ${y}) rotate(-20)"><rect x="-3.5" y="0" width="7" height="58" rx="2" fill="#6b4426"/>
      <g stroke="#3e2714" stroke-width="1.2" opacity=".7"><path d="M-3.5 36h7M-3.5 41h7M-3.5 46h7M-3.5 51h7"/></g>
      <path d="M-20 -10 h26 l4 4 v8 l-4 2 h-26 z" fill="#8f959c"/><path d="M6 -10 q14 -2 18 10 q-10 -6 -18 -2z" fill="#7a8087"/><rect x="-24" y="-11" width="6" height="15" rx="1" fill="#a3a9b0"/></g>`;
  }
  function lawn(id, rolling) {
    if (!rolling) return `<rect y="210" width="640" height="150" fill="url(#lawn${id})"/><rect y="210" width="640" height="150" fill="url(#stripe${id})"/>`;
    return `<path d="M0 220 C120 180 220 240 330 205 S540 170 640 210 V360 H0z" fill="#6fb24f"/>
      <path d="M0 260 C140 230 260 290 380 250 S560 230 640 260 V360 H0z" fill="#5ea544"/>
      <path d="M0 305 C160 285 300 330 440 300 S600 290 640 305 V360 H0z" fill="#4f953a"/>
      <path d="M0 220 C120 180 220 240 330 205 S540 170 640 210 V360 H0z" fill="url(#stripe${id})"/>`;
  }
  function mower(x, y, floating) {
    return `<g transform="translate(${x} ${y - (floating ? 16 : 0)})"><ellipse cx="0" cy="${floating ? 30 : 14}" rx="${floating ? 22 : 30}" ry="4" fill="rgba(0,0,0,${floating ? .12 : .22})"/>
      <rect x="-28" y="-14" width="56" height="22" rx="6" fill="#d23b31"/><rect x="-18" y="-24" width="30" height="12" rx="3" fill="#2b2b2e"/>
      <path d="M14 -16 L40 -58" stroke="#2b2b2e" stroke-width="4" stroke-linecap="round"/><path d="M34 -58 h14" stroke="#2b2b2e" stroke-width="5" stroke-linecap="round"/>
      <circle cx="-18" cy="10" r="7" fill="#222"/><circle cx="18" cy="10" r="7" fill="#222"/></g>`;
  }
  function fence(old) {
    let s = "";
    for (let i = 0; i < 13; i++) {
      const x = 20 + i * 48;
      s += `<path d="M${x} 230 V170 l10 -12 l10 12 V230z" fill="${old ? "#d9d3c6" : "#f7f6f2"}" stroke="${old ? "#9c9486" : "#d8d6cf"}"/>`;
      if (old) s += `<path d="M${x + 4} ${190 + (i * 7) % 24} h7 v${5 + (i % 3) * 3} h-5z" fill="#8b857a"/><path d="M${x + 12} ${206 - (i * 5) % 18} h5 v8 h-4z" fill="#9a9285"/>`;
    }
    return `<rect x="0" y="186" width="640" height="8" fill="${old ? "#cfc8b9" : "#eeece6"}"/><rect x="0" y="212" width="640" height="8" fill="${old ? "#cfc8b9" : "#eeece6"}"/>${s}`;
  }
  function scene(kind, after, uid) {
    const id = (uid || kind) + (after ? "a" : "b");
    let body = "";
    if (kind === "beehive") {
      body = lawn(id) + tree(170, 250, 1) + (after ? `${tree(400, 250, .9)}${hive(430, 158)}` : "") + hammer(545, 262, after) +
        `<ellipse cx="545" cy="330" rx="40" ry="5" fill="rgba(0,0,0,.15)"/>`;
    } else if (kind === "lawn") {
      body = lawn(id, after) + tree(540, 230, .7) + mower(250, after ? 236 : 222, !after);
      if (!after) body += `<path d="M180 210 C230 170 290 170 330 210" fill="none" stroke="#fff" stroke-dasharray="4 4" opacity=".7"/>`;
    } else if (kind === "cig") {
      body = lawn(id) + `<rect x="40" y="150" width="120" height="70" fill="#c9b79a"/><path d="M30 152 L100 110 L170 152z" fill="#8c5b48"/><rect x="88" y="182" width="22" height="38" fill="#5b3b2c"/>`;
      if (after) body += `<path d="M150 170 Q 300 60 400 286" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="3 5" opacity=".85"/>
        <ellipse cx="410" cy="292" rx="44" ry="11" fill="#5c4a24" opacity=".75"/><ellipse cx="410" cy="292" rx="24" ry="6" fill="#2e2512" opacity=".8"/>
        <g transform="translate(404 287) rotate(12)"><rect x="-10" y="-1.8" width="20" height="3.6" rx="1" fill="#f3efe6"/><rect x="-10" y="-1.8" width="6" height="3.6" fill="#d58a3b"/><circle cx="10.5" cy="0" r="2.6" fill="#ff7a1f"/></g>
        <circle cx="414" cy="276" r="5" fill="#ff9a3c" opacity=".35"/><path d="M416 276 q-6 -12 2 -22 q6 -8 -2 -18" fill="none" stroke="#cfcfcf" stroke-width="2" opacity=".6"/>`;
    } else if (kind === "fence") {
      body = lawn(id) + fence(after);
    } else {
      body = lawn(id) + mower(320, 260, false) + `<g fill="none" stroke="#fff" stroke-width="2" opacity=".75"><path d="M370 196 q10 -8 0 -16"/><path d="M380 200 q16 -14 0 -28"/></g>`;
    }
    return `<svg class="scene" viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice">${sky(id)}${body}</svg>`;
  }
  function compare(kind, uid) {
    return `<div class="compare" data-compare style="--split:50%">
      <div class="before">${scene(kind, false, uid)}</div><div class="after" style="position:absolute;inset:0">${scene(kind, true, uid)}</div>
      <span class="lbl b">Before</span><span class="lbl a">After</span><div class="handle" role="slider" tabindex="0" aria-label="Before and after split" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50"></div></div>`;
  }
  function wireCompare(root) {
    (root || document).querySelectorAll("[data-compare]").forEach(el => {
      if (el._wired) return; el._wired = true;
      const set = p => { p = Math.max(0, Math.min(100, p)); el.style.setProperty("--split", p + "%"); el.querySelector(".handle").setAttribute("aria-valuenow", Math.round(p)); };
      const at = e => { const r = el.getBoundingClientRect(); set((e.clientX - r.left) / r.width * 100); };
      el.addEventListener("pointerdown", e => { el.setPointerCapture(e.pointerId); at(e); el.onpointermove = at; });
      el.addEventListener("pointerup", () => { el.onpointermove = null; });
      el.querySelector(".handle").addEventListener("keydown", e => {
        const cur = parseFloat(el.style.getPropertyValue("--split")) || 50;
        if (e.key === "ArrowLeft") { set(cur - 5); e.preventDefault(); e.stopPropagation(); }
        if (e.key === "ArrowRight") { set(cur + 5); e.preventDefault(); e.stopPropagation(); }
      });
    });
  }

  /* Godot viewport: bigger yard scene with editor gizmo */
  function viewport(opts) {
    opts = opts || {};
    return `<svg class="scene vp-scene" viewBox="0 0 960 540" preserveAspectRatio="xMidYMid slice">
      <defs><linearGradient id="vsky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8fc4e6"/><stop offset="1" stop-color="#dcedf4"/></linearGradient>
      <pattern id="vstripe" width="120" height="540" patternUnits="userSpaceOnUse" patternTransform="skewX(-35)"><rect width="60" height="540" fill="rgba(255,255,255,.07)"/></pattern></defs>
      <rect width="960" height="540" fill="url(#vsky)"/>
      <path d="M0 300 C180 250 330 330 500 285 S810 240 960 290 V540 H0z" fill="#6fb24f"/>
      <path d="M0 370 C210 330 390 400 570 350 S840 320 960 360 V540 H0z" fill="#5ea544"/>
      <path d="M0 450 C240 420 450 480 660 440 S900 420 960 450 V540 H0z" fill="#4f953a"/>
      <path d="M0 300 C180 250 330 330 500 285 S810 240 960 290 V540 H0z" fill="url(#vstripe)"/>
      ${tree(300, 330, 1.25)}${hive(344, 196)}${tree(820, 300, .8)}
      <rect x="560" y="200" width="130" height="86" fill="#c9b79a"/><path d="M548 202 L625 152 L702 202z" fill="#8c5b48"/><rect x="612" y="238" width="24" height="48" fill="#5b3b2c"/>
      ${mower(420, 400, false)}
      <g transform="translate(560 430)"><rect x="-22" y="-12" width="44" height="18" rx="5" fill="#3c6fb5"/><rect x="-14" y="-20" width="24" height="10" rx="3" fill="#2b2b2e"/><circle cx="-14" cy="8" r="5" fill="#222"/><circle cx="14" cy="8" r="5" fill="#222"/></g>
      ${opts.select !== false ? `<g><rect x="389" y="330" width="98" height="92" fill="none" stroke="#ff9a3c" stroke-width="1.5"/>
      <g transform="translate(420 386)"><path d="M0 0 L46 0" stroke="#e5484d" stroke-width="2.5"/><path d="M0 0 L0 -46" stroke="#46a758" stroke-width="2.5"/><path d="M0 0 L-28 22" stroke="#3e8ef7" stroke-width="2.5"/>
      <path d="M46 -4 l8 4 -8 4z" fill="#e5484d"/><path d="M-4 -46 l4 -8 4 8z" fill="#46a758"/><path d="M-31 18 l-3 9 8 -2z" fill="#3e8ef7"/></g></g>` : ""}
    </svg>`;
  }

  /* Small per-asset illustration (120x90 viewBox), so thumbnails show the actual thing. */
  function assetArt(a) {
    const n = a.name, c0 = a.swatch[0], c1 = a.swatch[1];
    const ground = `<ellipse cx="60" cy="74" rx="30" ry="5" fill="rgba(0,0,0,.18)"/>`;
    const sphere = (extra) => `<defs><radialGradient id="sp${n.length}${c0.slice(1)}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#fff" stop-opacity=".55"/><stop offset=".35" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></radialGradient></defs>${ground}<circle cx="60" cy="44" r="26" fill="url(#sp${n.length}${c0.slice(1)})"/>${extra || ""}`;
    let g;
    if (/sfx|music/.test(a.kind)) {
      const pts = Array.from({ length: 29 }, (_, i) => `${16 + i * 3},${45 + Math.sin(i * 1.3 + n.length) * (4 + (i * 7 + n.length) % 14)}`).join(" ");
      g = `<polyline points="${pts}" fill="none" stroke="${c0}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    } else if (n === "Beehive") g = ground + `<g transform="translate(60 30) scale(1.35)">${hive(0, 0).replace(/^<g transform="translate\(0 0\)">/, "<g>")}</g>`;
    else if (n === "Claw hammer") g = ground + `<g transform="translate(64 28) scale(.8)">${hammer(0, 0, true)}</g>`;
    else if (n === "Push mower") g = `<g transform="translate(52 62) scale(.75)">${mower(0, 0, false)}</g>`;
    else if (n === "Garden gnome") g = ground + `<path d="M60 14 L76 46 H44z" fill="${c0}"/><circle cx="60" cy="50" r="8" fill="#f1c9a5"/><path d="M50 54 q10 14 20 0 v4 q-10 12 -20 0z" fill="#eee"/><rect x="47" y="58" width="26" height="16" rx="6" fill="${c1}"/>`;
    else if (n === "Picket fence") g = ground + [36, 54, 72].map(x => `<path d="M${x} 74 V30 l6 -8 l6 8 V74z" fill="${c0}" stroke="${c1}"/>`).join("") + `<rect x="30" y="38" width="60" height="5" fill="${c0}" stroke="${c1}"/><rect x="30" y="58" width="60" height="5" fill="${c0}" stroke="${c1}"/>`;
    else if (n === "Sprinkler") g = ground + `<rect x="54" y="52" width="12" height="20" rx="3" fill="${c1}"/><rect x="48" y="46" width="24" height="8" rx="3" fill="${c0}"/><g fill="none" stroke="#6fb7e6" stroke-width="2" stroke-linecap="round"><path d="M56 44 Q40 22 24 40"/><path d="M64 44 Q80 22 96 40"/><path d="M60 42 Q60 20 60 14"/></g>`;
    else if (n === "Leaf blower") g = ground + `<rect x="34" y="40" width="34" height="24" rx="8" fill="${c0}"/><path d="M66 50 L98 60 L96 66 L64 58z" fill="${c1}"/><path d="M42 40 q8 -16 22 0" fill="none" stroke="${c1}" stroke-width="4"/>`;
    else if (n === "Yard ground") g = `<path d="M10 60 C30 44 46 64 64 52 S96 40 110 52 V80 H10z" fill="${c0}"/><path d="M10 68 C34 58 54 74 74 64 S100 58 110 64 V80 H10z" fill="${c1}"/><path d="M10 60 C30 44 46 64 64 52 S96 40 110 52" fill="none" stroke="rgba(255,255,255,.5)" stroke-dasharray="2 3"/>`;
    else if (n === "Ember") g = `<circle cx="60" cy="46" r="24" fill="${c0}" opacity=".18"/><circle cx="60" cy="46" r="14" fill="${c0}" opacity=".35"/><circle cx="60" cy="46" r="7" fill="#ffd27a"/><path d="M62 30 q-6 -8 2 -16" fill="none" stroke="#bbb" stroke-width="2" opacity=".6"/>`;
    else if (n === "Lawn stripes") g = sphere(`<clipPath id="lsc"><circle cx="60" cy="44" r="26"/></clipPath><g clip-path="url(#lsc)" fill="rgba(255,255,255,.14)"><rect x="34" y="18" width="9" height="52"/><rect x="52" y="18" width="9" height="52"/><rect x="70" y="18" width="9" height="52"/></g>`);
    else if (n === "Fence paint") g = sphere(`<g fill="${c1}"><path d="M46 36 l6 -2 2 5 -5 2z"/><path d="M66 52 l7 -1 1 4 -6 2z"/><path d="M58 28 l4 0 1 3 -4 1z"/></g>`);
    else g = sphere();
    return `<svg class="aart" viewBox="0 0 120 90" aria-hidden="true">${g}</svg>`;
  }

  /* ---------- store ---------- */
  const listeners = [];
  const store = {
    changes: D.changes.map(c => Object.assign({}, c)),
    history: [],
    on(fn) { listeners.push(fn); },
    emit(evt) { listeners.forEach(f => f(evt)); },
    pending() { return this.changes.filter(c => c.status === "pending"); },
    get(id) { return this.changes.find(c => c.id === id); },
    decide(id, verdict) {
      const c = this.get(id); if (!c || c.status !== "pending") return;
      c.status = verdict; this.history.push(id);
      this.emit({ type: "decide", id, verdict });
      toast(`${verdict === "accepted" ? icon("check", "sm ok") : icon("x", "sm bad")}<span><b style="font-weight:500">${id}</b> ${verdict === "accepted" ? "accepted and committed" : "discarded, files restored"}</span>`, () => this.undo());
    },
    undo() {
      const id = this.history.pop(); if (!id) return;
      const c = this.get(id); c.status = "pending"; this.emit({ type: "undo", id });
      const last = toastsEl && [...toastsEl.querySelectorAll(".toast:not(.out)")].pop();
      if (last) { last.classList.add("out"); setTimeout(() => last.remove(), 170); }
    }
  };

  /* ---------- toasts ---------- */
  let toastsEl;
  function toast(html, onUndo) {
    if (!toastsEl) { toastsEl = document.createElement("div"); toastsEl.className = "toasts"; toastsEl.setAttribute("role", "status"); document.body.appendChild(toastsEl); }
    const t = document.createElement("div"); t.className = "toast";
    t.innerHTML = html + (onUndo ? `<button class="btn ghost sm" data-undo>Undo <span class="kbd">Z</span></button>` : "");
    toastsEl.appendChild(t);
    const kill = () => { if (!t.isConnected) return; t.classList.add("out"); setTimeout(() => t.remove(), 170); };
    if (onUndo) t.querySelector("[data-undo]").onclick = () => { onUndo(); kill(); };
    setTimeout(kill, 4200);
    while (toastsEl.children.length > 3) toastsEl.firstChild.remove();
  }

  /* ---------- theme ---------- */
  const THEME_KEY = "joinery-variant-theme";
  function getTheme() { try { return localStorage.getItem(THEME_KEY) || "dark"; } catch (e) { return "dark"; } }
  function setTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    document.querySelectorAll("[data-theme-icon]").forEach(el => el.innerHTML = icon(t === "dark" ? "sun" : "moon"));
  }
  function toggleTheme() { setTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"); }
  const qs = new URLSearchParams(location.search);
  setTheme(qs.get("theme") || getTheme());

  /* ---------- command palette ---------- */
  let cmds = [], scrim, sel = 0, filtered = [];
  function palette(commands) { cmds = commands; }
  function fuzzy(q, s) {
    q = q.toLowerCase(); s = s.toLowerCase(); if (!q) return 1;
    if (s.includes(q)) return 2 - s.indexOf(q) / 100;
    let i = 0; for (const ch of s) if (ch === q[i]) i++;
    return i === q.length ? .5 : 0;
  }
  function openPalette(ctx) {
    if (scrim) return;
    scrim = document.createElement("div"); scrim.className = "cmdk-scrim";
    scrim.innerHTML = `<div class="cmdk" role="dialog" aria-label="Command menu">
      ${ctx ? `<div class="cmdk-ctx"><span class="tag">${ctx}</span></div>` : ""}
      <input type="text" placeholder="Type a command or search…" aria-label="Command" />
      <div class="cmdk-list" role="listbox"></div>
      <div class="cmdk-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> navigate</span><span><span class="kbd">↵</span> run</span><span><span class="kbd">esc</span> close</span></div></div>`;
    document.body.appendChild(scrim);
    requestAnimationFrame(() => scrim.classList.add("open"));
    const input = scrim.querySelector("input"); input.focus();
    const render = () => {
      const q = input.value.trim();
      filtered = cmds.map(c => [c, Math.max(fuzzy(q, c.label), fuzzy(q, c.group) * .6)]).filter(x => x[1] > 0).sort((a, b) => q ? b[1] - a[1] : 0).map(x => x[0]);
      sel = Math.min(sel, Math.max(0, filtered.length - 1));
      const list = scrim.querySelector(".cmdk-list");
      if (!filtered.length) { list.innerHTML = `<div class="cmdk-empty">No commands match “${q.replace(/</g, "&lt;")}”</div>`; return; }
      let html = "", g = null;
      filtered.forEach((c, i) => {
        if (!q && c.group !== g) { g = c.group; html += `<div class="cmdk-group">${g}</div>`; }
        html += `<div class="cmdk-item" role="option" data-i="${i}" aria-selected="${i === sel}">${icon(c.icon || "chevR")}<span class="label">${c.label}</span>${c.keys ? c.keys.map(k => `<span class="kbd">${k}</span>`).join("") : ""}</div>`;
      });
      list.innerHTML = html;
      const s = list.querySelector('[aria-selected="true"]'); if (s) s.scrollIntoView({ block: "nearest" });
    };
    input.addEventListener("input", () => { sel = 0; render(); });
    input.addEventListener("keydown", e => {
      if (e.key === "ArrowDown") { sel = (sel + 1) % Math.max(1, filtered.length); render(); e.preventDefault(); }
      else if (e.key === "ArrowUp") { sel = (sel - 1 + filtered.length) % Math.max(1, filtered.length); render(); e.preventDefault(); }
      else if (e.key === "Enter") { const c = filtered[sel]; closePalette(); if (c) c.run(); e.preventDefault(); }
      else if (e.key === "Escape") { closePalette(); e.preventDefault(); }
      e.stopPropagation();
    });
    scrim.addEventListener("mousedown", e => { if (e.target === scrim) closePalette(); });
    scrim.addEventListener("mousemove", e => { const it = e.target.closest(".cmdk-item"); if (it && +it.dataset.i !== sel) { sel = +it.dataset.i; render(); } });
    scrim.addEventListener("click", e => { const it = e.target.closest(".cmdk-item"); if (it) { const c = filtered[+it.dataset.i]; closePalette(); c.run(); } });
    sel = 0; render();
  }
  function closePalette() {
    if (!scrim) return; const s = scrim; scrim = null;
    s.classList.remove("open"); setTimeout(() => s.remove(), 150);
  }

  /* ---------- keyboard ---------- */
  function typing(e) { const t = e.target; return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable); }
  function keys(map) {
    document.addEventListener("keydown", e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); scrim ? closePalette() : openPalette(map.__ctx && map.__ctx()); return; }
      if (scrim || e.metaKey || e.ctrlKey || e.altKey) return;
      if (typing(e)) { if (e.key === "Escape") e.target.blur(); return; }
      if (e.key === "z") { store.undo(); return; }
      const fn = map[e.key]; if (fn) { e.preventDefault(); fn(e); }
    });
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }

  window.Kit = { icon, status, tool, scene, compare, wireCompare, viewport, assetArt, store, toast, setTheme, toggleTheme, palette, openPalette, closePalette, keys, esc, qs };
})();
