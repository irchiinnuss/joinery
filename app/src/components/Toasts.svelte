<script lang="ts">
  // The app's toasts: svelte-sonner's Toaster (stacking, expand on hover, swipe to
  // dismiss) in the lower-right corner, themed to DESIGN.md's Toast. lib/toast.ts
  // is how the app shows one. While the right pane shows a decision footer
  // (Accept / Discard), the stack sits above it, never over it.
  import { onMount } from "svelte";
  import { Toaster } from "svelte-sonner";
  import Icon from "./Icon.svelte";
  import ToastIcon from "./ToastIcon.svelte";
  import { app } from "../lib/store.svelte";
  import { tip } from "../lib/keymap.svelte";
  import { TOAST_MS } from "../lib/toast";

  const EDGE = 16;
  let bottom = $state(EDGE);
  /** The Undo button carries no keycap (DESIGN.md Keys): its key is in its tooltip, from the keymap. */
  const undoTip = $derived(tip("Undo", "review-undo"));

  onMount(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      // The lowest footer on the right half of the window whose top is above the corner.
      let b = EDGE;
      for (const f of document.querySelectorAll<HTMLElement>(".insp-foot")) {
        const r = f.getBoundingClientRect();
        if (!r.height || r.right < innerWidth / 2) continue;
        b = Math.max(b, Math.round(innerHeight - r.top + 8));
      }
      if (b !== bottom) bottom = b;
      for (const u of document.querySelectorAll<HTMLElement>(".jt-toasts .has-undo [data-button]")) if (u.title !== undoTip) u.title = undoTip;
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const mo = new MutationObserver(later);
    mo.observe(document.body, { childList: true, subtree: true });
    addEventListener("resize", later);
    measure();
    return () => {
      mo.disconnect();
      removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  });
</script>

<Toaster
  class="jt-toasts"
  position="bottom-right"
  theme={app.theme}
  duration={TOAST_MS}
  visibleToasts={3}
  gap={8}
  offset={{ bottom, right: EDGE }}
  containerAriaLabel="Notifications"
  closeButtonAriaLabel="Dismiss"
>
  {#snippet successIcon()}<ToastIcon kind="success" />{/snippet}
  {#snippet errorIcon()}<ToastIcon kind="error" />{/snippet}
  {#snippet warningIcon()}<ToastIcon kind="warning" />{/snippet}
  {#snippet infoIcon()}<ToastIcon kind="info" />{/snippet}
  {#snippet loadingIcon()}<ToastIcon kind="loading" />{/snippet}
  {#snippet closeIcon()}<Icon name="x" cls="sm" />{/snippet}
</Toaster>

<style>
  /* Monochrome surface, hairline and shadow; colour only on the status icon.
     Sonner's light/dark palettes are replaced by the theme's tokens, which
     already switch with [data-theme]. */
  :global([data-sonner-toaster].jt-toasts[data-sonner-theme]) {
    --normal-bg: var(--bg-raised);
    --normal-bg-hover: var(--bg-raised);
    --normal-border: var(--line-strong);
    --normal-border-hover: var(--line-strong);
    --normal-text: var(--text);
    --border-radius: var(--r-md);
    font-family: var(--font);
    transition: transform var(--t-slow) var(--ease-out), bottom var(--t-slow) var(--ease-out);
  }
  /* Sonner's own 400ms fades, on the toast's parts, kept to the motion tokens too. */
  :global(.jt-toasts [data-sonner-toast] > *) { transition: opacity var(--t-slow) var(--ease-out); }
  :global(.jt-toasts [data-sonner-toast][data-styled="true"]) {
    min-height: 38px;
    padding: 8px 8px 8px 12px;
    gap: 8px;
    box-shadow: var(--shadow-md);
    font-size: 13px;
    line-height: 1.4;
    transition:
      transform var(--t-slow) var(--ease-out),
      opacity var(--t-slow) var(--ease-out),
      height var(--t-slow) var(--ease-out),
      box-shadow var(--t-fast);
  }
  /* Leaving is shorter, with ease-in-out (DESIGN.md Motion: Exit). */
  :global(.jt-toasts [data-sonner-toast][data-styled="true"][data-removed="true"]) {
    transition-duration: var(--t-exit);
    transition-timing-function: var(--ease-io);
  }
  /* A swipe follows the pointer. */
  :global(.jt-toasts [data-sonner-toast][data-styled="true"][data-swiping="true"]) {
    transition: none;
  }
  :global(.jt-toasts [data-sonner-toast][data-styled="true"]:focus-visible) {
    box-shadow: var(--shadow-md);
    outline: 2px solid var(--tint);
    outline-offset: 1px;
  }
  :global(.jt-toasts [data-sonner-toast] [data-title]) {
    font-weight: 400;
    color: var(--text);
  }
  :global(.jt-toasts[data-sonner-toaster] [data-sonner-toast] [data-description]) {
    color: var(--text-2);
    font-size: 12px;
  }
  /* A toast is a line or two, never a log (DESIGN.md Error details): the title and
     description clamp to two lines each and the toast to 96px; the rest is in Details. */
  :global(.jt-toasts [data-sonner-toast][data-styled="true"]) { max-height: 96px; overflow: hidden; }
  :global(.jt-toasts [data-sonner-toast] [data-title]),
  :global(.jt-toasts[data-sonner-toaster] [data-sonner-toast] [data-description]) {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
  }
  :global(.jt-toasts [data-sonner-toast] [data-content]) { min-width: 0; }
  :global(.jt-toasts [data-sonner-toast] [data-icon]) {
    width: 14px;
    height: 14px;
    margin: 0;
  }

  /* The status icon: done, failed, warning (needs you), info, loading. */
  :global(.jt-toasts .toast-ico.ok) { color: var(--ok); }
  :global(.jt-toasts .toast-ico.failed) { color: var(--bad); }
  :global(.jt-toasts .toast-ico.warning) { color: var(--pending); }
  :global(.jt-toasts .toast-ico.info),
  :global(.jt-toasts .toast-ico.discarded) { color: var(--muted); }
  /* Working is grey (status-making); brass is only for what waits for you. */
  :global(.jt-toasts .toast-ico.loading) { color: var(--making); }
  :global(.jt-toasts .toast-ico.loading) { animation: spin var(--spin) linear infinite; }

  /* The action (Undo, Open, Retry, View change): a small secondary button. */
  :global(.jt-toasts [data-sonner-toast][data-styled="true"] [data-button]) {
    height: 24px;
    padding: 0 8px;
    gap: 6px;
    border-radius: var(--r-sm);
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
    box-shadow: var(--shadow-sm);
    font: 500 12px/1 var(--font);
    transition: background var(--t-fast), transform var(--t-fast);
  }
  :global(.jt-toasts [data-sonner-toast][data-styled="true"] [data-button]:hover) { background: var(--bg-hover); }
  :global(.jt-toasts [data-sonner-toast][data-styled="true"] [data-button]:active) { transform: scale(var(--press)); }
  :global(.jt-toasts [data-sonner-toast][data-styled="true"] [data-button]:focus-visible) {
    box-shadow: var(--shadow-sm);
    outline: 2px solid var(--tint);
    outline-offset: 1px;
  }

  /* The close button, on toasts that stay (a policy stop). */
  :global(.jt-toasts[data-sonner-toaster][data-sonner-theme] [data-sonner-toast][data-styled="true"] [data-close-button]) {
    background: var(--bg-raised);
    border-color: var(--line-strong);
    color: var(--text-2);
    transition: background var(--t-fast), color var(--t-fast);
  }
  :global(.jt-toasts[data-sonner-toaster][data-sonner-theme] [data-sonner-toast][data-styled="true"] [data-close-button]:hover) {
    background: var(--bg-raised);
    border-color: var(--line-strong);
    color: var(--text);
  }
</style>
