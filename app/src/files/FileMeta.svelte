<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { ago } from "./time";
  import { openDiff } from "../diff/state.svelte";
  import { openChat, openNotificationTarget, select } from "../lib/store.svelte";
  import { lastChange, pendingChange } from "./state.svelte";

  /** What Joinery knows of the file: a change waiting for you that changes it (the
   *  badge opens that file's diff), and the last accepted change that touched it,
   *  linked to the change (its card in the chat) and to the chat. */
  let { path }: { path: string } = $props();
  const pending = $derived(pendingChange(path));
  const last = $derived(lastChange(path));
</script>

<div class="meta" data-testid="file-meta">
  {#if pending}
    <button class="pend" data-testid="pending-badge" title="Open this file's diff in the change waiting for you" onclick={() => { select(pending.id, false); openDiff(pending.id, path, (pending.files ?? []).map((f) => f.path)); }}>
      <span class="dot"></span>Changed in a change waiting for you
    </button>
  {/if}
  {#if last}
    <span class="last">
      <Icon name="clock" cls="sm" />
      <span class="when">Changed {ago(last.tx.decided ?? last.tx.created)} in</span>
      <button class="link change" data-testid="last-change" title="Show this change in its chat" onclick={() => void openNotificationTarget({ chatId: last.chatId || undefined, txId: last.tx.id })}>{last.tx.summary}</button>
      {#if last.chatId}<span class="from">from</span><button class="link chat" data-testid="last-chat" title="Open the chat" onclick={() => void openChat(last.chatId)}>{last.chatTitle || "its chat"}</button>{/if}
    </span>
  {:else}
    <span class="last none">Not changed through Joinery yet</span>
  {/if}
</div>

<style>
  .meta { display: flex; align-items: center; gap: 12px; min-width: 0; font-size: 12px; color: var(--text-3); }
  .last { display: inline-flex; align-items: center; gap: 5px; min-width: 0; white-space: nowrap; }
  .last :global(.ico) { flex: none; }
  .when, .from { flex: none; }
  .link { overflow: hidden; text-overflow: ellipsis; min-width: 0; color: var(--text-2); font-size: 12px; }
  .change { max-width: 44ch; }
  .chat { max-width: 28ch; }
  .pend { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 20px; padding: 0 8px; border-radius: var(--r-full); border: 1px solid var(--brass-line); color: var(--pending-text); font-size: 12px; font-weight: 500; transition: background var(--t-fast); }
  .pend:hover { background: var(--brass-soft); }
  .pend .dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--pending); }
</style>
