<script lang="ts">
  /** The Joinery mark: two selection corners holding a butterfly key
   *  (design/logo/kit). The 16-unit small cut below 48 px, the full cut above;
   *  it takes the text colour, so the chrome stays monochrome. */
  import small from "../assets/logo/sidebar-mark.svg?raw";
  import full from "../assets/logo/mark.svg?raw";
  let { size = 20 }: { size?: number } = $props();
  const svg = $derived((size < 48 ? small : full).replace("<svg ", `<svg width="${size}" height="${size}" aria-hidden="true" focusable="false" `).replace(/<title>[^<]*<\/title>/, ""));
</script>

<span class="jmark" style:width="{size}px" style:height="{size}px">{@html svg}</span>

<style>
  .jmark { flex: none; display: inline-block; line-height: 0; color: inherit; }
</style>
