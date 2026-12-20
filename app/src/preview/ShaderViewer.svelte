<script lang="ts">
  import TextViewer from "./TextViewer.svelte";

  let { text, path }: { text: string; path: string } = $props();
  let mode = $state<"preview" | "source">("preview");
  let canvas: HTMLCanvasElement | undefined = $state();
  let speed = $state(1);

  const shaderType = $derived(text.match(/shader_type\s+(\w+)/)?.[1] ?? "spatial");
  const uniforms = $derived(
    [...text.matchAll(/uniform\s+(\w+)\s+(\w+)(?:\s*:\s*[^=;\n]+)?(?:\s*=\s*([^;\n]+))?/g)].map((m) => ({
      type: m[1],
      name: m[2],
      def: (m[3] ?? "").trim(),
    })),
  );

  // Extract a primary vec3/vec4 color hint from the shader if present for the live preview.
  const tint = $derived.by(() => {
    const m = text.match(/vec[34]\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)/);
    if (!m) return [0.35, 0.62, 0.95];
    return [Number(m[1]) || 0.35, Number(m[2]) || 0.62, Number(m[3]) || 0.95];
  });

  $effect(() => {
    if (mode !== "preview" || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const start = performance.now();
    const draw = (now: number) => {
      if (!canvas) return;
      const t = ((now - start) / 1000) * speed;
      const w = canvas.width;
      const h = canvas.height;
      const [r, g, b] = tint;
      const grad = ctx.createRadialGradient(
        w * (0.5 + 0.14 * Math.cos(t)),
        h * (0.45 + 0.12 * Math.sin(t * 1.3)),
        12,
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.52,
      );
      grad.addColorStop(0, `rgb(${Math.min(255, Math.round(r * 255 + 60))}, ${Math.min(255, Math.round(g * 255 + 60))}, ${Math.min(255, Math.round(b * 255 + 60))})`);
      grad.addColorStop(0.65, `rgb(${Math.round(r * 190)}, ${Math.round(g * 190)}, ${Math.round(b * 190)})`);
      grad.addColorStop(1, "#111318");
      ctx.fillStyle = "#111318";
      ctx.fillRect(0, 0, w, h);
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, Math.min(w, h) * 0.36, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="sh-wrap">
  <div class="sh-bar">
    <span class="t2 small mono">shader_type {shaderType} · {uniforms.length} uniform{uniforms.length === 1 ? "" : "s"}</span>
    <div class="sh-tabs">
      <button class:on={mode === "preview"} onclick={() => (mode = "preview")}>Preview</button>
      <button class:on={mode === "source"} onclick={() => (mode = "source")}>Source</button>
    </div>
  </div>
  {#if mode === "preview"}
    <div class="sh-stage">
      <canvas bind:this={canvas} width="320" height="240"></canvas>
      <label class="sh-speed small t2">
        Speed {speed.toFixed(1)}×
        <input type="range" min="0" max="3" step="0.1" bind:value={speed} />
      </label>
      {#if uniforms.length > 0}
        <div class="sh-uniforms">
          {#each uniforms as u (u.name)}
            <div class="u-row mono small">
              <span class="t3">{u.type}</span>
              <span>{u.name}</span>
              {#if u.def}<span class="t3">= {u.def}</span>{/if}
            </div>
          {/each}
        </div>
      {/if}
    </div>
  {:else}
    <div class="sh-src"><TextViewer {text} {path} /></div>
  {/if}
</div>

<style>
  .sh-wrap { display: flex; flex-direction: column; height: 100%; }
  .sh-bar { display: flex; align-items: center; justify-content: space-between; padding: 6px 10px; border-bottom: 1px solid var(--divider); }
  .sh-tabs { display: inline-flex; gap: 4px; }
  .sh-tabs button { padding: 2px 8px; font-size: 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: var(--text-2); cursor: pointer; }
  .sh-tabs button.on { background: var(--bg-active); color: var(--text); }
  .sh-stage { flex: 1; overflow: auto; display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 12px; }
  canvas { border-radius: var(--r-md, 8px); border: 1px solid var(--divider); max-width: 100%; }
  .sh-speed { display: flex; align-items: center; gap: 8px; }
  .sh-uniforms { width: 100%; max-width: 340px; border-top: 1px solid var(--divider); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
  .u-row { display: flex; gap: 8px; font-size: 11.5px; }
  .sh-src { flex: 1; min-height: 0; overflow: auto; }
</style>
