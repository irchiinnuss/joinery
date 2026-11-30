<script lang="ts">
  import { avatarColour } from "../lib/teamGraph";
  // A person by initial and colour (DESIGN.md avatar-teammate-*): you, Journeyman or a teammate.
  let { name, email, me = "", size = 16 }: { name: string; email: string; me?: string; size?: number } = $props();
  const mine = $derived(!!me && email.toLowerCase() === me.toLowerCase());
</script>

<span class="av" style:background={avatarColour(email, me)} style:width="{size}px" style:height="{size}px" style:font-size="{Math.round(size * 0.56)}px" aria-hidden="true">{(mine ? "Y" : name.trim()[0] ?? "?").toUpperCase()}</span>

<style>
  .av { display: inline-grid; place-items: center; border-radius: var(--r-full); color: var(--on-tool); font-weight: 500; flex: none; line-height: 1; }
</style>
