<script lang="ts">
  /** An image or texture: zoom, a channel/alpha view, its size. */
  let { url }: { url: string } = $props();
  let zoom = $state(0); // 0 = fit
  let channel = $state<"rgba" | "r" | "g" | "b" | "a">("rgba");
  let natural = $state<{ w: number; h: number } | null>(null);
  let canvas: HTMLCanvasElement | undefined = $state();
  let img: HTMLImageElement | undefined;
  let failed = $state(false);

  $effect(() => {
    const u = url;
    natural = null;
    failed = false;
    const i = new Image();
    i.onload = () => {
      img = i;
      natural = { w: i.naturalWidth, h: i.naturalHeight };
      draw();
    };
    i.onerror = () => (failed = true);
    i.src = u;
    // Another file before this one came in: it never draws over it.
    return () => {
      i.onload = i.onerror = null;
      i.src = "";
    };
  });
  $effect(() => {
    void channel;
    draw();
  });
  function draw() {
    if (!canvas || !img || !natural) return;
    canvas.width = natural.w;
    canvas.height = natural.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, natural.w, natural.h);
    ctx.drawImage(img, 0, 0);
    if (channel === "rgba") return;
    const d = ctx.getImageData(0, 0, natural.w, natural.h);
    const k = { r: 0, g: 1, b: 2, a: 3 }[channel];
    for (let p = 0; p < d.data.length; p += 4) {
      const v = d.data[p + k];
      d.data[p] = d.data[p + 1] = d.data[p + 2] = v;
      d.data[p + 3] = 255;
    }
    ctx.putImageData(d, 0, 0);
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const now = zoom || 1;
    zoom = Math.min(16, Math.max(0.125, now * (e.deltaY < 0 ? 1.25 : 0.8)));
  }
</script>

<div class="image">
  <div class="stage" class:fit={!zoom} onwheel={wheel} role="img" aria-label="Image preview">
    {#if failed}<p class="status">The image couldn't be shown</p>{/if}
    <canvas bind:this={canvas} style:width={zoom && natural ? `${natural.w * zoom}px` : ""} data-testid="image-canvas"></canvas>
  </div>
  <span class="size" data-testid="image-size">{natural ? `${natural.w} × ${natural.h} px` : ""}{zoom ? ` · ${Math.round(zoom * 100)}%` : ""}</span>
  <div class="bar">
    <div class="seg" role="radiogroup" aria-label="Channel">
      {#each ["rgba", "r", "g", "b", "a"] as c (c)}
        <button role="radio" aria-checked={channel === c} onclick={() => (channel = c as typeof channel)}>{c === "rgba" ? "RGBA" : c.toUpperCase()}</button>
      {/each}
    </div>
    <span class="sp"></span>
    <button class="btn sm" onclick={() => (zoom = 0)} aria-pressed={!zoom}>Fit</button>
    <button class="btn sm" onclick={() => (zoom = 1)} aria-pressed={zoom === 1}>1:1</button>
    <button class="btn sm" aria-label="Zoom out" onclick={() => (zoom = Math.max(0.125, (zoom || 1) * 0.8))}>−</button>
    <button class="btn sm" aria-label="Zoom in" onclick={() => (zoom = Math.min(16, (zoom || 1) * 1.25))}>+</button>
  </div>
</div>

<style>
  .image { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 240px; }
  .stage { flex: 1; overflow: auto; display: grid; place-items: center; background: repeating-conic-gradient(var(--bg-sunk) 0% 25%, var(--bg-raised) 0% 50%) 50% / 16px 16px; min-height: 200px; }
  /* Fit fills the stage, small textures included (pixelated, never smoothed). */
  .stage.fit canvas { width: 100%; height: 100%; object-fit: contain; }
  canvas { image-rendering: pixelated; display: block; }
  .status { color: var(--text-3); font-size: 13px; }
  .bar { display: flex; align-items: center; gap: 8px; padding: 8px; border-top: 1px solid var(--line); flex-wrap: wrap; background: var(--bg-raised); }
  .sp { flex: 1; }
  .size:empty { display: none; }
  .size { position: absolute; left: 8px; bottom: 48px; height: 24px; padding: 0 8px; display: grid; place-items: center; font-size: 12px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 70%, transparent); color: var(--on-overlay); pointer-events: none; }
  .seg { display: inline-flex; border: 1px solid var(--line-strong); border-radius: var(--r-sm); overflow: hidden; }
  .seg button { height: 24px; padding: 0 8px; font-size: 12px; font-weight: 500; transition: background var(--t-fast); }
  .seg button:hover { background: var(--bg-hover); }
  .seg button[aria-checked="true"] { background: var(--bg-active); }
</style>
