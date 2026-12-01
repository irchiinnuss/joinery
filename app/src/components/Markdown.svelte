<script lang="ts">
  // An agent's reply, drawn from its markdown (lib/markdown.svelte.ts): each block is its
  // own element, so a reply that is still being written only redraws its last block.
  import { openExternal } from "../lib/api";
  import { copyText } from "../lib/contextMenu.svelte";
  import { renderBlocks } from "../lib/markdown.svelte";
  import { toast } from "../lib/toast";

  let { text, streaming = false }: { text: string; streaming?: boolean } = $props();
  const blocks = $derived(renderBlocks(text, streaming));

  /** A link, a file name or Copy was used. Nothing in a reply ever navigates the window. */
  function act(e: Event) {
    const el = e.target instanceof Element ? e.target : null;
    if (!el) return;
    const copy = el.closest<HTMLElement>("[data-copy]");
    if (copy) {
      const code = copy.closest(".code-block")?.querySelector("pre code")?.textContent ?? "";
      void copyText(code.replace(/\n$/, "")).then(() => {
        copy.textContent = "Copied";
        copy.dataset.copied = "true";
        setTimeout(() => {
          copy.textContent = "Copy";
          delete copy.dataset.copied;
        }, 1600);
      });
      return;
    }
    const file = el.closest<HTMLElement>("[data-file]");
    if (file) {
      e.preventDefault();
      // The project's file, in Files or the preview (loaded when first used).
      void import("../files/state.svelte").then((m) => m.openFile(file.dataset.file ?? "", Number(file.dataset.line) || 0));
      return;
    }
    const link = el.closest<HTMLAnchorElement>("a");
    if (!link) return;
    e.preventDefault();
    const href = link.getAttribute("href") ?? "";
    // Web pages open in the system's browser; any other address is copied.
    if (/^https:\/\//i.test(href)) void openExternal(href).catch((err) => toast.failure("Couldn't open the link", err));
    else if (href) void copyText(href.replace(/^mailto:/i, "")).then(() => toast.success("Copied the address", { id: "chat:link" }));
  }
  function onkey(e: KeyboardEvent) {
    // A file name is a link without an address: Enter and Space use it.
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.matches("[data-file]")) act(e);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="prose" class:streaming onclick={act} onauxclick={act} onkeydown={onkey}>
  {#each blocks as b, i (i)}<div class="md md-{b.type}">{@html b.html}</div>{/each}
</div>
