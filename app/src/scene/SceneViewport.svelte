<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { decide, select } from "../lib/store.svelte";
  import { beginDrag, cameraMoved, dragTo, endDrag, frame, lockReason, pick, pickAt, scene, sceneName, scriptOnly, setMode, view, waiting, active } from "./state.svelte";

  /** The picture of the scene, drawn by the hidden Godot: drag to orbit, ⇧-drag (or the
   *  right button) to pan, scroll to zoom, click to pick, and drag the picked node's
   *  handles to move, turn or size it. A change waiting on the scene shows its before
   *  in the corner and Accept / Discard in a bar over the scene. */
  const AXIS = ["x", "y", "z"];
  let host: HTMLDivElement | undefined = $state();
  let box = $state({ w: 0, h: 0 });
  const flat = $derived(scene.opened?.kind === "ui");
  /** Where the picture sits in the viewport (a UI scene keeps its own shape). */
  const shown = $derived.by(() => {
    const head = scene.head;
    if (!flat || !head || !box.w) return { x: 0, y: 0, w: box.w, h: box.h };
    const pad = 32;
    const s = Math.min((box.w - pad * 2) / head.w, (box.h - pad * 2 - 24) / head.h, 1);
    return { x: (box.w - head.w * s) / 2, y: (box.h - 24 - head.h * s) / 2, w: head.w * s, h: head.h * s };
  });
  /** Picture pixels to viewport pixels. */
  const k = $derived(scene.head && shown.w ? shown.w / scene.head.w : 1);
  const rect = $derived(scene.head?.select?.length === 4 ? scene.head.select : null);
  const gizmo = $derived(scene.head?.gizmo?.visible && !lockReason() && (scene.placed?.dim === "3d" || scene.placed?.dim === "2d") ? scene.head.gizmo : null);
  /** The handles' arms: X, Y, Z in 3D; X and Y in 2D, where a turn is in the plane. */
  const arms = $derived(AXIS.slice(0, gizmo?.tips?.length ?? 3));
  const flat2d = $derived(scene.opened?.kind === "2d");
  const tx = $derived(waiting());

  // ---------- WASD + Q/E camera movement (Shift = 3x fast) ----------
  const MOVE_KEYS = new Set(["w", "a", "s", "d", "q", "e"]);
  const held = new Set<string>();
  let shiftHeld = false;
  let flyRaf = 0;
  let flyLast = 0;

  function flyStep(now: number) {
    if (!held.size || !scene.opened || flat) {
      flyRaf = 0;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.004, (now - flyLast) / 1000));
    flyLast = now;
    const boost = shiftHeld ? 3 : 1;
    const fwd = (held.has("w") ? 1 : 0) - (held.has("s") ? 1 : 0);
    const side = (held.has("d") ? 1 : 0) - (held.has("a") ? 1 : 0);
    const vert = (held.has("e") ? 1 : 0) - (held.has("q") ? 1 : 0);
    if (fwd || side || vert) {
      const c = scene.camera;
      const head = scene.head;
      if (flat2d) {
        const speed = (head?.units_per_px ?? 1) * 420 * dt * boost;
        c.pan = [c.pan[0] + side * speed, c.pan[1] - fwd * speed, 0];
      } else {
        // Camera-aligned fly controls: W/S move along the camera's look direction (including pitch),
        // A/D strafe along camera right, Q/E move down/up vertically.
        const scale = head?.metres_per_px ? head.metres_per_px * 380 : Math.max(0.6, c.dist * 4.5);
        const speed = scale * dt * boost;
        const yaw = (c.yaw * Math.PI) / 180;
        const pitch = (c.pitch * Math.PI) / 180;
        let fx = -Math.sin(yaw) * Math.cos(pitch);
        let fy = Math.sin(pitch);
        let fz = -Math.cos(yaw) * Math.cos(pitch);
        let rx = Math.cos(yaw);
        let ry = 0;
        let rz = -Math.sin(yaw);
        if (c.own && head?.right && head?.up) {
          const [hrx, hry, hrz] = head.right;
          const [hux, huy, huz] = head.up;
          rx = hrx; ry = hry; rz = hrz;
          // Godot right-handed basis: forward = up × right
          fx = huy * hrz - huz * hry;
          fy = huz * hrx - hux * hrz;
          fz = hux * hry - huy * hrx;
        }
        c.pan = [
          c.pan[0] + (fx * fwd + rx * side) * speed,
          c.pan[1] + (fy * fwd + ry * side + vert) * speed,
          c.pan[2] + (fz * fwd + rz * side) * speed,
        ];
        c.own = "";
      }
      cameraMoved();
    }
    flyRaf = requestAnimationFrame(flyStep);
  }

  function stopFly() {
    held.clear();
    shiftHeld = false;
    if (flyRaf) {
      cancelAnimationFrame(flyRaf);
      flyRaf = 0;
    }
  }

  function stageKeys(e: KeyboardEvent) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    const k = e.key.toLowerCase();
    if (e.key === "Shift") {
      shiftHeld = true;
      return;
    }
    if (MOVE_KEYS.has(k) && scene.opened && !flat) {
      e.preventDefault();
      e.stopPropagation();
      shiftHeld = e.shiftKey;
      held.add(k);
      if (!flyRaf) {
        flyLast = performance.now();
        flyRaf = requestAnimationFrame(flyStep);
      }
      return;
    }
    if (k === "f") {
      e.preventDefault();
      e.stopPropagation();
      if (scene.picked) focusPicked();
      else fit();
    } else if (k === "1") {
      e.preventDefault();
      scene.tool = "move";
    } else if (k === "2") {
      e.preventDefault();
      scene.tool = "turn";
    } else if (k === "3") {
      e.preventDefault();
      scene.tool = "size";
    } else if (e.key === "Escape" && scene.picked) {
      e.preventDefault();
      void pick("");
    }
  }

  function stageKeyUp(e: KeyboardEvent) {
    if (e.key === "Shift") shiftHeld = false;
    const k = e.key.toLowerCase();
    if (held.delete(k) && !held.size && flyRaf) {
      cancelAnimationFrame(flyRaf);
      flyRaf = 0;
    }
  }

  onMount(() => {
    if (!host) return;
    const observer = new ResizeObserver(() => {
      if (!host) return;
      const r = host.getBoundingClientRect();
      box = { w: r.width, h: r.height };
      const scale = Math.min(window.devicePixelRatio || 1, 2, 1920 / Math.max(r.width, 1));
      view.w = Math.round(r.width * scale);
      view.h = Math.round(r.height * scale);
      view.scale = scale;
      void frame();
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
      stopFly();
    };
  });

  // ---------- the camera ----------
  // FOV = 50° in scene_view.gd: distance = metres_per_px * h / (2 * tan(25°)).
  const TAN_HALF_FOV = Math.tan((25 * Math.PI) / 180);
  function camDir(yawDeg: number, pitchDeg: number): [number, number, number] {
    const y = (yawDeg * Math.PI) / 180;
    const p = (pitchDeg * Math.PI) / 180;
    const cp = Math.cos(p);
    return [Math.sin(y) * cp, -Math.sin(p), Math.cos(y) * cp];
  }
  function camDistance(head: typeof scene.head): number {
    if (!head?.metres_per_px || !head.h) return 0;
    return (head.metres_per_px * head.h) / (2 * TAN_HALF_FOV);
  }

  let press = $state<{ x: number; y: number; pan: boolean; orbit: boolean; moved: boolean } | null>(null);
  let pickPing = $state<{ x: number; y: number } | null>(null);
  function down(e: PointerEvent) {
    // The bar, the notes and their buttons are not the scene.
    if (!scene.opened || (e.target as HTMLElement).closest("button, .accept, .note")) return;
    press = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 1, orbit: e.altKey, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    host?.focus({ preventScroll: true });
  }
  function move(e: PointerEvent) {
    if (!press || flat) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 6) return;
    press.moved = true;
    press.x = e.clientX;
    press.y = e.clientY;
    const c = scene.camera;
    const head = scene.head;
    if (scene.opened?.kind === "2d") {
      const per = (head?.units_per_px ?? 1) / k;
      c.pan = [c.pan[0] - dx * per, c.pan[1] - dy * per, 0];
    } else if (press.pan && head?.right && head.up && head.metres_per_px) {
      const per = head.metres_per_px / k;
      c.pan = c.pan.map((v, i) => v + (-dx * head.right![i] + dy * head.up![i]) * per);
      c.own = "";
    } else if (press.orbit) {
      c.yaw -= dx * 0.4;
      c.pitch = Math.max(-89, Math.min(89, c.pitch - dy * 0.3));
      c.own = "";
    } else {
      // First-person camera look: keep camera eye fixed in world space while rotating yaw/pitch.
      const prevDir = camDir(c.yaw, c.pitch);
      c.yaw -= dx * 0.4;
      c.pitch = Math.max(-89, Math.min(89, c.pitch - dy * 0.3));
      const nextDir = camDir(c.yaw, c.pitch);
      const d = camDistance(head);
      if (d > 0) {
        c.pan = [
          c.pan[0] + (prevDir[0] - nextDir[0]) * d,
          c.pan[1] + (prevDir[1] - nextDir[1]) * d,
          c.pan[2] + (prevDir[2] - nextDir[2]) * d,
        ];
      }
      c.own = "";
    }
    cameraMoved();
  }
  function up(e: PointerEvent) {
    const was = press;
    press = null;
    if (!was || was.moved || !scene.head) return;
    const r = host!.getBoundingClientRect();
    const vx = e.clientX - r.left;
    const vy = e.clientY - r.top;
    pickPing = { x: vx, y: vy };
    void pickAt((vx - shown.x) / k, (vy - shown.y) / k).finally(() => {
      if (pickPing?.x === vx && pickPing?.y === vy) pickPing = null;
    });
  }
  function wheel(e: WheelEvent) {
    if (!scene.opened || flat) return;
    e.preventDefault();
    const c = scene.camera;
    c.dist = Math.max(0.03, Math.min(40, c.dist * Math.exp(e.deltaY * 0.0015)));
    c.own = "";
    cameraMoved();
  }
  export function fit() {
    Object.assign(scene.camera, { yaw: 35, pitch: -28, dist: 1, pan: [0, 0, 0], own: "", focus: "" });
    void frame();
  }
  /** Frame the picked node. */
  export function focusPicked() {
    if (!scene.picked) return;
    Object.assign(scene.camera, { dist: 1, pan: [0, 0, 0], own: "", focus: scene.picked });
    void frame();
  }

  // ---------- 3D rotation ball (trackball / gimbal sphere) ----------
  const RING_PLANES: [number, number][] = [[1, 2], [2, 0], [0, 1]];
  interface BallRing {
    name: string;
    axis: number;
    frontPath: string;
    backPath: string;
    grip: [number, number];
    ua: [number, number];
    ub: [number, number];
    fa: number;
    fb: number;
  }
  const turnBall = $derived.by(() => {
    const g = gizmo;
    if (!g || scene.tool !== "turn" || flat2d || !g.origin || !g.tips || g.tips.length < 3) return null;
    const ox = g.origin[0] * k + shown.x;
    const oy = g.origin[1] * k + shown.y;
    const rawU: [number, number][] = [0, 1, 2].map((i) => [
      g.tips![i][0] * k + shown.x - ox,
      g.tips![i][1] * k + shown.y - oy,
    ]);
    // For any 3D orthonormal frame projected onto 2D, |ux|² + |uy|² + |uz|² = 2·R².
    const sumSq = rawU.reduce((acc, [vx, vy]) => acc + vx * vx + vy * vy, 0);
    const rawR = Math.sqrt(sumSq / 2);
    const R = Math.max(46, Math.min(82, rawR || 58));
    const scale = rawR > 1 ? R / rawR : 1;
    const u: [number, number][] = rawU.map(([vx, vy]) => [vx * scale, vy * scale]);
    const facing = g.facing ?? [0, 0, 1];
    const N = 64;
    const rings: BallRing[] = [0, 1, 2].map((axis) => {
      const [a, b] = RING_PLANES[axis];
      const ua = u[a];
      const ub = u[b];
      const fa = facing[a] ?? 0;
      const fb = facing[b] ?? 0;
      const frontSegs: string[] = [];
      const backSegs: string[] = [];
      let curFront: string[] = [];
      let curBack: string[] = [];
      for (let s = 0; s <= N; s++) {
        const th = (s / N) * Math.PI * 2;
        const c = Math.cos(th);
        const sn = Math.sin(th);
        const x = ox + c * ua[0] + sn * ub[0];
        const y = oy + c * ua[1] + sn * ub[1];
        const depth = c * fa + sn * fb;
        const pt = `${x.toFixed(1)},${y.toFixed(1)}`;
        if (depth >= -0.05) {
          curFront.push(pt);
          if (curBack.length > 1) backSegs.push("M" + curBack.join("L"));
          curBack = [];
        } else {
          curBack.push(pt);
          if (curFront.length > 1) frontSegs.push("M" + curFront.join("L"));
          curFront = [];
        }
      }
      if (curFront.length > 1) frontSegs.push("M" + curFront.join("L"));
      if (curBack.length > 1) backSegs.push("M" + curBack.join("L"));
      // Front-most point on the ring (maximises depth = cos(th)*fa + sin(th)*fb).
      const thFront = Math.hypot(fa, fb) > 0.02 ? Math.atan2(fb, fa) : 0;
      const grip: [number, number] = [
        ox + Math.cos(thFront) * ua[0] + Math.sin(thFront) * ub[0],
        oy + Math.cos(thFront) * ua[1] + Math.sin(thFront) * ub[1],
      ];
      return { name: AXIS[axis], axis, frontPath: frontSegs.join(" "), backPath: backSegs.join(" "), grip, ua, ub, fa, fb };
    });
    return { ox, oy, R, rings };
  });

  // ---------- the handles ----------
  let grab = $state<{
    axis: number;
    x: number;
    y: number;
    origin: [number, number];
    dir: [number, number];
    tangent: [number, number];
    radius: number;
    faceOn: boolean;
    px: number;
    length: number;
    facing: number;
    prevAngle: number;
    accum: number;
  } | null>(null);
  let turnDeg = $state<number | null>(null);

  function grabHandle(e: PointerEvent, axis: number) {
    const g = gizmo;
    if (!g?.origin || !g.tips || !beginDrag()) return;
    e.stopPropagation();
    e.preventDefault();
    const r = host!.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const o: [number, number] = [g.origin[0] * k + shown.x, g.origin[1] * k + shown.y];
    const tip = axis < g.tips.length ? g.tips[axis] : g.origin;
    const vx = tip[0] * k + shown.x - o[0];
    const vy = tip[1] * k + shown.y - o[1];
    const px = Math.hypot(vx, vy) || 1;
    const facingVal = flat2d ? -1 : (g.facing?.[axis] ?? 1);
    // Compute exact tangent on the 3D rotation ball ring at the clicked point.
    let tangent: [number, number] = [-vy / px, vx / px];
    let radius = 58;
    let faceOn = flat2d;
    if (!flat2d && scene.tool === "turn" && turnBall && axis < 3) {
      const ring = turnBall.rings[axis];
      radius = turnBall.R;
      faceOn = Math.abs(facingVal) > 0.72;
      // Find closest angle θ on the ring to the pointer.
      let bestTh = 0;
      let bestDist = Infinity;
      for (let s = 0; s < 64; s++) {
        const th = (s / 64) * Math.PI * 2;
        const c = Math.cos(th);
        const sn = Math.sin(th);
        if (c * ring.fa + sn * ring.fb < -0.15) continue;
        const rx = o[0] + c * ring.ua[0] + sn * ring.ub[0];
        const ry = o[1] + c * ring.ua[1] + sn * ring.ub[1];
        const d = (rx - mx) ** 2 + (ry - my) ** 2;
        if (d < bestDist) { bestDist = d; bestTh = th; }
      }
      const tx = -Math.sin(bestTh) * ring.ua[0] + Math.cos(bestTh) * ring.ub[0];
      const ty = -Math.sin(bestTh) * ring.ua[1] + Math.cos(bestTh) * ring.ub[1];
      const tLen = Math.hypot(tx, ty);
      if (tLen > 0.5) tangent = [tx / tLen, ty / tLen];
    }
    // A 2D turn is in the plane, whichever arm it was taken by.
    if (flat2d && scene.tool === "turn") axis = 3;
    const startAngle = Math.atan2(my - o[1], mx - o[0]);
    grab = { axis, x: e.clientX, y: e.clientY, origin: o, dir: [vx / px, vy / px], tangent, radius, faceOn, px, length: g.length ?? 1, facing: facingVal, prevAngle: startAngle, accum: 0 };
    turnDeg = scene.tool === "turn" ? 0 : null;
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    host?.focus({ preventScroll: true });
  }
  function dragHandle(e: PointerEvent) {
    if (!grab) return;
    const dx = e.clientX - grab.x;
    const dy = e.clientY - grab.y;
    const along = (dx * grab.dir[0] + dy * grab.dir[1]) / grab.px;
    const snap = e.ctrlKey || e.metaKey;
    if (scene.tool === "move") {
      dragTo(grab.axis, along * grab.length, snap);
    } else if (scene.tool === "turn") {
      let radians = 0;
      if (grab.faceOn) {
        // Face-on ring (or 2D): cumulative angular tracking around pivot (no ±180° wrap).
        const r = host!.getBoundingClientRect();
        const cur = Math.atan2(e.clientY - r.top - grab.origin[1], e.clientX - r.left - grab.origin[0]);
        let delta = cur - grab.prevAngle;
        if (delta > Math.PI) delta -= Math.PI * 2;
        if (delta < -Math.PI) delta += Math.PI * 2;
        grab.prevAngle = cur;
        grab.accum += delta;
        const sign = flat2d ? 1 : (grab.facing >= 0 ? -1 : 1);
        radians = sign * grab.accum;
      } else {
        // Tilted/edge-on 3D ring: drag along the exact ring tangent at the grab point.
        const alongRing = dx * grab.tangent[0] + dy * grab.tangent[1];
        radians = alongRing / Math.max(grab.radius, 42);
      }
      const deg = (radians * 180) / Math.PI;
      turnDeg = snap ? Math.round(deg / 15) * 15 : Math.round(deg);
      dragTo(grab.axis, radians, snap);
    } else {
      dragTo(grab.axis, grab.axis === 3 ? 1 + (dx - dy) / 120 : 1 + along, snap);
    }
  }
  function dropHandle() {
    if (!grab) return;
    const axis = grab.axis;
    grab = null;
    turnDeg = null;
    void endDrag(axis);
  }
  const px = (p: number[] | undefined, i: number) => (p ? p[i] * k + (i ? shown.y : shown.x) : 0);
  const TOOL_WORD = { move: "Move", turn: "Turn", size: "Size" } as const;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="stage"
  class:flat
  class:orbiting={!!press?.moved}
  bind:this={host}
  role="application"
  tabindex="0"
  aria-label="{sceneName(active())}: the scene. Drag to look around, click to pick a node."
  data-testid="scene-stage"
  data-frames={scene.frames}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={() => (press = null)}
  onwheel={wheel}
  onkeydown={stageKeys}
  onkeyup={stageKeyUp}
  onblur={stopFly}
  ondblclick={focusPicked}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#if scriptOnly()}
    <div class="note" role="status">
      <Icon name="script" />
      <h3>Nothing to draw from the file</h3>
      <p>{sceneName(scene.info?.built_by ?? "")} builds this scene when the game starts.</p>
      <button class="btn onstage" onclick={() => void setMode("run")} data-testid="scene-run-scripts"><Icon name="play" cls="sm" />Run its scripts</button>
    </div>
  {:else if scene.error}
    <div class="note" role="alert">
      <Icon name="warn" />
      <h3>Godot couldn't draw this scene</h3>
      <p>{scene.error}</p>
    </div>
  {:else if scene.picture}
    <img class="shot" src={scene.picture} alt="{sceneName(active())} drawn by Godot" draggable="false" style:left="{shown.x}px" style:top="{shown.y}px" style:width="{shown.w}px" style:height="{shown.h}px" class:dim={scene.loading} data-testid="scene-picture" />
    {#if flat && scene.head}<span class="size num">{scene.head.w} × {scene.head.h}{#if k < 0.995} · shown at {Math.round(k * 100)}%{/if}</span>{/if}
    {#if rect}
      <div class="sel" data-testid="scene-selection" style:left="{rect[0] * k + shown.x}px" style:top="{rect[1] * k + shown.y}px" style:width="{rect[2] * k}px" style:height="{rect[3] * k}px"></div>
    {/if}
    {#if pickPing}
      <span class="pick-ping" style:left="{pickPing.x}px" style:top="{pickPing.y}px" aria-hidden="true"></span>
    {/if}
    {#if gizmo}
      <svg class="gizmo" data-testid="scene-gizmo" data-tool={scene.tool} aria-hidden="false" role="group" aria-label="{TOOL_WORD[scene.tool]} handles">
        {#if turnBall}
          <defs>
            <radialGradient id="turn-ball-grad" cx="38%" cy="32%" r="65%">
              <stop offset="0%" stop-color="white" stop-opacity="0.14" />
              <stop offset="65%" stop-color="white" stop-opacity="0.04" />
              <stop offset="100%" stop-color="black" stop-opacity="0.18" />
            </radialGradient>
          </defs>
          <circle class="ball-fill" cx={turnBall.ox} cy={turnBall.oy} r={turnBall.R} fill="url(#turn-ball-grad)" />
          <circle class="ball-rim" cx={turnBall.ox} cy={turnBall.oy} r={turnBall.R} />
          {#each turnBall.rings as ring (ring.name)}
            {#if ring.backPath}
              <path class="ring-back {ring.name}" class:dim={grab !== null && grab.axis !== ring.axis} d={ring.backPath} />
            {/if}
          {/each}
          {#each turnBall.rings as ring (ring.name)}
            <g
              class="handle {ring.name}"
              class:active={grab?.axis === ring.axis}
              class:dim={grab !== null && grab.axis !== ring.axis}
              role="slider"
              tabindex="-1"
              aria-label="Turn around {ring.name.toUpperCase()}"
              aria-valuenow={scene.placed?.rotation?.[ring.axis] ?? 0}
              data-testid="scene-handle-{ring.name}"
              onpointerdown={(e) => grabHandle(e, ring.axis)}
              onpointermove={dragHandle}
              onpointerup={dropHandle}
              onpointercancel={dropHandle}
            >
              {#if ring.frontPath}
                <path class="ring-hit" d={ring.frontPath} />
                <path class="ring-vis" d={ring.frontPath} />
              {/if}
              <circle class="hit" cx={ring.grip[0]} cy={ring.grip[1]} r="11" />
              <circle class="ring-grip" cx={ring.grip[0]} cy={ring.grip[1]} r="3.8" />
            </g>
          {/each}
          <circle class="pivot" cx={turnBall.ox} cy={turnBall.oy} r="2.5" />
          {#if turnDeg !== null && grab}
            <g class="turn-badge" transform="translate({turnBall.ox}, {turnBall.oy - turnBall.R - 18})">
              <rect x="-26" y="-11" width="52" height="20" rx="4" />
              <text x="0" y="3" text-anchor="middle">{turnDeg > 0 ? `+${turnDeg}°` : `${turnDeg}°`}</text>
            </g>
          {/if}
        {:else}
          {#if scene.tool === "turn"}
            <circle class="turn-ring" cx={px(gizmo.origin, 0)} cy={px(gizmo.origin, 1)} r="44" />
          {/if}
          {#each arms as name, i (name)}
            <line class="arm {name}" x1={px(gizmo.origin, 0)} y1={px(gizmo.origin, 1)} x2={px(gizmo.tips?.[i], 0)} y2={px(gizmo.tips?.[i], 1)} />
          {/each}
          {#each arms as name, i (name)}
            <g class="handle {name}" role="slider" tabindex="-1" aria-label="{TOOL_WORD[scene.tool]} along {name.toUpperCase()}" aria-valuenow={scene.placed?.position?.[i] ?? 0} data-testid="scene-handle-{name}" onpointerdown={(e) => grabHandle(e, i)} onpointermove={dragHandle} onpointerup={dropHandle} onpointercancel={dropHandle}>
              <circle class="hit" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="12" />
              {#if scene.tool === "move"}
                <circle class="head" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="5.5" />
              {:else if scene.tool === "turn"}
                <circle class="head ring" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="6" />
              {:else}
                <rect class="head" x={px(gizmo.tips?.[i], 0) - 5} y={px(gizmo.tips?.[i], 1) - 5} width="10" height="10" rx="1.5" />
              {/if}
            </g>
          {/each}
          {#if scene.tool === "size"}
            <g class="handle all" role="slider" tabindex="-1" aria-label="Size on every axis" aria-valuenow={scene.placed?.scale?.[0] ?? 1} data-testid="scene-handle-all" onpointerdown={(e) => grabHandle(e, 3)} onpointermove={dragHandle} onpointerup={dropHandle} onpointercancel={dropHandle}>
              <circle class="hit" cx={px(gizmo.origin, 0)} cy={px(gizmo.origin, 1)} r="12" />
              <rect class="head" x={px(gizmo.origin, 0) - 5} y={px(gizmo.origin, 1) - 5} width="10" height="10" rx="1.5" />
            </g>
          {:else}
            <circle class="pivot" cx={px(gizmo.origin, 0)} cy={px(gizmo.origin, 1)} r="3" />
          {/if}
          {#if turnDeg !== null && grab}
            <g class="turn-badge" transform="translate({grab.origin[0]}, {grab.origin[1] - 54})">
              <rect x="-26" y="-11" width="52" height="20" rx="4" />
              <text x="0" y="3" text-anchor="middle">{turnDeg > 0 ? `+${turnDeg}°` : `${turnDeg}°`}</text>
            </g>
          {/if}
        {/if}
      </svg>
    {/if}
    {#if tx && scene.before && scene.showBefore}
      <figure class="was" data-testid="scene-before"><img src={scene.before} alt="{sceneName(active())} before the change" draggable="false" /><figcaption>Before</figcaption></figure>
    {/if}
    {#if !tx && !flat}
      <div class="hint" aria-hidden="true">
        {#if scene.picked}
          <button type="button" class="hbtn" title="Frame selected node (F)" onclick={focusPicked}><Icon name="target" cls="sm" />Focus <kbd>F</kbd></button>
          <span class="hsep"></span>
          <button type="button" class="hbtn" title="Clear selection (Esc)" onclick={() => void pick("")}>Clear <kbd>Esc</kbd></button>
        {:else}
          <span>WASD fly (⇧ fast) · Drag look · Click pick</span>
        {/if}
      </div>
    {/if}
  {:else if scene.loading || !scene.info}
    <div class="note" role="status" data-testid="scene-loading">
      <span class="spinner" aria-hidden="true"></span>
      <h3>Opening {sceneName(active())}</h3>
      <p>{#if scene.info}{scene.info.nodes.length} nodes. {/if}Godot is drawing it.</p>
    </div>
  {/if}

  {#if tx}
    <div class="accept" role="group" aria-label="The change waiting on this scene" data-testid="scene-accept">
      <div class="what"><b>{tx.summary}</b><span>{sceneName(active())} · waiting for you</span></div>
      {#if scene.beforeReady}<button class="btn sm ghost" aria-pressed={scene.showBefore} onclick={() => { scene.showBefore = !scene.showBefore; void frame(); }}>Before</button>{/if}
      <button class="btn sm" onclick={() => { select(tx.id, false); void decide(false, tx.id); }}>Discard</button>
      <button class="btn sm primary" onclick={() => { select(tx.id, false); void decide(true, tx.id); }}>Accept</button>
    </div>
  {/if}
</div>

<style>
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--viewport); color: var(--on-viewport); overflow: hidden; cursor: grab; touch-action: none; user-select: none; outline: none; }
  .stage.orbiting { cursor: grabbing; }
  .stage.flat { cursor: default; }
  .stage:focus-visible { box-shadow: inset 0 0 0 2px var(--brass); }
  .shot { position: absolute; display: block; pointer-events: none; transition: opacity var(--t-med) var(--ease-out); }
  .flat .shot { box-shadow: 0 0 0 1px color-mix(in srgb, var(--on-viewport) 24%, transparent); }
  .shot.dim { opacity: .45; }
  .size { position: absolute; left: 0; right: 0; bottom: 10px; text-align: center; font-size: 11px; color: var(--on-viewport-2); }
  .sel { position: absolute; pointer-events: none; }
  .pick-ping { position: absolute; width: 22px; height: 22px; margin: -11px 0 0 -11px; border-radius: 50%; border: 2px solid var(--color-accent-dark); pointer-events: none; animation: pick-pulse 360ms ease-out forwards; }
  @keyframes pick-pulse { from { transform: scale(.45); opacity: .95; } to { transform: scale(1.35); opacity: 0; } }
  .hint { position: absolute; left: 10px; bottom: 10px; display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: var(--r-sm); background: color-mix(in srgb, var(--overlay) 74%, transparent); color: color-mix(in srgb, var(--on-overlay) 72%, transparent); backdrop-filter: blur(8px); font-size: 11px; pointer-events: auto; }
  .hint .hbtn { display: inline-flex; align-items: center; gap: 4px; color: color-mix(in srgb, var(--on-overlay) 88%, transparent); font-size: 11px; font-weight: 500; padding: 1px 4px; border-radius: var(--r-xs); }
  .hint .hbtn:hover { color: var(--on-overlay); background: color-mix(in srgb, var(--on-overlay) 12%, transparent); }
  .hint kbd { font-family: var(--mono); font-size: 10px; opacity: .7; }
  .hint .hsep { width: 1px; height: 11px; background: color-mix(in srgb, var(--on-overlay) 22%, transparent); }
  .gizmo { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .arm { stroke-width: 2; stroke-linecap: round; }
  .x { --axis: var(--scene-axis-x); } .y { --axis: var(--scene-axis-y); } .z { --axis: var(--scene-axis-z); } .all { --axis: var(--on-overlay); }
  .arm { stroke: var(--axis); }
  .handle { pointer-events: auto; cursor: pointer; outline: none; }
  .hit { fill: transparent; }
  .head { fill: var(--axis); stroke: rgba(0, 0, 0, .55); stroke-width: 1; }
  .head.ring { fill: var(--viewport); stroke: var(--axis); stroke-width: 2.5; }
  .handle:hover .head { stroke: var(--on-overlay); }
  .pivot { fill: var(--on-overlay); stroke: rgba(0, 0, 0, .55); }
  .ball-fill { pointer-events: none; }
  .ball-rim { fill: none; stroke: color-mix(in srgb, var(--on-overlay) 22%, transparent); stroke-width: 1; pointer-events: none; }
  .ring-back { fill: none; stroke: var(--axis); stroke-width: 1.25; stroke-dasharray: 3 3; opacity: .24; pointer-events: none; }
  .ring-back.dim { opacity: .08; }
  .ring-hit { fill: none; stroke: transparent; stroke-width: 14; pointer-events: stroke; }
  .ring-vis { fill: none; stroke: var(--axis); stroke-width: 2.5; stroke-linecap: round; opacity: .92; pointer-events: none; transition: stroke-width 80ms ease-out, opacity 80ms ease-out; }
  .ring-grip { fill: var(--axis); stroke: rgba(0, 0, 0, .55); stroke-width: 1; pointer-events: none; }
  .handle:hover .ring-vis, .handle.active .ring-vis { stroke-width: 3.6; opacity: 1; }
  .handle:hover .ring-grip, .handle.active .ring-grip { stroke: var(--on-overlay); stroke-width: 1.5; }
  .handle.dim { opacity: .22; }
  .turn-ring { fill: none; stroke: color-mix(in srgb, var(--on-overlay) 24%, transparent); stroke-width: 1.5; stroke-dasharray: 4 4; pointer-events: none; }
  .turn-badge rect { fill: var(--overlay); stroke: color-mix(in srgb, var(--on-overlay) 25%, transparent); }
  .turn-badge text { fill: var(--on-overlay); font-family: var(--mono); font-size: 11px; font-weight: 600; }
  .note { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(380px, calc(100% - 48px)); display: grid; justify-items: center; gap: 4px; text-align: center; cursor: default; }
  .note h3 { margin: 8px 0 0; font-size: 15px; font-weight: 500; }
  .note p { margin: 0 0 10px; font-size: 13px; color: var(--on-viewport-2); }
  .btn.onstage { background: color-mix(in srgb, var(--on-overlay) 10%, transparent); border-color: color-mix(in srgb, var(--on-overlay) 24%, transparent); color: var(--on-overlay); box-shadow: none; }
  .was { position: absolute; right: 10px; top: 48px; width: 216px; margin: 0; border-radius: var(--r-md); overflow: hidden; border: 1px solid color-mix(in srgb, var(--on-overlay) 30%, transparent); box-shadow: var(--shadow-md); background: var(--viewport); pointer-events: none; }
  .was img { display: block; width: 100%; }
  .was figcaption { position: absolute; left: 6px; top: 6px; font-size: 11px; font-weight: 500; line-height: 18px; padding: 0 6px; border-radius: var(--r-xs); background: var(--overlay); color: var(--on-overlay); }
  .accept { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 16px; max-width: calc(100% - 24px); border-radius: var(--r-xl); background: var(--bg-raised); color: var(--text); border: 1px solid var(--line-strong); box-shadow: var(--shadow-lg); white-space: nowrap; cursor: default; }
  .accept::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 2px; border-radius: 1px; background: var(--brass); }
  .what { display: grid; min-width: 0; margin-right: 4px; }
  .what b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .what span { font-size: 12px; color: var(--text-3); }
</style>
