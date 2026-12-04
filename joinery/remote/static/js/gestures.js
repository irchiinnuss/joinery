// The two side panels of the chat: the chats drawer on the left and the assets panel on
// the right. A finger drags them (the chat follows, as in a native app), a flick or a
// drag past half way opens one, and the header buttons, a tap outside, Escape and Back
// close it. A drag never starts at the very edge of the screen: that swipe is the
// system's (back and forward on iOS). The physics are pure functions, tested in tests/remote_page/gestures.test.mjs.

// How far past its end a panel moves, as a share of its width, however far it is pulled.
export const RUBBER = 0.12;
// A flick: px per ms toward opening (or closing) that decides on its own.
export const FLICK = 0.35;
// Movement before a touch counts as a horizontal drag, and how much more sideways than
// up or down it must be.
export const SLOP = 10;
export const SIDEWAYS = 1.2;
// A touch that starts this close to either side of the screen is the system's (iOS goes
// back and forward with it): the panels never take it. They open from inside the chat.
export const EDGE = 20;

// Whether a touch starting at [x] on a screen [width] wide is left to the system.
export function systemEdge(x, width) {
  return x <= EDGE || x >= width - EDGE;
}
const OPEN_MS = 200;
const CLOSE_MS = 160;

// [over] panel widths past the end, eased toward RUBBER: the pull gets harder.
export function rubber(over) {
  if (over <= 0) return 0;
  return RUBBER * (1 - 1 / (over * 4 + 1));
}

// The panel's position (0 closed, 1 open) for a raw drag position: past 1 it stretches.
export function stretched(raw) {
  if (raw < 0) return 0;
  return raw > 1 ? 1 + rubber(raw - 1) : raw;
}

// Open or closed after the finger lifts at [progress], moving at [velocity] px/ms toward
// open (negative: toward closed). A flick wins; otherwise the nearer side.
export function settle(progress, velocity) {
  if (Math.abs(velocity) >= FLICK) return velocity > 0;
  return progress >= 0.5;
}

// How long the rest of the move takes: as fast as the finger was going, never slower
// than the plain open or close (exits are 20% shorter), never a blink.
export function settleMs(remainingPx, velocity, opening) {
  const most = opening ? OPEN_MS : CLOSE_MS;
  const speed = Math.abs(velocity);
  if (remainingPx <= 1) return 0;
  const byFinger = speed > 0.05 ? remainingPx / speed : most;
  return Math.round(Math.max(90, Math.min(most, byFinger)));
}

// Velocity (px/ms) from the samples of the last [window] ms. A slow phone (or a busy one)
// may deliver moves further apart than that: then the last two moves give it, unless the
// finger rested longer than three windows before it lifted.
export function velocityOf(samples, window = 100) {
  if (samples.length < 2) return 0;
  const last = samples[samples.length - 1];
  let index = samples.findIndex((sample) => last.t - sample.t <= window);
  if (index === samples.length - 1) {
    if (last.t - samples[index - 1].t > window * 3) return 0;
    index -= 1;
  }
  const first = samples[index];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

// What a touch that starts on [target] must leave alone: fields, the before/after
// picture, and anything that can still scroll sideways in that direction.
export function claimedBy(target, dx, root) {
  for (let node = target; node && node !== root && node.nodeType === 1; node = node.parentElement) {
    if (node.matches("input, textarea, select, .compare, canvas, [data-no-swipe]")) return true;
    const style = getComputedStyle(node);
    if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) {
      const atStart = node.scrollLeft <= 0;
      const atEnd = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
      if ((dx < 0 && !atEnd) || (dx > 0 && !atStart)) return true;
    }
  }
  return false;
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Panels {
  // {root, stage, scrim, panels: {name: {node, side: "left" | "right"}}, blocked, onchange}
  constructor({ root, stage, scrim, panels, blocked = () => false, onchange = () => {}, onopening = () => {} }) {
    this.root = root;
    this.stage = stage;
    this.scrim = scrim;
    this.panels = panels;
    this.blocked = blocked;
    this.onchange = onchange;
    this.onopening = onopening;
    this.open = null;
    this.progress = 0;
    this.touch = null;
    this.timer = 0;
    this.opener = null;
    this.skipPop = false;
    this.quietClick = 0;
    for (const [name, panel] of Object.entries(panels)) {
      panel.node.inert = true;
      panel.node.dataset.panel = name;
    }
    this.listeners = [
      [root, "pointerdown", (e) => this.down(e)],
      [root, "pointermove", (e) => this.move(e)],
      [root, "pointerup", (e) => this.up(e)],
      [root, "pointercancel", (e) => this.up(e, true)],
      [root, "click", (e) => this.swallow(e), true],
      [scrim, "click", () => this.close()],
      [window, "popstate", (e) => this.popped(e)],
      [window, "resize", () => this.repaint()],
      [document, "keydown", (e) => this.key(e)],
    ];
    for (const [node, type, fn, capture] of this.listeners) node.addEventListener(type, fn, capture || false);
  }

  destroy() {
    clearTimeout(this.timer);
    for (const [node, type, fn, capture] of this.listeners) node.removeEventListener(type, fn, capture || false);
  }

  width(name) {
    return this.panels[name].node.getBoundingClientRect().width || 1;
  }

  // Put panel [name] at [p] (0 closed, 1 open, past 1 stretched), the chat beside it.
  // [width]: the one measured when the drag began, so a move reads no layout.
  paint(name, p, width = this.width(name)) {
    const panel = this.panels[name];
    const sign = panel.side === "left" ? 1 : -1;
    const shift = Math.min(p, 1) * width + Math.max(0, p - 1) * width;
    panel.node.style.transform = `translate3d(${sign * (shift - width)}px, 0, 0)`;
    this.stage.style.transform = p > 0 ? `translate3d(${sign * shift}px, 0, 0)` : "";
    this.scrim.style.opacity = String(Math.max(0, Math.min(1, p)));
    this.scrim.classList.toggle("on", p > 0);
    panel.node.classList.toggle("shown", p > 0);
    this.progress = p;
    this.moving = name;
  }

  repaint() {
    if (this.open && !this.touch) this.paint(this.open, 1);
  }

  // --- Buttons, Escape, Back -----------------------------------------------------------

  show(name, opener = document.activeElement) {
    if (this.open === name) return;
    if (this.open) this.finish(this.open, false, true);
    this.opener = opener instanceof HTMLElement ? opener : null;
    this.onopening(name);
    this.settleTo(name, true, settleMs(this.width(name), 0, true));
  }

  // [restore] false: focus goes somewhere else next (the message box), not to the opener.
  close(restore = true) {
    if (!this.open) return;
    if (!restore) {
      // Focus goes to the chat now (the message box): it can't wait for the slide.
      this.opener = null;
      this.stage.inert = false;
    }
    this.settleTo(this.open, false, settleMs(this.width(this.open), 0, false));
  }

  toggle(name, opener) {
    if (this.open === name) this.close();
    else this.show(name, opener);
  }

  key(event) {
    if (event.key !== "Escape" || !this.open || document.querySelector("dialog[open]")) return;
    event.preventDefault();
    this.close();
  }

  popped(event) {
    if (this.skipPop) {
      this.skipPop = false;
      return;
    }
    const wanted = event.state && event.state.panel;
    if (this.open && wanted !== this.open) this.settleTo(this.open, false, settleMs(this.width(this.open), 0, false), true);
  }

  // --- The finger ----------------------------------------------------------------------

  down(event) {
    if (event.pointerType === "mouse" || this.touch || this.blocked()) return;
    // With a panel open the whole screen drags it shut; closed, the edges are the system's.
    if (!this.open && systemEdge(event.clientX, this.root.clientWidth || window.innerWidth)) return;
    this.touch = {
      id: event.pointerId, x: event.clientX, y: event.clientY, target: event.target,
      name: null, start: 0, samples: [{ x: event.clientX, t: event.timeStamp }],
    };
  }

  move(event) {
    const touch = this.touch;
    if (!touch || event.pointerId !== touch.id) return;
    const dx = event.clientX - touch.x;
    const dy = event.clientY - touch.y;
    if (!touch.name) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      if (Math.abs(dx) < Math.abs(dy) * SIDEWAYS) {
        this.touch = null; // A scroll: never a panel.
        return;
      }
      const name = this.open || (dx > 0 ? this.named("left") : this.named("right"));
      if (!name || claimedBy(touch.target, dx, this.root)) {
        this.touch = null;
        return;
      }
      clearTimeout(this.timer);
      touch.name = name;
      touch.start = this.open === name ? 1 : 0;
      touch.width = this.width(name);
      touch.sign = this.panels[name].side === "left" ? 1 : -1;
      if (!this.open) {
        this.opener = null;
        this.onopening(name);
      }
      this.root.classList.add("dragging");
      this.root.classList.remove("settling");
      try { this.root.setPointerCapture(event.pointerId); } catch (error) { /* gone */ }
    }
    touch.samples.push({ x: event.clientX, t: event.timeStamp });
    if (touch.samples.length > 12) touch.samples.shift();
    const raw = touch.start + (touch.sign * (event.clientX - touch.x)) / touch.width;
    this.paint(touch.name, stretched(raw), touch.width);
  }

  up(event, cancelled = false) {
    const touch = this.touch;
    if (!touch || event.pointerId !== touch.id) return;
    this.touch = null;
    if (!touch.name) return;
    this.root.classList.remove("dragging");
    this.quietClick = event.timeStamp;
    touch.samples.push({ x: event.clientX, t: event.timeStamp });
    const velocity = cancelled ? 0 : touch.sign * velocityOf(touch.samples);
    const open = settle(this.progress, velocity);
    const remaining = Math.abs((open ? 1 : 0) - this.progress) * touch.width;
    this.settleTo(touch.name, open, settleMs(remaining, velocity, open));
  }

  // A drag that ends over a button is not a tap on it (that click comes at once; a tap
  // a moment later is a real one).
  swallow(event) {
    if (this.quietClick && event.timeStamp - this.quietClick < 100) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.quietClick = 0;
  }

  named(side) {
    return Object.keys(this.panels).find((name) => this.panels[name].side === side) || null;
  }

  // --- Settling ------------------------------------------------------------------------

  settleTo(name, open, ms, fromHistory = false) {
    clearTimeout(this.timer);
    const time = reduced() ? 0 : ms;
    this.root.style.setProperty("--settle", `${time}ms`);
    this.root.classList.toggle("settling", time > 0);
    this.root.classList.toggle("closing", !open);
    this.paint(name, open ? 1 : 0);
    if (time > 0) this.timer = setTimeout(() => this.finish(name, open, fromHistory), time + 30);
    else this.finish(name, open, fromHistory);
  }

  finish(name, open, fromHistory) {
    this.root.classList.remove("settling", "closing");
    const panel = this.panels[name].node;
    const was = this.open;
    if (open) {
      if (was !== name) {
        this.open = name;
        panel.inert = false;
        this.stage.inert = true;
        // Back closes it. Swapping one panel for the other keeps a single entry.
        if (history.state && history.state.panel) history.replaceState({ ...history.state, panel: name }, "");
        else history.pushState({ ...(history.state || {}), panel: name }, "");
        const first = panel.querySelector("[data-autofocus]") || panel;
        first.focus({ preventScroll: true });
        this.onchange(name);
      }
      return;
    }
    this.paint(name, 0);
    panel.classList.remove("shown");
    panel.inert = true;
    this.stage.inert = false;
    if (was === name) {
      this.open = null;
      if (!fromHistory && history.state && history.state.panel === name) {
        this.skipPop = true;
        history.back();
      }
      if (this.opener && this.opener.isConnected) this.opener.focus({ preventScroll: true });
      this.opener = null;
      this.onchange(null);
    }
  }
}
