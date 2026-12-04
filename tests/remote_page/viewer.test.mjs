// The asset viewer's and the panels' gesture arithmetic (joinery/remote/static/js/zoom.js,
// model.js, gestures.js), run by tests/test_remote_page.py with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";

import { EDGE, settle, systemEdge } from "../../joinery/remote/static/js/gestures.js";
import { clipTime, isDoubleTap, isTap } from "../../joinery/remote/static/js/model.js";
import {
  channelPixels, clampView, fitView, hasAlpha, pinchView, sheetPull, sheetStop, tapZoom,
} from "../../joinery/remote/static/js/zoom.js";

test("the screen's edges are the system's: a drawer drag starts inside the chat", () => {
  assert.equal(systemEdge(0, 390), true);
  assert.equal(systemEdge(EDGE, 390), true);
  assert.equal(systemEdge(EDGE + 1, 390), false);
  assert.equal(systemEdge(200, 390), false);
  assert.equal(systemEdge(390 - EDGE, 390), true);
  assert.equal(systemEdge(389, 390), true);
  // Once started, a flick still decides on its own.
  assert.equal(settle(0.2, 0.5), true);
  assert.equal(settle(0.8, -0.5), false);
});

test("a pinch grows the picture about the fingers' midpoint", () => {
  const view = fitView();
  const out = pinchView(view, { x: -20, y: 0 }, { x: 20, y: 0 }, { x: -60, y: 0 }, { x: 60, y: 0 });
  assert.equal(out.scale, 3);
  assert.deepEqual([out.x, out.y], [0, 0]);
  // Off centre: what was under the midpoint stays under it.
  const off = pinchView(view, { x: 80, y: 40 }, { x: 120, y: 40 }, { x: 60, y: 40 }, { x: 140, y: 40 });
  assert.equal(off.scale, 2);
  assert.deepEqual([off.x, off.y], [-100, -40]);
  // Fingers moving together without spreading: a pan.
  const pan = pinchView({ scale: 2, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 30, y: 10 }, { x: 70, y: 10 });
  assert.deepEqual(pan, { scale: 2, x: 30, y: 10 });
  // Never smaller than fitted, never past the limit.
  assert.equal(pinchView(view, { x: -60, y: 0 }, { x: 60, y: 0 }, { x: -5, y: 0 }, { x: 5, y: 0 }).scale, 1);
  assert.equal(pinchView({ scale: 6, x: 0, y: 0 }, { x: -10, y: 0 }, { x: 10, y: 0 }, { x: -200, y: 0 }, { x: 200, y: 0 }).scale, 8);
});

test("a zoomed picture can't be dragged off its box, and a fitted one doesn't move", () => {
  assert.deepEqual(clampView({ scale: 1, x: 50, y: -30 }, 300, 300, 390, 500), { scale: 1, x: 0, y: 0 });
  // 300 px at 3×: 900 wide in a 390 box, so 255 px of play each way.
  assert.deepEqual(clampView({ scale: 3, x: 999, y: -999 }, 300, 300, 390, 500), { scale: 3, x: 255, y: -200 });
  assert.equal(clampView({ scale: 20, x: 0, y: 0 }, 300, 300, 390, 500).scale, 8);
});

test("a double tap zooms in on the point, and out again", () => {
  const zoomed = tapZoom(fitView(), { x: 100, y: -50 });
  assert.equal(zoomed.scale, 2.5);
  assert.deepEqual([zoomed.x, zoomed.y], [-150, 75]);
  assert.deepEqual(tapZoom(zoomed, { x: 0, y: 0 }), fitView());
});

test("taps: short and still; two close together make a double tap", () => {
  assert.equal(isTap({ x: 10, y: 10, t: 0 }, { x: 12, y: 11, t: 120 }), true);
  assert.equal(isTap({ x: 10, y: 10, t: 0 }, { x: 40, y: 10, t: 120 }), false, "a drag");
  assert.equal(isTap({ x: 10, y: 10, t: 0 }, { x: 10, y: 10, t: 600 }), false, "a press");
  assert.equal(isDoubleTap({ x: 10, y: 10, t: 100 }, { x: 14, y: 8, t: 300 }), true);
  assert.equal(isDoubleTap({ x: 10, y: 10, t: 100 }, { x: 14, y: 8, t: 900 }), false, "too late");
  assert.equal(isDoubleTap({ x: 10, y: 10, t: 100 }, { x: 120, y: 8, t: 300 }), false, "elsewhere");
  assert.equal(isDoubleTap(null, { x: 0, y: 0, t: 0 }), false);
});

test("the details sheet settles at the nearest stop, or the next one on a flick", () => {
  const stops = [120, 440, 760];
  assert.equal(sheetStop(200, 0, stops), 120);
  assert.equal(sheetStop(300, 0, stops), 440);
  assert.equal(sheetStop(700, 0.1, stops), 760);
  assert.equal(sheetStop(160, 0.8, stops), 440, "a flick up from the peek");
  assert.equal(sheetStop(700, -0.8, stops), 440, "a flick down goes one stop, not to the floor");
  assert.equal(sheetStop(130, -0.8, stops), 120);
  assert.equal(sheetStop(800, 0.9, stops), 760);
  // Past its ends it gives a little and holds.
  assert.equal(sheetPull(500, 120, 760), 500);
  assert.equal(sheetPull(860, 120, 760), 780);
  assert.equal(sheetPull(20, 120, 760), 100);
});

test("one channel of a picture as grey, and whether it has any alpha", () => {
  const data = new Uint8ClampedArray([200, 100, 50, 255, 10, 20, 30, 128]);
  assert.deepEqual([...channelPixels(data, "r")], [200, 200, 200, 255, 10, 10, 10, 255]);
  assert.deepEqual([...channelPixels(data, "b")], [50, 50, 50, 255, 30, 30, 30, 255]);
  assert.deepEqual([...channelPixels(data, "a")], [255, 255, 255, 255, 128, 128, 128, 255]);
  assert.deepEqual([...channelPixels(data, "rgb")], [...data]);
  assert.equal(hasAlpha(data), true);
  assert.equal(hasAlpha(new Uint8ClampedArray([1, 2, 3, 255])), false);
});

test("a clip's time reads as minutes and seconds", () => {
  assert.equal(clipTime(0), "0:00.0");
  assert.equal(clipTime(1.04), "0:01.0");
  assert.equal(clipTime(75.25), "1:15.3");
});
