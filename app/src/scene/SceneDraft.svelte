<script lang="ts">
  import { onMount } from "svelte";
  import type { Mesh, Object3D } from "three";
  import { fileUrl, readText } from "../lib/api";
  import { app } from "../lib/store.svelte";
  import { DraftReader, isCall, isRes, type DraftNode, type Res, type Value } from "./draft";
  import { pick, scene, sceneName } from "./state.svelte";

  /** The draft view: the scene as the app can draw it by itself with three.js, for an
   *  install without Joinery's Godot editor (stock Godot can't draw hidden). Models,
   *  primitive meshes, CSG shapes, lights and plain materials only; SceneView says so in
   *  a banner. Look and pick only: nothing is moved here. */
  let { path }: { path: string } = $props();
  let host: HTMLDivElement | undefined = $state();
  let status = $state<"loading" | "ready" | "empty" | "failed">("loading");
  let pickNode: (node: string) => void = () => {};

  const num = (v: unknown, d: number) => (typeof v === "number" ? v : d);
  const vec = (v: unknown, d: number[]) => (isCall(v, "Vector3") || isCall(v, "Vector2") ? (v.a as number[]) : d);

  onMount(() => {
    let dispose = () => {};
    let gone = false;
    void (async () => {
      const project = app.project?.path;
      if (!project || !host) return;
      const THREE = await import("three");
      const { OrbitControls } = await import("three/examples/jsm/controls/OrbitControls.js");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      const reader = new DraftReader((p) => readText(project, p).catch(() => null));
      const tree = await reader.expand(path);
      if (gone || !host) return;
      if (!tree) return void (status = "failed");

      const renderer = new THREE.WebGLRenderer({ antialias: true });
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.shadowMap.enabled = true;
      host.appendChild(renderer.domElement);
      const world = new THREE.Scene();
      world.background = new THREE.Color(0x2e3034);
      const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 2000);
      const loader = new GLTFLoader();
      const pending: Promise<unknown>[] = [];
      let hasLight = false;
      let hasWorld = false;
      let drawn = 0;
      const colour = (v: unknown, d = [1, 1, 1]) => { const a = isCall(v, "Color") ? (v.a as number[]) : d; return new THREE.Color().setRGB(a[0], a[1], a[2], THREE.SRGBColorSpace); };
      const material = (res: Value | Res | undefined) => {
        if (!isRes(res) || res.res !== "sub" || !/StandardMaterial3D|ORMMaterial3D/.test(res.type)) return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
        const p = res.props ?? {};
        const m = new THREE.MeshStandardMaterial({ color: colour(p.albedo_color), roughness: num(p.roughness, 1), metalness: num(p.metallic, 0) });
        if (p.emission_enabled === true) m.emissive = colour(p.emission, [0, 0, 0]);
        return m;
      };
      const geometry = (mesh: Res) => {
        const p = mesh.props ?? {};
        switch (mesh.type) {
          case "BoxMesh": { const s = vec(p.size, [1, 1, 1]); return new THREE.BoxGeometry(s[0], s[1], s[2]); }
          case "SphereMesh": { const r = num(p.radius, 0.5); const g = new THREE.SphereGeometry(r, 32, 16); g.scale(1, num(p.height, 1) / (2 * r), 1); return g; }
          case "CylinderMesh": return new THREE.CylinderGeometry(num(p.top_radius, 0.5), num(p.bottom_radius, 0.5), num(p.height, 2), 32);
          case "CapsuleMesh": { const r = num(p.radius, 0.5); return new THREE.CapsuleGeometry(r, Math.max(0, num(p.height, 2) - 2 * r), 8, 24); }
          case "PlaneMesh": { const s = vec(p.size, [2, 2]); const g = new THREE.PlaneGeometry(s[0], s[1]); g.rotateX(-Math.PI / 2); return g; }
          case "QuadMesh": { const s = vec(p.size, [1, 1]); return new THREE.PlaneGeometry(s[0], s[1]); }
          default: return null;
        }
      };
      /** `owned`: the path of the node the open scene itself holds, picked for anything under it. */
      const build = (node: DraftNode, parent: Object3D, nodePath: string, owned: string, inside: boolean) => {
        let object: Object3D = new THREE.Group();
        const p = node.props;
        const mine = inside ? owned : nodePath;
        if (node.type === "Model" && node.model) {
          const holder = object;
          pending.push(loader.loadAsync(fileUrl(project, node.model)).then((gltf) => {
            drawn++;
            gltf.scene.traverse((o) => { o.userData.node = mine; if ((o as Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
            holder.add(gltf.scene);
          }).catch(() => {}));
        } else if (node.type === "MeshInstance3D" && isRes(p.mesh) && p.mesh.res === "sub") {
          const g = geometry(p.mesh);
          if (g) { object = new THREE.Mesh(g, material(p.material_override ?? p["surface_material_override/0"] ?? p.mesh.props?.material)); object.castShadow = object.receiveShadow = true; drawn++; }
        } else if (/^CSG(Box|Cylinder|Sphere)3D$/.test(node.type)) {
          const s = vec(p.size, [1, 1, 1]);
          const g = node.type === "CSGBox3D" ? new THREE.BoxGeometry(s[0], s[1], s[2]) : node.type === "CSGCylinder3D" ? new THREE.CylinderGeometry(num(p.radius, 0.5), num(p.radius, 0.5), num(p.height, 2), 24) : new THREE.SphereGeometry(num(p.radius, 0.5), 24, 12);
          object = new THREE.Mesh(g, material(p.material));
          object.castShadow = object.receiveShadow = true;
          if (p.operation) object.visible = false;
          else drawn++;
        } else if (node.type === "DirectionalLight3D") {
          hasLight = true;
          const light = new THREE.DirectionalLight(colour(p.light_color), num(p.light_energy, 1) * 2.2);
          light.target.position.set(0, 0, -1);
          object.add(light, light.target);
        } else if (node.type === "OmniLight3D") {
          hasLight = true;
          object = new THREE.PointLight(colour(p.light_color), num(p.light_energy, 1) * 6, num(p.omni_range, 5), 1);
        } else if (node.type === "WorldEnvironment") {
          hasWorld = true;
          const env = isRes(p.environment) ? p.environment.props : undefined;
          const skyRes = env && isRes(env.sky) ? env.sky.props?.sky_material : undefined;
          const sky = isRes(skyRes) ? skyRes.props : undefined;
          world.background = colour(sky?.sky_horizon_color, [0.6463, 0.6558, 0.6708]);
          world.add(new THREE.HemisphereLight(colour(sky?.sky_top_color, [0.385, 0.454, 0.55]), colour(sky?.ground_bottom_color, [0.2, 0.169, 0.133]), num(env?.ambient_light_energy, 1) * 1.6));
        }
        object.name = node.name;
        object.userData.node = mine;
        const t = p.transform;
        if (isCall(t, "Transform3D") && t.a.length === 12) {
          const a = t.a as number[];
          // Godot writes the basis row by row, then the origin.
          new THREE.Matrix4().set(a[0], a[1], a[2], a[9], a[3], a[4], a[5], a[10], a[6], a[7], a[8], a[11], 0, 0, 0, 1).decompose(object.position, object.quaternion, object.scale);
        }
        if (p.visible === false) object.visible = false;
        parent.add(object);
        // What a placed scene brings is picked as that one node.
        const within = inside || !!node.scene || node.type === "Model";
        for (const child of node.children) build(child, object, nodePath === "." ? child.name : `${nodePath}/${child.name}`, within ? mine : "", within);
      };
      build({ ...tree, scene: undefined }, world, ".", ".", false);
      await Promise.all(pending);
      if (gone) return renderer.dispose();
      if (!hasLight) {
        const sun = new THREE.DirectionalLight(0xffffff, 2.2);
        sun.position.set(12, 24, 18);
        world.add(sun);
      }
      if (!hasWorld) world.add(new THREE.AmbientLight(new THREE.Color(0.75, 0.78, 0.82), 1.4));

      world.updateMatrixWorld(true);
      // A level's ground can be hundreds of metres: frame the things, not the plane under them.
      const boxes: InstanceType<typeof THREE.Box3>[] = [];
      world.traverse((o) => { if ((o as Mesh).isMesh && o.visible) boxes.push(new THREE.Box3().setFromObject(o)); });
      const sizes = boxes.map((b) => b.getSize(new THREE.Vector3()).length()).sort((a, b) => a - b);
      const limit = sizes.length >= 24 ? sizes[Math.floor(sizes.length * 0.95)] * 4 : Infinity;
      const box = new THREE.Box3();
      for (const b of boxes) if (b.getSize(new THREE.Vector3()).length() <= limit) box.union(b);
      if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 2, 1));
      const centre = box.getCenter(new THREE.Vector3());
      const radius = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.05);
      const distance = radius / Math.sin(THREE.MathUtils.degToRad(25));
      const yaw = THREE.MathUtils.degToRad(35);
      const pitch = THREE.MathUtils.degToRad(-28);
      camera.near = Math.max(distance * 0.01, 0.01);
      camera.far = distance * 40;
      camera.position.copy(centre).add(new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance));
      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(centre);
      controls.update();
      let queued = false;
      const draw = () => { queued = false; renderer.render(world, camera); };
      const ask = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
      controls.addEventListener("change", ask);
      const fitSize = () => {
        if (!host) return;
        const r = host.getBoundingClientRect();
        renderer.setSize(Math.max(1, r.width), Math.max(1, r.height), false);
        camera.aspect = Math.max(1, r.width) / Math.max(1, r.height);
        camera.updateProjectionMatrix();
        ask();
      };
      const observer = new ResizeObserver(fitSize);
      observer.observe(host);
      fitSize();
      // A click picks the node of the open scene under the pointer.
      const ray = new THREE.Raycaster();
      let pressed = { x: 0, y: 0 };
      const onDown = (e: PointerEvent) => { pressed = { x: e.clientX, y: e.clientY }; };
      const onUp = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > 4 || !host) return;
        const r = host.getBoundingClientRect();
        ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
        const hit = ray.intersectObjects(world.children, true).find((h) => h.object.visible);
        pickNode(typeof hit?.object.userData.node === "string" ? hit.object.userData.node : "");
      };
      renderer.domElement.addEventListener("pointerdown", onDown);
      renderer.domElement.addEventListener("pointerup", onUp);
      status = drawn ? "ready" : "empty";
      dispose = () => {
        observer.disconnect();
        controls.dispose();
        renderer.dispose();
        renderer.domElement.remove();
      };
    })().catch(() => { status = "failed"; });
    pickNode = (node) => void pick(node);
    return () => { gone = true; dispose(); };
  });
</script>

<div class="draft" bind:this={host} data-testid="scene-draft" data-state={status} role="img" aria-label="{sceneName(path)}: a draft drawn without Godot">
  {#if status !== "ready"}
    <div class="note" role="status">
      {#if status === "loading"}<span class="spinner" aria-hidden="true"></span><p>Drawing a draft of {sceneName(path)}</p>
      {:else if status === "empty"}<p>Nothing in {sceneName(path)} can be drawn without Godot{scene.info?.built_by ? `: ${sceneName(scene.info.built_by)} builds it when the game starts` : ""}.</p>
      {:else}<p>{sceneName(path)} couldn't be read.</p>{/if}
    </div>
  {/if}
</div>

<style>
  .draft { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--viewport); color: var(--on-viewport); overflow: hidden; }
  .draft :global(canvas) { position: absolute; inset: 0; width: 100% !important; height: 100% !important; display: block; cursor: grab; }
  .note { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(380px, calc(100% - 48px)); display: grid; justify-items: center; gap: 8px; text-align: center; font-size: 13px; color: var(--on-viewport-2); }
  .note p { margin: 0; }
</style>
