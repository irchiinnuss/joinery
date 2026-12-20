// Interaction effects as Svelte actions (`use:`), on top of lib/motion.ts: a sliding
// indicator under the current tab, a magnetic pull on primary buttons, a soft spotlight
// that follows the pointer over cards. Each does nothing under reduced motion, writes
// only CSS variables and transforms (no layout), and is interruptible: a new target
// mid-move carries on from where it is (CSS transitions, never replayed keyframes).
import { reduced } from "./motion";

// ---------- 02 tab indicator ----------

/** A pill that slides to the current item of a tab strip or segmented control.
 *  `selector` names the current item ([aria-current="page"], [aria-selected="true"], .on).
 *  The container gets `.has-ind`; the pill is its own element, so the items keep their
 *  own hover backgrounds and only the current one's background is taken over. */
export function indicator(node: HTMLElement, selector = '[aria-current="page"], [aria-selected="true"], .on') {
  let sel = selector;
  const pill = document.createElement("span");
  pill.className = "ind-pill";
  pill.setAttribute("aria-hidden", "true");
  node.classList.add("has-ind");
  if (getComputedStyle(node).position === "static") node.style.position = "relative";
  node.prepend(pill);
  let first = true;
  let frame = 0;
  const place = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const cur = node.querySelector<HTMLElement>(sel);
      if (!cur || cur.offsetParent === null) {
        pill.style.opacity = "0";
        return;
      }
      // Measured against the container: offsets survive the strip's own scroll.
      const x = cur.offsetLeft;
      const y = cur.offsetTop;
      pill.classList.toggle("instant", first || reduced());
      pill.style.opacity = "1";
      pill.style.transform = `translate(${x}px, ${y}px)`;
      pill.style.width = `${cur.offsetWidth}px`;
      pill.style.height = `${cur.offsetHeight}px`;
      first = false;
    });
  };
  place();
  const watch = new MutationObserver(place);
  watch.observe(node, { subtree: true, attributes: true, attributeFilter: ["aria-current", "aria-selected", "class"], childList: true });
  const sized = new ResizeObserver(place);
  sized.observe(node);
  // Fonts and lazy labels change widths after the first paint.
  void document.fonts?.ready.then(place);
  return {
    update(next: string) {
      sel = next ?? selector;
      place();
    },
    destroy() {
      cancelAnimationFrame(frame);
      watch.disconnect();
      sized.disconnect();
      pill.remove();
      node.classList.remove("has-ind");
    },
  };
}

// ---------- 05 magnetic buttons ----------

/** The button leans toward the pointer while it is near (at most `pull` px), and eases
 *  back when it leaves. Only for a view's one primary action. */
export function magnetic(node: HTMLElement, pull = 4) {
  let p = pull;
  const move = (e: PointerEvent) => {
    if (reduced() || e.pointerType !== "mouse" || (node as HTMLButtonElement).disabled) return;
    const r = node.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    node.style.setProperty("--mag-x", `${(Math.max(-1, Math.min(1, dx)) * p).toFixed(2)}px`);
    node.style.setProperty("--mag-y", `${(Math.max(-1, Math.min(1, dy)) * p * 0.6).toFixed(2)}px`);
  };
  const leave = () => {
    node.style.setProperty("--mag-x", "0px");
    node.style.setProperty("--mag-y", "0px");
  };
  node.classList.add("magnetic");
  // Its own transitions stay; the lean eases in and back on top of them.
  const own = getComputedStyle(node).transition;
  const before = node.style.transition;
  node.style.transition = `${own && !/^all 0s/.test(own) ? `${own}, ` : ""}translate 260ms cubic-bezier(0.16, 1, 0.3, 1)`;
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerleave", leave);
  return {
    update(next: number) {
      p = next ?? pull;
    },
    destroy() {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
      node.classList.remove("magnetic");
      node.style.transition = before;
    },
  };
}

// ---------- 06 mouse spotlight ----------

/** A soft light under the pointer on a card (`.spotlight::before`, theme.css). */
export function spotlight(node: HTMLElement) {
  const move = (e: PointerEvent) => {
    if (reduced()) return;
    const r = node.getBoundingClientRect();
    node.style.setProperty("--spot-x", `${e.clientX - r.left}px`);
    node.style.setProperty("--spot-y", `${e.clientY - r.top}px`);
    node.classList.add("spot-on");
  };
  const leave = () => node.classList.remove("spot-on");
  node.classList.add("spotlight");
  node.addEventListener("pointermove", move);
  node.addEventListener("pointerleave", leave);
  return {
    destroy() {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerleave", leave);
      node.classList.remove("spotlight", "spot-on");
    },
  };
}

/** Every segmented control (`.seg`, `.seg-mini`) and the top bar's view tabs get the
 *  sliding indicator, including ones that appear later: one watcher for the app,
 *  started from App.svelte. Answers the stop. */
export function autoIndicators(root: HTMLElement = document.body): () => void {
  const SEL = ".seg, .seg-mini, .segnav .view-tabs";
  const CURRENT = '[aria-checked="true"], [aria-pressed="true"], [aria-selected="true"], [aria-current="page"], .on';
  const live = new Map<HTMLElement, { destroy(): void }>();
  const scan = () => {
    root.querySelectorAll<HTMLElement>(SEL).forEach((el) => {
      if (!live.has(el)) live.set(el, indicator(el, CURRENT));
    });
    for (const [el, ind] of live) {
      if (!el.isConnected) {
        ind.destroy();
        live.delete(el);
      }
    }
  };
  scan();
  let queued = false;
  const watch = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      scan();
    });
  });
  watch.observe(root, { childList: true, subtree: true });
  return () => {
    watch.disconnect();
    for (const ind of live.values()) ind.destroy();
    live.clear();
  };
}
