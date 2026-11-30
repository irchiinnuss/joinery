<script lang="ts">
  // `command-row`: one line of code-md on surface-sunk, with Copy. The user runs it in
  // their own terminal; nothing in the app approves anything.
  import AddonIcon from "./AddonIcon.svelte";
  let { command }: { command: string } = $props();
  let copied = $state(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch {
      /* no clipboard: the text stays selectable */
    }
  }
</script>

<div class="command-row">
  <AddonIcon name="terminal" />
  <code>{command}</code>
  <button class="btn sm" onclick={copy} aria-label="Copy command"><AddonIcon name={copied ? "check" : "copy"} cls="sm" />{copied ? "Copied" : "Copy"}</button>
</div>

<style>
  .command-row { display: flex; align-items: center; gap: 10px; padding: 10px 10px 10px 12px; border-radius: var(--r-md); background: var(--bg-sunk); border: 1px solid var(--line); }
  .command-row > :global(.ico) { color: var(--text-3); }
  code { flex: 1; min-width: 0; font-family: var(--mono); font-size: 12px; line-height: 1.5; color: var(--text); word-break: break-word; user-select: all; }
  .btn { flex: none; }
</style>
