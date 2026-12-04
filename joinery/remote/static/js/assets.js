// The assets panel (the header's Assets button, or a swipe left on the chat): what this
// project has made, newest first, one row per item with its picture, waveform or a plain
// box. A tap opens it full screen (viewer.js): a model to turn around, a picture to zoom,
// a sound to play, with its details and "Ask about this". Read-only; the server serves
// everything by key (ADR 0093).
import { get } from "./api.js";
import { ago, assetKinds, assetSections, clock } from "./state.js";
import { button, h, icon, iconButton, tap, waveform } from "./view.js";
import { KIND_WORDS, openAsset } from "./viewer.js";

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
      if (!this.assets) {
        this.list.replaceChildren(h("div", { class: "panel-empty" },
          h("p", { class: "panel-empty-title", text: "Your Mac didn't answer" }),
          h("p", { text: "It may be asleep, or this phone is offline" }),
          button("Try again", () => this.refresh(true), "secondary", { glyph: "refresh" })));
      }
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
      "aria-label": `${asset.name}, ${KIND_WORDS[asset.kind] ? KIND_WORDS[asset.kind][0].toLowerCase() : "file"}${asset.model ? ", opens in 3D" : ""}${asset.pending ? ", waiting for you" : ""}`,
      onclick: () => this.preview(asset),
    },
    this.thumb(asset, "thumb"),
    h("span", { class: "row-main" },
      h("span", { class: "row-title", text: asset.name }),
      h("span", { class: "row-sub" },
        asset.pending ? h("span", { class: "pending-dot", "aria-hidden": "true" }) : null,
        asset.pending ? "Waiting for you" : sub)),
    asset.model ? h("span", { class: "kind-mark", title: "Opens in 3D", "aria-hidden": "true" }, icon("model")) : null,
    asset.parts.length ? h("span", { class: "parts tabular", "aria-hidden": "true", text: `+${asset.parts.length}` }) : null,
    icon("next", "chevron"));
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

  // Full screen (viewer.js). "Ask about this" hands the asset to the message box once the
  // viewer has closed, which is when focus is free to go there.
  preview(asset) {
    return openAsset(asset, {
      base: this.base(), can: this.can, ask: this.ask, shape: (item) => this.shape(item),
    });
  }
}

function skeletonRows() {
  return h("div", { class: "skeleton rows", "aria-busy": "true", "aria-label": "Loading assets" },
    ...Array.from({ length: 4 }, () => h("div", { class: "bar" })));
}
