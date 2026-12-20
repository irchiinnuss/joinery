<script lang="ts">
  import MorphIcon from "../components/MorphIcon.svelte";
  // A sound's Before and After: two waveforms and A/B play. One plays at a time,
  // switching keeps the position, and nothing plays until the user asks.

  let { before, after }: { before: string | null; after: string | null } = $props();
  const sides = $derived([{ id: "a", label: "Before", url: before }, { id: "b", label: "After", url: after }] as const);
  let audios: (HTMLAudioElement | undefined)[] = $state([]);
  let canvases: (HTMLCanvasElement | undefined)[] = $state([]);
  let info = $state(["", ""]);
  let playing = $state(-1);
  let time = $state(0);

  $effect(() => {
    const urls = [before, after];
    playing = -1;
    time = 0;
    urls.forEach((u, i) => {
      if (!u) return;
      void (async () => {
        try {
          const buf = await (await fetch(u)).arrayBuffer();
          const ctx = new OfflineAudioContext(1, 1, 44100);
          const audio = await ctx.decodeAudioData(buf);
          info[i] = `${audio.duration.toFixed(2)} s · ${audio.numberOfChannels === 1 ? "mono" : `${audio.numberOfChannels} channels`}`;
          draw(canvases[i], audio.getChannelData(0));
        } catch {
          info[i] = "The waveform couldn't be read.";
        }
      })();
    });
  });

  function draw(canvas: HTMLCanvasElement | undefined, data: Float32Array) {
    if (!canvas) return;
    const w = (canvas.width = canvas.clientWidth * 2 || 800);
    const h = (canvas.height = 160);
    const c = canvas.getContext("2d");
    if (!c) return;
    c.clearRect(0, 0, w, h);
    c.fillStyle = getComputedStyle(canvas).color;
    const step = Math.max(1, Math.floor(data.length / w));
    for (let x = 0; x < w; x++) {
      let min = 1, max = -1;
      for (let i = x * step; i < (x + 1) * step && i < data.length; i++) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      c.fillRect(x, ((1 - max) / 2) * h, 1, Math.max(1, ((max - min) / 2) * h));
    }
    canvas.dataset.drawn = "true";
  }

  /** Play side i (from where the other was), or pause it if it is the one playing. */
  function play(i: number) {
    const a = audios[i];
    if (!a) return;
    if (playing === i && !a.paused) {
      a.pause();
      return;
    }
    audios.forEach((o, j) => j !== i && o?.pause());
    if (Number.isFinite(a.duration)) a.currentTime = Math.min(time, a.duration || time);
    void a.play();
  }
</script>

<div class="adiff" data-testid="audio-diff">
  {#each sides as s, i (s.id)}
    <div class="side" data-side={s.label.toLowerCase()}>
      <div class="head">
        <button class="btn sm" disabled={!s.url} aria-label="{playing === i ? 'Pause' : 'Play'} {s.label}" onclick={() => play(i)}>
          <MorphIcon name={playing === i ? "pause" : "play"} cls="sm" />{s.id.toUpperCase()} · {s.label}
        </button>
        <span class="t3">{s.url ? info[i] : s.id === "a" ? "No Before: the change made this sound." : "No After: removed, or not kept any more."}</span>
      </div>
      <div class="wave"><canvas bind:this={canvases[i]} data-testid="waveform"></canvas></div>
      {#if s.url}
        <!-- preload metadata only, never autoplay: nothing plays until Play. -->
        <audio bind:this={audios[i]} src={s.url} preload="metadata"
          ontimeupdate={() => playing === i && (time = audios[i]?.currentTime ?? 0)}
          onplay={() => (playing = i)} onpause={() => playing === i && (playing = -1)} onended={() => (playing = -1)}></audio>
      {/if}
    </div>
  {/each}
</div>

<style>
  .adiff { display: flex; flex-direction: column; gap: 16px; padding: 16px; height: 100%; min-height: 0; }
  .side { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 120px; }
  .head { display: flex; align-items: center; gap: 12px; }
  .t3 { font-size: 12px; }
  .wave { flex: 1; min-height: 96px; border-radius: var(--r-sm); background: var(--bg-sunk); border: 1px solid var(--line); overflow: hidden; }
  canvas { width: 100%; height: 100%; display: block; color: var(--text-2); }
  .side[data-side="after"] canvas { color: var(--accent); }
</style>
