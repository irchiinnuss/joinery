<script lang="ts">
  import { ICONS } from "../lib/icons";
  let { name, cls = "" }: { name: string; cls?: string } = $props();
</script>

<svg class="ico {cls}" viewBox="0 0 16 16" aria-hidden="true">{@html ICONS[name] ?? ""}</svg>
