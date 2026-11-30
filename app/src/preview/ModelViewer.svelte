<script lang="ts">
  import { onMount } from "svelte";
  import type { Material, Mesh, MeshStandardMaterial } from "three";
  import { gltfBase } from "../lib/modelThumb";

  /** A 3D model (glTF/GLB): orbit and zoom, a neutral lit studio, wireframe.
   *  three.js loads with this component only (its own chunk). The camera shows on
   *  `data-camera` ("x,y,z;tx,ty,tz": position, then orbit target); `camera` puts one
   *  back (the preview's back stack). */
  let { url, camera: start = "" }: { url: string; camera?: string } = $props();
  let host: HTMLDivElement | undefined = $state();
  let wire = $state(false);
  let status = $state("Loading the model…");
  let stats = $state("");
  let setWire: (on: boolean) => void = () => {};
  let reset: () => void = () => {};

  onMount(() => {
    // Gone before a load came back (another asset picked): drop what it made.
    let dead = false;
    let stop = () => {};
    void (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      if (dead || !host) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      host.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      // A neutral studio: soft sky/ground fill, a key and a rim light, a floor grid.
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(3, 5, 4);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xffffff, 0.8);
      rim.position.set(-4, 2, -3);
      scene.add(rim);
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      const showCamera = () => {
        if (!host) return;
        const f = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => n.toFixed(4)).join(",");
        host.dataset.camera = `${f(camera.position)};${f(controls.target)}`;
      };
      controls.addEventListener("change", showCamera);
      const resize = () => {
        if (!host) return;
        const w = host.clientWidth, h = host.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      resize();
      let frame = 0;
      const loop = () => {
        controls.update();
        renderer.render(scene, camera);
        frame = requestAnimationFrame(loop);
      };
      const dispose = (root: { traverse: (fn: (o: unknown) => void) => void }) =>
        root.traverse((o) => {
          const mesh = o as Mesh;
          if (!mesh.isMesh) return;
          mesh.geometry?.dispose();
          for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
            for (const v of Object.values(m ?? {})) if (v && typeof v === "object" && (v as { isTexture?: boolean }).isTexture) (v as { dispose: () => void }).dispose();
            m?.dispose();
          }
        });
      stop = () => {
        cancelAnimationFrame(frame);
        ro.disconnect();
        controls.removeEventListener("change", showCamera);
        controls.dispose();
        dispose(scene);
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      };
      try {
        const gltf = await new GLTFLoader().setResourcePath(gltfBase(url)).loadAsync(url);
        if (dead) {
          dispose(gltf.scene);
          return;
        }
        const model = gltf.scene;
        scene.add(model);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const centre = box.getCenter(new THREE.Vector3());
        const radius = Math.max(size.x, size.y, size.z) || 1;
        const grid = new THREE.GridHelper(radius * 4, 16, 0x888888, 0x555555);
        (grid.material as Material).transparent = true;
        (grid.material as Material).opacity = 0.35;
        grid.position.y = box.min.y;
        scene.add(grid);
        // Fit the bounding sphere in both the vertical and horizontal field of view.
        const sphere = size.length() / 2 || 1;
        reset = () => {
          const v = THREE.MathUtils.degToRad(camera.fov) / 2;
          const h = Math.atan(Math.tan(v) * camera.aspect);
          const dist = (sphere / Math.sin(Math.min(v, h))) * 1.05;
          const dir = new THREE.Vector3(1.4, 0.9, 1.8).normalize();
          camera.position.copy(centre).addScaledVector(dir, dist);
          controls.target.copy(centre);
          controls.update();
          showCamera();
        };
        reset();
        // The view the user left, put back (the preview's back stack).
        const back = /^([-\d.e]+),([-\d.e]+),([-\d.e]+);([-\d.e]+),([-\d.e]+),([-\d.e]+)$/.exec(start);
        if (back) {
          const n = back.slice(1).map(Number);
          camera.position.set(n[0], n[1], n[2]);
          controls.target.set(n[3], n[4], n[5]);
          controls.update();
        }
        showCamera();
        let tris = 0, meshes = 0;
        const materials: Material[] = [];
        model.traverse((o) => {
          const mesh = o as Mesh;
          if (mesh.isMesh) {
            meshes++;
            const g = mesh.geometry;
            tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
            for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.push(m);
          }
        });
        setWire = (on) => materials.forEach((m) => ((m as MeshStandardMaterial).wireframe = on));
        stats = `${meshes} ${meshes === 1 ? "mesh" : "meshes"} · ${Math.round(tris).toLocaleString()} triangles · ${size.x.toFixed(2)} × ${size.y.toFixed(2)} × ${size.z.toFixed(2)} m`;
        status = "";
        host.dataset.loaded = "true";
      } catch (e) {
        if (dead) return;
        status = `The model couldn't be shown: ${e instanceof Error ? e.message : e}`;
      }
      loop();
    })();
    return () => {
      dead = true;
      stop();
    };
  });
  $effect(() => setWire(wire));
</script>

<div class="model" bind:this={host} data-testid="model-viewer">
  {#if status}<p class="status">{status}</p>{/if}
  <div class="tools">
    <label class="toggle"><input type="checkbox" bind:checked={wire} aria-label="Wireframe" />Wireframe</label>
    <button class="btn sm" onclick={() => reset()}>Reset view</button>
  </div>
  {#if stats}<p class="stats">{stats}</p>{/if}
</div>

<style>
  .model { position: relative; width: 100%; height: 100%; min-height: 240px; /* A studio: one tone shift inside the neutral viewport, from the tokens. */
    background: radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--viewport), #fff 14%), var(--viewport)); overflow: hidden; border-radius: inherit; }
  .model :global(canvas) { width: 100% !important; height: 100% !important; display: block; cursor: grab; }
  .status { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: var(--on-viewport-2); font-size: 13px; padding: 16px; text-align: center; }
  .tools { position: absolute; top: 8px; right: 8px; display: flex; gap: 8px; align-items: center; }
  .toggle { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 70%, transparent); color: var(--on-overlay); font-size: 12px; }
  .stats { position: absolute; left: 8px; bottom: 8px; margin: 0; font-size: 12px; color: var(--on-viewport); background: color-mix(in srgb, var(--overlay) 70%, transparent); padding: 2px 8px; border-radius: var(--r-xs); }
</style>
