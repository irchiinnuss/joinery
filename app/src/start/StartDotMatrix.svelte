<script lang="ts">
  import { onMount } from "svelte";
  import { reduced } from "../lib/motion";

  /** Full-screen animated dot-matrix showcase for the zero-projects start screen.
   *  Measures the container with ResizeObserver so the 144×76 dot matrix fills nearly
   *  the entire window edge-to-edge at any aspect ratio, with uniform dot radius everywhere.
   *  Picks a random scene on open (never repeating the last one); clicking cycles scenes. */

  const COLS = 144;
  const ROWS = 76;
  const STEP_MS = 24;
  const LAST_KEY = "joinery.startDotScene";

  const SCENES = [
    { id: "racing", label: "racing game", cycle: 160 },
    { id: "samurai", label: "samurai game", cycle: 160 },
    { id: "fighter", label: "fighting game", cycle: 180 },
    { id: "platformer", label: "platformer", cycle: 140 },
  ] as const;

  let { onscene }: { onscene?: (label: string) => void } = $props();

  function pickInitial(): number {
    if (reduced()) return 0;
    let last = -1;
    try {
      const saved = localStorage.getItem(LAST_KEY);
      if (saved) last = SCENES.findIndex((s) => s.id === saved);
    } catch { /* ignore */ }
    const pool = SCENES.map((_, i) => i).filter((i) => i !== last);
    const chosen = pool[Math.floor(Math.random() * pool.length)] ?? 0;
    try { localStorage.setItem(LAST_KEY, SCENES[chosen].id); } catch { /* ignore */ }
    return chosen;
  }

  let sceneIdx = $state(pickInitial());
  let wrap = $state<HTMLDivElement | null>(null);
  let canvas = $state<HTMLCanvasElement | null>(null);
  let tick = 0;
  let cycles = 0;

  $effect(() => {
    onscene?.(SCENES[sceneIdx].label);
  });

  const grid = new Float32Array(COLS * ROWS);

  function clear() {
    grid.fill(0);
  }

  function setDot(x: number, y: number, v = 1) {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= COLS || iy < 0 || iy >= ROWS) return;
    const i = iy * COLS + ix;
    if (v > grid[i]) grid[i] = v;
  }

  function fillRect(x0: number, y0: number, w: number, h: number, v = 1) {
    const ix0 = Math.round(x0);
    const iy0 = Math.round(y0);
    const iw = Math.round(w);
    const ih = Math.round(h);
    for (let y = 0; y < ih; y++) {
      for (let x = 0; x < iw; x++) setDot(ix0 + x, iy0 + y, v);
    }
  }

  function drawCircle(cx: number, cy: number, r: number, v = 1, fill = false) {
    const r2 = r * r;
    for (let y = Math.floor(cy - r - 1); y <= Math.ceil(cy + r + 1); y++) {
      for (let x = Math.floor(cx - r - 1); x <= Math.ceil(cx + r + 1); x++) {
        const d2 = (x - cx) * (x - cx) + (y - cy) * (y - cy);
        if (fill ? d2 <= r2 : Math.abs(Math.sqrt(d2) - r) <= 0.6) {
          setDot(x, y, v);
        }
      }
    }
  }

  function drawLine(x0: number, y0: number, x1: number, y1: number, v = 1) {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < 360; guard++) {
      setDot(ix0, iy0, v);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; ix0 += sx; }
      if (e2 < dx) { err += dx; iy0 += sy; }
    }
  }

  function drawThickLine(x0: number, y0: number, x1: number, y1: number, v = 1) {
    drawLine(x0, y0, x1, y1, v);
    drawLine(x0 + 1, y0, x1 + 1, y1, v);
    drawLine(x0, y0 + 1, x1, y1 + 1, v);
  }

  function fillTri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, v = 1) {
    const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
    const maxX = Math.min(COLS - 1, Math.ceil(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
    const maxY = Math.min(ROWS - 1, Math.ceil(Math.max(y0, y1, y2)));
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (Math.abs(area) < 0.001) return;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = (x1 - x) * (y2 - y) - (x2 - x) * (y1 - y);
        const w1 = (x2 - x) * (y0 - y) - (x0 - x) * (y2 - y);
        const w2 = (x0 - x) * (y1 - y) - (x1 - x) * (y0 - y);
        if ((w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0)) {
          setDot(x, y, v);
        }
      }
    }
  }

  function drawSprite(x: number, y: number, rows: string[], v = 1, flipX = false) {
    const w = rows[0]?.length ?? 0;
    for (let r = 0; r < rows.length; r++) {
      const line = rows[r];
      for (let c = 0; c < line.length; c++) {
        const ch = line[c];
        if (ch === " ") continue;
        const val = ch === "." ? v * 0.35 : ch === "+" ? v * 0.68 : v;
        const gx = flipX ? x + (w - 1 - c) : x + c;
        setDot(gx, y + r, val);
      }
    }
  }

  const GLYPHS: Record<string, string[]> = {
    "0": ["###", "# #", "# #", "# #", "###"],
    "1": [" # ", "## ", " # ", " # ", "###"],
    "2": ["###", "  #", "###", "#  ", "###"],
    "3": ["###", "  #", "###", "  #", "###"],
    "4": ["# #", "# #", "###", "  #", "  #"],
    "5": ["###", "#  ", "###", "  #", "###"],
    "6": ["###", "#  ", "###", "# #", "###"],
    "7": ["###", "  #", "  #", " # ", " # "],
    "8": ["###", "# #", "###", "# #", "###"],
    "9": ["###", "# #", "###", "  #", "###"],
  };
  function drawText(x: number, y: number, text: string, v = 0.85) {
    let cx = Math.round(x);
    for (const ch of text) {
      const g = GLYPHS[ch];
      if (g) drawSprite(cx, y, g, v);
      cx += 4;
    }
  }

  function clamp(v: number, lo: number, hi: number) {
    return Math.max(lo, Math.min(hi, v));
  }

  function drawSpark(x: number, y: number, phase: number) {
    const r = 1.5 + phase * 6;
    setDot(x, y, 1);
    drawLine(x - r, y - r, x - r * 0.4, y - r * 0.4, 0.95);
    drawLine(x + r, y - r, x + r * 0.4, y - r * 0.4, 0.95);
    drawLine(x - r, y + r, x - r * 0.4, y + r * 0.4, 0.8);
    drawLine(x + r, y + r, x + r * 0.4, y + r * 0.4, 0.8);
    setDot(x, y - r * 1.2, 0.85);
    setDot(x, y + r * 1.2, 0.85);
  }

  // ============================================================================
  // Scene 1: Kurosawa Samurai (crisp high-res silhouette, iaido katana draw & crescent slash)
  // ============================================================================
  function renderSamurai(u: number) {
    const a = u * Math.PI * 2;
    const groundY = 62;

    const moonX = 104;
    const moonY = 26;
    drawCircle(moonX, moonY, 18, 0.16, true);
    drawCircle(moonX, moonY, 18, 0.42, false);

    // Gnarled pine tree on left ridge
    drawThickLine(12, groundY + 4, 16, 30, 0.42);
    drawThickLine(16, 36, 34, 28, 0.36);
    drawThickLine(15, 42, 3, 34, 0.36);
    fillRect(22, 24, 20, 4, 0.34);
    fillRect(26, 22, 13, 3, 0.34);
    fillRect(1, 30, 14, 4, 0.32);
    fillRect(8, 26, 16, 4, 0.35);

    // Curved hilltop ridge
    for (let x = 0; x < COLS; x++) {
      const hill = Math.round(Math.sin((x / COLS) * Math.PI) * -4 + Math.cos(x * 0.06) * 1.5);
      const gy = groundY + hill;
      drawLine(x, gy, x, ROWS - 1, 0.24);
      setDot(x, gy, 0.62);
      if (x % 7 === 0 && (x < 42 || x > 86)) {
        const sway = Math.sin(a * 2 + x * 0.18) * 2.5;
        drawLine(x, gy, x + sway, gy - 7 - (x % 4), 0.38);
      }
    }

    const sx = 58;
    const breath = Math.sin(a * 2) * 0.5;
    const sy = 28 + breath;
    const crouching = u > 0.42 && u < 0.54;
    const slashing = u >= 0.52 && u < 0.72;
    const bodyY = sy + (crouching ? 2 : 0);

    // Wide curved Kasa hat
    fillTri(sx - 13, bodyY + 4, sx + 13, bodyY + 4, sx, bodyY - 3, 0.96);
    drawLine(sx - 14, bodyY + 4, sx + 14, bodyY + 4, 1);
    fillRect(sx - 3, bodyY + 5, 6, 4, 0.88);

    // Armored haori & billowing hakama
    fillTri(sx - 8, bodyY + 9, sx + 8, bodyY + 9, sx + 6, bodyY + 20, 0.92);
    fillTri(sx - 8, bodyY + 9, sx - 6, bodyY + 20, sx + 6, bodyY + 20, 0.92);
    for (let i = 0; i < 16; i++) {
      const wave = Math.sin(a * 3 - i * 0.45) * (1 + i * 0.14);
      drawLine(sx - 6 - i, bodyY + 11 + wave, sx - 6 - i, bodyY + 16 + wave, 0.8 - i * 0.038);
    }
    fillTri(sx - 6, bodyY + 20, sx, bodyY + 20, sx - 10, 59, 0.92);
    fillTri(sx, bodyY + 20, sx + 6, bodyY + 20, sx + 10, 59, 0.92);
    drawThickLine(sx - 15, bodyY + 21, sx - 1, bodyY + 17, 0.75);

    const handX = sx + 7;
    const handY = bodyY + 14;
    if (u < 0.42 || u >= 0.86) {
      const tipX = handX + 26;
      const tipY = handY - 12 + Math.sin(a * 2) * 0.6;
      drawLine(handX - 4, handY + 2, handX, handY, 0.75);
      setDot(handX, handY - 1, 1);
      setDot(handX, handY + 1, 1);
      drawLine(handX, handY, tipX, tipY, 1);
      drawLine(handX, handY + 1, tipX - 1, tipY + 1, 0.7);
      const g = (u * 2.5) % 1;
      setDot(handX + (tipX - handX) * g, handY + (tipY - handY) * g - 1, 1);
    } else if (u < 0.52) {
      const p = (u - 0.42) / 0.10;
      const ang = -0.45 - p * 1.95;
      drawLine(handX, handY, handX + Math.cos(ang) * 26, handY + Math.sin(ang) * 22, 1);
    } else if (slashing) {
      const p = (u - 0.52) / 0.20;
      const startAng = -2.3;
      const curAng = startAng + p * 3.1;
      for (let s = 0; s <= 28; s++) {
        const frac = s / 28;
        const ang = startAng + frac * (curAng - startAng);
        const fade = Math.pow(frac, 1.4) * (1 - p * 0.35);
        for (let r = 20; r <= 31; r += 2) {
          setDot(handX + Math.cos(ang) * r, handY + Math.sin(ang) * (r * 0.78), fade);
        }
      }
      drawLine(handX, handY, handX + Math.cos(curAng) * 29, handY + Math.sin(curAng) * 23, 1);
    } else {
      const p = (u - 0.72) / 0.14;
      const ang = 0.8 - p * 1.25;
      drawLine(handX, handY, handX + Math.cos(ang) * 27, handY + Math.sin(ang) * 22, 0.95);
    }

    for (let i = 0; i < 20; i++) {
      const lx = ((i * 23 - u * COLS) % COLS + COLS) % COLS;
      const ly = ((i * 13 + u * (groundY - 4) + Math.sin(a * 2 + i) * 3) % (groundY - 4) + (groundY - 4)) % (groundY - 4);
      setDot(lx, ly, 0.42 + (i % 3) * 0.18);
      if (i % 2 === 0) setDot(lx + 1, ly, 0.28);
    }
  }

  // ============================================================================
  // Scene 2: Racing (OutRun highway rushing toward viewer, seamless loop)
  // ============================================================================
  const SPORTS_CAR_A = [
    "     .########.     ",
    "   ##############   ",
    "  ###..######..###  ",
    " ################## ",
    "####.##########.####",
    "####################",
    "###..##########..###",
    " ###            ### ",
  ];
  const SPORTS_CAR_B = [
    "     .########.     ",
    "   ##############   ",
    "  ###..######..###  ",
    " ################## ",
    "####+##########+####",
    "####################",
    "###++##########++###",
    "  ##            ##  ",
  ];
  function renderRacing(u: number) {
    const horizon = 22;
    const a = u * Math.PI * 2;
    const curve = Math.sin(a) * 22 + Math.sin(a * 2) * 7;
    const speed = u * 28;

    drawCircle(COLS / 2 - curve * 0.4, horizon - 8, 7.5, 0.22, true);
    for (let x = 0; x < COLS; x++) {
      const mx = x * 0.08 - Math.sin(a) * 3;
      const h = Math.round(Math.sin(mx) * 4.5 + Math.cos(mx * 0.42) * 3.5 + 3.5);
      drawLine(x, horizon - Math.max(0, h), x, horizon, 0.2);
      setDot(x, horizon - Math.max(0, h), 0.42);
    }
    drawLine(0, horizon, COLS - 1, horizon, 0.35);

    for (let y = horizon + 1; y < ROWS; y++) {
      const p = (y - horizon) / (ROWS - horizon);
      const z = 2.4 / (p + 0.1);
      const center = COLS / 2 + curve * Math.pow(1 - p, 2);
      const halfW = 8 + p * 52;
      const left = center - halfW;
      const right = center + halfW;

      setDot(left, y, 0.9);
      setDot(right, y, 0.9);

      if (Math.floor(z * 1.1 + speed) % 2 === 0) {
        setDot(left - 1, y, 0.55);
        setDot(left - 2, y, 0.35);
        setDot(right + 1, y, 0.55);
        setDot(right + 2, y, 0.35);
      }

      const dash = ((z * 0.8 + speed) % 3 + 3) % 3;
      if (dash < 1.35) {
        setDot(center - halfW * 0.33, y, 0.48);
        setDot(center + halfW * 0.33, y, 0.48);
      }

      const pole = ((z * 0.45 + speed * 0.65) % 4 + 4) % 4;
      if (pole < 0.38 && p > 0.1) {
        const ph = 2 + Math.round(p * 9);
        const lx = left - 5 - p * 9;
        const rx = right + 5 + p * 9;
        drawLine(lx, y, lx, y - ph, 0.5 + p * 0.4);
        drawLine(rx, y, rx, y - ph, 0.5 + p * 0.4);
        setDot(lx + 1, y - ph, 0.85);
        setDot(rx - 1, y - ph, 0.85);
      }
    }

    const rivals = [
      { phase: u, lane: -0.48 },
      { phase: (u + 0.5) % 1, lane: 0.48 },
    ];
    for (const rv of rivals) {
      const p = Math.pow(rv.phase, 1.9);
      if (p < 0.05 || p > 0.98) continue;
      const ry = horizon + 2 + p * (ROWS - horizon - 3);
      const rCenter = COLS / 2 + curve * Math.pow(1 - p, 2) + rv.lane * (8 + p * 52);
      const rw = Math.max(4, Math.round(3 + p * 14));
      const rh = Math.max(2, Math.round(2 + p * 6));
      fillRect(rCenter - rw / 2, ry - rh, rw, rh, 0.65);
      setDot(rCenter - rw / 2 + 1, ry - 1, 1);
      setDot(rCenter + rw / 2 - 1, ry - 1, 1);
    }

    const steer = Math.sin(a * 2 - 0.5) * 16;
    const cx = Math.round(COLS / 2 + steer) - 10;
    const cy = ROWS - 11;
    drawSprite(cx, cy, Math.floor(u * 40) % 2 === 0 ? SPORTS_CAR_A : SPORTS_CAR_B, 1);
    if (Math.floor(u * 32) % 2 === 0) {
      setDot(cx + 4, ROWS - 2, 0.4);
      setDot(cx + 15, ROWS - 2, 0.4);
    }
  }

  // ============================================================================
  // Scene 3: Fighter (martial arts bout with combos, fireball, jump-kick, seamless loop)
  // ============================================================================
  function drawFighter(cx: number, floorY: number, facing: 1 | -1, pose: string, v = 1) {
    const f = facing;
    drawCircle(cx, floorY - 19, 2.5, v, true);
    drawLine(cx - f * 3, floorY - 20, cx - f * 7, floorY - 19 + (pose === "jump" ? -2 : 0), v * 0.65);
    drawThickLine(cx, floorY - 16, cx, floorY - 9, v);

    if (pose === "idle") {
      drawLine(cx, floorY - 14, cx + f * 5, floorY - 13, v);
      drawLine(cx + f * 5, floorY - 13, cx + f * 6, floorY - 16, v);
      drawLine(cx, floorY - 13, cx - f * 3, floorY - 11, v * 0.85);
      drawThickLine(cx, floorY - 9, cx - f * 4, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 4, floorY - 1, v);
    } else if (pose === "punch") {
      drawThickLine(cx, floorY - 14, cx + f * 12, floorY - 14, v);
      drawLine(cx, floorY - 13, cx - f * 4, floorY - 12, v * 0.8);
      drawThickLine(cx, floorY - 9, cx - f * 5, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 5, floorY - 1, v);
    } else if (pose === "uppercut") {
      drawThickLine(cx, floorY - 14, cx + f * 7, floorY - 25, v);
      drawLine(cx, floorY - 13, cx - f * 4, floorY - 10, v * 0.8);
      drawThickLine(cx, floorY - 9, cx - f * 3, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 4, floorY - 1, v);
    } else if (pose === "kick") {
      drawLine(cx, floorY - 14, cx - f * 5, floorY - 12, v * 0.85);
      drawThickLine(cx, floorY - 9, cx - f * 3, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 13, floorY - 13, v);
    } else if (pose === "jump") {
      drawLine(cx, floorY - 14, cx - f * 5, floorY - 16, v * 0.85);
      drawThickLine(cx, floorY - 9, cx - f * 4, floorY - 5, v);
      drawThickLine(cx, floorY - 9, cx + f * 11, floorY - 7, v);
    } else if (pose === "block") {
      drawThickLine(cx + f * 3, floorY - 17, cx + f * 3, floorY - 11, v);
      drawThickLine(cx, floorY - 9, cx - f * 3, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 3, floorY - 1, v);
    } else if (pose === "cast") {
      drawThickLine(cx, floorY - 14, cx + f * 10, floorY - 14, v);
      drawThickLine(cx, floorY - 12, cx + f * 10, floorY - 12, v);
      drawThickLine(cx, floorY - 9, cx - f * 5, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 5, floorY - 1, v);
    } else {
      drawLine(cx, floorY - 14, cx - f * 6, floorY - 16, v * 0.85);
      drawThickLine(cx, floorY - 9, cx - f * 5, floorY - 1, v);
      drawThickLine(cx, floorY - 9, cx + f * 2, floorY - 1, v);
    }
  }

  function renderFighter(u: number) {
    const floor = ROWS - 11;
    drawLine(6, floor, COLS - 7, floor, 0.55);
    for (let x = 14; x < COLS - 14; x += 14) {
      drawLine(x, floor, x + (x - COLS / 2) * 0.25, ROWS - 2, 0.22);
    }

    let lx = 44;
    let ly = 0;
    let rx = 100;
    let ry = 0;
    let lPose = "idle";
    let rPose = "idle";
    let spark: [number, number, number] | null = null;
    let hpL = 42;
    let hpR = 42;
    const bounce = Math.round(Math.sin(u * Math.PI * 16) * 0.8);

    if (u < 0.12) {
      const p = u / 0.12;
      lx = 44 + p * 16;
      rx = 100 - p * 16;
      ly = bounce;
      ry = -bounce;
    } else if (u < 0.22) {
      const p = (u - 0.12) / 0.10;
      lx = 60 + Math.sin(p * Math.PI) * 5;
      rx = 84;
      lPose = p < 0.5 ? "punch" : "uppercut";
      rPose = p < 0.5 ? "block" : "hit";
      if (p >= 0.45) {
        spark = [76, floor - 18, (p - 0.45) / 0.55];
        hpR = 30;
      }
    } else if (u < 0.34) {
      const p = (u - 0.22) / 0.12;
      lx = 60 - p * 20;
      rx = 84 + Math.sin(p * Math.PI * 0.5) * 22;
      ry = p < 0.5 ? -Math.sin(p * Math.PI * 2) * 6 : 0;
      rPose = p < 0.5 ? "hit" : "idle";
      hpR = 30;
    } else if (u < 0.58) {
      const p = (u - 0.34) / 0.24;
      lx = 40;
      rx = 106;
      rPose = p < 0.42 ? "cast" : "idle";
      hpR = 30;
      if (p > 0.2) {
        const bp = (p - 0.2) / 0.8;
        const bx = 94 - bp * 76;
        const by = floor - 13;
        drawCircle(bx, by, 3.5, 1, true);
        drawLine(bx + 5, by, bx + 13, by, 0.55);
        drawLine(bx + 4, by - 2, bx + 10, by - 2, 0.35);
        drawLine(bx + 4, by + 2, bx + 10, by + 2, 0.35);
      }
      if (p > 0.44) {
        const jp = (p - 0.44) / 0.56;
        lx = 40 + jp * 44;
        ly = -Math.sin(jp * Math.PI) * 20;
        lPose = "jump";
      }
    } else if (u < 0.70) {
      const p = (u - 0.58) / 0.12;
      lx = 84 + Math.sin(p * Math.PI) * 6;
      rx = 106 - p * 6;
      lPose = "kick";
      rPose = "hit";
      spark = [96, floor - 14, p];
      hpR = 16;
    } else if (u < 0.84) {
      const p = (u - 0.70) / 0.14;
      rx = 100 - Math.sin(p * Math.PI) * 14;
      lx = 84 - p * 30;
      rPose = p < 0.6 ? "kick" : "idle";
      lPose = p < 0.6 ? "block" : "idle";
      if (p < 0.5) spark = [lx + 10, floor - 14, p * 2];
      hpL = 34;
      hpR = 16;
    } else {
      const p = (u - 0.84) / 0.16;
      lx = 54 - p * 10;
      rx = 100;
      ly = -Math.sin(p * Math.PI) * 6;
      ry = -Math.sin(p * Math.PI) * 6;
      hpL = Math.round(34 + p * 8);
      hpR = Math.round(16 + p * 26);
    }

    fillRect(10, 6, 42, 4, 0.2);
    fillRect(10, 6, hpL, 4, 0.92);
    fillRect(COLS - 52, 6, 42, 4, 0.2);
    fillRect(COLS - 10 - hpR, 6, hpR, 4, 0.92);
    const timer = String(99 - Math.floor(u * 12)).padStart(2, "0");
    drawText(COLS / 2 - 4, 6, timer, 0.75);

    drawFighter(Math.round(lx), Math.round(floor + ly), 1, lPose, 1);
    drawFighter(Math.round(rx), Math.round(floor + ry), -1, rPose, 0.9);
    if (spark) drawSpark(spark[0], spark[1], spark[2]);
  }

  // ============================================================================
  // Scene 4: Platformer (clean deterministic physics, high-res runner, seamless loop)
  // ============================================================================
  function renderPlatformer(u: number) {
    const LOOP = 180;
    const scroll = u * LOOP;
    const playerScreenX = 40;
    const playerWorldX = (scroll + playerScreenX) % LOOP;

    for (let i = 0; i < 16; i++) {
      const sx = ((i * 23 - u * COLS) % COLS + COLS) % COLS;
      const sy = 4 + (i * 7) % 16;
      setDot(sx, sy, 0.25 + (i % 2) * 0.15);
    }
    for (let x = 0; x < COLS; x++) {
      const hx = (x + u * COLS) * 0.05;
      const hy = 62 + Math.round(Math.sin(hx) * 5 + Math.cos(hx * 0.5) * 4);
      setDot(x, hy, 0.2);
    }

    const plats = [
      { x: 0, w: 44, y: 58 },
      { x: 58, w: 42, y: 47 },
      { x: 114, w: 48, y: 53 },
    ];
    for (const pl of plats) {
      for (const offset of [-LOOP, 0, LOOP]) {
        const sx = pl.x + offset - scroll;
        if (sx + pl.w < 0 || sx > COLS) continue;
        fillRect(sx, pl.y, pl.w, 3, 0.85);
        for (let bx = 3; bx < pl.w - 3; bx += 6) setDot(sx + bx, pl.y + 4, 0.3);
      }
    }

    let playerY = 58;
    let airborne = false;
    const activePlat = plats.find((pl) => playerWorldX >= pl.x && playerWorldX <= pl.x + pl.w);
    if (activePlat) {
      playerY = activePlat.y;
    } else {
      airborne = true;
      let prev = plats[plats.length - 1];
      let next = plats[0];
      let gapStart = prev.x + prev.w;
      let gapEnd = next.x + LOOP;
      const wx = playerWorldX < plats[0].x ? playerWorldX + LOOP : playerWorldX;
      for (let i = 0; i < plats.length; i++) {
        const a = plats[i];
        const b = plats[(i + 1) % plats.length];
        const s = a.x + a.w;
        const e = i + 1 < plats.length ? b.x : b.x + LOOP;
        if (wx >= s && wx <= e) {
          prev = a;
          next = b;
          gapStart = s;
          gapEnd = e;
          break;
        }
      }
      const t = clamp((wx - gapStart) / Math.max(1, gapEnd - gapStart), 0, 1);
      playerY = prev.y + (next.y - prev.y) * t - Math.sin(t * Math.PI) * 15;
    }

    const coins = [
      { wx: 51, wy: 35 },
      { wx: 107, wy: 33 },
      { wx: 171, wy: 39 },
    ];
    for (const c of coins) {
      const dist = ((playerWorldX - c.wx) % LOOP + LOOP) % LOOP;
      for (const offset of [-LOOP, 0, LOOP]) {
        const sx = c.wx + offset - scroll;
        if (sx < -6 || sx > COLS + 6) continue;
        if (dist < 14) {
          drawSpark(sx, c.wy, dist / 14);
        } else {
          const bob = Math.sin(u * Math.PI * 8 + c.wx) * 1.5;
          drawCircle(sx, c.wy + bob, 2.2, 0.95, false);
          setDot(sx, c.wy + bob, 1);
        }
      }
    }

    const px = playerScreenX;
    const py = Math.round(playerY);
    drawCircle(px, py - 11, 2, 1, true);
    drawThickLine(px, py - 9, px, py - 4, 1);
    for (let i = 1; i <= 7; i++) {
      setDot(px - 1 - i, py - 8 + Math.sin(u * Math.PI * 10 - i * 0.8) * 1.2, 0.7 - i * 0.07);
    }
    if (airborne) {
      drawLine(px, py - 7, px + 4, py - 10, 1);
      drawLine(px, py - 4, px - 3, py - 1, 1);
      drawLine(px, py - 4, px + 4, py - 2, 1);
    } else {
      const stride = Math.sin(u * Math.PI * 24) * 4;
      drawLine(px, py - 7, px + stride * 0.7, py - 5, 0.9);
      drawLine(px, py - 4, px + stride, py - 1, 1);
      drawLine(px, py - 4, px - stride, py - 1, 1);
    }
  }

  let cssW = 960;
  let cssH = 500;

  function resize() {
    if (!wrap) return;
    const r = wrap.getBoundingClientRect();
    if (r.width > 10 && r.height > 10) {
      cssW = Math.floor(r.width);
      cssH = Math.floor(r.height);
      paint();
    }
  }

  function paint() {
    const el = canvas;
    if (!el || cssW < 10 || cssH < 10) return;
    clear();
    const scene = SCENES[sceneIdx];
    const u = (tick % scene.cycle) / scene.cycle;
    if (scene.id === "samurai") renderSamurai(u);
    else if (scene.id === "racing") renderRacing(u);
    else if (scene.id === "fighter") renderFighter(u);
    else renderPlatformer(u);

    const dpr = window.devicePixelRatio || 1;
    const pw = Math.round(cssW * dpr);
    const ph = Math.round(cssH * dpr);
    if (el.width !== pw || el.height !== ph) {
      el.width = pw;
      el.height = ph;
      el.style.width = `${cssW}px`;
      el.style.height = `${cssH}px`;
    }

    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Fill the container edge-to-edge while keeping square dot cells and uniform dot radius
    const pitch = Math.min(cssW / COLS, cssH / ROWS);
    const dotR = Math.max(1.2, pitch * 0.30);
    const ox = (cssW - COLS * pitch) / 2;
    const oy = (cssH - ROWS * pitch) / 2;

    const color = getComputedStyle(el).color;
    ctx.fillStyle = color;

    for (let gy = 0; gy < ROWS; gy++) {
      const cy = oy + (gy + 0.5) * pitch;
      for (let gx = 0; gx < COLS; gx++) {
        const v = grid[gy * COLS + gx];
        if (v <= 0.02) continue;
        ctx.globalAlpha = Math.min(1, 0.14 + v * 0.86);
        ctx.beginPath();
        ctx.arc(ox + (gx + 0.5) * pitch, cy, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  function nextScene() {
    sceneIdx = (sceneIdx + 1) % SCENES.length;
    try { localStorage.setItem(LAST_KEY, SCENES[sceneIdx].id); } catch { /* ignore */ }
    tick = 0;
    cycles = 0;
    paint();
  }

  onMount(() => {
    resize();
    const ro = new ResizeObserver(resize);
    if (wrap) ro.observe(wrap);

    let raf = 0;
    let last = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (now - last < STEP_MS) return;
      last = now;
      tick += 1;
      if (tick >= SCENES[sceneIdx].cycle) {
        tick = 0;
        cycles += 1;
        if (cycles >= 2) {
          cycles = 0;
          sceneIdx = (sceneIdx + 1) % SCENES.length;
          try { localStorage.setItem(LAST_KEY, SCENES[sceneIdx].id); } catch { /* ignore */ }
        }
      }
      paint();
    };
    const sync = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      if (reduced()) {
        tick = 24;
        paint();
      } else if (!document.hidden) {
        paint();
        raf = requestAnimationFrame(loop);
      }
    };
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const watch = new MutationObserver(() => { paint(); sync(); });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "data-reduce-motion"] });
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      watch.disconnect();
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  });
</script>

<div class="dm-wrap" bind:this={wrap} data-scene={SCENES[sceneIdx].id}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <canvas bind:this={canvas} class="dm-canvas" aria-hidden="true" onclick={nextScene}></canvas>
</div>

<style>
  .dm-wrap {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .dm-canvas {
    display: block;
    color: var(--text);
    user-select: none;
  }
</style>
