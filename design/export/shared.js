/* Shared data and fragments for the Export board mocks. Needs icons.js first. */
const q = new URLSearchParams(location.search);
const S = q.get("screen") || "presets";
document.documentElement.dataset.theme = q.get("theme") || "dark";

const ico = (n, c = "") => `<svg class="i ${c}" viewBox="0 0 24 24" aria-hidden="true">${LUCIDE[n] || ""}</svg>`;
const ring = k => `<span class="ring ${k}">${k === "ok" ? `<svg viewBox="0 0 24 24">${LUCIDE.check}</svg>` : k === "failed" ? `<svg viewBox="0 0 24 24">${LUCIDE.x}</svg>` : ""}</span>`;

const TEMPLATES_DIR = "~/Library/Application Support/Godot/export_templates/4.7.2.stable";

/* The six targets a game can be exported for, with the one thing each needs. */
const PLATFORMS = [
  { id: "macos", name: "macOS", icon: "laptop", note: "Signing and notarisation are optional. Unsigned builds show a warning on other Macs" },
  { id: "linux", name: "Linux", icon: "monitor", note: "Nothing else needed" },
  { id: "web", name: "Web", icon: "globe", note: "Runs from a web server, not from a file opened in the browser" },
  { id: "android", name: "Android", icon: "smartphone", note: "Needs the Android SDK, Java and a keystore. Not set up on this computer" },
  { id: "windows", name: "Windows", icon: "app-window", note: "The icon and file details need rcedit, which isn't installed" },
  { id: "ios", name: "iOS", icon: "tablet-smartphone", note: "Exports an Xcode project. Building it needs Xcode" },
];
const plat = id => PLATFORMS.find(p => p.id === id);

const PRESETS = [
  { name: "macOS", platform: "macos", path: "build/macos/Yard Day.zip", last: "2d ago · 212 MB", more: "Signing, notarisation, architecture, icon" },
  { name: "Windows Desktop", platform: "windows", path: "build/windows/Yard Day.exe", last: "2d ago · 198 MB", needs: "Icon needs rcedit" },
  { name: "Linux", platform: "linux", path: "build/linux/yard-day.x86_64", last: "2d ago · 201 MB" },
  { name: "Web", platform: "web", path: "build/web/index.html", last: "Not exported yet", needs: "Runs from a web server" },
  { name: "Linux Dedicated Server", platform: "linux", icon: "server", path: "build/server/server.x86_64", last: "5d ago · 74 MB" },
];
const presetIcon = p => p.icon || plat(p.platform).icon;
/* A preset's path, then the one thing it still needs, as quiet text. */
const pathLine = p => `<span class="mono">${p.path}</span>${p.needs ? ` · ${p.needs}` : ""}`;
const EXCLUDE = "addons/joinery/*, share/*, recipes/*, design/*, tests/*";

/* What Godot really prints while exporting (stdout). */
const LOG = [
  ["dim", "[   0% ] first_scan_filesystem | Started Project initialization (5 steps)"],
  ["dim", "[  16% ] first_scan_filesystem | Loading global class names..."],
  ["dim", "[ DONE ] first_scan_filesystem"],
  ["dim", "[   0% ] savepack | Started Packing (102 steps)"],
  ["", "[   1% ] savepack | Storing File: res://.godot/exported/133200997/export-3070c538c03ee49b7677ff960a3f5195-main.scn"],
  ["", "[  12% ] savepack | Storing File: res://.godot/imported/push_mower.glb-5d1c0b7e.scn"],
  ["", "[  24% ] savepack | Storing File: res://.godot/imported/fence_post_albedo.png-91ae22.ctex"],
  ["now", "[  38% ] savepack | Storing File: res://.godot/imported/bee_buzz.wav-0c7d41.sample"],
];
const logWell = (n = LOG.length, style = "") => `<div class="well" style="${style}">${LOG.slice(-n).map(([c, t]) => `<div class="${c} clip">${t}</div>`).join("")}</div>`;

const FAIL = {
  line: "macOS export needs ETC2 ASTC textures turned on",
  hint: "Turn on Import ETC2 ASTC in Project settings › Rendering › Textures, then try again",
  command: `godot --headless --audio-driver Dummy --path ~/yard-day --export-release "macOS" build/macos/Yard Day.zip`,
  output: [
    `ERROR: Cannot export project with preset "macOS" due to configuration errors:`,
    `Cannot export for universal or arm64 if ETC2 ASTC texture format is disabled. Enable it in the`,
    `Project Settings (Rendering > Textures > VRAM Compression > Import ETC2 ASTC).`,
    `   at: _fs_changed (editor/editor_node.cpp:1431)`,
    `ERROR: Project export for preset "macOS" failed.`,
  ],
};
const DONE = { file: "Yard Day.zip", size: "212 MB", took: "1m 48s", folder: "build/macos" };

function sidebar() {
  return `<aside class="sidebar">
    <div class="ws"><span class="mark"></span>Yard Day ${ico("chevron-down", "xs")}<span class="end">${ico("panel-left", "sm")}</span></div>
    <div class="newchat">${ico("plus", "sm")}New chat</div>
    <div class="navrow">${ico("puzzle", "sm")}Add-ons</div>
    <div class="side-label">Chats</div>
    ${[["Darken the fence posts", "20m ago · 2 turns"], ["Day-night sky", "2h ago · 5 turns"], ["Bee buzz at dusk", "1d ago · 3 turns"], ["Fence gate hinge", "2d ago · 4 turns"], ["Claw hammer remake", "3d ago · 7 turns"]]
      .map(([t, s], i) => `<div class="chat ${i === 0 ? "on" : ""}">${ico("message-square", "sm")}<b>${t}</b><span>${s}</span></div>`).join("")}
    <div class="sidefoot">${ico("circle-dot", "sm")}Claude Code<span class="end">${ico("sun", "sm")}${ico("settings", "sm")}</span></div>
  </aside>`;
}

/* The top tab bar. `on` is the current tab; `extraTab` adds one after Team; `beside` is put right of Play. */
function tabbar({ on = "Chat", extraTab = "", beside = "" } = {}) {
  const tabs = ["Chat", "Review", "Assets", "Files", "Timeline", "Whiteboard", "Team"].concat(extraTab ? [extraTab] : []);
  return `<div class="tabbar">
    ${tabs.map(t => `<span class="tab ${t === on ? "on" : ""}">${t}${t === "Review" ? ` <span class="c">2</span>` : ""}</span>`).join("")}
    <span class="sp"></span>
    <div class="tright">
      <span class="split"><span>${ico("play", "sm go")}Play</span><span class="more">${ico("chevron-down", "xs")}</span></span>
      ${beside}
      <span class="btn ghost">Open in Godot</span>
      <span class="icon-btn">${ico("search")}</span>
    </div>
  </div>`;
}

function chatView() {
  return `<div class="chatview">
    <div class="turn"><div class="lab">You asked · 20m ago</div><div class="ask">Darken the fence posts a little so they read against the grass</div>
    <p>The fence post albedo is a Krita painting, so the change was made there: the wood layer is 12% darker and the grain layer is untouched. The post model picks the texture up as before.</p>
    <p class="variant">Accepted · fence_post_albedo.kra and its exported texture</p></div>
    <div class="composer">Ask Journeyman for the next thing</div>
  </div>`;
}

/* Six platform choices, as buttons (the empty state) or as menu items. */
const platGrid = () => `<div class="plat-grid">${PLATFORMS.map(p => `<span class="plat">${ico(p.icon)}${p.name}</span>`).join("")}</div>`;
const platMenuItems = () => PLATFORMS.map(p => `<div class="menu-item">${ico(p.icon)}${p.name}</div>`).join("");

/* A preset's options as settings-like rows. `build`: also show the Debug / Release row. */
function optionCards(p, { build = true } = {}) {
  const pf = plat(p.platform);
  return `<div class="card">
      <div class="row"><div class="what"><b>Name</b></div><div class="ctl"><span class="field" style="width:260px">${p.name}</span></div></div>
      <div class="row"><div class="what"><b>Platform</b><span>${pf.note}</span></div><div class="ctl"><span class="fixed-value">${ico(pf.icon, "sm")}${pf.name}</span></div></div>
      ${build ? `<div class="row"><div class="what"><b>Build</b><span>Release is what players get. Debug keeps the console and the debugger</span></div><div class="ctl"><span class="seg"><span>Debug</span><span class="on">Release</span></span></div></div>` : ""}
      <div class="row"><div class="what"><b>Output</b><span>Inside the project folder</span></div><div class="ctl"><span class="field mono clip" style="width:260px">${p.path}</span><span class="btn">Choose…</span></div></div>
    </div>
    <div class="group-label">Resources</div>
    <div class="card">
      <div class="row"><div class="what"><b>What goes in</b></div><div class="ctl"><span class="seg"><span class="on">Everything</span><span>Chosen scenes</span><span>Chosen resources</span></span></div></div>
      <div class="row"><div class="what"><b>Also include</b><span>Files that aren't resources, such as *.json</span></div><div class="ctl"><span class="field mono" style="width:340px"><span class="ph">*.json, data/*</span></span></div></div>
      <div class="row"><div class="what"><b>Leave out</b></div><div class="ctl"><span class="field mono clip" style="width:340px">${EXCLUDE}</span></div></div>
    </div>
    <div class="card" style="margin-top:var(--spacing-4)">
      <div class="row"><div class="what"><b>More options</b><span>${p.more || "Architecture, texture formats, custom templates"}</span></div><div class="ctl muted">${ico("chevron-right", "sm")}</div></div>
    </div>`;
}

/* The missing-templates notice. */
function templatesNotice({ pack = true } = {}) {
  return `<div class="notice">${ico("triangle-exclamation-point")}
    <div class="what"><b>Export templates for Godot 4.7.2 aren't installed</b><span class="mono clip">${TEMPLATES_DIR}</span></div>
    <span class="btn sm">Install from file…</span><span class="btn sm">Show folder</span></div>
    ${pack ? `<div class="note" style="margin-top:var(--spacing-2)">${ico("info", "xs")}A pack only (.pck or .zip, the game's data without the player) can still be exported</div>` : ""}`;
}

/* The Details sheet (DESIGN.md error-details): command, exit code, output, Copy. */
function detailsDialog() {
  return `<div class="scrim"><div class="dialog">
    <div class="dialog-head"><h2>${FAIL.line}</h2><span class="sp"></span><span class="icon-btn">${ico("x")}</span></div>
    <div style="padding:var(--spacing-4);display:grid;gap:var(--spacing-3)">
      <div><div class="muted" style="font-size:12px">Command</div><div class="mono" style="white-space:normal;word-break:break-all">${FAIL.command}</div></div>
      <div><div class="muted" style="font-size:12px">Exit code</div><div class="mono">1</div></div>
      <div class="well" style="white-space:pre-wrap">${FAIL.output.join("\n")}</div>
    </div>
    <div class="dialog-foot"><span class="sp"></span><span class="btn">Copy</span></div>
  </div></div>`;
}

function mount(html) { document.getElementById("root").innerHTML = html; }
