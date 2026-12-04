<script lang="ts" module>
  /** Live viewers (made and not yet disposed), for the tests: switching changes frees one. */
  const count = (d: number) => {
    const w = window as unknown as { __joineryOrbits?: number };
    w.__joineryOrbits = (w.__joineryOrbits ?? 0) + d;
  };
</script>

<script lang="ts">
  import { onMount, untrack } from "svelte";
  import type { Object3D } from "three";
  import { gltfBase } from "../lib/modelThumb";
  import type { AnimationClip } from "three";
  import { addFloorGrid, addStudioLights, disposeModel, easeView, fitOf, fittedView, placeFitted } from "../lib/modelStudio";
  import { reduced } from "../lib/motion";
  import { animState, createAnimator, frameClock, type Animator } from "../lib/modelAnim";
  import AnimationBar from "./AnimationBar.svelte";

  /** A change's model in the inspector, interactive: drag to orbit, scroll or pinch to
   *  zoom (clamped around the model), shift-drag, right-drag or two fingers to pan, a
   *  double-click to fit it again. The asset preview's studio (lib/modelStudio). With a
   *  Before model too, Before | After switch the model under one camera, so both are seen
   *  from the same place. The static render (`placeholder`) shows until the model is in;
   *  it draws only while something moves and the view is on screen; it never turns by
   *  itself. three.js loads with the first one. */
  let { after, before = null, placeholder = null, onfail }: { after: string | null; before?: string | null; placeholder?: string | null; onfail?: (url: string) => void } = $props();

  let host: HTMLDivElement | undefined = $state();
  let ready = $state(false);
  let failed = $state(false);
  // The viewer is made once per change (the inspector keys it): its first side is fixed.
  let side = $state<"after" | "before">(untrack(() => (after ? "after" : "before")));
  let show: (s: "after" | "before") => void = () => {};
  const both = $derived(!!after && !!before);
  // The shown model's animations (lib/modelAnim): its first clip, paused at frame 0.
  const anim = $state(animState());
  let animator = $state<Animator | null>(null);

  onMount(() => {
    let dead = false;
    let stop = () => {};
    count(1);
    void (async () => {
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      if (dead || !host) return;
      const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.domElement.className = "orbit-canvas";
      host.appendChild(renderer.domElement);
      const scene = new THREE.Scene();
      addStudioLights(THREE, scene);
      const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
      const controls = new OrbitControls(camera, renderer.domElement);
      // Damping eases a drag out; with reduced motion the view stops where you let go.
      controls.enableDamping = !reduced();
      controls.screenSpacePanning = true;

      // Draw on demand: while the camera moves (damping included) and the view is on screen.
      let frame = 0;
      let onScreen = true;
      const delta = frameClock();
      let cancelEase = () => {};
      const draw = () => {
        frame = 0;
        const dt = delta();
        const playing = animator?.tick(dt) ?? false;
        const moving = controls.update() || playing;
        renderer.render(scene, camera);
        if (moving && onScreen) frame = requestAnimationFrame(draw);
      };
      const request = () => {
        if (!frame && onScreen) {
          // A frame after a pause: the clock starts from now, not from the last frame.
          if (!animator || !anim.playing || delta() > 0.25) delta();
          frame = requestAnimationFrame(draw);
        }
      };
      const showCamera = () => {
        if (!host) return;
        const f = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z].map((n) => n.toFixed(4)).join(",");
        host.dataset.camera = `${f(camera.position)};${f(controls.target)}`;
        host.dataset.distance = camera.position.distanceTo(controls.target).toFixed(4);
      };
      const onChange = () => {
        showCamera();
        request();
      };
      controls.addEventListener("change", onChange);
      controls.addEventListener("start", request);
      const resize = () => {
        if (!host) return;
        const w = host.clientWidth, h = host.clientHeight;
        renderer.setSize(w, h, false);
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        request();
      };
      const ro = new ResizeObserver(resize);
      ro.observe(host);
      const io = new IntersectionObserver((e) => {
        onScreen = e.some((x) => x.isIntersecting);
        if (onScreen) request();
      });
      io.observe(host);
      resize();

      const models: Partial<Record<"after" | "before", Object3D>> = {};
      const clipsOf = new Map<Object3D, AnimationClip[]>();
      let fit = () => {};
      const onDouble = () => fit();
      renderer.domElement.addEventListener("dblclick", onDouble);
      stop = () => {
        cancelAnimationFrame(frame);
        cancelEase();
        animator?.dispose();
        ro.disconnect();
        io.disconnect();
        renderer.domElement.removeEventListener("dblclick", onDouble);
        controls.removeEventListener("change", onChange);
        controls.removeEventListener("start", request);
        controls.dispose();
        disposeModel(scene);
        renderer.dispose();
        renderer.forceContextLoss();
        renderer.domElement.remove();
      };
      try {
        const load = async (url: string | null) => {
          if (!url) return null;
          try {
            const g = await new GLTFLoader().setResourcePath(gltfBase(url)).loadAsync(url);
            clipsOf.set(g.scene, g.animations ?? []);
            return g.scene;
          } catch (e) {
            onfail?.(url);
            throw e;
          }
        };
        const [a, b] = await Promise.all([load(after), load(before).catch(() => null)]);
        if (dead) {
          for (const m of [a, b]) if (m) disposeModel(m);
          return;
        }
        if (a) models.after = a;
        if (b) models.before = b;
        for (const m of Object.values(models)) scene.add(m);
        if (!models.after && !models.before) throw new Error("no model");
        // One frame for both sides: the camera fits them together, so switching keeps it.
        const box = new THREE.Box3();
        for (const m of Object.values(models)) box.expandByObject(m);
        addFloorGrid(THREE, scene, box);
        const d = placeFitted(THREE, camera, controls.target, box);
        // Zoom stays around the model: from a fifth of the fit in to five times out.
        controls.minDistance = d * 0.2;
        controls.maxDistance = d * 5;
        controls.update();
        onChange();
        // A double-click eases back to the fit (300ms; at once with reduced motion).
        fit = () => {
          cancelEase();
          const damping = controls.enableDamping;
          controls.enableDamping = false;
          controls.update();
          controls.enableDamping = damping;
          cancelEase = easeView(camera, controls.target, fittedView(THREE, camera, box), () => { controls.update(); onChange(); }, 300, reduced());
        };
        host.dataset.fit = fitOf(THREE, camera, box).distance.toFixed(4);
        const animate = createAnimator(THREE, anim, request);
        animator = animate;
        let shown: Object3D | null = null;
        show = (s) => {
          if (models.after) models.after.visible = s === "after" || !models.before;
          if (models.before) models.before.visible = s === "before" || !models.after;
          const m = (s === "after" ? models.after : models.before) ?? models.after ?? models.before ?? null;
          if (m !== shown) {
            shown = m;
            animate.attach(m, m ? (clipsOf.get(m) ?? []) : []);
          }
          request();
        };
        show(side);
        ready = true;
        host.dataset.loaded = "true";
      } catch {
        if (!dead) failed = true;
      }
    })();
    return () => {
      dead = true;
      stop();
      count(-1);
    };
  });
  $effect(() => show(side));
</script>

<div class="orbit" class:ready class:failed data-testid="model-orbit">
  {#if placeholder}<img class="ph" src={placeholder} alt="" draggable="false" onerror={() => onfail?.(placeholder!)} />{/if}
  <div class="view" bind:this={host} role="img" aria-label="The changed model: drag to turn, scroll to zoom, double-click to fit" title="Drag to turn · scroll to zoom · shift-drag to pan · double-click to fit"></div>
  {#if ready}<div class="animbar" class:with-sides={both}><AnimationBar state={anim} anim={animator} compact /></div>{/if}
  {#if both}
    <div class="seg sm sides" class:raised={ready && anim.clips.length > 0} role="radiogroup" aria-label="Show">
      <button role="radio" aria-checked={side === "before"} onclick={() => (side = "before")}>Before</button>
      <button role="radio" aria-checked={side === "after"} onclick={() => (side = "after")}>After</button>
    </div>
  {:else}
    <span class="thumb-label" class:raised={ready && anim.clips.length > 0}>{after ? "After" : "Before"}</span>
  {/if}
</div>

<style>
  .orbit { position: absolute; inset: 0; }
  .ph, .view { position: absolute; inset: 0; width: 100%; height: 100%; }
  .ph { object-fit: contain; display: block; user-select: none; pointer-events: none; transition: opacity var(--t-med) var(--ease-out); }
  .view { opacity: 0; transition: opacity var(--t-med) var(--ease-out); }
  .view :global(canvas) { width: 100% !important; height: 100% !important; display: block; cursor: grab; touch-action: none; }
  .view :global(canvas:active) { cursor: grabbing; }
  /* The render stays under the model until it is in; then the live view takes over. */
  .ready .view { opacity: 1; }
  .ready .ph { opacity: 0; }
  .failed .view { display: none; }
  .sides { position: absolute; left: 8px; bottom: 8px; background: var(--overlay); }
  /* The animation row along the bottom (right of Before | After when the model has none). */
  .animbar { position: absolute; right: 8px; bottom: 8px; left: 8px; display: flex; justify-content: flex-end; pointer-events: none; }
  .animbar > :global(*) { pointer-events: auto; }
  .animbar :global(.anim) { flex: 1; }
  .sides.raised, .thumb-label.raised { bottom: 48px; }
  .sides button { color: var(--on-overlay); }
  .sides button[aria-checked="true"] { background: color-mix(in srgb, var(--on-overlay) 18%, transparent); color: var(--on-overlay); }
</style>
