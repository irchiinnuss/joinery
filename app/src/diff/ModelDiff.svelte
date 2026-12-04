<script lang="ts">
  // A model's Before and After side by side, in the preview's neutral studio.
  // Orbiting either view turns both: the two cameras stay as one.
  import { onMount } from "svelte";
  import type { Material, Mesh, Object3D } from "three";
  import { gltfBase } from "../lib/modelThumb";

  let { before, after }: { before: string | null; after: string | null } = $props();
  let hosts: (HTMLDivElement | undefined)[] = $state([]);
  let status = $state(["", ""]);
  let stats = $state(["", ""]);
  let reset: () => void = () => {};
  const sides = $derived([{ url: before, label: "Before" }, { url: after, label: "After" }]);

  onMount(() => {
    let stop = () => {};
    let gone = false;
    void (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      if (gone) return;
      type View = { renderer: InstanceType<typeof THREE.WebGLRenderer>; scene: InstanceType<typeof THREE.Scene>; camera: InstanceType<typeof THREE.PerspectiveCamera>; controls: InstanceType<typeof OrbitControls>; host: HTMLDivElement };
      const views: View[] = [];
      for (const host of hosts) {
        if (!host) continue;
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        host.appendChild(renderer.domElement);
        const scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
        const key = new THREE.DirectionalLight(0xffffff, 2.2);
        key.position.set(3, 5, 4);
        scene.add(key);
        const rim = new THREE.DirectionalLight(0xffffff, 0.8);
        rim.position.set(-4, 2, -3);
        scene.add(rim);
        const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
        const controls = new OrbitControls(camera, renderer.domElement);
        views.push({ renderer, scene, camera, controls, host });
      }
      let dirty = true;
      let frame = 0;
      // One orbit for both: whichever view moves, the other copies its camera.
      let syncing = false;
      for (const v of views) {
        v.controls.addEventListener("change", () => {
          if (syncing) return;
          syncing = true;
          for (const o of views) {
            if (o === v) continue;
            o.camera.position.copy(v.camera.position);
            o.camera.quaternion.copy(v.camera.quaternion);
            o.controls.target.copy(v.controls.target);
            o.controls.update();
          }
          syncing = false;
          dirty = true;
        });
      }
      const resize = () => {
        for (const v of views) {
          const w = v.host.clientWidth, h = v.host.clientHeight;
          v.renderer.setSize(w, h, false);
          v.camera.aspect = w / Math.max(1, h);
          v.camera.updateProjectionMatrix();
        }
        dirty = true;
      };
      const ro = new ResizeObserver(resize);
      views.forEach((v) => ro.observe(v.host));
      resize();
      const loop = () => {
        if (dirty) {
          dirty = false;
          for (const v of views) v.renderer.render(v.scene, v.camera);
        }
        frame = requestAnimationFrame(loop);
      };
      stop = () => {
        cancelAnimationFrame(frame);
        ro.disconnect();
        for (const v of views) {
          v.controls.dispose();
          v.renderer.dispose();
          v.renderer.domElement.remove();
        }
      };
      // Both models framed by the bigger of the two, so a size change shows.
      const box = new THREE.Box3();
      const loaded: (Object3D | null)[] = [null, null];
      const urls = [before, after];
      await Promise.all(
        views.map(async (v, i) => {
          const url = urls[i];
          if (!url) return;
          status[i] = "Loading the model…";
          try {
            const gltf = await new GLTFLoader().setResourcePath(gltfBase(url)).loadAsync(url);
            v.scene.add(gltf.scene);
            loaded[i] = gltf.scene;
            box.union(new THREE.Box3().setFromObject(gltf.scene));
            let tris = 0, meshes = 0;
            gltf.scene.traverse((o) => {
              const mesh = o as Mesh;
              if (mesh.isMesh) {
                meshes++;
                const g = mesh.geometry;
                tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
              }
            });
            stats[i] = `${meshes} ${meshes === 1 ? "mesh" : "meshes"} · ${Math.round(tris).toLocaleString()} triangles`;
            status[i] = "";
            v.host.dataset.loaded = "true";
          } catch (e) {
            status[i] = `The model couldn't be shown: ${e instanceof Error ? e.message : e}`;
          }
        }),
      );
      if (gone) return stop();
      if (!box.isEmpty()) {
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        const radius = Math.max(size.x, size.y, size.z) || 1;
        views.forEach((v, i) => {
          if (!loaded[i]) return;
          const grid = new THREE.GridHelper(radius * 4, 16, 0x888888, 0x555555);
          (grid.material as Material).transparent = true;
          (grid.material as Material).opacity = 0.35;
          grid.position.y = box.min.y;
          v.scene.add(grid);
        });
        const sphere = size.length() / 2 || 1;
        reset = () => {
          for (const v of views) {
            const vf = THREE.MathUtils.degToRad(v.camera.fov) / 2;
            const hf = Math.atan(Math.tan(vf) * v.camera.aspect);
            const dist = (sphere / Math.sin(Math.min(vf, hf))) * 1.05;
            const dir = new THREE.Vector3(1.4, 0.9, 1.8).normalize();
            v.camera.position.copy(centre).addScaledVector(dir, dist);
            v.controls.target.copy(centre);
            v.controls.update();
          }
          dirty = true;
        };
        reset();
      }
      loop();
    })();
    return () => {
      gone = true;
      stop();
    };
  });
</script>

<div class="mdiff" data-testid="model-diff">
  {#each sides as s, i (s.label)}
    <div class="view" bind:this={hosts[i]} data-side={s.label.toLowerCase()}>
      <span class="thumb-label">{s.label}</span>
      {#if !s.url}<p class="status">{i === 0 ? "No Before: the change made this model." : "No After: the change removed this model, or it isn't kept any more."}</p>
      {:else if status[i]}<p class="status">{status[i]}</p>{/if}
      {#if stats[i]}<p class="stats">{stats[i]}</p>{/if}
    </div>
  {/each}
  <button class="btn sm reset" onclick={() => reset()}>Reset view</button>
</div>

<style>
  .mdiff { position: relative; display: grid; grid-template-columns: 1fr 1fr; gap: 1px; height: 100%; min-height: 280px; background: var(--line); }
  .view { position: relative; overflow: hidden; background: radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--viewport), #fff 14%), var(--viewport)); min-height: 0; }
  .view :global(canvas) { width: 100% !important; height: 100% !important; display: block; cursor: grab; }
  .view .thumb-label { left: 8px; top: 8px; z-index: 1; }
  .status { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: var(--on-viewport-2); font-size: 13px; padding: 16px; text-align: center; }
  .stats { position: absolute; left: 8px; bottom: 8px; margin: 0; font-size: 12px; color: var(--on-viewport); background: color-mix(in srgb, var(--overlay) 70%, transparent); padding: 2px 8px; border-radius: var(--r-xs); }
  .reset { position: absolute; top: 8px; right: 8px; }
</style>
