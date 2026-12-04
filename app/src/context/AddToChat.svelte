<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  import type { Chip } from "./chips";
  import { addChip } from "./state.svelte";

  /** "Add to chat" (⌘L for whatever is selected): puts a chip for this asset, part, file,
   *  lines or change on the open chat's draft. It can also be dragged onto the composer. */
  let { chip, label = "", cls = "" }: { chip: () => Chip; label?: string; cls?: string } = $props();
</script>

<button
  type="button"
  class="{label ? 'btn sm' : 'icon-btn'} add-to-chat {cls}"
  aria-label={label || "Add to chat"}
  title={tip("Add to chat", "add-to-chat")}
  draggable="true"
  ondragstart={(e) => { e.stopPropagation(); e.dataTransfer?.setData("application/x-joinery-chip", JSON.stringify(chip())); }}
  onclick={(e) => { e.stopPropagation(); addChip(chip()); }}
><Icon name="msgPlus" cls="sm" />{label}</button>
