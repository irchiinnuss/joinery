<script lang="ts">
  let { url }: { url: string } = $props();
  let videoEl: HTMLVideoElement | undefined = $state();
  let loop = $state(true);
  let rate = $state(1);
  let meta = $state("");

  function setRate(r: number) {
    rate = r;
    if (videoEl) videoEl.playbackRate = r;
  }
  function onMeta() {
    if (!videoEl) return;
    const dur = Number.isFinite(videoEl.duration) ? `${videoEl.duration.toFixed(1)}s` : "";
    meta = `${videoEl.videoWidth}×${videoEl.videoHeight}${dur ? ` · ${dur}` : ""}`;
    videoEl.playbackRate = rate;
  }
</script>

<div class="vid-wrap">
  <!-- svelte-ignore a11y_media_has_caption -->
  <video
    bind:this={videoEl}
    src={url}
    controls
    playsinline
    {loop}
    onloadedmetadata={onMeta}
  ></video>
  <div class="vid-bar">
    <span class="t3 small">{meta || "Video preview"}</span>
    <div class="vid-ctrl">
      <button class:on={loop} onclick={() => (loop = !loop)}>Loop</button>
      {#each [0.5, 1, 2] as r (r)}
        <button class:on={rate === r} onclick={() => setRate(r)}>{r}×</button>
      {/each}
    </div>
  </div>
</div>

<style>
  .vid-wrap { display: flex; flex-direction: column; height: 100%; background: #0b0c0e; }
  video { flex: 1; min-height: 0; width: 100%; object-fit: contain; }
  .vid-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; border-top: 1px solid var(--divider); background: var(--bg); }
  .vid-ctrl { display: flex; gap: 4px; }
  .vid-ctrl button { padding: 2px 7px; font-size: 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: var(--text-2); cursor: pointer; }
  .vid-ctrl button.on { background: var(--bg-active); color: var(--text); }
</style>
