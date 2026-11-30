// The neutral lit studio every interactive 3D view shares (the asset preview's
// ModelViewer and the inspector's ModelOrbit), so a model looks the same in both:
// a soft sky/ground fill, a key and a rim light, a faint floor grid, and a camera
// fitted to the model's bounding sphere from the same three-quarter direction.
// three.js is passed in (each view imports it lazily, in its own chunk).
import type * as T from "three";

type Three = typeof T;

/** A soft sky/ground fill, a key and a rim light. */
export function addStudioLights(THREE: Three, scene: T.Scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-4, 2, -3);
  scene.add(rim);
}

/** A faint grid on the floor under `box`. */
export function addFloorGrid(THREE: Three, scene: T.Scene, box: T.Box3) {
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) || 1;
  const grid = new THREE.GridHelper(radius * 4, 16, 0x888888, 0x555555);
  (grid.material as T.Material).transparent = true;
  (grid.material as T.Material).opacity = 0.35;
  grid.position.y = box.min.y;
  scene.add(grid);
  return grid;
}

/** The distance that fits `box`'s bounding sphere in both fields of view, and its centre. */
export function fitOf(THREE: Three, camera: T.PerspectiveCamera, box: T.Box3) {
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const sphere = size.length() / 2 || 1;
  const v = THREE.MathUtils.degToRad(camera.fov) / 2;
  const h = Math.atan(Math.tan(v) * camera.aspect);
  return { centre, sphere, distance: (sphere / Math.sin(Math.min(v, h))) * 1.05 };
}

/** Put the camera at the fitted distance, from the three-quarter view, looking at the centre. */
export function placeFitted(THREE: Three, camera: T.PerspectiveCamera, target: T.Vector3, box: T.Box3) {
  const { centre, distance } = fitOf(THREE, camera, box);
  const dir = new THREE.Vector3(1.4, 0.9, 1.8).normalize();
  camera.position.copy(centre).addScaledVector(dir, distance);
  target.copy(centre);
  return distance;
}

/** Free a model's geometry, materials and textures. */
export function disposeModel(root: { traverse: (fn: (o: unknown) => void) => void }) {
  root.traverse((o) => {
    const mesh = o as T.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      for (const v of Object.values(m ?? {})) if (v && typeof v === "object" && (v as { isTexture?: boolean }).isTexture) (v as { dispose: () => void }).dispose();
      m?.dispose();
    }
  });
}

/** The wireframe overlay's lines: black like Blender's, a little lighter in the light theme. */
export function wireColour(): { color: number; opacity: number } {
  const light = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "light";
  return light ? { color: 0x141414, opacity: 0.8 } : { color: 0x000000, opacity: 0.85 };
}

/** Blender's wireframe overlay: dark edges drawn over the shaded model (not the model
 *  turned into lines). Each mesh gets a twin with a wireframe material that follows its
 *  skinning and morphs; the shaded surface is pushed back a hair (polygon offset) so the
 *  edges never flicker on it. Returns a switch; the twins are made on first use. */
export function wireOverlay(THREE: Three, model: T.Object3D): (on: boolean) => void {
  let twins: T.Mesh[] | null = null;
  let mat: T.MeshBasicMaterial | null = null;
  const shaded: T.Material[] = [];
  return (on) => {
    if (on && !twins) {
      const { color, opacity } = wireColour();
      mat = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity, depthWrite: false });
      twins = [];
      const meshes: T.Mesh[] = [];
      model.traverse((o) => {
        const m = o as T.Mesh;
        if (m.isMesh && !m.userData.wireTwin) meshes.push(m);
      });
      for (const m of meshes) {
        for (const s of Array.isArray(m.material) ? m.material : [m.material]) shaded.push(s);
        const skinned = (m as T.SkinnedMesh).isSkinnedMesh ? (m as T.SkinnedMesh) : null;
        let twin: T.Mesh;
        if (skinned) {
          const s = new THREE.SkinnedMesh(m.geometry, mat);
          s.bind(skinned.skeleton, skinned.bindMatrix);
          twin = s;
        } else twin = new THREE.Mesh(m.geometry, mat);
        twin.morphTargetInfluences = m.morphTargetInfluences;
        twin.morphTargetDictionary = m.morphTargetDictionary;
        twin.userData.wireTwin = true;
        twin.name = "";
        twin.renderOrder = 1;
        twin.raycast = () => {};
        m.add(twin);
        twins.push(twin);
      }
    }
    if (!twins) return;
    if (mat) {
      // The theme may have changed since: the lines follow it.
      const { color, opacity } = wireColour();
      mat.color.setHex(color);
      mat.opacity = opacity;
    }
    for (const t of twins) t.visible = on;
    for (const s of shaded) {
      s.polygonOffset = on;
      s.polygonOffsetFactor = on ? 1 : 0;
      s.polygonOffsetUnits = on ? 1 : 0;
      s.needsUpdate = true;
    }
  };
}

/** Ease the camera to a view (position and orbit target) in `ms`: an ease-out, or at
 *  once with reduced motion. `frame` runs after each step (to draw); returns a cancel. */
export function easeView(
  camera: T.PerspectiveCamera,
  target: T.Vector3,
  to: { position: T.Vector3; target: T.Vector3 },
  frame: () => void,
  ms = 300,
  instant = false,
): () => void {
  const fromP = camera.position.clone();
  const fromT = target.clone();
  if (instant || ms <= 0) {
    camera.position.copy(to.position);
    target.copy(to.target);
    frame();
    return () => {};
  }
  const start = performance.now();
  let raf = 0;
  const step = (now: number) => {
    const k = Math.min(1, (now - start) / ms);
    const e = 1 - Math.pow(1 - k, 3);
    camera.position.lerpVectors(fromP, to.position, e);
    target.lerpVectors(fromT, to.target, e);
    frame();
    if (k < 1) raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => cancelAnimationFrame(raf);
}

/** The fitted view for `box` (placeFitted, without moving the camera). */
export function fittedView(THREE: Three, camera: T.PerspectiveCamera, box: T.Box3) {
  const { centre, distance } = fitOf(THREE, camera, box);
  const dir = new THREE.Vector3(1.4, 0.9, 1.8).normalize();
  return { position: centre.clone().addScaledVector(dir, distance), target: centre, distance };
}
