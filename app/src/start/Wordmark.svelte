<script lang="ts">
  /** The start screens' header: the Joinery lockup (mark + drawn wordmark,
   *  design/logo/kit/app/start-wordmark.svg), in the text colour. */
  import lockup from "../assets/logo/start-wordmark.svg?raw";
  const svg = lockup.replace("<svg ", `<svg height="23" aria-label="Joinery" role="img" `);
</script>

<span class="wordmark" title="About Joinery">{@html svg}</span>

<style>
  .wordmark { display: inline-flex; align-items: center; line-height: 0; color: var(--text); }
  .wordmark :global(svg) { height: 23px; width: auto; }
</style>
