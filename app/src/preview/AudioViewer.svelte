<script lang="ts">
  import MorphIcon from "../components/MorphIcon.svelte";

  /** A sound: its waveform, and play/pause/scrub. Never plays by itself. */
  let { url }: { url: string } = $props();
  let audio: HTMLAudioElement | undefined = $state();
  let canvas: HTMLCanvasElement | undefined = $state();
  let duration = $state(0);
  let time = $state(0);
  let playing = $state(false);
  let info = $state("");
  /** decodeAudioData resamples to the context rate; WAV and FLAC carry the file's own. */
  function fileRate(b: ArrayBuffer): number | null {
    const v = new DataView(b);
    if (b.byteLength < 28) return null;
    const tag = String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3));
    if (tag === "RIFF") {
      for (let i = 12; i + 8 <= b.byteLength; ) {
        const id = String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3));
        const len = v.getUint32(i + 4, true);
        if (id === "fmt " && i + 16 <= b.byteLength) return v.getUint32(i + 12, true);
        i += 8 + len + (len & 1);
      }
    }
    if (tag === "fLaC" && b.byteLength >= 22) return (v.getUint32(18) >>> 12) & 0xfffff;
    return null;
  }

  $effect(() => {
    const u = url;
    playing = false;
    time = 0;
    // Another sound before this one decoded: it never draws over it.
    const abort = new AbortController();
    void (async () => {
      try {
        const buf = await (await fetch(u, { signal: abort.signal })).arrayBuffer();
        const rate = fileRate(buf);
        const ctx = new OfflineAudioContext(1, 1, 44100);
        const audioBuf = await ctx.decodeAudioData(buf);
        if (abort.signal.aborted) return;
        duration = audioBuf.duration;
        info = `${audioBuf.duration.toFixed(2)} s · ${(rate ?? audioBuf.sampleRate).toLocaleString()} Hz · ${audioBuf.numberOfChannels === 1 ? "mono" : `${audioBuf.numberOfChannels} channels`}`;
        drawWave(audioBuf.getChannelData(0));
      } catch {
        if (!abort.signal.aborted) info = "The waveform couldn't be read";
      }
    })();
    return () => abort.abort();
  });
  // Leaving the sound stops it and lets the element go.
  $effect(() => {
    const a = audio;
    return () => {
      if (!a) return;
      a.pause();
      a.removeAttribute("src");
      a.load();
    };
  });
  function drawWave(data: Float32Array) {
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
      const y1 = ((1 - max) / 2) * h, y2 = ((1 - min) / 2) * h;
      c.fillRect(x, y1, 1, Math.max(1, y2 - y1));
    }
    canvas.dataset.drawn = "true";
  }
  function toggle() {
    if (!audio) return;
    if (audio.paused) void audio.play();
    else audio.pause();
  }
  function scrub(v: number) {
    if (audio) audio.currentTime = v;
    time = v;
  }
  /** m:ss, with tenths for short sounds (an 0.6 s effect isn't "0:00"). */
  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}${duration < 10 ? `.${Math.floor((s * 10) % 10)}` : ""}`;
</script>

<div class="audio">
  <div class="wave">
    <canvas bind:this={canvas} data-testid="waveform"></canvas>
    {#if duration}<i class="head" style:left="{(time / duration) * 100}%"></i>{/if}
  </div>
  <!-- preload metadata only, no autoplay: nothing plays until Play. -->
  <audio bind:this={audio} src={url} preload="metadata" ontimeupdate={() => (time = audio?.currentTime ?? 0)} onplay={() => (playing = true)} onpause={() => (playing = false)} onended={() => (playing = false)}></audio>
  <div class="bar">
    <button class="btn sm" aria-label={playing ? "Pause" : "Play"} onclick={toggle}><MorphIcon name={playing ? "pause" : "play"} cls="sm" />{playing ? "Pause" : "Play"}</button>
    <input type="range" min="0" max={duration || 0} step="0.01" value={time} aria-label="Position" oninput={(e) => scrub(Number((e.currentTarget as HTMLInputElement).value))} />
    <span class="t3 tm">{fmt(time)} / {fmt(duration)}</span>
  </div>
  <p class="t3 info">{info}</p>
</div>

<style>
  .audio { display: flex; flex-direction: column; gap: 8px; padding: 12px; height: 100%; min-height: 200px; background: var(--bg-raised); }
  .wave { position: relative; flex: 1; min-height: 120px; border-radius: var(--r-sm); background: var(--bg-sunk); overflow: hidden; }
  canvas { width: 100%; height: 100%; display: block; color: var(--text-2); }
  .head { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--accent); }
  .bar { display: flex; align-items: center; gap: 8px; }
  input[type="range"] { flex: 1; }
  .tm { font-size: 12px; font-variant-numeric: tabular-nums; }
  .info { margin: 0; font-size: 12px; }
</style>
