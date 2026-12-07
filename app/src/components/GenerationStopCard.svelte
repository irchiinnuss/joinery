<script lang="ts">
  import Icon from "./Icon.svelte";
  import { toast } from "../lib/toast";

  /** Rule Zero stopped a generative call. Only the user approves that one call, from their
   *  own terminal, never from the app or a phone (CLAUDE.md, ADR 0095): so there is no
   *  button here that could approve it, only the exact command to run, and Copy. */
  let { target }: { target: string } = $props();
  const command = $derived(`joinery approve generation ${target} --by <your name>`);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      toast.success("Command copied");
    } catch (e) {
      toast.failure("Couldn't copy the command", e);
    }
  }
</script>

<div class="card" role="group" aria-label="Only you can approve this call">
  <div class="words">
    <b>Only you can approve this call</b>
    <span>Project policy stopped a call to {target}. If no tool here can do the work, you can allow this one call for a day by running this in your own terminal, in the project folder. Journeyman can't run it, and this app has no button for it.</span>
  </div>
  <div class="cmd">
    <code class="mono">{command}</code>
    <button class="icon-btn" aria-label="Copy the command" title="Copy" onclick={() => void copy()}><Icon name="copy" /></button>
  </div>
  <span class="t3">Or agree a tool-based approach with Journeyman instead.</span>
</div>

<style>
  .card { display: flex; flex-direction: column; gap: 10px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--bg-raised); font-size: 13px; }
  .words { display: flex; flex-direction: column; gap: 4px; color: var(--text-2); }
  .words b { font-weight: 500; color: var(--text); }
  .cmd { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 10px; border-radius: var(--r-sm); background: var(--bg-sunk); }
  code { flex: 1; font-size: 12px; overflow-wrap: anywhere; user-select: all; }
  .t3 { font-size: 12px; }
</style>
