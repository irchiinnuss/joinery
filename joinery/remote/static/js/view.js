// Small DOM helpers. Text only ever goes in as text, never as HTML.

// The SVG namespace, read off the empty <svg> in index.html (the page names no URL).
let svgSpace = "";
const SVG = () => svgSpace || (svgSpace = document.querySelector("svg[data-space]").namespaceURI);

export function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "hidden") node.hidden = !!value;
    // Through the CSSOM: the page's CSP refuses style attributes.
    else if (key === "vars") for (const [name, v] of Object.entries(value)) node.style.setProperty(name, String(v));
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// Line icons on a 24 px grid, drawn here (nothing is fetched).
const ICONS = {
  menu: "M4 7h16M4 12h16M4 17h10",
  back: "M15 5l-7 7 7 7",
  next: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  up: "M12 19V5M5.5 11.5 12 5l6.5 6.5",
  bottom: "M12 5v14M5.5 12.5 12 19l6.5-6.5",
  stop: "M8 8h8v8H8z",
  settings: "M4 7h8m4 0h4M4 17h4m4 0h8M14 5v4M10 15v4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  close: "M6 6l12 12M18 6 6 18",
  alert: "M12 4 21 20H3zM12 10v4M12 17v.01",
  shield: "M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6zM12 8v5M12 16v.01",
  offline: "M4 4l16 16M9.17 17.17a4 4 0 0 1 5.66 0M6.34 14.34a8 8 0 0 1 11.32 0M3.51 11.51a12 12 0 0 1 16.98 0M12 20h.01",
  folder: "M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5z",
  chat: "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4V6a1 1 0 0 1 1-1z",
  bell: "M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  pencil: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  refresh: "M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5",
  phone: "M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM11 18h2",
  steps: "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  task: "M12 3a9 9 0 1 0 9 9M12 7v5l3 2",
  plan: "M8 4h8M6 4h12a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 10h6M9 14h6M9 18h3",
  swap: "M7 7h11l-3-3M17 17H6l3 3",
  file: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5",
  assets: "M12 3 3 7.5l9 4.5 9-4.5zM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5",
  search: "M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM20 20l-4.8-4.8",
  compose: "M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M17.5 3.5a2.1 2.1 0 0 1 3 3L13 14l-4 1 1-4z",
  model: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5",
  image: "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM9 8.5h.01M20 15l-5-5L5 20",
  sound: "M3 10v4M7 7v10M11 4v16M15 8v8M19 11v2",
  material: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3.5 10.5c5 2.6 12 2.6 17 0",
  scene: "M4 5h16v14H4zM4 9h16M9 5v4M15 5v4",
  other: "M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5",
  ask: "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-5 4V6a1 1 0 0 1 1-1zM9 10.5h6",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3",
  play: "M7 5l12 7-12 7z",
  pause: "M8 5v14M16 5v14",
  wire: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5M8 5.25l8 4.5M16 5.25l-8 4.5",
  reset: "M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8v.01",
  half: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 3v18M12 7.5h7.7M12 12h9M12 16.5h7.7",
  loop: "M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3",
  mac: "M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 21h8M12 17v4",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z",
  "p-claude": "M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4",
  "p-codex": "M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5",
  "p-gemini": "M12 3c.8 4.6 4.4 8.2 9 9-4.6.8-8.2 4.4-9 9-.8-4.6-4.4-8.2-9-9 4.6-.8 8.2-4.4 9-9z",
  "p-opencode": "M8 4H5v16h3M16 4h3v16h-3",
};

export function icon(name, cls = "") {
  const svg = document.createElementNS(SVG(), "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("class", `glyph ${cls}`.trim());
  const path = document.createElementNS(SVG(), "path");
  path.setAttribute("d", ICONS[name] || "");
  svg.append(path);
  return svg;
}

// A sound's loudness as bars ([peaks] from 0 to 1), drawn, never fetched as a picture.
export function waveform(peaks, cls = "waveform") {
  const svg = document.createElementNS(SVG(), "svg");
  const count = peaks.length || 1;
  svg.setAttribute("viewBox", `0 0 ${count * 4} 32`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  peaks.forEach((peak, index) => {
    const height = Math.max(1.5, Math.min(1, peak) * 30);
    const bar = document.createElementNS(SVG(), "rect");
    bar.setAttribute("x", String(index * 4 + 0.75));
    bar.setAttribute("y", String((32 - height) / 2));
    bar.setAttribute("width", "2.5");
    bar.setAttribute("height", String(height));
    bar.setAttribute("rx", "1.25");
    svg.append(bar);
  });
  return svg;
}

// Joinery's mark: the app icon (release/icon/joinery.svg), brass selection
// corners holding a butterfly key on a charcoal plate.
const MARK_PATHS = [
  "M128 128L480 128L480 308L308 308L308 480L128 480Z",
  "M896 896L544 896L544 716L716 716L716 544L896 544Z",
  "M288.84 568.85L466.36 466.36L568.85 288.84L735.16 455.15L557.64 557.64L455.15 735.16Z",
];

export function mark(cls = "mark") {
  const svg = document.createElementNS(SVG(), "svg");
  svg.setAttribute("viewBox", "0 0 1024 1024");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  const plate = document.createElementNS(SVG(), "rect");
  plate.setAttribute("width", "1024");
  plate.setAttribute("height", "1024");
  plate.setAttribute("rx", "228");
  plate.setAttribute("class", "mark-plate");
  svg.append(plate);
  for (const d of MARK_PATHS) {
    const part = document.createElementNS(SVG(), "path");
    part.setAttribute("d", d);
    part.setAttribute("class", "mark-key");
    svg.append(part);
  }
  return svg;
}

export function button(text, onclick, kind = "secondary", attrs = {}) {
  const { glyph, trailing, ...rest } = attrs;
  return h("button", { type: "button", class: `button ${kind}`, onclick, ...rest }, glyph ? icon(glyph) : null, text, trailing ? icon(trailing) : null);
}

// A round button with only an icon; [label] is what it is called aloud.
export function iconButton(name, label, onclick, kind = "", attrs = {}) {
  return h("button", { type: "button", class: `icon-button ${kind}`.trim(), "aria-label": label, title: label, onclick, ...attrs }, icon(name));
}

// Put [nodes] in [parent] in order, moving or removing only what differs, so a node that
// stays keeps its focus, scroll and running animation.
export function reconcile(parent, nodes) {
  // Gone ones first: otherwise every node after one that left would be moved (and a moved
  // node replays its entrance).
  const keep = new Set(nodes);
  for (const child of [...parent.childNodes]) if (!keep.has(child)) child.remove();
  let cursor = parent.firstChild;
  for (const node of nodes) {
    if (node === cursor) {
      cursor = cursor.nextSibling;
      continue;
    }
    parent.insertBefore(node, cursor);
  }
  while (cursor) {
    const after = cursor.nextSibling;
    cursor.remove();
    cursor = after;
  }
}

// Journeyman's text with the little Markdown it writes: paragraphs, lists, fenced code,
// `code` and **bold**. Built as nodes, so nothing in it is ever read as HTML.
export function rich(text) {
  const out = [];
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let para = [];
  let list = null;
  const flush = () => {
    if (para.length) out.push(h("p", {}, inline(para.join("\n"))));
    para = [];
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      list = null;
      const code = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      out.push(h("pre", { class: "code", tabindex: "0" }, h("code", { text: code.join("\n") })));
      continue;
    }
    const bullet = /^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (bullet) {
      flush();
      const ordered = !!bullet[1];
      if (!list || list.ordered !== ordered) {
        list = { ordered, node: h(ordered ? "ol" : "ul") };
        out.push(list.node);
      }
      list.node.append(h("li", {}, inline(bullet[2])));
      continue;
    }
    if (!line.trim()) {
      flush();
      list = null;
      continue;
    }
    if (list && /^\s{2,}/.test(line)) {
      list.node.lastChild.append(" ", ...inline(line.trim()));
      continue;
    }
    list = null;
    const heading = /^#{1,4}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      out.push(h("p", { class: "lead" }, inline(heading[1])));
      continue;
    }
    para.push(line);
  }
  flush();
  return out;
}

function inline(text) {
  const parts = [];
  const pattern = /`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
  let last = 0;
  for (let found = pattern.exec(text); found; found = pattern.exec(text)) {
    if (found.index > last) parts.push(text.slice(last, found.index));
    parts.push(found[1] !== undefined ? h("code", { text: found[1] }) : h("strong", { text: found[2] }));
    last = pattern.lastIndex;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// A before/after picture compared by dragging (or with the slider for keyboards): the
// after picture is revealed through a mask, never by moving the pictures.
export function compare(before, after, label) {
  const frame = h("div", { class: "compare", role: "group", "aria-label": label });
  const back = h("img", { src: before, alt: `${label}, before`, draggable: "false", decoding: "async" });
  const front = h("img", { src: after, alt: `${label}, after`, class: "after", draggable: "false", decoding: "async" });
  const handle = h("div", { class: "handle", "aria-hidden": "true" }, h("span", { class: "knob" }, icon("swap")));
  const tags = [h("span", { class: "tag before", "aria-hidden": "true", text: "Before" }), h("span", { class: "tag after", "aria-hidden": "true", text: "After" })];
  const slider = h("input", {
    type: "range", min: "0", max: "100", value: "50", class: "slider",
    "aria-label": "Before or after",
  });
  const set = (percent) => {
    const value = Math.max(0, Math.min(100, percent));
    frame.style.setProperty("--split", `${value}%`);
    slider.value = String(Math.round(value));
  };
  slider.addEventListener("input", () => set(Number(slider.value)));
  const drag = (event) => {
    const box = frame.getBoundingClientRect();
    set(((event.clientX - box.left) / box.width) * 100);
  };
  frame.addEventListener("pointerdown", (event) => {
    frame.setPointerCapture(event.pointerId);
    frame.classList.add("held");
    drag(event);
  });
  frame.addEventListener("pointermove", (event) => {
    if (frame.hasPointerCapture(event.pointerId)) drag(event);
  });
  const release = () => frame.classList.remove("held");
  frame.addEventListener("pointerup", release);
  frame.addEventListener("pointercancel", release);
  set(50);
  frame.append(back, front, handle, ...tags);
  return h("div", { class: "compare-wrap" }, frame, slider);
}

// One picture with no other side (a new file, or a removed one).
export function single(src, label, side) {
  return h("figure", { class: "single" },
    h("img", { src, alt: `${label}, ${side}`, decoding: "async" }),
    h("figcaption", { text: side === "after" ? "New" : "Removed" }));
}

// A sound before and after, one player each.
export function sounds(before, after, label) {
  return h("div", { class: "ab", role: "group", "aria-label": label },
    before ? h("label", {}, h("span", { text: "Before" }), h("audio", { controls: true, preload: "none", src: before })) : null,
    after ? h("label", {}, h("span", { text: "After" }), h("audio", { controls: true, preload: "none", src: after })) : null);
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// A bottom sheet (a modal dialog). Returns {sheet, body, close}; [onclose] runs once.
export function sheet(title, { label = title, action = null, kind = "sheet", onclose = null } = {}) {
  const dialog = h("dialog", { class: kind, "aria-label": label });
  const body = h("div", { class: "sheet-body" });
  let closing = false;
  const close = () => {
    if (closing || !dialog.open) return;
    closing = true;
    dialog.classList.add("closing");
    setTimeout(() => dialog.close(), reduced() ? 0 : 180);
  };
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (onclose) onclose();
  });
  // A tap on the dimmed backdrop closes it, as on a native sheet.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    close();
  });
  const head = title === null ? null : h("div", { class: "sheet-head" },
    h("h2", { text: title }), action || iconButton("close", "Close", close, "quiet"));
  dialog.append(...[h("div", { class: "grabber", "aria-hidden": "true" }), head, body].filter(Boolean));
  document.body.append(dialog);
  dialog.showModal();
  return { sheet: dialog, body, close };
}

// Ask before something that can't be taken back here. Resolves true or false.
export function confirmSheet({ title, text, yes, kind = "primary", glyph = "" }) {
  return new Promise((done) => {
    let answer = false;
    const made = sheet(null, { label: title, kind: "sheet confirm", onclose: () => done(answer) });
    made.body.append(
      glyph ? h("span", { class: `confirm-glyph ${kind}` }, icon(glyph)) : null,
      h("h2", { text: title }),
      text ? h("p", { class: "muted", text }) : null,
      h("div", { class: "sheet-actions" },
        button(yes, () => { answer = true; made.close(); }, `${kind} wide`),
        button("Cancel", () => made.close(), "secondary wide")));
    made.body.querySelector(".button.secondary").focus();
  });
}

// A short message at the bottom for a moment; [kind] colours it. With [action] ({label,
// run}) it carries one button and stays until it is used or [sticky] is false and its
// time is up.
export function toast(text, kind = "info", { action = null, sticky = false } = {}) {
  const shelf = document.getElementById("toasts");
  if (!shelf || !text) return null;
  const glyph = { warn: "alert", success: "check", accent: "bell" }[kind];
  const note = h("div", { class: `toast ${kind}${action ? " with-action" : ""}`, role: kind === "warn" ? "alert" : "status" }, glyph ? icon(glyph) : null, h("span", { text }));
  const leave = () => {
    note.classList.add("leaving");
    setTimeout(() => note.remove(), reduced() ? 0 : 180);
  };
  if (action) {
    note.append(h("button", { type: "button", class: "toast-action", onclick: () => { leave(); action.run(); } }, action.label));
  }
  shelf.append(note);
  while (shelf.children.length > 3) shelf.firstChild.remove();
  if (!sticky) setTimeout(leave, action ? 7000 : 3400);
  return note;
}

// A light tap where the phone has one (Android); nothing elsewhere.
export function tap(ms = 8) {
  if (navigator.vibrate) {
    try { navigator.vibrate(ms); } catch (error) { /* not allowed here */ }
  }
}
