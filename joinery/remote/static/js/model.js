// A model (glTF/GLB) to turn around on the phone: one finger orbits, a pinch zooms, two
// fingers pan, a double tap puts the view back. The same neutral studio, wireframe overlay
// and animation handling as the desktop app's viewer (app/src/lib/modelStudio.ts,
// modelAnim.ts). three.js is this page's own file (vendor/three-viewer.min.js), fetched
// only when a model is first opened.
let library = null;

export function loadThree() {
  if (!library) {
    library = import("../vendor/three-viewer.min.js").catch((error) => {
      library = null;
      throw error;
    });
  }
  return library;
}

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

// A double tap: two short touches close together in time and place.
export const TAP_MS = 280;
export const TAP_GAP_MS = 320;
export const TAP_SLOP = 24;

// Whether a touch that went down at [down] and up at [up] ({x, y, t}) was a tap.
export function isTap(down, up) {
  return up.t - down.t <= TAP_MS && Math.hypot(up.x - down.x, up.y - down.y) <= 10;
}

// Whether tap [second] makes a double tap with [first] (each {x, y, t}, the time it ended).
export function isDoubleTap(first, second) {
  if (!first || !second) return false;
  return second.t - first.t <= TAP_GAP_MS && Math.hypot(second.x - first.x, second.y - first.y) <= TAP_SLOP;
}

// "0:03.2" for a clip's time.
export function clipTime(seconds) {
  const whole = Math.max(0, seconds || 0);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${minutes}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}

// Show the model at [url] in [host]. [onstate] is told {status, error, stats, clips,
// clip, playing, time, duration} whenever any of it changes. Resolves to its controls:
// {wire(on), reset(), play(), pause(), seek(t), select(i), dispose()}.
export async function mountModel(host, url, onstate = () => {}) {
  const state = { status: "loading", error: "", stats: null, clips: [], clip: 0, playing: false, time: 0, duration: 0 };
  const tell = () => onstate({ ...state });
  host.dataset.state = "loading";
  tell();
  let THREE;
  try {
    THREE = await loadThree();
  } catch (error) {
    return failed(host, state, tell, "The 3D viewer didn't load. Check the connection to your Mac.");
  }
  // Asked first, quietly: three.js would shout into the console about a missing context.
  const probe = document.createElement("canvas");
  if (!(probe.getContext("webgl2") || probe.getContext("webgl"))) {
    return failed(host, state, tell, "This browser can't draw 3D here.");
  }
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch (error) {
    return failed(host, state, tell, "This browser can't draw 3D here.");
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "3D view. Drag to turn, pinch to zoom, two fingers to move, double tap to reset.");
  canvas.setAttribute("role", "img");
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(3, 5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffffff, 0.8);
  rim.position.set(-4, 2, -3);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 1000);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.rotateSpeed = 0.9;
  controls.zoomToCursor = false;

  let dirty = true;
  let turned = false;
  let refit = () => {};
  controls.addEventListener("start", () => { turned = true; });
  let frame = 0;
  let dead = false;
  let easing = null;
  let mixer = null;
  let action = null;
  let clips = [];
  let last = 0;
  const showCamera = () => {
    const f = (v) => [v.x, v.y, v.z].map((n) => n.toFixed(4)).join(",");
    host.dataset.camera = `${f(camera.position)};${f(controls.target)}`;
  };
  controls.addEventListener("change", () => { dirty = true; showCamera(); });
  // The controls float over the bottom of the stage (the band): the model is framed in
  // the room above them, and the floor still runs on underneath.
  const stageNode = host.closest(".viewer-stage");
  const resize = () => {
    const w = host.clientWidth;
    const h = host.clientHeight;
    if (!w || !h) return;
    const band = Math.min(h * 0.4, parseFloat(getComputedStyle(host).getPropertyValue("--band")) || 0);
    const room = h - band;
    renderer.setSize(w, h, false);
    camera.aspect = w / room;
    if (band > 0) camera.setViewOffset(w, room, 0, 0, w, h);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
    // Until it has been turned, the model stays fitted to the room it has (the details
    // sheet takes its place a moment after the viewer opens).
    if (!turned) refit();
    dirty = true;
  };
  const watcher = new ResizeObserver(resize);
  watcher.observe(host);
  if (stageNode) stageNode.addEventListener("band", resize);
  resize();

  const loop = (now) => {
    if (dead) return;
    frame = requestAnimationFrame(loop);
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (easing) easing(now);
    if (mixer && action && state.playing) {
      mixer.update(dt);
      state.time = action.time;
      dirty = true;
      tell();
    }
    if (controls.update()) dirty = true;
    if (dirty) {
      dirty = false;
      renderer.render(scene, camera);
    }
  };

  const dispose = () => {
    if (dead) return;
    dead = true;
    cancelAnimationFrame(frame);
    watcher.disconnect();
    if (stageNode) stageNode.removeEventListener("band", resize);
    canvas.removeEventListener("pointerdown", tapDown);
    canvas.removeEventListener("pointerup", tapUp);
    canvas.removeEventListener("pointercancel", tapCancel);
    if (mixer) mixer.stopAllAction();
    controls.dispose();
    scene.traverse((object) => {
      if (!object.isMesh) return;
      if (object.geometry) object.geometry.dispose();
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (!material) continue;
        for (const value of Object.values(material)) if (value && value.isTexture) value.dispose();
        material.dispose();
      }
    });
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };

  // Double tap: back to the fitted view. One finger only; a pinch is never a tap.
  const touches = new Map();
  let lastTap = null;
  let multi = false;
  let reset = () => {};
  const tapDown = (event) => {
    touches.set(event.pointerId, { x: event.clientX, y: event.clientY, t: event.timeStamp });
    if (touches.size > 1) multi = true;
  };
  const tapUp = (event) => {
    const down = touches.get(event.pointerId);
    touches.delete(event.pointerId);
    const up = { x: event.clientX, y: event.clientY, t: event.timeStamp };
    const single = !multi;
    if (!touches.size) multi = false;
    if (!down || !single || !isTap(down, up)) {
      lastTap = null;
      return;
    }
    if (isDoubleTap(lastTap, up)) {
      lastTap = null;
      reset();
    } else {
      lastTap = up;
    }
  };
  const tapCancel = (event) => {
    touches.delete(event.pointerId);
    if (!touches.size) multi = false;
    lastTap = null;
  };
  canvas.addEventListener("pointerdown", tapDown);
  canvas.addEventListener("pointerup", tapUp);
  canvas.addEventListener("pointercancel", tapCancel);

  let gltf;
  try {
    gltf = await new THREE.GLTFLoader().loadAsync(url);
  } catch (error) {
    dispose();
    return failed(host, state, tell, "This model couldn't be read. It may use a compression the phone viewer doesn't have.");
  }
  if (dead) return null;
  const model = gltf.scene;
  scene.add(model);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z) || 1;
  const grid = new THREE.GridHelper(radius * 4, 16, 0x888888, 0x555555);
  grid.material.transparent = true;
  grid.material.opacity = 0.35;
  grid.position.y = box.min.y;
  scene.add(grid);
  const fitted = () => {
    const centre = box.getCenter(new THREE.Vector3());
    const sphere = size.length() / 2 || 1;
    const v = THREE.MathUtils.degToRad(camera.fov) / 2;
    const h = Math.atan(Math.tan(v) * camera.aspect);
    const distance = (sphere / Math.sin(Math.min(v, h))) * 1.05;
    const direction = new THREE.Vector3(1.4, 0.9, 1.8).normalize();
    return { position: centre.clone().addScaledVector(direction, distance), target: centre, distance };
  };
  refit = () => {
    const home = fitted();
    camera.position.copy(home.position);
    controls.target.copy(home.target);
    controls.minDistance = home.distance * 0.08;
    controls.maxDistance = home.distance * 8;
    camera.near = Math.max(0.001, home.distance / 500);
    camera.far = home.distance * 50;
    camera.updateProjectionMatrix();
    controls.update();
    showCamera();
    // The fitted view, for whoever checks that Reset comes back to it.
    host.dataset.home = host.dataset.camera;
  };
  refit();

  reset = () => {
    const to = fitted();
    const fromP = camera.position.clone();
    const fromT = controls.target.clone();
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = true;
    host.dataset.resets = String(Number(host.dataset.resets || 0) + 1);
    turned = false;
    if (reduced()) {
      camera.position.copy(to.position);
      controls.target.copy(to.target);
      controls.update();
      dirty = true;
      return;
    }
    const start = performance.now();
    easing = (now) => {
      const k = Math.min(1, (now - start) / 300);
      const e = 1 - (1 - k) ** 3;
      camera.position.lerpVectors(fromP, to.position, e);
      controls.target.lerpVectors(fromT, to.target, e);
      dirty = true;
      if (k >= 1) easing = null;
    };
  };

  // Blender's wireframe overlay: dark edges over the shaded model, made on first use.
  let twins = null;
  let wireMaterial = null;
  const shaded = [];
  const wire = (on) => {
    if (on && !twins) {
      wireMaterial = new THREE.MeshBasicMaterial({ color: dark() ? 0x000000 : 0x141414, wireframe: true, transparent: true, opacity: 0.85, depthWrite: false });
      twins = [];
      const meshes = [];
      model.traverse((object) => { if (object.isMesh && !object.userData.wireTwin) meshes.push(object); });
      for (const mesh of meshes) {
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) shaded.push(material);
        let twin;
        if (mesh.isSkinnedMesh) {
          twin = new THREE.SkinnedMesh(mesh.geometry, wireMaterial);
          twin.bind(mesh.skeleton, mesh.bindMatrix);
        } else {
          twin = new THREE.Mesh(mesh.geometry, wireMaterial);
        }
        twin.morphTargetInfluences = mesh.morphTargetInfluences;
        twin.morphTargetDictionary = mesh.morphTargetDictionary;
        twin.userData.wireTwin = true;
        twin.renderOrder = 1;
        twin.raycast = () => {};
        mesh.add(twin);
        twins.push(twin);
      }
    }
    if (!twins) return;
    for (const twin of twins) twin.visible = on;
    for (const material of shaded) {
      material.polygonOffset = on;
      material.polygonOffsetFactor = on ? 1 : 0;
      material.polygonOffsetUnits = on ? 1 : 0;
      material.needsUpdate = true;
    }
    host.dataset.wire = on ? "on" : "off";
    dirty = true;
  };

  // Animations: the first clip, paused at its first frame, until Play.
  clips = gltf.animations || [];
  const select = (index) => {
    if (!mixer || !clips[index]) return;
    mixer.stopAllAction();
    action = mixer.clipAction(clips[index]);
    action.setLoop(THREE.LoopRepeat, Infinity);
    action.reset();
    action.play();
    action.paused = !state.playing;
    action.time = 0;
    mixer.update(0);
    state.clip = index;
    state.time = 0;
    state.duration = clips[index].duration;
    dirty = true;
    tell();
  };
  if (clips.length) {
    mixer = new THREE.AnimationMixer(model);
    state.clips = clips.map((clip, index) => ({ name: clip.name || `Animation ${index + 1}`, duration: clip.duration }));
    select(0);
  }
  const play = () => {
    if (!action) return;
    action.enabled = true;
    action.paused = false;
    state.playing = true;
    last = 0;
    tell();
  };
  const pause = () => {
    if (action) action.paused = true;
    state.playing = false;
    tell();
  };
  const seek = (time) => {
    if (!action || !mixer) return;
    action.enabled = true;
    action.time = Math.max(0, Math.min(time, state.duration));
    mixer.update(0);
    state.time = action.time;
    dirty = true;
    tell();
  };

  let triangles = 0;
  let meshes = 0;
  const materials = new Set();
  model.traverse((object) => {
    if (!object.isMesh) return;
    meshes += 1;
    const geometry = object.geometry;
    triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material);
  });
  state.stats = { triangles: Math.round(triangles), meshes, materials: materials.size, size: [size.x, size.y, size.z] };
  state.status = "ready";
  host.dataset.state = "ready";
  host.dataset.triangles = String(state.stats.triangles);
  tell();
  frame = requestAnimationFrame(loop);
  return { wire, reset: () => reset(), play, pause, seek, select, dispose };
}

function failed(host, state, tell, text) {
  state.status = "error";
  state.error = text;
  host.dataset.state = "error";
  tell();
  return null;
}
