<script lang="ts">
  /** An image or texture: zoom, a channel/alpha view, its size.
   *
   *  The file is fetched and decoded to an ImageBitmap (never an <img> drawn into a
   *  2D canvas: in the app the asset protocol is another origin, which taints a 2D
   *  canvas so its pixels can't be read, and a 2D canvas premultiplies alpha, which
   *  loses the colour under transparent pixels). A small WebGL shader then shows the
   *  straight RGBA over the checkerboard, or one channel as greyscale: R, G or B, or
   *  A (opaque white, transparent black). */
  import { untrack } from "svelte";

  let { url }: { url: string } = $props();
  let zoom = $state(0); // 0 = fit
  type Channel = "rgba" | "r" | "g" | "b" | "a";
  let channel = $state<Channel>("rgba");
  let natural = $state<{ w: number; h: number } | null>(null);
  let canvas: HTMLCanvasElement | undefined = $state();
  let failed = $state(false);
  let bitmap: ImageBitmap | null = null;
  let gl: WebGL2RenderingContext | null = null;
  let prog: WebGLProgram | null = null;
  let tex: WebGLTexture | null = null;

  const CHANNEL: Record<Channel, number> = { rgba: 0, r: 1, g: 2, b: 3, a: 4 };
  const VERT = `#version 300 es
    in vec2 p; out vec2 uv;
    void main() { uv = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }`;
  const FRAG = `#version 300 es
    precision highp float;
    uniform sampler2D t; uniform int ch; in vec2 uv; out vec4 o;
    void main() {
      vec4 c = texture(t, uv);
      if (ch == 0) { o = c; return; }
      float v = ch == 1 ? c.r : ch == 2 ? c.g : ch == 3 ? c.b : c.a;
      o = vec4(v, v, v, 1.);
    }`;

  /** The bytes, decoded as they are: no premultiplying, no colour conversion. */
  async function decode(u: string): Promise<ImageBitmap> {
    const opts: ImageBitmapOptions = { premultiplyAlpha: "none", colorSpaceConversion: "none" };
    try {
      const res = await fetch(u);
      if (!res.ok) throw new Error(String(res.status));
      return await createImageBitmap(await res.blob(), opts);
    } catch {
      // No fetch for this URL: an <img> with CORS, still decoded straight.
      const i = new Image();
      i.crossOrigin = "anonymous";
      i.src = u;
      await i.decode();
      return await createImageBitmap(i, opts);
    }
  }

  $effect(() => {
    const u = url;
    let gone = false;
    untrack(() => {
      natural = null;
      failed = false;
    });
    decode(u)
      .then((b) => {
        if (gone) return b.close();
        bitmap?.close();
        bitmap = b;
        natural = { w: b.width, h: b.height };
        upload();
        draw();
      })
      .catch(() => { if (!gone) failed = true; });
    // Another file before this one came in: it never draws over it.
    return () => { gone = true; };
  });
  $effect(() => {
    void channel;
    draw();
  });
  $effect(() => () => {
    bitmap?.close();
    bitmap = null;
    if (gl) {
      gl.deleteTexture(tex);
      gl.deleteProgram(prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  });

  function setup(): boolean {
    if (gl) return true;
    if (!canvas) return false;
    gl = canvas.getContext("webgl2", { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) return false;
    const shader = (type: number, src: string) => {
      const s = gl!.createShader(type)!;
      gl!.shaderSource(s, src);
      gl!.compileShader(s);
      return s;
    };
    prog = gl.createProgram()!;
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    tex = gl.createTexture();
    return true;
  }
  function upload() {
    if (!bitmap || !setup() || !gl) return;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    // Texels as they are: never smoothed, never repeated.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  function draw() {
    if (!canvas || !bitmap || !natural) return;
    if (!setup() || !gl) return drawFallback();
    canvas.width = natural.w;
    canvas.height = natural.h;
    gl.viewport(0, 0, natural.w, natural.h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog);
    gl.uniform1i(gl.getUniformLocation(prog!, "ch"), CHANNEL[channel]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    canvas.dataset.channel = channel;
  }
  /** No WebGL: the 2D canvas (premultiplied, but it still shows each channel). */
  function drawFallback() {
    if (!canvas || !bitmap || !natural) return;
    canvas.width = natural.w;
    canvas.height = natural.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(bitmap, 0, 0);
    if (channel !== "rgba") {
      const d = ctx.getImageData(0, 0, natural.w, natural.h);
      const k = CHANNEL[channel] - 1;
      for (let p = 0; p < d.data.length; p += 4) {
        const v = d.data[p + k];
        d.data[p] = d.data[p + 1] = d.data[p + 2] = v;
        d.data[p + 3] = 255;
      }
      ctx.putImageData(d, 0, 0);
    }
    canvas.dataset.channel = channel;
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
        <button role="radio" aria-checked={channel === c} title={c === "rgba" ? "Colour and transparency" : c === "a" ? "Alpha as grey: white is opaque" : `The ${c.toUpperCase()} channel as grey`} onclick={() => (channel = c as Channel)}>{c === "rgba" ? "RGBA" : c.toUpperCase()}</button>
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
  .seg { height: 24px; }
  .seg button { padding: 0 8px; font-size: 12px; font-weight: 500; transition: background var(--t-fast); }
  .seg button:hover { background: var(--bg-hover); }
  .seg button[aria-checked="true"] { background: var(--bg-active); }
</style>
