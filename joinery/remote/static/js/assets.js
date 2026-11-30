// The assets panel (swipe left on the chat): what this project has made, newest first,
// one row per item with its picture, waveform or a plain box, and a full-screen preview
// with "Ask about this". Read-only; the server serves pictures by key (ADR 0093).
import { get } from "./api.js";
import { ago, assetKinds, assetSections, clock } from "./state.js";
import { button, h, icon, iconButton, sheet, tap, waveform } from "./view.js";

const KIND_WORDS = {
  model: ["Model", "Models"], image: ["Image", "Images"], material: ["Material", "Materials"],
  sound: ["Sound", "Sounds"], scene: ["Scene", "Scenes"], other: ["File", "Other"],
};
// Waveforms already drawn, by project and key.
const shapes = new Map();

export class AssetsPanel {
  // {node, projectId, close, can(scope), ask(asset)}
  constructor({ node, projectId, close, can, ask }) {
    this.node = node;
    this.projectId = projectId;
    this.close = close;
    this.can = can;
    this.ask = ask;
    this.assets = null;
    this.filter = "all";
    this.loaded = 0;
    this.count = h("span", { class: "panel-count tabular", "aria-live": "polite" });
    this.filters = h("div", { class: "filters", role: "group", "aria-label": "Show" });
    this.list = h("div", { class: "asset-list" });
    node.replaceChildren(
      h("div", { class: "panel-head" },
        h("h2", { id: "assets-title", text: "Assets" }), this.count,
        iconButton("close", "Close assets", () => this.close(), "quiet", { "data-autofocus": "" })),
      this.filters,
      h("div", { class: "panel-scroll" }, this.list));
    node.setAttribute("aria-labelledby", "assets-title");
  }

  base() {
    return `/api/projects/${this.projectId}/assets`;
  }

  // Asked again each time the panel opens (at most every 10 s).
  async refresh(force = false) {
    if (!force && this.assets && Date.now() - this.loaded < 10000) return;
    if (!this.assets) this.list.replaceChildren(skeletonRows());
    const answer = await get(this.base()).catch(() => null);
    if (!answer || !answer.ok) {
      if (!this.assets) this.list.replaceChildren(h("p", { class: "panel-empty", text: "Your Mac didn't answer. Try again in a moment" }));
      return;
    }
    this.assets = answer.data.assets || [];
    this.loaded = Date.now();
    this.render();
  }

  render() {
    const assets = this.assets || [];
    const kinds = assetKinds(assets);
    if (this.filter !== "all" && !kinds.includes(this.filter)) this.filter = "all";
    this.count.textContent = assets.length ? String(assets.length) : "";
    const chip = (value, words) => h("button", {
      type: "button", class: "filter", "aria-pressed": String(this.filter === value),
      onclick: () => { this.filter = value; tap(); this.render(); },
    }, words);
    this.filters.hidden = kinds.length < 2;
    this.filters.replaceChildren(chip("all", "All"), ...kinds.map((kind) => chip(kind, KIND_WORDS[kind][1])));
    const shown = this.filter === "all" ? assets : assets.filter((asset) => asset.kind === this.filter);
    if (!assets.length) {
      this.list.replaceChildren(h("div", { class: "panel-empty" },
        h("p", { class: "panel-empty-title", text: "No assets yet" }),
        h("p", { text: "What Journeyman makes in Blender, Krita and the other tools shows here" })));
      return;
    }
    let row = 0;
    this.list.replaceChildren(...assetSections(shown).map((section) => h("section", { class: "asset-section" },
      h("h3", { class: "section-title", text: section.title }),
      h("ul", { class: "asset-rows" }, section.assets.map((asset) => h("li", { vars: { "--i": Math.min(row++, 12) } }, this.row(asset, section.title)))))));
  }

  row(asset, section = "") {
    // Under "Yesterday" the time of day says more than "Yesterday" again.
    const when = section === "Yesterday" ? clock(asset.changed).replace(/^\S+ /, "") : ago(asset.changed);
    const sub = [asset.tool, when].filter(Boolean).join(" · ");
    return h("button", {
      type: "button", class: "asset-row", "data-key": asset.key,
      "aria-label": `${asset.name}, ${KIND_WORDS[asset.kind] ? KIND_WORDS[asset.kind][0].toLowerCase() : "file"}${asset.pending ? ", waiting for you" : ""}`,
      onclick: () => this.preview(asset),
    },
    this.thumb(asset, "thumb"),
    h("span", { class: "row-main" },
      h("span", { class: "row-title", text: asset.name }),
      h("span", { class: "row-sub" },
        asset.pending ? h("span", { class: "pending-dot", "aria-hidden": "true" }) : null,
        asset.pending ? "Waiting for you" : sub)),
    asset.parts.length ? h("span", { class: "parts tabular", "aria-hidden": "true", text: `+${asset.parts.length}` }) : null);
  }

  // The real picture, the sound's waveform, or a plain box: never a stand-in icon.
  thumb(asset, cls) {
    if (asset.picture) {
      return h("span", { class: `${cls} picture` }, h("img", {
        src: `${this.base()}/${asset.key}/picture`, alt: "", loading: "lazy", decoding: "async", draggable: "false",
        onerror: (event) => event.target.remove(),
      }));
    }
    const box = h("span", { class: `${cls} ${asset.sound ? "sound" : "blank"}`, "aria-hidden": "true" });
    if (asset.sound) this.shape(asset).then((peaks) => { if (peaks) box.replaceChildren(waveform(peaks)); });
    return box;
  }

  async shape(asset) {
    const id = `${this.projectId}:${asset.key}:${asset.changed}`;
    if (!shapes.has(id)) {
      shapes.set(id, get(`${this.base()}/${asset.key}/waveform`)
        .then((answer) => (answer.ok ? answer.data.peaks : null)).catch(() => null));
    }
    return shapes.get(id);
  }

  // Full screen: the picture or sound, what it is, and Ask about this.
  preview(asset) {
    tap();
    // "Ask about this" focuses the message box in the tap (so a phone's keyboard comes up)
    // and again once the preview has closed, which hands focus back to the row it came from.
    let asking = false;
    const made = sheet(null, { label: asset.name, kind: "preview", onclose: () => { if (asking) this.ask(asset); } });
    const stage = h("div", { class: `preview-stage ${asset.kind}` });
    if (asset.picture) {
      stage.append(h("img", { src: `${this.base()}/${asset.key}/picture`, alt: asset.name, decoding: "async" }));
    } else if (asset.sound) {
      const wave = h("div", { class: "preview-wave" });
      this.shape(asset).then((peaks) => { if (peaks) wave.replaceChildren(waveform(peaks, "waveform large")); });
      stage.append(wave, h("audio", { controls: true, preload: "none", src: `${this.base()}/${asset.key}/sound`, "aria-label": `Play ${asset.name}` }));
    } else {
      stage.append(h("div", { class: "preview-blank", "aria-hidden": "true" }));
    }
    const facts = [
      ["Kind", KIND_WORDS[asset.kind] ? KIND_WORDS[asset.kind][0] : "File"],
      asset.tool ? ["Made in", asset.tool] : null,
      ["Changed", ago(asset.changed) || "Unknown"],
      ["Where", asset.path, "path"],
      ["Recorded", asset.recorded ? asset.origin : "Not recorded in joinery.lock"],
      asset.pending ? ["Status", "In a change waiting for you"] : null,
    ].filter(Boolean);
    const ask = this.can("chat")
      ? button("Ask about this", () => { asking = true; this.ask(asset); made.close(); }, "primary wide", { glyph: "ask" })
      : null;
    made.body.append(
      h("div", { class: "preview-bar" },
        iconButton("back", "Back to assets", made.close, "", {}),
        h("h2", { class: "preview-title", text: asset.name })),
      stage,
      h("div", { class: "preview-details" },
        h("dl", { class: "facts-list" }, facts.map(([term, value, cls]) => h("div", { class: "fact" },
          h("dt", { text: term }), h("dd", { class: cls || "", text: value })))),
        asset.parts.length ? h("div", { class: "subsection" },
          h("h3", { text: `Parts (${asset.parts.length})` }),
          h("ul", { class: "parts-list" }, asset.parts.map((part) => h("li", {}, icon(KIND_WORDS[part.kind] ? part.kind : "other"), h("span", { text: part.name }))))) : null,
        ask));
  }
}

function skeletonRows() {
  return h("div", { class: "skeleton rows", "aria-busy": "true", "aria-label": "Loading assets" },
    ...Array.from({ length: 4 }, () => h("div", { class: "bar" })));
}
