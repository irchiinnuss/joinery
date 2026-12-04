<script lang="ts">
  import type { Totals } from "../../lib/timelineData";

  /** The range's key numbers. */
  let { t }: { t: Totals } = $props();
</script>

<dl class="tl-totals">
  <div data-total="accepted"><dt>Accepted</dt><dd class="num">{t.accepted}</dd></div>
  <div data-total="discarded"><dt>Discarded</dt><dd class="num">{t.discarded}</dd></div>
  <div data-total="reverted"><dt>Reverted</dt><dd class="num">{t.reverted}</dd></div>
  <div data-total="files"><dt>Files changed</dt><dd class="num">{t.files.toLocaleString()}</dd></div>
  <div data-total="assets"><dt>Assets made</dt><dd class="num">{t.assetsMadeTotal}</dd></div>
</dl>

<style>
  .tl-totals { margin: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr)); gap: 12px; }
  .tl-totals div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  dt { font-size: 12px; color: var(--text-3); white-space: nowrap; }
  dd { margin: 0; font-size: 20px; font-weight: 500; color: var(--text); }
</style>
