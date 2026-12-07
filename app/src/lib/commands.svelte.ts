// The chat commands that aren't a request for the agent: Joinery's checks run here and
// show their report in the chat (src-tauri/src/slash_cli.rs), with what can follow
// (Fix all, Remove, Apply); /setup and /references open the sheet where the user adds
// their own pictures and documents; the rest open the place in the app that does it.
// Every command Joinery or the agent may name is one the user can type.

import * as api from "./api";
import { app, ensureHost, go, openKey, send } from "./store.svelte";
import { ensure } from "./sessions.svelte";
import { agentModel, prefs } from "./prefs.svelte";
import { play } from "./play.svelte";
import { toast } from "./toast";
import type { Item, ReportAction } from "./transcript";

type Report = Extract<Item, { kind: "report" }>;

let seq = 0;

/** A new report card in the chat on screen. */
function card(title: string): Report {
  const s = ensure(openKey());
  seq += 1;
  s.live.push({ kind: "report", id: `r${seq}`, title, state: "running", text: "", command: "", actions: [] });
  return s.live.at(-1) as Report;
}

function settle(r: Report, out: api.SlashReport, actions: ReportAction[] = []) {
  r.text = out.text;
  r.command = out.command;
  r.state = out.ok ? "ok" : "warn";
  r.actions = actions;
}

function fail(r: Report, e: unknown) {
  r.state = "failed";
  r.text = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
}

const project = () => app.project?.path ?? "";

/** The host runs it (commands.rs `host_command`). */
async function onHost(command: string, words = "") {
  await ensureHost();
  await api.hostCommand(command, words, { mode: prefs.mode, model: agentModel(app.agent, project()) });
}

/** Ask Journeyman to fix what a check found, in the user's words. */
const askToFix = (what: string, r: Report): ReportAction => ({
  label: "Ask Journeyman to fix these",
  primary: true,
  run: () => void send(`Fix what ${what} found:\n\n${r.text.slice(0, 12000)}`),
});

const TITLES: Record<string, string> = {
  doctor: "Installed apps",
  tools: "What your apps need",
  agents: "Accounts Journeyman can use",
  check: "Assets follow the rules",
  rebuild: "Assets can be rebuilt",
  feature: "Game features",
  match: "Matching the look",
  access: "Accessibility",
  perf: "How the game runs",
  tidy: "What the game never uses",
  cut: "Polish list and proposed cuts",
};

/** `/doctor`, `/check bible`, `/feature add camera`…: run it and show its report. */
export async function runReport(command: string, words = "") {
  const p = project();
  if (!p) return toast.failure("Open a project first", new Error("No project is open."));
  go("chat");
  const r = card(`/${command}${words ? " " + words : ""} · ${TITLES[command] ?? ""}`.replace(/ · $/, ""));
  try {
    const out = await api.slashReport(p, command, words);
    settle(r, out, followUps(command, words, r, out));
  } catch (e) {
    fail(r, e);
  }
}

function followUps(command: string, words: string, r: Report, out: api.SlashReport): ReportAction[] {
  const [action, feature] = words.trim().toLowerCase().split(/\s+/);
  switch (command) {
    case "feature":
      if ((action === "add" || action === "remove") && feature && out.ok)
        return [{ label: action === "add" ? "Add it" : "Remove it", primary: true, run: () => applyFeature(r, action, feature) }];
      return [];
    case "match":
      return [{ label: "Fix all", primary: true, run: () => hostFollow(r, "match-fix", "Matching the look: Journeyman is on it") }];
    case "tidy":
      return [{ label: "Remove them (for review)", primary: true, run: () => hostFollow(r, "tidy-remove", "The removal waits in Review") }];
    case "cut":
      return [{ label: "Write the polish list (for review)", primary: true, run: () => hostFollow(r, "cut-write", "The polish list waits in Review") }];
    case "access":
    case "perf":
    case "check":
    case "rebuild":
      return out.ok && command !== "access" && command !== "perf" ? [] : [askToFix(`/${command}`, r)];
    default:
      return [];
  }
}

async function applyFeature(r: Report, action: string, feature: string) {
  r.actions = [];
  r.state = "running";
  try {
    const out = await api.featureApply(project(), action, feature);
    r.text = `${r.text}\n\n${out.text}`.trim();
    r.state = out.ok ? "ok" : "warn";
  } catch (e) {
    fail(r, e);
  }
}

async function hostFollow(r: Report, command: string, done: string) {
  r.actions = [];
  try {
    await onHost(command);
    toast.success(done);
  } catch (e) {
    toast.failure("Couldn't start it", e);
  }
}

/** `/debug [what goes wrong]` or `/debug report <id>`; bare, the game's last error. */
export async function runDebug(words: string) {
  let text = words.trim();
  if (!text) text = [...play.logs].reverse().find((l) => l.level === "error")?.text ?? "";
  if (!text) return toast.failure("Nothing to debug yet", new Error("Run the game, or say what goes wrong after /debug."));
  try {
    await onHost("debug", text);
    toast.success("Journeyman is debugging it");
  } catch (e) {
    toast.failure("Couldn't start /debug", e);
  }
}

/** `/models`: ask the agent for its model list again. */
export async function refreshModels() {
  try {
    await onHost("models");
    toast.success("Refreshing the model list");
  } catch (e) {
    toast.failure("Couldn't refresh the models", e);
  }
}

/** Commands that live in the Godot editor (its mixer, recording, controls tuning):
 *  said plainly, and the project opened there. */
export function inGodot(what: string) {
  toast.success(`${what} is in the Godot editor. Opening the project there.`);
  void import("./shortcuts.svelte").then((m) => m.run("open-godot"));
}

// ---------- /setup and /references: the user's own pictures and documents ----------

export const setup = $state({ open: false });
export const openSetup = () => (setup.open = true);
export const closeSetup = () => (setup.open = false);
