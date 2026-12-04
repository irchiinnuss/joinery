<script lang="ts">
  import FormCheck from "../components/FormCheck.svelte";
  import { onMount } from "svelte";
  import type { Material, Mesh, MeshStandardMaterial, Object3D } from "three";
  import Icon from "../components/Icon.svelte";
  import { gltfBase } from "../lib/modelThumb";
  import { addFloorGrid, addStudioLights, disposeModel, easeView, fittedView, placeFitted, wireOverlay } from "../lib/modelStudio";
  import { animState, createAnimator, type Animator } from "../lib/modelAnim";
  import { reduced } from "../lib/motion";
  import AnimationBar from "../components/AnimationBar.svelte";

  /** A 3D model (glTF/GLB): orbit and zoom, a neutral lit studio, a wireframe overlay
   *  (dark edges over the shaded model, as Blender draws it), Reset view easing the
   *  camera back, and the model's animations (lib/modelAnim).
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
  let cancelEase: () => void = () => {};
  let stopPick: () => void = () => {};
  const anim = $state(animState());
  let animator = $state<Animator | null>(null);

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
      // A neutral studio (lib/modelStudio, shared with the inspector's viewer), a floor grid.
      addStudioLights(THREE, scene);
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      const showCamera = () => {
        if (!host) return;
        const f = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => n.toFixed(4)).join(",");
        host.dataset.camera = `${f(camera.position)};${f(controls.target)}`;
      };
      let frame = 0;
      let lastFrame: number | undefined;
      let onScreen = true;
      const requestDraw = () => {
        if (dead || !onScreen || document.hidden || frame) return;
        frame = requestAnimationFrame(draw);
      };
      const draw = (time: number) => {
        const playing = animator?.tick(lastFrame === undefined ? 0 : (time - lastFrame) / 1000) ?? false;
        const moving = controls.update();
        renderer.render(scene, camera);
        frame = 0;
        lastFrame = playing ? time : undefined;
        if (playing || moving) requestDraw();
      };
      const onChange = () => {
        showCamera();
        requestDraw();
      };
      controls.addEventListener("change", onChange);
      const resize = () => {
        if (!host) return;
        const w = host.clientWidth, h = host.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        requestDraw();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      const updateVisibility = () => {
        if (onScreen && !document.hidden) requestDraw();
        else {
          cancelAnimationFrame(frame);
          frame = 0;
          lastFrame = undefined;
        }
      };
      const io = new IntersectionObserver(([entry]) => {
        onScreen = entry.isIntersecting;
        updateVisibility();
      });
      io.observe(host);
      document.addEventListener("visibilitychange", updateVisibility);
      resize();
      const dispose = disposeModel;
      stop = () => {
        cancelAnimationFrame(frame);
        cancelEase();
        stopPick();
        animator?.dispose();
        ro.disconnect();
        io.disconnect();
        document.removeEventListener("visibilitychange", updateVisibility);
        controls.removeEventListener("change", onChange);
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
        addFloorGrid(THREE, scene, box);
        // Fit the bounding sphere in both the vertical and horizontal field of view.
        placeFitted(THREE, camera, controls.target, box);
        controls.update();
        showCamera();
        // Reset view eases the camera back to that fit (300ms; at once with reduced motion).
        reset = () => {
          cancelEase();
          // A drag's leftover drift ends first, so it doesn't fight the ease.
          controls.enableDamping = false;
          controls.update();
          controls.enableDamping = true;
          const to = fittedView(THREE, camera, box);
          host!.dataset.resetting = "true";
          cancelEase = easeView(camera, controls.target, to, () => {
            controls.update();
            showCamera();
            requestDraw();
            if (camera.position.distanceTo(to.position) < 1e-6 && host) delete host.dataset.resetting;
          }, 300, reduced());
        };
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
        void materials;
        const toggleWire = wireOverlay(THREE, model);
        setWire = (on) => {
          toggleWire(on);
          requestDraw();
        };
        setWire(wire);
        // Its animations: the first clip, paused at frame 0.
        const a = createAnimator(THREE, anim, requestDraw);
        a.attach(model, gltf.animations ?? []);
        animator = a;
        // ---- part picking ----
        const ray = new THREE.Raycaster();
        const ptr = new THREE.Vector2();
        const nameOf = (o: Object3D) => String((o.userData as { joinery_name?: string }).joinery_name ?? o.name ?? "");
        /** The object a mesh belongs to: a glTF node with several primitives is a group of meshes. */
        const objectOf = (m: Mesh): Object3D => (m.parent && m.parent !== model && m.parent.type === "Group" ? m.parent : m);
        let target: Object3D | null = null;
        let singleMesh = false;
        const lit = new Map<Mesh, { was: Material | Material[]; glow: Material }>();
        const unlight = () => {
          if (!target) return;
          for (const [mesh, { was, glow }] of lit) {
            mesh.material = was;
            glow.dispose();
          }
          lit.clear();
          target = null;
          requestDraw();
        };
        const light = (next: Object3D, single: boolean) => {
          if (target === next && single === singleMesh) return;
          unlight();
          target = next;
          singleMesh = single;
          const apply = (o: Object3D) => {
            const mesh = o as Mesh;
            if (!mesh.isMesh || mesh.userData.wireTwin) return;
            const was = mesh.material;
            const glow = (Array.isArray(was) ? was[0] : was).clone() as MeshStandardMaterial;
            if (glow.emissive) { glow.emissive.set(0xc8a050); glow.emissiveIntensity = 0.75; }
            lit.set(mesh, { was, glow });
            mesh.material = glow;
          };
          if (single) apply(next);
          else next.traverse(apply);
          requestDraw();
        };
        const materialOf = (mesh: Mesh) => {
          const material = lit.get(mesh)?.was ?? mesh.material;
          return Array.isArray(material) ? material[0] : material;
        };
        const hit = (e: PointerEvent) => {
          const rect = renderer.domElement.getBoundingClientRect();
          ptr.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
          ray.setFromCamera(ptr, camera);
          const first = ray.intersectObject(model, true).find((h) => (h.object as Mesh).isMesh && !h.object.userData.wireTwin);
          return first ? { mesh: first.object as Mesh, rect } : null;
        };
        let down: { x: number; y: number } | null = null;
        const onMove = (e: PointerEvent) => {
          if (!picking) return;
          const h = hit(e);
          if (!h) { unlight(); hovered = null; return; }
          const obj = objectOf(h.mesh);
          const mat = materialOf(h.mesh);
          light(by === "object" ? obj : h.mesh, by === "material");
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
          const mat = materialOf(h.mesh);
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
      requestDraw();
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
        <span class="pickby" role="group" aria-label="Pick by"><button aria-pressed={by === "object"} onclick={() => (by = "object")}>Object</button><button aria-pressed={by === "material"} onclick={() => (by = "material")}>Material</button></span>
      {/if}
    </div>
  {/if}
  <div class="tools">
    <label class="toggle"><FormCheck bind:checked={wire} aria-label="Wireframe" />Wireframe</label>
    <button class="btn sm" onclick={() => reset()}>Reset view</button>
  </div>
  {#if stats}<p class="stats" class:has-anim={anim.clips.length > 0}>{stats}</p>{/if}
  {#if status === ""}<div class="animbar"><AnimationBar state={anim} anim={animator} /></div>{/if}
</div>

<style>
  .model { position: relative; width: 100%; height: 100%; min-height: 240px; /* A studio: one tone shift inside the neutral viewport, from the tokens. */
    background: radial-gradient(circle at 50% 40%, color-mix(in srgb, var(--viewport), #fff 14%), var(--viewport)); overflow: hidden; border-radius: inherit; }
  .model :global(canvas) { width: 100% !important; height: 100% !important; display: block; cursor: grab; }
  .status { position: absolute; inset: 0; margin: 0; display: grid; place-items: center; color: var(--on-viewport-2); font-size: 13px; padding: 16px; text-align: center; }
  .tools { position: absolute; top: 8px; right: 8px; display: flex; gap: 8px; align-items: center; }
  .toggle { display: inline-flex; align-items: center; gap: 6px; height: 24px; line-height: 1; padding: 0 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 70%, transparent); color: var(--on-overlay); font-size: 12px; }
  .model.picking :global(canvas) { cursor: crosshair; }
  .picktools { position: absolute; top: 40px; right: 8px; display: flex; gap: 8px; align-items: center; }
  .pickbtn[aria-pressed="true"] { background: var(--brass); color: var(--on-accent); }
  /* The overlay controls are one 24px row, centred: Pick a part and Object | Material. */
  .pickby { display: inline-flex; align-items: stretch; height: 24px; border-radius: var(--r-sm); overflow: hidden; background: color-mix(in srgb, var(--overlay) 70%, transparent); }
  .pickby button { display: inline-flex; align-items: center; height: 100%; padding: 0 8px; font-size: 12px; line-height: 1; color: var(--on-overlay); opacity: .7; transition: opacity var(--t-fast), background var(--t-fast); }
  .pickby button:hover { opacity: 1; }
  .pickby button[aria-pressed="true"] { opacity: 1; background: color-mix(in srgb, var(--on-overlay) 18%, transparent); }
  .hover-tag { position: absolute; z-index: 3; pointer-events: none; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text); border: 1px solid var(--brass); box-shadow: var(--shadow-md); font-size: 12px; font-weight: 500; white-space: nowrap; }
  .hover-tag .hm { color: var(--text-2); font-weight: 400; }
  .hover-tag .hk { color: var(--text-3); font-weight: 400; font-size: 11px; margin-left: 4px; }
  /* The animation row along the bottom; the stats sit above it. */
  .animbar { position: absolute; left: 8px; right: 8px; bottom: 8px; display: flex; justify-content: flex-start; }
  .animbar :global(.anim) { flex: 1; }
  .stats { position: absolute; left: 8px; bottom: 40px; margin: 0; font-size: 12px; color: var(--on-viewport); background: color-mix(in srgb, var(--overlay) 70%, transparent); padding: 2px 8px; border-radius: var(--r-xs); }
  .stats.has-anim { bottom: 68px; }
</style>
