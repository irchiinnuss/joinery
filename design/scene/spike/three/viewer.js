// Spike: draw a tree from tscn.mjs with three.js. Not product code.
//   viewer.html?tree=<name>&bounds=x,y,z,sx,sy,sz&yaw=35&pitch=-25&w=480&h=300
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

const q = new URLSearchParams(location.search);
const W = Number(q.get("w") ?? 1280), H = Number(q.get("h") ?? 800);
const started = performance.now();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
renderer.setPixelRatio(1);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, W / H, 0.05, 500);
const loader = new GLTFLoader();
const textures = new THREE.TextureLoader();
const pending = [];
const stats = { nodes: 0, models: 0, primitives: 0, csg: 0, lights: 0, skipped: {}, failed: [] };
let hasLight = false, hasWorld = false;

const num = (v, d) => (typeof v === "number" ? v : d);
const vec3 = (v, d) => (v && v.t === "Vector3" ? new THREE.Vector3(...v.a) : new THREE.Vector3(...d));
const colour = (v, d = [1, 1, 1]) => { const a = v && v.t === "Color" ? v.a : d; return new THREE.Color().setRGB(a[0], a[1], a[2], THREE.SRGBColorSpace); };

function place(object, props) {
  const t = props.transform;
  if (t && t.t === "Transform3D") {
    const a = t.a;
    // Godot writes the basis row by row, then the origin.
    const m = new THREE.Matrix4().set(a[0], a[1], a[2], a[9], a[3], a[4], a[5], a[10], a[6], a[7], a[8], a[11], 0, 0, 0, 1);
    m.decompose(object.position, object.quaternion, object.scale);
  }
  if (props.visible === false) object.visible = false;
}

function material(res) {
  if (!res || res.res !== "sub" || !/StandardMaterial3D|ORMMaterial3D/.test(res.type)) {
    if (res && res.type === "ShaderMaterial") stats.skipped["shader material"] = (stats.skipped["shader material"] ?? 0) + 1;
    return new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
  }
  const p = res.props;
  const m = new THREE.MeshStandardMaterial({ color: colour(p.albedo_color), roughness: num(p.roughness, 1), metallic: num(p.metallic, 0) });
  if (p.emission_enabled) { m.emissive = colour(p.emission, [0, 0, 0]); m.emissiveIntensity = num(p.emission_energy_multiplier, 1); }
  if (p.transparency) { m.transparent = true; m.opacity = p.albedo_color && p.albedo_color.a.length > 3 ? p.albedo_color.a[3] : 1; }
  if (p.shading_mode === 0) { m.emissive = m.color.clone(); m.color.set(0); }
  if (p.cull_mode === 2) m.side = THREE.DoubleSide;
  if (p.albedo_texture && p.albedo_texture.res === "ext") { const t = textures.load(`/project/${p.albedo_texture.path}`); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; m.map = t; }
  return m;
}

function geometry(mesh) {
  const p = mesh.props;
  switch (mesh.type) {
    case "BoxMesh": { const s = vec3(p.size, [1, 1, 1]); return new THREE.BoxGeometry(s.x, s.y, s.z); }
    case "SphereMesh": { const g = new THREE.SphereGeometry(num(p.radius, 0.5), 32, 16); g.scale(1, num(p.height, 1) / (2 * num(p.radius, 0.5)), 1); return g; }
    case "CylinderMesh": return new THREE.CylinderGeometry(num(p.top_radius, 0.5), num(p.bottom_radius, 0.5), num(p.height, 2), 32);
    case "CapsuleMesh": return new THREE.CapsuleGeometry(num(p.radius, 0.5), Math.max(0, num(p.height, 2) - 2 * num(p.radius, 0.5)), 8, 24);
    case "PlaneMesh": { const s = p.size && p.size.t === "Vector2" ? p.size.a : [2, 2]; const g = new THREE.PlaneGeometry(s[0], s[1]); g.rotateX(-Math.PI / 2); return g; }
    case "QuadMesh": { const s = p.size && p.size.t === "Vector2" ? p.size.a : [1, 1]; return new THREE.PlaneGeometry(s[0], s[1]); }
    default: return null;
  }
}

function build(node, parent) {
  stats.nodes++;
  let object = new THREE.Group();
  const p = node.props;
  if (node.type === "Model") {
    stats.models++;
    const holder = object;
    pending.push(loader.loadAsync(`/project/${node.model}`).then((gltf) => {
      gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
      holder.add(gltf.scene);
    }).catch(() => { stats.failed.push(node.model); }));
  } else if (node.type === "MeshInstance3D") {
    const g = p.mesh && p.mesh.res === "sub" ? geometry(p.mesh) : null;
    if (g) {
      stats.primitives++;
      object = new THREE.Mesh(g, material(p.material_override ?? p["surface_material_override/0"] ?? p.mesh.props.material));
      object.castShadow = object.receiveShadow = true;
    } else stats.skipped[p.mesh ? `mesh: ${p.mesh.type ?? p.mesh.path}` : "mesh set by script"] = (stats.skipped[p.mesh ? `mesh: ${p.mesh.type ?? p.mesh.path}` : "mesh set by script"] ?? 0) + 1;
  } else if (node.type === "CSGBox3D" || node.type === "CSGCylinder3D" || node.type === "CSGSphere3D") {
    stats.csg++;
    const s = vec3(p.size, [1, 1, 1]);
    const g = node.type === "CSGBox3D" ? new THREE.BoxGeometry(s.x, s.y, s.z) : node.type === "CSGCylinder3D" ? new THREE.CylinderGeometry(num(p.radius, 0.5), num(p.radius, 0.5), num(p.height, 2), 24) : new THREE.SphereGeometry(num(p.radius, 0.5), 24, 12);
    object = new THREE.Mesh(g, material(p.material));
    object.castShadow = object.receiveShadow = true;
    if (p.operation) object.visible = false; // a subtracting shape: its cut is not made here
  } else if (node.type === "DirectionalLight3D") {
    hasLight = true; stats.lights++;
    const light = new THREE.DirectionalLight(colour(p.light_color), num(p.light_energy, 1) * 2.2);
    light.position.set(0, 0, 0); light.target.position.set(0, 0, -1); object.add(light, light.target);
    light.castShadow = p.shadow_enabled === true;
  } else if (node.type === "OmniLight3D") {
    hasLight = true; stats.lights++;
    object = new THREE.PointLight(colour(p.light_color), num(p.light_energy, 1) * 6, num(p.omni_range, 5), 1);
  } else if (node.type === "WorldEnvironment") {
    hasWorld = true;
    const env = p.environment && p.environment.props;
    const sky = env && env.sky && env.sky.props.sky_material && env.sky.props.sky_material.props;
    const top = colour(sky && sky.sky_top_color, [0.385, 0.454, 0.55]);
    const horizon = colour(sky && sky.sky_horizon_color, [0.6463, 0.6558, 0.6708]);
    scene.background = horizon;
    scene.add(new THREE.HemisphereLight(top, colour(sky && sky.ground_bottom_color, [0.2, 0.169, 0.133]), num(env && env.ambient_light_energy, 1) * 1.6));
  } else if (/Particles|Label3D|Sprite3D|MultiMesh|GridMap|SubViewport|Decal|FogVolume/.test(node.type)) {
    stats.skipped[node.type] = (stats.skipped[node.type] ?? 0) + 1;
  }
  object.name = node.name;
  object.userData.type = node.type;
  place(object, p);
  parent.add(object);
  for (const child of node.children) build(child, object);
}

const { tree, kind } = await (await fetch(`/trees/${q.get("tree")}.json`)).json();
build(tree, scene);
await Promise.all(pending);
if (!hasLight) {
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  const aim = new THREE.Object3D(); aim.rotation.set(THREE.MathUtils.degToRad(-50), THREE.MathUtils.degToRad(35), 0, "YXZ");
  sun.position.copy(new THREE.Vector3(0, 0, 1).applyQuaternion(aim.quaternion).multiplyScalar(30));
  sun.castShadow = true; sun.shadow.normalBias = 0.05; sun.shadow.mapSize.set(2048, 2048); scene.add(sun);
}
if (!hasWorld) scene.add(new THREE.AmbientLight(new THREE.Color(0.75, 0.78, 0.82), 1.4));
const loaded = performance.now();

// The same framing as scene_view.gd, from the same bounds when they are handed in.
scene.updateMatrixWorld(true);
let box = new THREE.Box3().setFromObject(scene);
if (q.get("bounds")) { const b = q.get("bounds").split(",").map(Number); box = new THREE.Box3(new THREE.Vector3(b[0], b[1], b[2]), new THREE.Vector3(b[0] + b[3], b[1] + b[4], b[2] + b[5])); }
if (q.get("focus")) { // frame one node, as scene_view.gd's "focus" does
  let at = scene.children[0];
  for (const part of q.get("focus").split("/")) at = at?.children.find((c) => c.name === part);
  if (at) box = new THREE.Box3().setFromObject(at);
}
const centre = box.getCenter(new THREE.Vector3());
const radius = Math.max(box.getSize(new THREE.Vector3()).length() * 0.5, 0.05);
const yaw = THREE.MathUtils.degToRad(Number(q.get("yaw") ?? 35)), pitch = THREE.MathUtils.degToRad(Number(q.get("pitch") ?? -25));
const distance = (radius / Math.sin(THREE.MathUtils.degToRad(25))) * Number(q.get("dist") ?? 1);
camera.near = Math.max(distance * 0.01, 0.01); camera.far = distance * 4 + radius * 4; camera.updateProjectionMatrix();
camera.position.copy(centre).add(new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance));
camera.lookAt(centre);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(centre);
controls.update();
camera.updateMatrixWorld(true);

// The silhouette: everything in flat white on black, read back through a 2D canvas.
const background = scene.background;
scene.background = new THREE.Color(0x000000);
scene.overrideMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });
const tone = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
renderer.render(scene, camera);
const flat = document.createElement("canvas"); flat.width = W; flat.height = H;
const ctx = flat.getContext("2d"); ctx.drawImage(renderer.domElement, 0, 0, W, H);
const pixels = ctx.getImageData(0, 0, W, H).data;
scene.overrideMaterial = null; renderer.toneMapping = tone;
const gl = renderer.getContext();
let mask = "";
for (let i = 0; i < W * H; i++) mask += pixels[i * 4] > 8 ? "1" : "0";
scene.background = background ?? new THREE.Color(0x2e3034);

// Orbit cost: 120 frames drawn as fast as they go.
const t0 = performance.now();
for (let i = 0; i < 120; i++) { camera.position.applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.01); camera.lookAt(centre); renderer.render(scene, camera); }
gl.finish();
const frameMs = (performance.now() - t0) / 120;
camera.position.copy(centre).add(new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(distance));
camera.lookAt(centre);
renderer.render(scene, camera);
renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
window.__result = { kind, stats, load_ms: Math.round(loaded - started), frame_ms: Math.round(frameMs * 100) / 100, triangles: renderer.info.render.triangles, calls: renderer.info.render.calls, mask };
