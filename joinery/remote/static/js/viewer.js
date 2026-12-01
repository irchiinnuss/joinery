// One asset, full screen: a model to turn around, a picture to zoom into (and its single
// channels), or a sound's waveform with Play; under it a sheet that drags up with what the
// desktop's preview says beside an asset (kind, source, tool, recipe, origin, the changes
// that touched it) and a strip of its parts to switch between. Read-only: the server
// serves everything by the asset's key (ADR 0093).
import { get } from "./api.js";
import { clipTime, mountModel } from "./model.js";
import { ago } from "./state.js";
import { button, h, icon, iconButton, sheet, tap, waveform } from "./view.js";
import {
  CHANNELS, channelPixels, clampView, fitView, hasAlpha, pinchView, sheetPull, sheetStop, tapZoom,
} from "./zoom.js";

export const KIND_WORDS = {
  model: ["Model", "Models"], image: ["Image", "Images"], material: ["Material", "Materials"],
  sound: ["Sound", "Sounds"], scene: ["Scene", "Scenes"], other: ["File", "Other"],
};
const ORIGIN_WORDS = {
  "tool-created": "Made with a tool here", "human-import": "Your import",
  "custom-tool": "Made with your own tool", unrecorded: "Not recorded in joinery.lock",
};
const STATE_WORDS = { accepted: "Kept", rejected: "Discarded", reverted: "Reverted", review: "Waiting for you", staging: "In progress" };
const CHANNEL_WORDS = { rgb: "RGB", r: "R", g: "G", b: "B", a: "A" };
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function bytes(size) {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

// What an asset (or one of its parts) is shown as here.
export function showAs(item) {
  if (item.model) return "model";
  if (item.picture) return "image";
  if (item.sound) return "sound";
  return "none";
}

// Open [asset] full screen. {base: the project's assets URL, can(scope), ask(asset),
// shape(asset): its waveform's peaks}.
export function openAsset(asset, { base, can, ask, shape }) {
  tap();
  let asking = false;
  let current = null; // {dispose} of what the stage shows
  const made = sheet(null, {
    label: asset.name, kind: "preview viewer",
    onclose: () => {
      if (current) current.dispose();
      removeEventListener("resize", layout);
      if (asking) ask(asset);
    },
  });
  const stage = h("div", { class: "viewer-stage", "data-no-swipe": "" });
  const tools = h("div", { class: "viewer-tools" });
  const below = h("div", { class: "viewer-below" });
  const title = h("h2", { class: "preview-title", text: asset.name });

  // --- The stage: one asset or part at a time ---------------------------------------------

  function show(item) {
    if (current) current.dispose();
    current = null;
    stage.replaceChildren();
    tools.replaceChildren();
    below.replaceChildren();
    const kind = showAs(item);
    stage.dataset.shows = kind;
    stage.dataset.key = item.key;
    if (kind === "model") current = modelView(item);
    else if (kind === "image") current = imageView(item);
    else if (kind === "sound") current = soundView(item);
    else {
      stage.append(h("div", { class: "viewer-none" },
        icon(KIND_WORDS[item.kind] ? item.kind : "other"),
        h("p", { text: "No preview on the phone for this kind of file" }),
        h("p", { class: "small", text: "Open it in its tool on your Mac" })));
    }
  }

  function modelView(item) {
    const host = h("div", { class: "model-host" });
    const status = h("div", { class: "viewer-status", role: "status" }, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", { text: "Loading the model…" }));
    stage.append(host, status);
    let controls = null;
    let gone = false;
    let wired = false;
    const wireButton = h("button", { type: "button", class: "tool", "aria-pressed": "false", onclick: () => {
      if (!controls) return;
      wired = !wired;
      controls.wire(wired);
      wireButton.setAttribute("aria-pressed", String(wired));
      tap();
    } }, icon("wire"), h("span", { text: "Wireframe" }));
    const resetButton = h("button", { type: "button", class: "tool", onclick: () => { if (controls) controls.reset(); } }, icon("reset"), h("span", { text: "Reset" }));
    const playButton = h("button", { type: "button", class: "round play", "aria-label": "Play the animation" }, icon("play"));
    const scrub = h("input", { type: "range", class: "slider scrub", min: "0", max: "1000", value: "0", "aria-label": "Animation time" });
    const time = h("span", { class: "anim-time tabular" });
    const clipPick = h("select", { class: "clip-pick", "aria-label": "Animation" });
    const bar = h("div", { class: "anim-bar", hidden: true }, playButton, scrub, time, clipPick);
    let playing = false;
    let duration = 0;
    let dragging = false;
    playButton.addEventListener("click", () => {
      if (!controls) return;
      if (playing) controls.pause();
      else controls.play();
      tap();
    });
    scrub.addEventListener("pointerdown", () => { dragging = true; });
    scrub.addEventListener("change", () => { dragging = false; });
    scrub.addEventListener("input", () => { if (controls) controls.seek((Number(scrub.value) / 1000) * duration); });
    clipPick.addEventListener("change", () => { if (controls) controls.select(Number(clipPick.value)); });
    let clipsKey = "";
    const onstate = (state) => {
      if (gone) return;
      if (state.status === "ready") status.hidden = true;
      if (state.status === "error") {
        status.replaceChildren(icon("alert"), h("span", { text: state.error }));
        status.classList.add("error");
        // The picture, if it has one, is better than nothing.
        if (item.picture) status.append(button("Show its picture", () => show({ ...item, model: "" }), "secondary small"));
      }
      if (state.stats) {
        stage.dataset.triangles = String(state.stats.triangles);
        facts.stats = state.stats;
        drawFacts();
      }
      const key = state.clips.map((clip) => clip.name).join("|");
      if (key !== clipsKey) {
        clipsKey = key;
        bar.hidden = !state.clips.length;
        // The tools sit above the bar once there is one.
        requestAnimationFrame(layout);
        clipPick.hidden = state.clips.length < 2;
        clipPick.replaceChildren(...state.clips.map((clip, index) => h("option", { value: String(index), text: clip.name })));
      }
      duration = state.duration;
      if (playing !== state.playing) {
        playing = state.playing;
        playButton.replaceChildren(icon(playing ? "pause" : "play"));
        playButton.setAttribute("aria-label", playing ? "Pause the animation" : "Play the animation");
        bar.dataset.playing = String(playing);
      }
      if (!dragging) scrub.value = String(duration ? Math.round((state.time / duration) * 1000) : 0);
      time.textContent = `${clipTime(state.time)} / ${clipTime(duration)}`;
    };
    tools.append(wireButton, resetButton);
    below.append(bar);
    mountModel(host, `${base}/${item.key}/model/${encodeURIComponent(item.model)}`, onstate).then((made) => {
      if (gone) {
        if (made) made.dispose();
        return;
      }
      controls = made;
    });
    return { dispose: () => { gone = true; if (controls) controls.dispose(); } };
  }

  function imageView(item) {
    const src = `${base}/${item.key}/picture`;
    const box = h("div", { class: "zoom-box" });
    const picture = h("img", { src, alt: item.name, decoding: "async", draggable: "false" });
    const canvas = h("canvas", { class: "zoom-canvas", hidden: true, "aria-label": `${item.name}, one channel`, role: "img" });
    const holder = h("div", { class: `zoom-holder ${item.kind === "image" ? "pixels" : ""}`.trim() }, picture, canvas);
    box.append(holder);
    stage.append(box);
    let view = fitView();
    // The picture fits the room the stage has (less with the details sheet at half).
    new ResizeObserver(() => {
      if (!box.isConnected) return;
      holder.style.setProperty("--room", `${box.clientHeight}px`);
      paint();
    }).observe(box);
    const sizes = () => {
      const node = canvas.hidden ? picture : canvas;
      return [node.offsetWidth || 1, node.offsetHeight || 1, box.clientWidth || 1, box.clientHeight || 1];
    };
    const paint = (animate = false) => {
      view = clampView(view, ...sizes());
      holder.classList.toggle("easing", animate && !reduced());
      holder.style.transform = `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`;
      box.dataset.zoom = view.scale.toFixed(2);
      box.dataset.pan = `${Math.round(view.x)},${Math.round(view.y)}`;
    };
    const point = (event) => {
      const rect = box.getBoundingClientRect();
      return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2, t: event.timeStamp };
    };
    const fingers = new Map();
    let lastTap = null;
    let moved = false;
    box.addEventListener("pointerdown", (event) => {
      try { box.setPointerCapture(event.pointerId); } catch (error) { /* gone */ }
      fingers.set(event.pointerId, point(event));
      if (fingers.size === 1) moved = false;
      else moved = true;
    });
    box.addEventListener("pointermove", (event) => {
      const before = fingers.get(event.pointerId);
      if (!before) return;
      const now = point(event);
      if (fingers.size === 1) {
        if (Math.hypot(now.x - before.x, now.y - before.y) < 1) return;
        if (Math.hypot(now.x - before.x, now.y - before.y) > 4) moved = true;
        if (view.scale > 1) view = { ...view, x: view.x + now.x - before.x, y: view.y + now.y - before.y };
        fingers.set(event.pointerId, { ...now, t: before.t });
      } else if (fingers.size === 2) {
        const [otherId] = [...fingers.keys()].filter((id) => id !== event.pointerId);
        const other = fingers.get(otherId);
        view = pinchView(view, before, other, now, other);
        fingers.set(event.pointerId, now);
      }
      paint();
    });
    const lift = (event) => {
      const down = fingers.get(event.pointerId);
      fingers.delete(event.pointerId);
      if (!down || fingers.size) return;
      const up = point(event);
      if (!moved && up.t - down.t < 300) {
        if (lastTap && up.t - lastTap.t < 320 && Math.hypot(up.x - lastTap.x, up.y - lastTap.y) < 24) {
          view = tapZoom(view, up);
          lastTap = null;
          paint(true);
          return;
        }
        lastTap = up;
      } else {
        lastTap = null;
      }
      paint(true);
    };
    box.addEventListener("pointerup", lift);
    box.addEventListener("pointercancel", lift);
    // A mouse or trackpad zooms with the wheel.
    box.addEventListener("wheel", (event) => {
      event.preventDefault();
      const at = point(event);
      const scale = Math.max(1, Math.min(8, view.scale * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
      const ratio = scale / view.scale;
      view = { scale, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
      paint();
    }, { passive: false });

    // Channels: the picture's own pixels, one channel as grey.
    let pixels = null;
    let channel = "rgb";
    const chips = CHANNELS.map((name) => h("button", {
      type: "button", class: "tool channel", "aria-pressed": String(name === "rgb"), "data-channel": name,
      "aria-label": name === "rgb" ? "All channels" : `${{ r: "Red", g: "Green", b: "Blue", a: "Alpha" }[name]} channel`,
      onclick: () => pick(name),
    }, CHANNEL_WORDS[name]));
    const group = h("div", { class: "tool-group", role: "group", "aria-label": "Channel" }, chips);
    tools.append(group);
    const read = () => {
      if (pixels || !picture.naturalWidth) return pixels;
      const most = 2048;
      const scale = Math.min(1, most / Math.max(picture.naturalWidth, picture.naturalHeight));
      canvas.width = Math.max(1, Math.round(picture.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(picture.naturalHeight * scale));
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(picture, 0, 0, canvas.width, canvas.height);
      try {
        pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      } catch (error) {
        pixels = null;
      }
      return pixels;
    };
    function pick(name) {
      if (name !== "rgb" && !read()) return;
      channel = name;
      for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.channel === name));
      box.dataset.channel = name;
      if (name === "rgb") {
        canvas.hidden = true;
        picture.hidden = false;
      } else {
        const context = canvas.getContext("2d");
        const shown = new ImageData(channelPixels(pixels.data, name), pixels.width, pixels.height);
        context.putImageData(shown, 0, 0);
        // The canvas takes the picture's place at the picture's own size.
        canvas.style.width = `${picture.offsetWidth}px`;
        canvas.style.height = `${picture.offsetHeight}px`;
        picture.hidden = true;
        canvas.hidden = false;
      }
      tap();
      paint();
    }
    picture.addEventListener("load", () => {
      facts.pixels = `${picture.naturalWidth} × ${picture.naturalHeight} px`;
      drawFacts();
      // A picture with nothing see-through has no alpha worth showing.
      const data = read();
      const alpha = chips[4];
      alpha.hidden = !(data && hasAlpha(data.data));
      box.dataset.ready = "true";
      paint();
    });
    picture.addEventListener("error", () => {
      stage.replaceChildren(h("div", { class: "viewer-none" }, icon("alert"), h("p", { text: "This picture couldn't be loaded" }),
        button("Try again", () => show(item), "secondary small", { glyph: "refresh" })));
      tools.replaceChildren();
    });
    paint();
    return { dispose: () => {}, channel: () => channel };
  }

  function soundView(item) {
    const audio = h("audio", { preload: "none", src: `${base}/${item.key}/sound` });
    const wave = h("div", { class: "sound-wave" });
    const played = h("div", { class: "sound-played", "aria-hidden": "true" });
    const play = h("button", { type: "button", class: "round play large", "aria-label": `Play ${item.name}` }, icon("play"));
    const time = h("span", { class: "anim-time tabular", text: "0:00.0" });
    const set = (on) => {
      play.replaceChildren(icon(on ? "pause" : "play"));
      play.setAttribute("aria-label", `${on ? "Pause" : "Play"} ${item.name}`);
      stage.dataset.playing = String(on);
    };
    // Never by itself: only this button starts it.
    play.addEventListener("click", () => {
      tap();
      if (audio.paused) audio.play().catch(() => { set(false); time.textContent = "This sound can't be played here"; });
      else audio.pause();
    });
    audio.addEventListener("play", () => set(true));
    audio.addEventListener("pause", () => set(false));
    audio.addEventListener("ended", () => { set(false); played.style.width = "0%"; });
    audio.addEventListener("timeupdate", () => {
      const total = audio.duration || 0;
      played.style.width = total ? `${Math.min(100, (audio.currentTime / total) * 100)}%` : "0%";
      time.textContent = `${clipTime(audio.currentTime)}${total && Number.isFinite(total) ? ` / ${clipTime(total)}` : ""}`;
    });
    // A tap on the waveform moves to that moment.
    wave.addEventListener("click", (event) => {
      const total = audio.duration || 0;
      if (!total || !Number.isFinite(total)) return;
      const rect = wave.getBoundingClientRect();
      audio.currentTime = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * total;
    });
    shape(item).then((peaks) => {
      if (!peaks) {
        wave.append(h("p", { class: "muted small", text: "No waveform for this kind of sound" }));
        return;
      }
      const top = waveform(peaks, "waveform large played");
      played.append(top);
      wave.append(waveform(peaks, "waveform large"), played);
      // The played copy is as wide as the whole wave, shown through a growing window.
      const fit = () => { top.style.width = `${wave.clientWidth}px`; };
      fit();
      new ResizeObserver(fit).observe(wave);
    });
    stage.append(h("div", { class: "sound-view" }, wave, h("div", { class: "sound-controls" }, play, time)), audio);
    stage.dataset.playing = "false";
    return { dispose: () => { audio.pause(); audio.removeAttribute("src"); } };
  }

  // --- The details sheet -----------------------------------------------------------------

  const facts = { details: null, stats: null, pixels: "", failed: false };
  const factsNode = h("div", { class: "viewer-facts" });
  const strip = h("div", { class: "parts-strip", role: "group", "aria-label": `Parts of ${asset.name}`, hidden: true });
  let shownKey = asset.key;

  function partChip(item, label) {
    // A model's chip is its glyph (its render has a chip of its own).
    const thumb = item.picture && showAs(item) === "image"
      ? h("span", { class: "part-thumb picture" }, h("img", { src: `${base}/${item.key}/picture`, alt: "", loading: "lazy", decoding: "async", draggable: "false" }))
      : h("span", { class: "part-thumb" }, icon(KIND_WORDS[item.kind] ? item.kind : "other"));
    return h("button", {
      type: "button", class: "part-chip", "data-key": item.key, "aria-pressed": String(item.key === shownKey),
      onclick: () => {
        shownKey = item.key;
        for (const chip of strip.children) chip.setAttribute("aria-pressed", String(chip.dataset.key === shownKey));
        title.textContent = item.name;
        tap();
        show(item);
      },
    }, thumb, h("span", { class: "part-name", text: label || item.name }));
  }

  function drawFacts() {
    const details = facts.details || asset;
    const rows = [
      ["Kind", KIND_WORDS[details.kind] ? KIND_WORDS[details.kind][0] : "File"],
      facts.pixels ? ["Size", [facts.pixels, bytes(details.size)].filter(Boolean).join(" · ")] : details.size ? ["Size", bytes(details.size)] : null,
      facts.stats ? ["Mesh", `${facts.stats.triangles.toLocaleString()} triangles · ${facts.stats.meshes} ${facts.stats.meshes === 1 ? "object" : "objects"} · ${facts.stats.materials} ${facts.stats.materials === 1 ? "material" : "materials"}`] : null,
      ["Changed", ago(details.changed) || "Unknown"],
      details.tool ? ["Tool", details.tool] : null,
      ["Origin", ORIGIN_WORDS[details.origin_id] || details.origin || ORIGIN_WORDS.unrecorded, "", details.generative],
      details.addon ? ["Add-on", details.addon, "path"] : null,
      details.recipe ? ["Recipe", details.recipe, "path"] : null,
      ...(details.sources || []).map((source) => ["Source", source, "path"]),
      ["File", details.path, "path"],
      details.pending ? ["Status", "In a change waiting for you"] : null,
    ].filter(Boolean);
    const changes = (facts.details && facts.details.changes) || [];
    factsNode.replaceChildren(
      h("dl", { class: "facts-list" }, rows.map(([term, value, cls, generative]) => h("div", { class: "fact" },
        h("dt", { text: term }),
        h("dd", { class: cls || "" }, value, generative ? h("span", { class: "generative-label" }, icon("half"), "Generative") : null)))),
      facts.failed ? h("p", { class: "muted small", role: "status" }, "The rest didn't load. ", button("Try again", loadDetails, "quiet small", { glyph: "refresh" })) : null,
      facts.details ? h("div", { class: "subsection" },
        h("h3", { text: "Changes" }),
        changes.length
          ? h("ul", { class: "touched" }, changes.map((change) => h("li", {},
            h("span", { class: `touched-state ${change.state}`, "aria-hidden": "true" }),
            h("span", { class: "row-main" },
              h("span", { class: "row-title", text: change.summary }),
              h("span", { class: "row-sub", text: [STATE_WORDS[change.state] || change.state, ago(change.when)].filter(Boolean).join(" · ") })))))
          : h("p", { class: "muted small", text: "No listed change touched this file" })) : null,
      can("chat") ? button("Ask about this", () => { asking = true; made.close(); }, "primary wide", { glyph: "ask" }) : null);
  }

  async function loadDetails() {
    facts.failed = false;
    const answer = await get(`${base}/${asset.key}`).catch(() => null);
    if (!made.sheet.isConnected) return;
    if (!answer || !answer.ok) {
      facts.failed = true;
      drawFacts();
      return;
    }
    facts.details = answer.data;
    const parts = answer.data.parts || [];
    strip.hidden = !parts.length;
    if (parts.length) {
      strip.replaceChildren(partChip({ ...asset, ...answer.data }, KIND_WORDS[asset.kind] ? KIND_WORDS[asset.kind][0] : "File"), ...parts.map((part) => partChip(part)));
    }
    drawFacts();
    layout();
  }

  // The sheet rests at three heights: a peek (its handle, the name and the parts), half
  // the screen, and nearly all of it. The handle drags it; a tap steps to the next.
  const grip = h("button", { type: "button", class: "sheet-grip", "aria-expanded": "false", "aria-controls": "viewer-details", "aria-label": "Details" },
    h("span", { class: "grabber", "aria-hidden": "true" }),
    h("span", { class: "grip-row" }, icon("info"), h("span", { class: "grip-title", text: "Details" }), icon("up", "grip-chevron")));
  const scroller = h("div", { class: "details-scroll", id: "viewer-details" }, factsNode);
  const details = h("section", { class: "details-sheet", "aria-label": "Details" }, grip, strip, scroller);
  let stops = [120, 360, 600];
  let height = 0;
  const setHeight = (value, animate) => {
    height = value;
    details.classList.toggle("easing", !!animate && !reduced());
    details.style.height = `${Math.round(value)}px`;
    const stop = stops.indexOf(value);
    details.dataset.stop = stop < 0 ? "" : ["peek", "half", "full"][stop];
    // The model keeps the room above the sheet (at half too, so it can be looked at
    // beside its details); at full the sheet is read, and the stage stays at half.
    if (stop >= 0) place(stops[Math.min(stop, 1)]);
    grip.setAttribute("aria-expanded", String(stop > 0));
    scroller.inert = stop === 0;
  };
  function layout() {
    const whole = made.body.clientHeight || window.innerHeight;
    const peek = grip.offsetHeight + (strip.hidden ? 0 : strip.offsetHeight) + 8;
    const index = Math.max(0, stops.indexOf(height));
    stops = [peek, Math.round(whole * 0.55), Math.round(whole - 64)];
    setHeight(stops[index], false);
  }
  function place(bottom) {
    const lift = below.firstChild && !below.firstChild.hidden ? 64 : 12;
    stage.style.bottom = `${bottom}px`;
    below.style.bottom = `${bottom}px`;
    tools.style.bottom = `${bottom + lift}px`;
    // What the floating controls cover: the model is framed above it.
    const band = `${lift + 44 + 8}px`;
    if (stage.style.getPropertyValue("--band") !== band) {
      stage.style.setProperty("--band", band);
      stage.dispatchEvent(new Event("band"));
    }
  }
  let drag = null;
  grip.addEventListener("pointerdown", (event) => {
    drag = { id: event.pointerId, y: event.clientY, from: height, moved: false, samples: [{ y: event.clientY, t: event.timeStamp }] };
    try { grip.setPointerCapture(event.pointerId); } catch (error) { /* gone */ }
  });
  grip.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dy = drag.y - event.clientY;
    if (Math.abs(dy) > 6) drag.moved = true;
    if (!drag.moved) return;
    drag.samples.push({ y: event.clientY, t: event.timeStamp });
    if (drag.samples.length > 8) drag.samples.shift();
    details.classList.remove("easing");
    details.style.height = `${Math.round(sheetPull(drag.from + dy, stops[0], stops[2]))}px`;
  });
  const drop = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const was = drag;
    drag = null;
    if (!was.moved) return; // A tap: the click steps it.
    const first = was.samples[0];
    const last = was.samples[was.samples.length - 1];
    const velocity = last.t > first.t ? (first.y - last.y) / (last.t - first.t) : 0;
    swallow = event.timeStamp;
    setHeight(sheetStop(was.from + (was.y - event.clientY), velocity, stops), true);
  };
  let swallow = 0;
  grip.addEventListener("pointerup", drop);
  grip.addEventListener("pointercancel", drop);
  grip.addEventListener("click", (event) => {
    if (swallow && event.timeStamp - swallow < 250) return;
    const index = stops.indexOf(height);
    setHeight(stops[(index + 1) % stops.length], true);
    tap();
  });

  made.body.append(
    h("div", { class: "preview-bar" },
      iconButton("back", "Back to assets", made.close, "", {}),
      title),
    stage, tools, below, details);
  addEventListener("resize", layout);
  drawFacts();
  layout();
  show(asset);
  loadDetails();
  return made;
}
