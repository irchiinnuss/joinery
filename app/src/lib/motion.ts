// Motion helpers on top of the tokens in theme.css (DESIGN.md's Motion table).
// Entrances are CSS animations in the components; these cover what CSS can't:
// exits (Svelte out: transitions), list reflow (animate:flip options) and
// replaying an entrance on an element that stays (a view swap, a new step).
// Everything returns no motion when the system asks for reduced motion or
// Settings → Reduce motion is on (data-reduce-motion on <html>).
import { cubicInOut, cubicOut } from "svelte/easing";

/** Reduced motion: the system setting or the app's own. */
export function reduced(): boolean {
  if (typeof document === "undefined") return true;
  return document.documentElement.hasAttribute("data-reduce-motion") || matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Milliseconds from the tokens (kept in step with DESIGN.md). */
export const MS = { fast: 120, medium: 160, slow: 200, exit: 140, move: 220, stagger: 30 } as const;

/** Exit for popovers and menus: back to the trigger at .95, 20% shorter than the entrance. */
export function popOut(_node: Element, { duration = MS.exit }: { duration?: number } = {}) {
  return {
    duration: reduced() ? 0 : duration,
    easing: cubicInOut,
    css: (t: number) => `opacity: ${t}; transform: scale(${0.95 + 0.05 * t});`,
  };
}

/** Exit for scrims and sheets: a plain fade. */
export function fadeOut(_node: Element, { duration = MS.exit }: { duration?: number } = {}) {
  return { duration: reduced() ? 0 : duration, easing: cubicInOut, css: (t: number) => `opacity: ${t};` };
}

/** Exit for a toast: down and away, the way it came in. */
export function sinkOut(_node: Element, { duration = MS.exit }: { duration?: number } = {}) {
  return {
    duration: reduced() ? 0 : duration,
    easing: cubicInOut,
    css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * 4}px) scale(${0.97 + 0.03 * t});`,
  };
}

/** Exit for a list row that was decided: it slides aside and fades; the rows
 *  below close the gap with flip. */
export function leaveAside(_node: Element, { duration = MS.exit }: { duration?: number } = {}) {
  return {
    duration: reduced() ? 0 : duration,
    easing: cubicInOut,
    css: (t: number) => `opacity: ${t}; transform: translateX(${(1 - t) * 12}px);`,
  };
}

/** The number leaving an odometer count: out the way the count moved
 *  (dir 1: it went up, so the old number rises away). */
export function rollOut(_node: Element, { dir = 1 }: { dir?: number } = {}) {
  return {
    duration: reduced() ? 0 : MS.exit,
    easing: cubicInOut,
    css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * -70 * dir}%);`,
  };
}

/** Options for animate:flip: an ease-in-out move, nothing when reduced. */
export function flipOpts() {
  return { duration: reduced() ? 0 : MS.move, easing: cubicInOut };
}

/** Replay an entrance on an element that stays: a view or item swap, a wizard
 *  step. dx/dy are the start offset in px. */
export function enter(el: Element | null | undefined, { dx = 0, dy = 4, duration = MS.medium }: { dx?: number; dy?: number; duration?: number } = {}) {
  if (!el || reduced() || typeof (el as HTMLElement).animate !== "function") return;
  (el as HTMLElement).animate(
    [
      { opacity: 0, transform: `translate(${dx}px, ${dy}px)` },
      { opacity: 1, transform: "none" },
    ],
    { duration, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
  );
}

/** A crossfade-in for content swapped in place (a preview's file, an inspector tab). */
export function crossfade(el: Element | null | undefined, duration: number = MS.medium) {
  if (!el || reduced() || typeof (el as HTMLElement).animate !== "function") return;
  (el as HTMLElement).animate([{ opacity: 0 }, { opacity: 1 }], { duration, easing: "cubic-bezier(0.16, 1, 0.3, 1)" });
}

/** A section or card body opening and folding: its height grows from 0 and its content
 *  fades in. A `transition:` (both ways), so closing mid-open turns back from where it is. */
export function expand(node: Element, { duration = MS.slow }: { duration?: number } = {}) {
  if (reduced()) return { duration: 0 };
  const style = getComputedStyle(node);
  const h = parseFloat(style.height);
  const pt = parseFloat(style.paddingTop);
  const pb = parseFloat(style.paddingBottom);
  const mt = parseFloat(style.marginTop);
  const mb = parseFloat(style.marginBottom);
  return {
    duration,
    easing: cubicInOut,
    css: (t: number) =>
      `overflow: hidden; opacity: ${Math.min(1, t * 1.6)}; height: ${t * h}px; padding-top: ${t * pt}px; padding-bottom: ${t * pb}px; margin-top: ${t * mt}px; margin-bottom: ${t * mb}px;`,
  };
}

export { cubicOut };
