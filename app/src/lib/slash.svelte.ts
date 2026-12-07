// The composer's slash menu ("/" at the start of the message): Joinery's own
// commands, the app's actions, the project's commands (.joinery/commands/*.toml)
// and the agent's own commands and skills when the agent reports them.
//
// Each Joinery command runs the way the Godot addon's sidebar ran it
// (godot_addon/joinery/slash_commands.gd): requests the chat host expands
// (/blockout, /variant) go as the message; jobs the host runs itself
// (/playtest, /variants, /design, /sound-pass, /remember, /idle) go as their own
// line (src-tauri commands.rs `host_command`); a project command is rendered by
// `joinery command render` and its request sent. The agent's own commands go as
// text it understands ("/ship-it"). App actions run here and send nothing.

import { hostCommand, onHostEvent, settingsRead } from "./api";
import { app, ensureHost, go, send, toast } from "./store.svelte";
import { agentModel, prefs } from "./prefs.svelte";
import { run as runAction, ui } from "./shortcuts.svelte";
import { openLook } from "./look.svelte";
import { inGodot, openSetup, refreshModels, runDebug, runReport } from "./commands.svelte";
import { openPicker } from "../scene/state.svelte";
import { openFile } from "../files/state.svelte";

export type SlashGroup = "Joinery" | "App" | "Project" | "Agent";
export interface SlashCommand {
  /** "/review" */
  name: string;
  description: string;
  /** The argument it takes, shown after the name ("[focus]", "<rule>"). */
  hint?: string;
  /** Its argument must be given: Enter completes the name instead of running it. */
  needsWords?: boolean;
  /** The keymap command whose key shows beside it (lib/keymap.svelte.ts). */
  shortcut?: string;
  group: SlashGroup;
  /** "model": the composer opens its model menu. */
  run: (words: string) => void | "model" | Promise<void>;
}

/** Send `text` as the message, as typed. */
const asMessage = (name: string) => (words: string) => void send(words ? `${name} ${words}` : name);
/** A job the chat host runs itself (commands.rs `host_command`). */
const onHost = (command: string, done: string) => async (words: string) => {
  try {
    await ensureHost();
    await hostCommand(command, words, { mode: prefs.mode, model: agentModel(app.agent, app.project?.path ?? "") });
    toast.success(done);
  } catch (e) {
    toast.failure(`Couldn't start /${command}`, e);
  }
};
const view = (v: Parameters<typeof go>[0]) => () => go(v);

const JOINERY: SlashCommand[] = [
  { name: "/review", description: "Changes waiting for you", group: "Joinery", run: view("review") },
  { name: "/art", description: "Review and approve the look", group: "Joinery", run: () => openLook() },
  { name: "/look", description: "Review and approve the look", group: "Joinery", run: () => openLook() },
  { name: "/setup", description: "Your references and project apps", group: "Joinery", run: () => void openSetup() },
  { name: "/references", description: "Add your own pictures and documents", group: "Joinery", run: () => void openSetup() },
  { name: "/brief", description: "Read the game brief", group: "Joinery", run: () => { go("files"); void openFile("design/brief.md"); } },
  { name: "/open", description: "Open a scene by name", group: "Joinery", run: () => openPicker() },
  { name: "/feature", description: "Add or remove a game feature", hint: "[add|remove <feature>]", group: "Joinery", run: (w) => void runReport("feature", w) },
  { name: "/match", description: "Match the look", group: "Joinery", run: () => void runReport("match") },
  { name: "/access", description: "Check the game's accessibility", group: "Joinery", run: () => void runReport("access") },
  { name: "/perf", description: "Measure how the game runs", hint: "[high|mid|low|steam-deck|web]", group: "Joinery", run: (w) => void runReport("perf", w) },
  { name: "/tidy", description: "Find what the game never uses", group: "Joinery", run: () => void runReport("tidy") },
  { name: "/cut", description: "Polish list and proposed cuts", group: "Joinery", run: () => void runReport("cut") },
  { name: "/debug", description: "Debug the last error", hint: "[what goes wrong | report <id>]", group: "Joinery", run: (w) => void runDebug(w) },
  { name: "/mix", description: "Buses, ducking and music layers", hint: "<what to change>", needsWords: true, group: "Joinery", run: asMessage("/mix") },
  { name: "/undo", description: "Undo the last Accept or Discard", group: "Joinery", shortcut: "review-undo", run: () => runAction("review-undo") },
  { name: "/blockout", description: "Build a level from a sketch", hint: "[what to build]", group: "Joinery", run: asMessage("/blockout") },
  { name: "/variant", description: "Make a variant of the open scene", hint: "[what differs]", group: "Joinery", run: asMessage("/variant") },
  { name: "/variants", description: "Try a few ways side by side", hint: "[2-4] <request>", needsWords: true, group: "Joinery", run: onHost("variants", "Trying a few ways side by side") },
  { name: "/playtest", description: "Play the game and report bugs", hint: "[focus]", group: "Joinery", run: onHost("playtest", "The playtester is playing") },
  { name: "/design", description: "Check the game design", group: "Joinery", run: onHost("design", "Checking the design against the brief") },
  { name: "/sound-pass", description: "Add the sounds the level lacks", hint: "[focus]", group: "Joinery", run: onHost("sound-pass", "Listening for missing sounds") },
  { name: "/remember", description: "Remember a rule for this project", hint: "<rule>", needsWords: true, group: "Joinery", run: onHost("remember", "Saved for review in JOURNEYMAN.md") },
  { name: "/idle", description: "Runs waiting till you're away", hint: "[now|clear]", group: "Joinery", run: onHost("idle", "Asked about the runs for when you're away") },
  { name: "/record", description: "Start a recorded playthrough", group: "Joinery", run: () => inGodot("Recording a playthrough") },
  { name: "/keep-replay", description: "Save a captured replay as a test", group: "Joinery", run: () => inGodot("Saving a replay as a test") },
  { name: "/tune", description: "Compare 2D platformer controls", group: "Joinery", run: () => inGodot("Tuning the controls") },
  { name: "/play-tools", description: "Capture, record and tune play", group: "Joinery", run: () => inGodot("The play tools") },
  { name: "/tools", description: "Check what your apps need", group: "Joinery", run: () => void runReport("tools") },
  { name: "/doctor", description: "Check installed apps", group: "Joinery", run: () => void runReport("doctor") },
  { name: "/check", description: "Check assets follow the rules", hint: "[all|bible|deps|mcp]", group: "Joinery", run: (w) => void runReport("check", w) },
  { name: "/rebuild", description: "Verify assets can be rebuilt", group: "Joinery", run: () => void runReport("rebuild") },
  { name: "/agents", description: "Accounts Journeyman can use", group: "Joinery", run: () => void runReport("agents") },
  { name: "/models", description: "Refresh the model list", group: "Joinery", run: () => void refreshModels() },
];

const APP: SlashCommand[] = [
  { name: "/new", description: "New chat", group: "App", shortcut: "new-chat", run: () => runAction("new-chat") },
  { name: "/clear", description: "Start a new chat; this one stays in the list", group: "App", run: () => runAction("new-chat") },
  { name: "/model", description: "Choose the model for replies", group: "App", run: () => "model" },
  { name: "/play", description: "Play the main scene", group: "App", shortcut: "play", run: () => runAction("play") },
  { name: "/godot", description: "Open the project in Godot", group: "App", shortcut: "open-godot", run: () => runAction("open-godot") },
  { name: "/whiteboard", description: "See the work in progress", group: "App", run: view("whiteboard") },
  { name: "/timeline", description: "Accepted changes, newest first", group: "App", run: view("timeline") },
  { name: "/addons", description: "Libraries, tools and services", group: "App", run: view("addons") },
  { name: "/settings", description: "Settings", group: "App", shortcut: "settings", run: () => runAction("settings") },
  { name: "/help", description: "Keyboard shortcuts", group: "App", shortcut: "shortcuts", run: () => void (ui.sheet = true) },
];

// ---------- the project's own commands ----------

interface ProjectParam { name: string; required?: boolean; type?: string; choices?: string[] }
interface ProjectEntry { name: string; description?: string; title?: string; parameters?: ProjectParam[] }
export const projectCommands = $state({ project: "", list: [] as ProjectEntry[] });
let loading = "";
/** Read the project's commands once per project (`joinery command list`). */
export function loadProjectCommands() {
  const project = app.project?.path ?? "";
  if (!project || projectCommands.project === project || loading === project) return;
  loading = project;
  void settingsRead<{ commands?: ProjectEntry[] }>(project, "commands")
    .then((r) => {
      projectCommands.list = Array.isArray(r?.commands) ? r.commands.filter((c) => c && typeof c.name === "string") : [];
    })
    .catch(() => (projectCommands.list = []))
    .finally(() => {
      projectCommands.project = project;
      loading = "";
    });
}
const paramHint = (p: ProjectParam) => {
  const shape = p.choices?.length ? p.choices.join("|") : p.type && p.type !== "string" ? p.type : "…";
  return p.required ? `${p.name}=<${shape}>` : `[${p.name}=${shape}]`;
};
/** `name=value` words for `joinery command render`; a bare word fills the first parameter. */
export function projectParams(words: string, params: ProjectParam[] = []): string[] {
  const out: string[] = [];
  const loose: string[] = [];
  for (const w of words.match(/(?:[^\s"]+|"[^"]*")+/g) ?? []) {
    const clean = w.replace(/"/g, "");
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(clean)) out.push(clean);
    else loose.push(clean);
  }
  const first = params.find((p) => !out.some((o) => o.startsWith(p.name + "=")));
  if (loose.length && first) out.push(`${first.name}=${loose.join(" ")}`);
  return out;
}
async function runProject(c: ProjectEntry, words: string) {
  const project = app.project?.path;
  if (!project) return;
  try {
    const r = await settingsRead<{ request?: string }>(project, "command_render", { name: c.name, params: projectParams(words, c.parameters) });
    if (!r?.request) throw new Error("The command made no request.");
    await send(r.request);
  } catch (e) {
    toast.failure(`Couldn't run /${c.name}`, e);
  }
}

// ---------- the agent's own commands and skills ----------

interface AgentEntry { name: string; description?: string; hint?: string }
export const agentCommands = $state({ agent: "", list: [] as AgentEntry[] });
let listening = false;
/** Follow the agent's `agent_commands` events (bridge/protocol.py AgentCommands). Once. */
export function startSlash() {
  if (listening) return;
  listening = true;
  void onHostEvent((event) => {
    const e = event as { kind?: string; agent?: unknown; commands?: unknown };
    if (e.kind === "connection" && typeof e.agent === "string" && e.agent !== agentCommands.agent) {
      agentCommands.agent = e.agent;
      agentCommands.list = [];
    } else if (e.kind === "agent_commands" && Array.isArray(e.commands)) {
      agentCommands.list = e.commands.filter((c): c is AgentEntry => !!c && typeof (c as AgentEntry).name === "string" && !!(c as AgentEntry).name);
    }
  }).catch(() => {});
}

// ---------- the menu ----------

/** Every command, Joinery's first; a name taken earlier wins. */
export function allCommands(): SlashCommand[] {
  const out = [...JOINERY, ...APP];
  const taken = new Set(out.map((c) => c.name));
  const add = (c: SlashCommand) => {
    if (taken.has(c.name)) return;
    taken.add(c.name);
    out.push(c);
  };
  if (projectCommands.project === (app.project?.path ?? "")) {
    for (const c of projectCommands.list) {
      const params = c.parameters ?? [];
      add({
        name: `/${c.name}`,
        description: c.description || c.title || "Project command",
        hint: params.map(paramHint).join(" ") || undefined,
        needsWords: params.some((p) => p.required),
        group: "Project",
        run: (words) => void runProject(c, words),
      });
    }
  }
  for (const c of agentCommands.list) {
    const name = "/" + c.name.replace(/^\//, "");
    add({ name, description: c.description || "The agent's own command", hint: c.hint || undefined, group: "Agent", run: asMessage(name) });
  }
  return out;
}

/** The typed "/query" at the start of the draft, while the caret is still in the name. */
export function slashQuery(draft: string, caret: number): string | null {
  const m = /^\/([^\s/]*)$/.exec(draft.slice(0, caret));
  return m ? m[1] : null;
}

/** Commands for "/query": prefix matches first, then names and descriptions that contain it. */
export function matchCommands(query: string, list = allCommands()): SlashCommand[] {
  const q = query.toLowerCase();
  if (!q) return list;
  const scored = list
    .map((c) => {
      const n = c.name.slice(1).toLowerCase();
      const s = n.startsWith(q) ? 3 : n.includes(q) ? 2 : c.description.toLowerCase().includes(q) ? 1 : 0;
      return [c, s] as const;
    })
    .filter(([, s]) => s > 0);
  scored.sort((a, b) => b[1] - a[1]);
  return scored.map(([c]) => c);
}

/** Joinery's commands that are requests for the agent, sent as the message. */
const REQUESTS = new Set(["/blockout", "/variant"]);
/** Whether a message that starts with "/" is a request for the agent (its own command,
 *  a request Joinery expands, or words no command names) and not a command the app or
 *  the chat host runs. A paired phone may send only these (lib/remote.svelte.ts). */
export function isPrompt(text: string): boolean {
  const parsed = parseSlash(text);
  if (!parsed) return true;
  if (parsed.command.group === "Agent") return true;
  return parsed.command.group === "Joinery" && REQUESTS.has(parsed.command.name);
}

/** The command a sent message names ("/playtest the jump"), with its words; null for
 *  anything else (an unknown "/word" is the user's text, sent as it is). */
export function parseSlash(text: string): { command: SlashCommand; words: string } | null {
  const m = /^(\/[^\s]+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const command = allCommands().find((c) => c.name === m[1].toLowerCase());
  return command ? { command, words: (m[2] ?? "").trim() } : null;
}
