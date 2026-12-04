<script lang="ts">
  import { onMount } from "svelte";
  import { fileUrl } from "../lib/api";

  /** A material: a lit sphere wearing it, its colours and values, and its texture maps. */
  let { text, project, previews = [] }: { text: string; project: string; previews?: string[] } = $props();

  interface Map { prop: string; path: string }
  const parsed = $derived.by(() => {
    const ids = new Map<string, string>();
    for (const m of text.matchAll(/\[ext_resource[^\]]*path="res:\/\/([^"]+)"[^\]]*id="([^"]+)"/g)) ids.set(m[2], m[1]);
    for (const m of text.matchAll(/\[ext_resource[^\]]*id="([^"]+)"[^\]]*path="res:\/\/([^"]+)"/g)) ids.set(m[1], m[2]);
    const maps: Map[] = [];
    for (const m of text.matchAll(/^(\w+)\s*=\s*ExtResource\("([^"]+)"\)/gm)) {
      const path = ids.get(m[2]);
      if (path && /\.(png|jpe?g|webp)$/i.test(path)) maps.push({ prop: m[1], path });
    }
    const colour = /albedo_color\s*=\s*Color\(([^)]+)\)/.exec(text)?.[1].split(",").map(Number) ?? null;
    const num = (k: string) => {
      const v = new RegExp(`^${k}\\s*=\\s*([\\d.]+)`, "m").exec(text)?.[1];
      return v === undefined ? null : Number(v);
    };
    return { maps, colour, roughness: num("roughness"), metallic: num("metallic") };
  });
  const albedo = $derived(parsed.maps.find((m) => m.prop.startsWith("albedo")));
  let host: HTMLDivElement | undefined = $state();

  onMount(() => {
    // Gone before the sphere was made (another file picked): make nothing.
    let dead = false;
    let stop = () => {};
    void (async () => {
      const THREE = await import("three");
      if (dead || !host) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      host.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xffffff, 0x777777, 1.4));
      const key = new THREE.DirectionalLight(0xffffff, 2.4);
      key.position.set(2, 3, 4);
      scene.add(key);
      const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      camera.position.set(0, 0, 4);
      const c = parsed.colour;
      const mat = new THREE.MeshStandardMaterial({
        color: c ? new THREE.Color(c[0], c[1], c[2]) : 0xcccccc,
        roughness: parsed.roughness ?? 0.6,
        metalness: parsed.metallic ?? 0,
      });
      if (albedo) {
        const tex = await new THREE.TextureLoader().loadAsync(fileUrl(project, albedo.path)).catch(() => null);
        if (tex) {
          tex.colorSpace = THREE.SRGBColorSpace;
          mat.map = tex;
          mat.needsUpdate = true;
        }
      }
      if (dead) {
        mat.map?.dispose();
        mat.dispose();
        renderer.dispose();
        renderer.domElement.remove();
        return;
      }
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
      scene.add(sphere);
      const size = () => {
        if (!host) return;
        const s = Math.min(host.clientWidth, 260);
        renderer.setSize(s, s, false);
      };
      size();
      let frame = 0;
      const loop = () => {
        sphere.rotation.y += 0.004;
        renderer.render(scene, camera);
        frame = requestAnimationFrame(loop);
      };
      loop();
      host.dataset.loaded = "true";
      stop = () => {
        cancelAnimationFrame(frame);
        sphere.geometry.dispose();
        mat.map?.dispose();
        mat.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      };
    })();
    return () => {
      dead = true;
      stop();
    };
  });
</script>

<div class="material">
  <div class="sphere" bind:this={host} data-testid="material-sphere"></div>
  <div class="vals">
    {#if parsed.colour}<span class="sw" style:background="rgb({parsed.colour.slice(0, 3).map((v) => Math.round(v * 255)).join(',')})"></span><span>Albedo colour</span>{/if}
    {#if parsed.roughness !== null}<span class="t3">Roughness {parsed.roughness}</span>{/if}
    {#if parsed.metallic !== null}<span class="t3">Metallic {parsed.metallic}</span>{/if}
  </div>
  {#if parsed.maps.length || previews.length}
    <div class="maps">
      {#each parsed.maps as m (m.prop)}
        <figure><img src={fileUrl(project, m.path)} alt="" /><figcaption>{m.prop.replace(/_texture$/, "").replace(/_/g, " ")}</figcaption></figure>
      {/each}
      {#each previews.filter((p) => !parsed.maps.some((m) => m.path === p)) as p (p)}
        <figure><img src={fileUrl(project, p)} alt="" /><figcaption>{p.split("/").pop()}</figcaption></figure>
      {/each}
    </div>
  {/if}
</div>

<style>
  .material { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 12px; height: 100%; overflow: auto; background: radial-gradient(circle at 50% 30%, var(--bg-raised), var(--bg-sunk)); }
  .sphere { width: 100%; display: grid; place-items: center; min-height: 200px; }
  .vals { display: flex; gap: 12px; align-items: center; font-size: 12px; flex-wrap: wrap; justify-content: center; }
  .sw { width: 14px; height: 14px; border-radius: var(--r-xs); border: 1px solid var(--line-strong); }
  .maps { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr)); gap: 8px; width: 100%; }
  figure { margin: 0; border: 1px solid var(--line); border-radius: var(--r-sm); overflow: hidden; background: var(--bg-raised); }
  figure img { width: 100%; aspect-ratio: 1; object-fit: cover; display: block; image-rendering: pixelated; }
  figcaption { font-size: 11px; padding: 4px 8px; color: var(--text-3); text-transform: capitalize; }
</style>
