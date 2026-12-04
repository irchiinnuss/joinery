// Shared pieces of the three scene view mocks. Each v-*.html arranges them its own way.
// Names, node paths, sizes and counts are Yard Day's own (spike/results, captures/captures.json).
const Q = new URLSearchParams(location.search);
const SCREEN = Q.get("screen") || "level";
document.documentElement.dataset.theme = Q.get("theme") === "light" ? "light" : "dark";
const ico = (n, c = "") => `<svg class="i ${c}" viewBox="0 0 24 24">${LUCIDE[n] || ""}</svg>`;

// --- what each screen shows -------------------------------------------------------------------
const HOME = "home_yard.tscn", GRILL = "grill.tscn", PHONE = "phone_feed.tscn", YARD = "generated_yard.tscn";
const S = {
  level: { file: HOME, folder: "game/lobby", kind: "Level", dim: "3D", icon: "land-plot", facts: "527 nodes · 144 placed here", shot: "level-hangout-before", pos: [0.22, 0.5], sel: { rect: [384.0, 317.7, 132.9, 117.7], label: "Grill" }, tree: "home", picked: "Grill", mode: "saved" },
  object: { file: GRILL, folder: "game/hangout", kind: "Object", dim: "3D", icon: "package", facts: "1.0 × 1.04 × 0.62 m · placed in 2 scenes", shot: "object-grill", pos: [0.5, 0.5], tree: "grill", picked: "Grill", mode: "saved" },
  ui: { file: PHONE, folder: "game/phone", kind: "UI", dim: "540 × 1080", icon: "smartphone", facts: "7 nodes saved · 70 more from its script", shot: "ui-phone-run", contain: true, tree: "phone", picked: "Title", mode: "run" },
  nested: { file: GRILL, folder: "game/hangout", kind: "Object", dim: "3D", icon: "package", facts: "1.0 × 1.04 × 0.62 m · placed in 2 scenes", shot: "object-grill", pos: [0.5, 0.5], tree: "grill", picked: "Model", mode: "saved", from: [HOME, "Rooms", "Hangout", "Grill"] },
  edit: { file: HOME, folder: "game/lobby", kind: "Level", dim: "3D", icon: "land-plot", facts: "3 nodes moved", shot: "level-hangout-after", before: "level-hangout-before", pos: [0.3, 0.5], sel: { rect: [635.8, 336.3, 97.3, 107.2], label: "Grill" }, was: { rect: [384.0, 317.7, 132.9, 117.7], label: "Was here" }, tree: "home", picked: "Grill", mode: "saved", pending: true },
  loading: { file: HOME, folder: "game/lobby", kind: "Level", dim: "3D", icon: "land-plot", facts: "527 nodes · 144 placed here", tree: "home", picked: "", mode: "saved", loading: true },
  script: { file: YARD, folder: "game/yardgen", kind: "Built by script", dim: "3D", icon: "scroll-text", facts: "1 node saved", tree: "yard", picked: "Yard", mode: "saved", empty: true },
  draft: { file: HOME, folder: "game/lobby", kind: "Level", dim: "3D", icon: "land-plot", facts: "527 nodes · 144 placed here", shot: "draft-hangout", pos: [0.22, 0.5], tree: "home", picked: "", mode: "saved", draft: true },
}[SCREEN];
const shot = (name) => `captures/${name}.jpg`;

// --- node trees: [depth, icon, name, meta, flags] ------------------------------------------------
const TREES = {
  home: [
    [0, "box", "HomeYard", "blockout_level.gd", "open"],
    [1, "sun", "Environment", "", ""], [1, "lightbulb", "Sun", "", ""],
    [1, "box", "Surroundings", "19", "closed"],
    [1, "box", "Rooms", "", "open"],
    [2, "box", "Lawn", "2", "closed"],
    [2, "box", "Hangout", "", "open"],
    [3, "square", "Floor", "", ""],
    [3, "clapperboard", "Grill", "grill.tscn", "scene changed"],
    [3, "clapperboard", "ChairA", "garden_chair.tscn", "scene"], [3, "clapperboard", "ChairB", "garden_chair.tscn", "scene"],
    [3, "clapperboard", "ChairC", "garden_chair.tscn", "scene changed"], [3, "clapperboard", "ChairD", "garden_chair.tscn", "scene changed"],
    [3, "clapperboard", "BeerCooler", "beer_cooler.tscn", "scene"], [3, "clapperboard", "Smokes", "smokes.tscn", "scene"],
    [3, "clapperboard", "Karaoke", "karaoke.tscn", "scene"], [3, "clapperboard", "KaraokeSocket", "wall_socket.tscn", "scene"],
    [1, "shapes", "JobBoard", "", "closed"], [1, "box", "Walls", "50", "closed"],
  ],
  grill: [
    [0, "shapes", "Grill", "StaticBody3D", "open"],
    [1, "package", "Model", "grill.glb", "model"],
    [1, "scan", "KettleCollision", "", ""],
    [1, "shapes", "EatPoint", "eat_point.gd", "open"],
    [2, "scan", "EatCollision", "", ""],
  ],
  phone: [
    [0, "smartphone", "PhoneFeed", "phone_feed.gd", "open"],
    [1, "app-window", "Screen", "", "open"],
    [2, "square", "Background", "", ""],
    [2, "app-window", "Feed", "", "closed"],
    [2, "app-window", "TopBar", "", "open"],
    [3, "type", "Title", "Label", ""],
    [1, "circle", "Pictures", "", ""],
    [-1, "", "70 more nodes made by phone_feed.gd", "", "more"],
  ],
  yard: [
    [0, "box", "Yard", "generated_yard.gd", ""],
    [-1, "", "900 more nodes when its script runs", "", "more"],
  ],
};

function tree(opts = {}) {
  const rows = TREES[S.tree].map(([depth, icon, name, meta, flags]) => {
    if (flags === "more") return `<div class="node more" style="padding-left:26px">${name}</div>`;
    const on = name === S.picked ? " on" : "";
    const chev = flags.includes("open") ? ico("chevron-down", "xs") : flags.includes("closed") ? ico("chevron-right", "xs") : "";
    const changed = S.pending && flags.includes("changed") ? `<span class="dot"></span>` : "";
    const isScript = meta.endsWith(".gd"), isScene = flags.includes("scene");
    const m = meta ? `<span class="m ${isScript || isScene || flags.includes("model") ? "mono" : ""}">${isScript ? ico("scroll-text", "xs") : ""}${opts.short && isScene ? "" : meta}${isScene && on ? ico("external-link", "xs") : ""}</span>` : "";
    return `<div class="node${on}" style="padding-left:${6 + depth * 14}px"><span class="chev">${chev}</span>${ico(icon, "sm k")}<span class="n">${name}</span>${changed}${m}</div>`;
  }).join("");
  return `<div class="tree">${rows}</div>`;
}

// --- selected node details ---------------------------------------------------------------------------
const DETAILS = {
  "level:Grill": { icon: "clapperboard", rows: [["Kind", "Placed scene"], ["Scene", "game/hangout/grill.tscn", "link mono"], ["Position", "−7.4, 0.2, −10.6", "num"], ["Turned", "20° about Y", "num"], ["Model", "art/props/grill.glb", "mono"], ["Made in", "Blender"]], acts: ["Open scene", "Add to chat"] },
  "edit:Grill": { icon: "clapperboard", rows: [["Kind", "Placed scene"], ["Scene", "game/hangout/grill.tscn", "link mono"], ["Position", "−7.4, 0.2, −10.6  →  −4.4, 0.2, −11.2", "num pend"], ["Turned", "20°  →  0° about Y", "num pend"]], acts: ["Open scene", "Add to chat"] },
  "object:Grill": { icon: "shapes", rows: [["Kind", "StaticBody3D"], ["Size", "1.0 × 1.04 × 0.62 m", "num"], ["Groups", "kick_prop", "mono"], ["Placed in", "home_yard.tscn, backyard_blockout.tscn", "link mono"]], acts: ["Add to chat"] },
  "nested:Model": { icon: "package", rows: [["Kind", "Model"], ["File", "art/props/grill.glb", "link mono"], ["Made in", "Blender"], ["Source", "art/sources/grill.blend", "mono"]], acts: ["Open in Blender", "Add to chat"] },
  "ui:Title": { icon: "type", rows: [["Kind", "Label"], ["Text", "Yardgram"], ["Place", "84, 0 · 356 × 104", "num"], ["Inside", "Screen / TopBar", "mono"]], acts: ["Add to chat"] },
  "script:Yard": { icon: "box", rows: [["Kind", "Node3D"], ["Script", "game/yardgen/generated_yard.gd", "link mono"], ["Saved", "Nothing to draw"]], acts: ["Open script", "Add to chat"] },
};
function details(opts = {}) {
  const d = DETAILS[`${SCREEN}:${S.picked}`];
  if (!d) return opts.keep ? `<div class="details"><span class="muted">Pick something in the scene or the list to see it here.</span></div>` : "";
  const rows = d.rows.map(([k, v, c = ""]) => `<dt>${k}</dt><dd class="${c}">${v}</dd>`).join("");
  const acts = d.acts.map((a, i) => `<span class="btn sm">${a === "Add to chat" ? ico("at-sign", "xs") : a.startsWith("Open") ? ico("external-link", "xs") : ""}${a}</span>`).join("");
  return `<div class="details"><div class="name">${ico(d.icon)}${S.picked}</div><dl class="kv" style="margin:0">${rows}</dl><div class="acts">${acts}</div></div>`;
}
/** The same facts on one line, for a bar under the scene. */
function detailsLine() {
  const d = DETAILS[`${SCREEN}:${S.picked}`];
  if (!d) return `<span class="muted">Nothing picked</span>`;
  return `${ico(d.icon, "sm")}<b style="font-weight:500">${S.picked}</b>` + d.rows.slice(0, 3).map(([k, v, c = ""]) => `<span class="muted">${k}</span><span class="${c.replace("link", "")}">${v}</span>`).join("");
}

// --- the viewport ---------------------------------------------------------------------------------------
const kindTag = () => `<span class="tag ${S.pending ? "pending" : ""}">${ico(S.icon, "xs")}${S.kind} · ${S.dim}</span>`;
const modeSeg = () => `<span class="t ${S.mode === "saved" ? "on" : ""}">As saved</span><span class="t ${S.mode === "run" ? "on" : ""}">${ico("play", "xs")}Scripts running</span>`;
const viewTools = () => S.dim === "3D"
  ? `<span class="ib on" title="Orbit">${ico("rotate-3d", "sm")}</span><span class="ib" title="Pan">${ico("move-3d", "sm")}</span><span class="ib" title="Fit">${ico("maximize", "sm")}</span><span class="vr"></span><span class="t">${ico("camera", "sm")}Free view${ico("chevron-down", "xs")}</span>`
  : `<span class="ib" title="Zoom out">${ico("zoom-out", "sm")}</span><span class="t num">66%</span><span class="ib" title="Zoom in">${ico("zoom-in", "sm")}</span><span class="ib" title="Fit">${ico("maximize", "sm")}</span>`;

/** opts.compare: "split" | "ghost" | "inset" — how a waiting change shows its before. */
function stage(opts = {}) {
  let inner = "";
  if (opts.posX !== undefined && S.pos && S.sel) S.pos = [opts.posX, S.pos[1]]; // keep the picked node clear of panels that float over the scene
  const cut = opts.cut ?? 0.5;
  if (S.loading) {
    inner = `<div class="note">${ico("loader-circle")}<h3>Opening ${S.file}</h3><p>527 nodes. Godot is drawing it.</p><div class="bar"><b></b></div></div>`;
  } else if (S.empty) {
    inner = `<div class="note">${ico("scroll-text")}<h3>Nothing to draw from the file</h3><p>generated_yard.gd builds this scene when the game starts.</p><span class="btn">${ico("play", "sm")}Run its scripts</span></div>`;
  } else {
    inner = `<img class="shot" src="${shot(S.shot)}" alt="${S.file} drawn by Godot" style="object-position:${(S.pos?.[0] ?? 0.5) * 100}% ${(S.pos?.[1] ?? 0.5) * 100}%">`;
    if (S.pending && opts.compare === "split") {
      inner += `<div class="half" data-clip="${cut}"><img class="shot" src="${shot(S.before)}" alt="Before" style="object-position:${S.pos[0] * 100}% 50%"></div><div class="divider-v" style="left:${cut * 100}%"></div><span class="side-tag" style="left:10px">Before</span><span class="side-tag" style="right:10px">After</span>`;
    }
    if (S.sel && !S.draft) inner += `<div class="sel" data-rect="${S.sel.rect.join(",")}"><i>${S.sel.label}</i></div>`;
    if (S.pending && opts.compare === "ghost") inner += `<div class="sel was" data-rect="${S.was.rect.join(",")}"><i>${S.was.label}</i></div>`;
    if (S.pending && opts.compare === "inset") inner += `<div class="inset"><img src="${shot(S.before)}" alt="Before"><span>Before</span></div>`;
    if (S.contain) inner += `<span class="frame-size num">540 × 1080 · shown at 66%</span>`;
    if (S.draft) inner += `<div class="banner" style="left:${opts.bannerLeft ?? 10}px">${ico("info", "sm")}<span>Draft view. Joinery's Godot editor isn't installed, so grass, shaders and anything scripts build are missing.</span><span class="sp"></span><span class="btn sm">Get the editor</span></div>`;
  }
  const huds = S.loading ? "" : `<div class="hud tl">${opts.crumb ?? ""}${modeSeg()}</div><div class="hud tr">${S.empty ? "" : viewTools()}</div>`;
  const accept = S.pending ? `<div class="accept"><div class="what"><b>Grill by the back door</b><span>${S.file} · 3 nodes moved</span></div>${opts.compare === "ghost" ? `<span class="seg"><span>Before</span><span class="on">After</span></span>` : ""}<span class="btn">Discard</span><span class="btn primary">Accept</span></div>` : "";
  return `<div class="stage ${S.contain ? "contain" : ""}" data-pos="${(S.pos ?? [0.5, 0.5]).join(",")}">${inner}${huds}${accept}</div>`;
}

/** Put selection boxes and the before half where the cover-fitted picture puts them. */
function placeRects() {
  for (const st of document.querySelectorAll(".stage")) {
    const W = st.clientWidth, H = st.clientHeight, [px, py] = st.dataset.pos.split(",").map(Number);
    const s = Math.max(W / 1600, H / 1000), dx = (W - 1600 * s) * px, dy = (H - 1000 * s) * py;
    for (const el of st.querySelectorAll(".sel")) {
      const [x, y, w, h] = el.dataset.rect.split(",").map(Number);
      Object.assign(el.style, { left: `${dx + x * s - 4}px`, top: `${dy + y * s - 4}px`, width: `${w * s + 8}px`, height: `${h * s + 8}px` });
    }
    for (const el of st.querySelectorAll(".half")) { el.style.width = `${W * Number(el.dataset.clip)}px`; el.firstElementChild.style.width = `${W}px`; }
  }
}
addEventListener("load", placeRects);

// --- chat --------------------------------------------------------------------------------------------------
const sceneChip = (file, thumb) => `<span class="chip">${thumb ? `<img class="th" src="${shot(thumb)}" alt="">` : `<span class="ic">${ico("clapperboard", "sm")}</span>`}${file}<span class="k">scene</span></span>`;
const nodeChip = (name, sel = true) => `<span class="chip ${sel ? "sel-chip" : ""}"><span class="ic">${ico("target", "sm")}</span>${name}<span class="k">node</span></span>`;
const CHAT = {
  level: { title: "Patio tidy-up", thread: `<div class="msg me">What's on the patio?</div><div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><p>Rooms/Hangout holds a grill, four garden chairs, a beer cooler with the smokes on it, and the karaoke speaker with its wall socket.</p></div>`, chips: sceneChip(HOME, "level-home-yard") + nodeChip("Grill"), text: "Move it next to the back door" },
  object: { title: "Patio tidy-up", thread: `<div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><p>grill.tscn is placed in home_yard.tscn and backyard_blockout.tscn. A change here shows in both.</p></div>`, chips: sceneChip(GRILL, "object-grill"), text: "" },
  ui: { title: "Phone feed", thread: `<div class="msg me">Why is the phone screen empty in the file?</div><div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><p>phone_feed.tscn saves the frame: background, top bar, title. phone_feed.gd adds the posts when it starts, so the picture here is with scripts running.</p></div>`, chips: sceneChip(PHONE) + nodeChip("Title"), text: "Make the title a bit smaller" },
  nested: { title: "Patio tidy-up", thread: `<div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><p>You opened the grill from home_yard.tscn. Its model is made in Blender; ask for a change to the model and I'll work there.</p></div>`, chips: sceneChip(GRILL, "object-grill") + nodeChip("Model"), text: "" },
  edit: { title: "Patio tidy-up", thread: `<div class="msg me"><div class="chips">${sceneChip(HOME, "level-home-yard")}${nodeChip("Grill", false)}</div>Move it next to the back door and turn the two near chairs to face it.</div><div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><div class="step"><div class="h"><span class="glyph">G</span>Godot<span class="muted" style="font-weight:400">3 steps</span></div><div class="op mono">move Rooms/Hangout/Grill</div><div class="op mono">turn Rooms/Hangout/ChairC</div><div class="op mono">turn Rooms/Hangout/ChairD</div></div><div class="card"><img src="${shot("level-hangout-after")}" alt=""><div><b>Grill by the back door</b><span>home_yard.tscn · 3 nodes moved</span></div><div class="acts"><span class="status"></span><span class="pend" style="font-size:12px;font-weight:500">Waiting for you</span><span class="sp"></span><span class="btn sm">Discard</span><span class="btn sm primary">Accept</span></div></div></div>`, chips: sceneChip(HOME, "level-home-yard"), text: "" },
  loading: { title: "Patio tidy-up", thread: "", chips: sceneChip(HOME), text: "" },
  script: { title: "Yard generator", thread: `<div class="msg jm"><div class="who"><span class="av"></span>Journeyman</div><p>generated_yard.tscn is one node. Its script places the houses, fences and trees when the game starts, so there is nothing saved to show.</p></div>`, chips: sceneChip(YARD), text: "" },
  draft: { title: "Patio tidy-up", thread: "", chips: sceneChip(HOME), text: "" },
}[SCREEN];

/** opts.dock: a docked column with its own header (which chat, new chat, fold). */
function chat(opts = {}) {
  const head = opts.dock ? `<div class="chat-head">${ico("message-square", "sm")}<b>${CHAT.title}</b>${ico("chevron-down", "xs")}<span class="sp"></span><span class="ib sm" title="New chat">${ico("square-pen", "sm")}</span><span class="ib sm" title="Fold the chat">${ico("panel-right-close", "sm")}</span></div>` : "";
  return `<div class="chat ${opts.dock ? "dock" : ""}" style="position:relative">${opts.edge ? `<div class="pane-edge"></div>` : ""}${head}<div class="thread">${CHAT.thread}</div>
    <div class="composer"><div class="chips">${CHAT.chips}</div><div class="text ${CHAT.text ? "" : "ph"}">${CHAT.text || "Ask about this scene, or say what to change"}</div>
    <div class="foot">${ico("plus", "sm")}<span class="ib sm">${ico("at-sign", "sm")}</span><span class="sp"></span><span>Claude</span>${ico("chevron-down", "xs")}<span class="send">${ico("arrow-up", "sm")}</span></div></div></div>`;
}

// --- window chrome --------------------------------------------------------------------------------------------
const TABS = ["Chat", "Review", "Assets", "Files", "Timeline", "Whiteboard", "Team"];
function tabbar(active, extra) {
  const names = extra ? [...TABS.slice(0, 4), extra, ...TABS.slice(4)] : TABS;
  return `<div class="tabbar"><span class="ib">${ico("panel-left")}</span>${names.map((t) => `<span class="tab ${t === active ? "on" : ""}">${t}${t === "Review" && S.pending ? ` <span class="c">1</span>` : ""}</span>`).join("")}<span class="sp"></span><span class="right">${ico("search")}<span class="kbd">⌘K</span></span></div>`;
}
const rail = () => `<div class="rail"><span class="mark"></span><span class="it">${ico("square-pen")}</span><span class="it">${ico("puzzle")}</span><span class="it on">${ico("message-square")}</span><span class="it">${ico("message-square")}</span><span class="it">${ico("message-square")}</span></div>`;
const sidebar = () => `<div class="sidebar"><div class="ws"><span class="mark"></span>Yard Day<span class="sp"></span>${ico("chevron-down", "sm")}</div>
  <div class="newchat">${ico("square-pen")}New chat<span class="sp"></span><span class="kbd">⌘N</span></div><div class="navrow">${ico("puzzle")}Add-ons</div><div class="side-label">Chats</div>
  <div class="chatrow on">${ico("message-square", "sm")}<b>${CHAT.title}</b><span>${S.pending ? "1 waiting for you" : "now · 2 turns"}</span></div>
  <div class="chatrow">${ico("message-square", "sm")}<b>Raccoon steals the rake</b><span>2h ago · 6 turns</span></div>
  <div class="chatrow">${ico("message-square", "sm")}<b>Mower engine sound</b><span>yesterday · 4 turns</span></div></div>`;
