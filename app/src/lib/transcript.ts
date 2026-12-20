// A chat as the reading column shows it: messages, collapsible runs of tool
// steps, and change cards, built from a chat record or from live host events.
import { inferTool } from "./format";
import type { ChatEntry, HostEvent } from "./types";

export interface Step {
  id: string;
  text: string;
  state: string;
}

/** One line of a to-do: "" not started, "started" (the one at work), "done" or "skipped". */
export interface TodoStep {
  text: string;
  state: string;
}

export interface ReportAction { label: string; primary?: boolean; run: () => void | Promise<void> }

export type Item =
  | { kind: "user"; text: string; at?: string }
  | { kind: "agent"; text: string; at?: string }
  | { kind: "steps"; tool: string; steps: Step[] }
  | { kind: "change"; id: string; summary: string }
  | { kind: "notice"; text: string; level: string }
  /** A to-do: Joinery's own (`todo` events, waiting for Go or going) or the agent's
   *  plan (`plan` events: Claude Code's to-do list, Codex's plan), kept up to date in place. */
  | { kind: "todo"; id: string; source: "joinery" | "agent"; steps: TodoStep[]; state: string; calls?: string[] }
  /** A check the user ran from the chat (/doctor, /tidy…): its own report, with what
   *  can follow it (lib/commands.svelte.ts). Not kept in the chat's record. */
  | { kind: "report"; id: string; title: string; state: "running" | "ok" | "warn" | "failed"; text: string; command: string; actions: ReportAction[] }
  /** A helper the agent started (a subagent): its own steps, status and time. */
  | { kind: "helper"; id: string; title: string; state: string; started: number; ended: number; items: Item[] };

/** "Asking a helper: …" is how the host names a subagent call (bridge/trail.py). */
const HELPER = /^Asking a helper:\s*/;

/** The block for `tool`'s steps: the last item when it is that tool's block, else a new
 *  one. Steps run in one block per tool, in the order the work happened. */
function lastSteps(items: Item[], tool: string): Extract<Item, { kind: "steps" }> {
  const last = items.at(-1);
  if (last && last.kind === "steps" && last.tool === tool) return last;
  const fresh: Item = { kind: "steps", tool, steps: [] };
  items.push(fresh);
  return fresh;
}

/** A sentence's end with the next sentence set straight against it ("…in parallel.I have…"). */
const GLUED = /([a-z`)\]*"”’][.!?:])(?=[A-Z][a-z’']*(?: [A-Za-z`0-9]|, ))/g;

/** Records written before each block of an agent's words was saved as its own message
 *  hold them joined end to start, with nothing between ("…in parallel.I have the tool
 *  catalog."). Shown, each starts its own paragraph again. Code is left as it is. */
export function unglue(text: string): string {
  if (!/[.!?:][A-Z]/.test(text)) return text;
  // The open code fence, if any: only the same mark, as long or longer, with nothing after it closes it.
  let fence = "";
  return text
    .split("\n")
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line);
      if (mark && !fence) {
        fence = mark[1];
        return line;
      }
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !line.slice(mark[0].length).trim()) {
        fence = "";
        return line;
      }
      if (fence || /^(?: {4}|\t)/.test(line)) return line;
      // Outside `code` only.
      return line
        .split(/(`[^`]*`)/)
        .map((part, i) => {
          if (i % 2) return part;
          // After `code`, its closing mark is what the stop follows.
          const before = i > 0 ? "`" : "";
          return (before + part).replace(GLUED, "$1\n\n").slice(before.length);
        })
        .join("");
    })
    .join("\n");
}

/** The chat record's entries as items, oldest first. */
export function fromEntries(entries: ChatEntry[]): Item[] {
  const items: Item[] = [];
  for (const e of entries) {
    const text = typeof e.text === "string" ? e.text : "";
    switch (e.type) {
      case "user":
        items.push({ kind: "user", text, at: e.at });
        break;
      case "agent":
        items.push({ kind: "agent", text: unglue(text), at: e.at });
        break;
      case "step":
        if (HELPER.test(text)) items.push({ kind: "helper", id: "", title: text.replace(HELPER, "") || "Helper", state: "done", started: 0, ended: 0, items: [] });
        else if (text.trim()) lastSteps(items, inferTool(text)).steps.push({ id: "", text, state: "done" });
        break;
      case "change":
        if (str(e.transaction_id)) {
          items.push({ kind: "change", id: str(e.transaction_id), summary: str(e.summary) });
        }
        break;
      case "notice":
        if (text.trim()) items.push({ kind: "notice", text, level: str(e.level) || "info" });
        break;
      case "refusal": {
        // A tool call the gate turned away: shown with the gate's own reason.
        const reason = str(e.reason).replace(/^.*?Blocked by Joinery policy:\s*/s, "");
        const what = [str(e.server), str(e.tool)].filter(Boolean).join(" · ");
        items.push({ kind: "notice", text: `${what ? `${what} refused: ` : "Refused: "}${reason || text}`, level: "refuse" });
        break;
      }
      case "turn":
        if (e.outcome === "failed") items.push({ kind: "notice", text: "This request didn't finish.", level: "warn" });
        break;
    }
  }
  return items;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Every item, helpers' own included. */
function* walk(items: Item[]): Generator<Item> {
  for (const i of items) {
    yield i;
    if (i.kind === "helper") yield* walk(i.items);
  }
}

function findTodo(items: Item[], id: string): Extract<Item, { kind: "todo" }> | undefined {
  for (const i of walk(items)) if (i.kind === "todo" && i.id === id) return i;
  return undefined;
}

/** A step state as the to-do list shows it. */
function stepState(value: unknown): string {
  const s = str(value);
  if (s === "in_progress" || s === "active" || s === "running" || s === "started") return "started";
  if (s === "completed" || s === "done") return "done";
  if (s === "skipped" || s === "cancelled") return "skipped";
  return "";
}

/** Joinery's to-do (`todo`): its whole list, a step's state, or the to-do's state. */
function applyTodo(items: Item[], event: HostEvent): boolean {
  const id = str(event.todo_id) || "todo";
  let todo = findTodo(items, id);
  const states = Array.isArray(event.step_states) ? event.step_states.map(stepState) : null;
  if (Array.isArray(event.steps)) {
    const steps = event.steps.map((t, n) => ({ text: str(t), state: states?.[n] ?? "" }));
    if (todo) todo.steps = steps;
    else items.push((todo = { kind: "todo", id, source: "joinery", steps, state: str(event.state) }));
  }
  if (!todo) return false;
  if (states) todo.steps.forEach((s, n) => (s.state = states[n] ?? s.state));
  if (typeof event.step === "number" && event.step_state !== undefined && todo.steps[event.step]) todo.steps[event.step].state = stepState(event.step_state);
  if (event.state) todo.state = str(event.state);
  return true;
}

/** The agent's own plan: the whole list each time (a `plan` event, or the `todos` of
 *  the trail line of its plan call: Claude's TodoWrite, Codex's update_plan). `call`
 *  is that trail line's id, so its later report doesn't show as a step. */
function applyPlan(items: Item[], event: HostEvent, call = ""): boolean {
  const raw = Array.isArray(event.items) ? event.items : [];
  const steps = raw.map((i) => ({ text: str((i as Record<string, unknown>)?.text), state: stepState((i as Record<string, unknown>)?.state) })).filter((s) => s.text);
  const id = str(event.id) || "plan";
  const todo = findTodo(items, id);
  const done = steps.length > 0 && steps.every((s) => s.state === "done" || s.state === "skipped");
  if (todo) {
    todo.steps = steps;
    todo.state = done ? "done" : "going";
    if (call) (todo.calls ??= []).push(call);
  } else items.push({ kind: "todo", id, source: "agent", steps, state: done ? "done" : "going", calls: call ? [call] : [] });
  return true;
}

/** Whether trail line `id` is a plan call already shown as the plan. */
function planCall(items: Item[], id: string): boolean {
  if (!id) return false;
  for (const i of walk(items)) if (i.kind === "todo" && i.calls?.includes(id)) return true;
  return false;
}

function findHelper(items: Item[], id: string): Extract<Item, { kind: "helper" }> | undefined {
  for (const i of walk(items)) if (i.kind === "helper" && i.id === id) return i;
  return undefined;
}

/** A helper's state as its group shows it. */
function helperState(value: unknown): string {
  const s = str(value);
  return s === "failed" || s === "stopped" ? "failed" : s === "done" || s === "skipped" || s === "completed" ? "done" : "running";
}

/** The turn ended: helpers still shown as working stop where they are. */
export function settleHelpers(items: Item[], ok: boolean, at = Date.now()) {
  for (const i of walk(items)) {
    if (i.kind === "helper" && i.state === "running") {
      i.state = ok ? "done" : "failed";
      i.ended = at;
    }
    if (i.kind === "todo" && i.source === "agent" && i.state === "going" && !ok) i.state = "stopped";
  }
}

/** Apply one live host event to `items` (the turn in progress). True when it changed them. */
export function applyEvent(items: Item[], event: HostEvent): boolean {
  // A helper's own work goes in its group.
  const parent = str(event.parent);
  if (parent) {
    const group = findHelper(items, parent);
    if (group) return applyEvent(group.items, { ...event, parent: "" });
  }
  switch (event.kind) {
    case "todo":
      return applyTodo(items, event);
    case "plan":
      return applyPlan(items, event);
    case "subagent": {
      // {id, title, state}: a helper started, or its state changed.
      const id = str(event.id);
      if (!id) return false;
      const found = findHelper(items, id);
      const state = helperState(event.state);
      if (found) {
        found.state = state;
        if (str(event.title)) found.title = str(event.title);
        if (state !== "running" && !found.ended) found.ended = Date.now();
      } else items.push({ kind: "helper", id, title: str(event.title) || "Helper", state, started: Date.now(), ended: state === "running" ? 0 : Date.now(), items: [] });
      return true;
    }
    case "message_delta": {
      const last = items.at(-1);
      if (last && last.kind === "agent" && !event.new_message) last.text += str(event.text);
      else items.push({ kind: "agent", text: str(event.text) });
      return true;
    }
    // A message or notice without words shows nothing (not an empty line).
    case "message":
      if (!str(event.text).trim()) return false;
      if (event.level === "info" || !str(event.level)) items.push({ kind: "agent", text: str(event.text) });
      else items.push({ kind: "notice", text: str(event.text), level: str(event.level) });
      return true;
    case "notice":
      if (!str(event.text).trim()) return false;
      items.push({ kind: "notice", text: str(event.text), level: str(event.level) || "info" });
      return true;
    case "trail": {
      const id = str(event.id);
      const text = str(event.text);
      // A plan call: the plan itself, not a step.
      if (Array.isArray(event.todos) && event.todos.length) return applyPlan(items, { kind: "plan", items: event.todos }, id);
      if (planCall(items, id)) return false;
      // A subagent call: its own group, with its status and time.
      if (event.work === "helper" || HELPER.test(text) || (id && findHelper(items, id))) {
        const found = id ? findHelper(items, id) : undefined;
        const state = helperState(event.state);
        if (found) {
          found.state = state;
          if (state !== "running" && !found.ended) found.ended = Date.now();
        } else items.push({ kind: "helper", id, title: text.replace(HELPER, "") || "Helper", state, started: Date.now(), ended: state === "running" ? 0 : Date.now(), items: [] });
        return true;
      }
      // A call reported again (done, failed) updates its line wherever it is.
      const found = id
        ? items.flatMap((i) => (i.kind === "steps" ? i.steps : [])).find((s) => s.id === id)
        : undefined;
      if (found) {
        found.text = str(event.text) || found.text;
        found.state = str(event.state) || found.state;
      } else if (text.trim()) {
        lastSteps(items, event.note === "thought" ? "joinery" : inferTool(text)).steps.push({ id, text, state: str(event.state) || "running" });
      } else return false;
      return true;
    }
    case "step": {
      if (!str(event.text).trim()) return false;
      const tool = str(event.tool) || inferTool(str(event.text));
      lastSteps(items, tool).steps.push({ id: "", text: str(event.text), state: str(event.status) || "planned" });
      return true;
    }
    case "preview":
      if (str(event.transaction_id)) {
        items.push({ kind: "change", id: str(event.transaction_id), summary: "" });
        return true;
      }
      return false;
    default:
      return false;
  }
}
