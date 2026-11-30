// Voice input for the composer (src-tauri/src/voice.rs): speech to text on this
// computer only. The transcript goes live into app.draft, stays editable, and is
// never sent by itself. Hold the mic to talk, or click it to start and stop;
// ⌥⌘V toggles, Esc cancels and puts the draft back as it was.
import { listen } from "@tauri-apps/api/event";
import { voiceStart, voiceStatus, voiceStop, type VoiceStatus } from "./api";
import { app, go, toast } from "./store.svelte";

export type VoiceState = "idle" | "starting" | "listening" | "stopping";

export const voice = $state({
  /** null until voice_status answers (or fails: then voice input is off). */
  status: null as VoiceStatus | null,
  state: "idle" as VoiceState,
  /** 0–1, while listening. */
  level: 0,
  /** Why the last attempt failed (permission, no recogniser…), shown by the mic. */
  error: "",
});

/** Show the mic: an engine that runs on this computer. */
export const voiceShown = () => !!voice.status?.available && voice.status.on_device;

/** The draft before listening began; the transcript is appended to it. */
let base: string | null = null;

function join(text: string): string {
  const before = base ?? "";
  const t = text.trim();
  if (!t) return before;
  return before && !/\s$/.test(before) ? `${before} ${t}` : before + t;
}

let started = false;
/** Listen for the recogniser's events and ask what this computer offers; once. */
export function initVoice(): Promise<void> {
  if (!started) {
    started = true;
    void listen<{ text: string }>("voice://partial", (e) => {
      if (base !== null && voice.state !== "idle") app.draft = join(String(e.payload?.text ?? ""));
    }).catch(() => {});
    void listen<{ text: string }>("voice://final", (e) => {
      if (base !== null) app.draft = join(String(e.payload?.text ?? ""));
      base = null;
      voice.state = "idle";
      voice.level = 0;
    }).catch(() => {});
    void listen<{ level: number }>("voice://level", (e) => {
      if (voice.state === "listening") voice.level = Math.max(0, Math.min(1, Number(e.payload?.level) || 0));
    }).catch(() => {});
    void listen<{ message: string }>("voice://error", (e) => {
      if (voice.state === "idle") return;
      fail(String(e.payload?.message ?? "Voice input stopped."));
      void voiceStop(true).catch(() => {});
    }).catch(() => {});
  }
  return refreshVoice();
}

/** Ask again (after a permission change, or from Settings). */
export async function refreshVoice(): Promise<void> {
  try {
    voice.status = await voiceStatus();
  } catch {
    voice.status = null; // no backend for it: the mic stays hidden
  }
}

function fail(message: string) {
  // What was heard stays in the draft; only listening ends.
  base = null;
  voice.state = "idle";
  voice.level = 0;
  voice.error = message;
}

const refused = (s: VoiceStatus | null) =>
  !!s && (s.microphone === "denied" || s.microphone === "restricted" || s.speech === "denied" || s.speech === "restricted");

export async function startVoice(): Promise<void> {
  if (!voiceShown() || voice.state !== "idle") return;
  // Refused before: ask the OS again (it may have been turned on in System Settings
  // since), and explain where to turn it on rather than trying.
  if (refused(voice.status)) {
    await refreshVoice();
    if (refused(voice.status)) {
      voice.error = voice.status?.reason || "Voice input needs the microphone and speech recognition. Turn them on in System Settings › Privacy & Security.";
      return;
    }
  }
  if (app.view !== "chat") go("chat");
  voice.error = "";
  voice.state = "starting";
  base = app.draft;
  try {
    await voiceStart();
    // A stop or Esc while the OS was still asking for permission wins.
    if (voice.state === "starting") voice.state = "listening";
  } catch (e) {
    fail(String(e));
    void refreshVoice();
  }
}

/** Stop listening; the final transcript arrives as voice://final. */
export async function stopVoice(): Promise<void> {
  if (voice.state === "idle" || voice.state === "stopping") return;
  const wasStarting = voice.state === "starting";
  voice.state = "stopping";
  voice.level = 0;
  try {
    await voiceStop(false);
  } catch (e) {
    fail(String(e));
  }
  if (wasStarting && voice.state === "stopping") {
    base = null;
    voice.state = "idle";
  }
}

/** Esc: stop and put the draft back as it was before listening. */
export function cancelVoice() {
  if (voice.state === "idle") return;
  if (base !== null) app.draft = base;
  base = null;
  voice.state = "idle";
  voice.level = 0;
  void voiceStop(true).catch(() => {});
}

/** ⌥⌘V, the menu and the palette. Without voice input here, say where to turn it on. */
export function toggleVoice() {
  if (voice.state === "idle") {
    if (voiceShown()) void startVoice();
    else toast.info("Voice input isn't available on this computer.", { id: "voice", description: voice.status?.reason || "Settings › Advanced › Chat says why." });
  } else void stopVoice();
}
