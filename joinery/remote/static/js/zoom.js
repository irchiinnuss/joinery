// The arithmetic of the asset viewer's gestures: pinch-zoom and pan of a picture, the
// details sheet's stops, and a picture's single channels. Pure, so it is tested on its own
// (tests/remote_page/viewer.test.mjs).

export const MAX_ZOOM = 8;
export const DOUBLE_TAP_ZOOM = 2.5;

// A view is {scale, x, y}: the picture scaled about its box's centre, then moved by x, y.
export function fitView() {
  return { scale: 1, x: 0, y: 0 };
}

// Keep [view] inside what makes sense for a picture [w]×[h] in a box [bw]×[bh]: never
// smaller than fitted, never past MAX_ZOOM, and never dragged off so far that the box
// shows nothing but margin.
export function clampView(view, w, h, bw, bh) {
  const scale = Math.max(1, Math.min(MAX_ZOOM, view.scale));
  const overX = Math.max(0, (w * scale - bw) / 2);
  const overY = Math.max(0, (h * scale - bh) / 2);
  return {
    scale,
    x: Math.max(-overX, Math.min(overX, view.x)) + 0,
    y: Math.max(-overY, Math.min(overY, view.y)) + 0,
  };
}

// The view after two fingers moved from [a0, b0] to [a1, b1] (points relative to the
// box's centre): the picture grows by how far they spread, and what was under their
// midpoint stays under it.
export function pinchView(view, a0, b0, a1, b1) {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1;
  const scale = Math.max(1, Math.min(MAX_ZOOM, view.scale * (d1 / d0)));
  const ratio = scale / view.scale;
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
  const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  return { scale, x: m1.x - (m0.x - view.x) * ratio, y: m1.y - (m0.y - view.y) * ratio };
}

// A double tap at [point] (relative to the box's centre): in to DOUBLE_TAP_ZOOM about
// that point, or back to fitted when already zoomed.
export function tapZoom(view, point) {
  if (view.scale > 1.01) return fitView();
  const ratio = DOUBLE_TAP_ZOOM / view.scale;
  return { scale: DOUBLE_TAP_ZOOM, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio };
}

// The details sheet rests at one of [stops] (heights in px, ascending). Where it settles
// when let go at [height] moving at [velocity] px/ms (positive: growing): a flick goes
// to the next stop that way, otherwise the nearest.
export function sheetStop(height, velocity, stops, flick = 0.4) {
  const sorted = [...stops].sort((a, b) => a - b);
  if (Math.abs(velocity) >= flick) {
    if (velocity > 0) return sorted.find((stop) => stop > height + 1) ?? sorted[sorted.length - 1];
    return [...sorted].reverse().find((stop) => stop < height - 1) ?? sorted[0];
  }
  return sorted.reduce((best, stop) => (Math.abs(stop - height) < Math.abs(best - height) ? stop : best), sorted[0]);
}

// The sheet's height while dragged past its ends: it gives a little, then holds.
export function sheetPull(height, least, most) {
  if (height > most) return most + (height - most) * 0.2;
  if (height < least) return least - (least - height) * 0.2;
  return height;
}

export const CHANNELS = ["rgb", "r", "g", "b", "a"];

// One channel of RGBA [data] as grey (alpha as white on black), written into [out].
export function channelPixels(data, channel, out = new Uint8ClampedArray(data.length)) {
  const offset = { r: 0, g: 1, b: 2, a: 3 }[channel];
  if (offset === undefined) {
    out.set(data);
    return out;
  }
  for (let i = 0; i < data.length; i += 4) {
    const value = data[i + offset];
    out[i] = value;
    out[i + 1] = value;
    out[i + 2] = value;
    out[i + 3] = 255;
  }
  return out;
}

// Whether RGBA [data] has any pixel that isn't fully opaque.
export function hasAlpha(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}
