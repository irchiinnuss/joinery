// A glTF's animations in the 3D views (preview/ModelViewer, components/ModelOrbit):
// pick a clip, play/pause, loop, speed, scrub. A model starts on its first clip,
// paused at frame 0. three.js is passed in (each view imports it lazily).
import type * as T from "three";

type Three = typeof T;

/** What the controls show (a $state object from the view, mutated here). */
export interface AnimState {
  clips: { name: string; duration: number }[];
  index: number;
  playing: boolean;
  loop: boolean;
  speed: number;
  time: number;
}

export const SPEEDS = [0.25, 0.5, 1, 1.5, 2];

export function animState(): AnimState {
  return { clips: [], index: 0, playing: false, loop: true, speed: 1, time: 0 };
}

export interface Animator {
  /** Show this model's clips (a Before/After switch hands in the other model). */
  attach(root: T.Object3D | null, clips: T.AnimationClip[]): void;
  select(i: number): void;
  play(): void;
  pause(): void;
  setLoop(on: boolean): void;
  setSpeed(s: number): void;
  seek(t: number): void;
  /** Advance by `dt` seconds; true while it is playing (the view keeps drawing). */
  tick(dt: number): boolean;
  dispose(): void;
}

export function createAnimator(THREE: Three, state: AnimState, redraw: () => void): Animator {
  let mixer: T.AnimationMixer | null = null;
  let clips: T.AnimationClip[] = [];
  let action: T.AnimationAction | null = null;

  const apply = () => {
    if (!action) return;
    action.setLoop(state.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = true;
  };
  const self: Animator = {
    attach(root, list) {
      mixer?.stopAllAction();
      mixer = root && list.length ? new THREE.AnimationMixer(root) : null;
      clips = list;
      action = null;
      state.clips = list.map((c) => ({ name: c.name || "Animation", duration: c.duration }));
      state.playing = false;
      state.time = 0;
      if (mixer) self.select(0);
      else redraw();
    },
    select(i) {
      if (!mixer || !clips[i]) return;
      mixer.stopAllAction();
      action = mixer.clipAction(clips[i]);
      apply();
      action.reset();
      action.play();
      action.paused = !state.playing;
      action.time = 0;
      mixer.timeScale = state.speed;
      mixer.update(0);
      state.index = i;
      state.time = 0;
      redraw();
    },
    play() {
      if (!action) return;
      const d = clips[state.index]?.duration ?? 0;
      // Played to its end without looping: start over.
      if (!state.loop && action.time >= d - 1e-4) action.time = 0;
      action.enabled = true;
      action.paused = false;
      state.playing = true;
      redraw();
    },
    pause() {
      if (action) action.paused = true;
      state.playing = false;
    },
    setLoop(on) {
      state.loop = on;
      apply();
    },
    setSpeed(s) {
      state.speed = s;
      if (mixer) mixer.timeScale = s;
    },
    seek(t) {
      if (!action || !mixer) return;
      action.enabled = true;
      action.time = Math.max(0, Math.min(t, clips[state.index]?.duration ?? 0));
      mixer.update(0);
      state.time = action.time;
      redraw();
    },
    tick(dt) {
      if (!mixer || !action || !state.playing) return false;
      mixer.update(dt);
      state.time = action.time;
      const d = clips[state.index]?.duration ?? 0;
      if (!state.loop && (action.time >= d - 1e-4 || !action.isRunning())) {
        state.time = d;
        action.paused = true;
        state.playing = false;
      }
      return state.playing;
    },
    dispose() {
      mixer?.stopAllAction();
      mixer = null;
      action = null;
    },
  };
  return self;
}

/** Seconds since the last call (0 on the first): a frame clock for the views. */
export function frameClock(): () => number {
  let last = -1;
  return () => {
    const now = performance.now();
    const dt = last < 0 ? 0 : (now - last) / 1000;
    last = now;
    return dt;
  };
}
