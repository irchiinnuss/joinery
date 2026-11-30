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
