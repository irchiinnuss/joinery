<script lang="ts">
  import { onMount } from "svelte";
  import type { Material, Mesh, MeshStandardMaterial, Object3D } from "three";
  import Icon from "../components/Icon.svelte";
  import { gltfBase } from "../lib/modelThumb";

  /** A 3D model (glTF/GLB): orbit and zoom, a neutral lit studio, wireframe.
   *  three.js loads with this component only (its own chunk). The camera shows on
   *  `data-camera` ("x,y,z;tx,ty,tz": position, then orbit target); `camera` puts one
   *  back (the preview's back stack). */
  let { url, camera: start = "", pick }: { url: string; camera?: string; pick?: (object: string, material?: string, slot?: number) => void } = $props();
  // Picking a part (chat context, a prototype): hover highlights an object or one
  // material slot of it; a click hands it to `pick`. Names are the glTF's own (the
  // art bible's object and material names; extras.joinery_name when the export has it).
  let picking = $state(false);
  let by = $state<"object" | "material">("object");
  let hovered = $state<{ object: string; material?: string; x: number; y: number } | null>(null);
  let host: HTMLDivElement | undefined = $state();
  let wire = $state(false);
  let status = $state("Loading the model…");
  let stats = $state("");
  let setWire: (on: boolean) => void = () => {};
  let reset: () => void = () => {};
  let stopPick: () => void = () => {};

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
        // ---- part picking ----
        const ray = new THREE.Raycaster();
        const ptr = new THREE.Vector2();
        const nameOf = (o: Object3D) => String((o.userData as { joinery_name?: string }).joinery_name ?? o.name ?? "");
        /** The object a mesh belongs to: a glTF node with several primitives is a group of meshes. */
        const objectOf = (m: Mesh): Object3D => (m.parent && m.parent !== model && m.parent.type === "Group" ? m.parent : m);
        let lit: { mesh: Mesh; was: Material | Material[] }[] = [];
        const unlight = () => { for (const l of lit) l.mesh.material = l.was; lit = []; };
        const light = (meshes: Mesh[]) => {
          unlight();
          for (const mesh of meshes) {
            const was = mesh.material;
            const glow = (Array.isArray(was) ? was[0] : was).clone() as MeshStandardMaterial;
            if (glow.emissive) { glow.emissive.set(0xc8a050); glow.emissiveIntensity = 0.75; }
            lit.push({ mesh, was });
            mesh.material = glow;
          }
        };
        const hit = (e: PointerEvent) => {
          const rect = renderer.domElement.getBoundingClientRect();
          ptr.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
          ray.setFromCamera(ptr, camera);
          const first = ray.intersectObject(model, true).find((h) => (h.object as Mesh).isMesh);
          return first ? { mesh: first.object as Mesh, rect } : null;
        };
        let down: { x: number; y: number } | null = null;
        const onMove = (e: PointerEvent) => {
          if (!picking) return;
          const h = hit(e);
          if (!h) { unlight(); hovered = null; return; }
          const obj = objectOf(h.mesh);
          const mat = (Array.isArray(h.mesh.material) ? h.mesh.material[0] : h.mesh.material) as Material;
          const meshes: Mesh[] = [];
          obj.traverse((o) => { const m = o as Mesh; if (m.isMesh && (by === "object" || m === h.mesh)) meshes.push(m); });
          light(meshes);
          const px = e.clientX - h.rect.left;
          hovered = { object: nameOf(obj) || "Object", material: by === "material" ? mat.name || "Material" : undefined, x: Math.max(0, Math.min(px, h.rect.width - 240)), y: e.clientY - h.rect.top };
          host!.dataset.hover = hovered.material ? `${hovered.object}/${hovered.material}` : hovered.object;
        };
        const onDown = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
        const onUp = (e: PointerEvent) => {
          if (!picking || !down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
          const h = hit(e);
          if (!h) return;
          const obj = objectOf(h.mesh);
          const mat = (Array.isArray(h.mesh.material) ? h.mesh.material[0] : h.mesh.material) as Material;
          const slot = obj === h.mesh ? 0 : obj.children.filter((c) => (c as Mesh).isMesh).indexOf(h.mesh);
          pick?.(nameOf(obj) || "Object", by === "material" ? mat.name || "Material" : undefined, by === "material" ? slot : undefined);
        };
        const onLeave = () => { unlight(); hovered = null; };
        renderer.domElement.addEventListener("pointermove", onMove);
        renderer.domElement.addEventListener("pointerdown", onDown);
        renderer.domElement.addEventListener("pointerup", onUp);
        renderer.domElement.addEventListener("pointerleave", onLeave);
        stopPick = () => { unlight(); hovered = null; };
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
  $effect(() => { if (!picking) stopPick(); });
</script>

<div class="model" class:picking bind:this={host} data-testid="model-viewer">
  {#if status}<p class="status">{status}</p>{/if}
  {#if hovered}<span class="hover-tag" style:left="{hovered.x + 14}px" style:top="{hovered.y + 14}px"><Icon name="layers" cls="sm" />{hovered.object}{#if hovered.material}<span class="hm"> · {hovered.material}</span>{/if}<span class="hk">click to add</span></span>{/if}
  {#if pick}
    <div class="picktools">
      <button class="toggle pickbtn" aria-pressed={picking} title="Pick a part to add to the chat" onclick={() => (picking = !picking)}><Icon name="crosshair" cls="sm" />Pick a part</button>
      {#if picking}
        <span class="seg" role="group" aria-label="Pick by"><button class:on={by === "object"} onclick={() => (by = "object")}>Object</button><button class:on={by === "material"} onclick={() => (by = "material")}>Material</button></span>
      {/if}
    </div>
  {/if}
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
  .model.picking :global(canvas) { cursor: crosshair; }
  .picktools { position: absolute; top: 40px; right: 8px; display: flex; gap: 8px; align-items: center; }
  .pickbtn[aria-pressed="true"] { background: var(--brass); color: var(--on-accent); }
  .seg { display: inline-flex; height: 24px; border-radius: var(--r-sm); overflow: hidden; background: color-mix(in srgb, var(--overlay) 70%, transparent); }
  .seg button { padding: 0 8px; font-size: 12px; color: var(--on-overlay); opacity: .7; }
  .seg button.on { opacity: 1; background: color-mix(in srgb, var(--on-overlay) 18%, transparent); }
  .hover-tag { position: absolute; z-index: 3; pointer-events: none; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text); border: 1px solid var(--brass); box-shadow: var(--shadow-md); font-size: 12px; font-weight: 500; white-space: nowrap; }
  .hover-tag .hm { color: var(--text-2); font-weight: 400; }
  .hover-tag .hk { color: var(--text-3); font-weight: 400; font-size: 11px; margin-left: 4px; }
  .stats { position: absolute; left: 8px; bottom: 8px; margin: 0; font-size: 12px; color: var(--on-viewport); background: color-mix(in srgb, var(--overlay) 70%, transparent); padding: 2px 8px; border-radius: var(--r-xs); }
</style>
