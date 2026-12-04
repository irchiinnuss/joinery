// Thumbnails of 3D models (.glb/.gltf), rendered in the webview with three.js
// (lazy-loaded) and kept by the Rust side next to the image thumbnails
// (commands model_thumb / save_model_thumb). One offscreen renderer, one model
// at a time, so a grid of cards never stalls the main thread for long.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { fileUrl } from "./api";


/** The folder a glTF's own URL lives in, so its external .bin and textures load
 *  through the same asset protocol. Tauri's asset URLs encode the whole file
 *  path (slashes as %2F), so three's own relative resolution would lose it. */
export function gltfBase(url: string): string {
  const enc = url.lastIndexOf("%2F");
  const raw = url.lastIndexOf("/");
  return enc > raw ? url.slice(0, enc + 3) : url.slice(0, raw + 1);
}

const SIZE = { w: 320, h: 240 };
const memo = new Map<string, Promise<string | null>>();
let queue: Promise<unknown> = Promise.resolve();

/** A displayable URL of the model's thumbnail, rendering it once if needed. */
export function modelThumbnail(project: string, path: string): Promise<string | null> {
  const key = `${project}\n${path}`;
  let p = memo.get(key);
  if (!p) {
    p = (async () => {
      const cached = await invoke<string | null>("model_thumb", { project, path }).catch(() => null);
      if (cached) return convertFileSrc(cached);
      const run = queue.then(() => render(fileUrl(project, path)));
      queue = run.catch(() => null);
      const png = await run.catch(() => null);
      if (!png) return null;
      const saved = await invoke<string | null>("save_model_thumb", { project, path, png: Array.from(png) }).catch(() => null);
      return saved ? convertFileSrc(saved) : URL.createObjectURL(new Blob([png.slice().buffer as ArrayBuffer], { type: "image/png" }));
    })();
    memo.set(key, p);
  }
  return p;
}

let ctx: Promise<{ render: (url: string) => Promise<Uint8Array | null> }> | null = null;

function render(url: string): Promise<Uint8Array | null> {
  ctx ??= setup();
  return ctx.then((c) => c.render(url));
}

async function setup() {
  const THREE = await import("three");
  const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
  const canvas = document.createElement("canvas");
  canvas.width = SIZE.w;
  canvas.height = SIZE.h;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setSize(SIZE.w, SIZE.h, false);
  const loader = new GLTFLoader();
  return {
    async render(url: string): Promise<Uint8Array | null> {
      loader.setResourcePath(gltfBase(url));
      const gltf = await loader.loadAsync(url);
      const scene = new THREE.Scene();
      // The preview's neutral studio: sky/ground fill, key and rim lights.
      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
      const key = new THREE.DirectionalLight(0xffffff, 2.2);
      key.position.set(3, 5, 4);
      scene.add(key);
      const rim = new THREE.DirectionalLight(0xffffff, 0.8);
      rim.position.set(-4, 2, -3);
      scene.add(rim);
      const model = gltf.scene;
      scene.add(model);
      const box = new THREE.Box3().setFromObject(model);
      if (box.isEmpty()) return null;
      const size = box.getSize(new THREE.Vector3());
      const centre = box.getCenter(new THREE.Vector3());
      const sphere = size.length() / 2 || 1;
      const camera = new THREE.PerspectiveCamera(35, SIZE.w / SIZE.h, sphere / 100, sphere * 100);
      const v = THREE.MathUtils.degToRad(camera.fov) / 2;
      const h = Math.atan(Math.tan(v) * camera.aspect);
      const dist = (sphere / Math.sin(Math.min(v, h))) * 1.02;
      camera.position.copy(centre).addScaledVector(new THREE.Vector3(1.4, 0.9, 1.8).normalize(), dist);
      camera.lookAt(centre);
      renderer.setClearColor(0x000000, 0);
      renderer.render(scene, camera);
      const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
      scene.traverse((o) => {
        const m = o as import("three").Mesh;
        if (m.isMesh) {
          m.geometry.dispose();
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.dispose();
        }
      });
      return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
    },
  };
}
