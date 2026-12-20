// What each chat has used, for the composer's usage ring: the share of the model's
// context window the conversation holds, its tokens and cost, and the account's
// plan limits where the agent reports them. From the host's `usage` events
// (bridge/protocol.py Usage); a chat task's own carry its `task_id`.
import { onHostEvent } from "./api";
import { host, sessions } from "./sessions.svelte";

export interface PlanLimit {
  /** "five_hour" or "seven_day". */
  window: string;
  /** Share used, 0 to 1. */
  used: number;
  /** When it starts over, Unix seconds (0 = not said). */
  resetsAt: number;
}
export interface ChatUsage {
  model: string;
  contextUsed: number;
  contextWindow: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  costUsd: number;
}

export const usage = $state({
  /** By chat id (a new chat's session key until it has one). */
  chats: {} as Record<string, ChatUsage>,
  /** The account's plan limits as last reported, and by which agent. */
  limits: [] as PlanLimit[],
  limitsAgent: "",
});

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** The chat a usage event belongs to: a chat task's own chat, else the main turn's. */
function chatOf(event: Record<string, unknown>): string {
  const task = typeof event.task_id === "string" ? event.task_id : "";
  const s = task ? Object.values(sessions).find((x) => x.taskId === task) : host.main ? sessions[host.main] : undefined;
  return s ? s.chatId || s.key : "";
}

/** A provider session's counts: the host's are per session (bridge/protocol.py Usage). */
interface Totals {
  input: number;
  output: number;
  cached: number;
  cost: number;
}
const ZERO: Totals = { input: 0, output: 0, cached: 0, cost: 0 };
const plus = (a: Totals, b: Totals): Totals => ({ input: a.input + b.input, output: a.output + b.output, cached: a.cached + b.cached, cost: a.cost + b.cost });

/** Per chat: its earlier provider sessions' counts added up, and the current one's as last
 *  reported. A chat's provider session starts over when it is resumed or summarised after
 *  another chat ran, starts fresh, or is compacted; "This chat" is all of them together. */
const counts = new Map<string, { before: Totals; now: Totals }>();

/** Chat `chat`'s provider session started over: what it used so far is kept. */
function startOver(chat: string) {
  const c = counts.get(chat);
  if (!c) return;
  c.before = plus(c.before, c.now);
  c.now = ZERO;
}

/** Take one host event (exported for the tests' sake). */
export function takeUsage(event: Record<string, unknown>, agent: string) {
  // The host opened a chat's conversation again (resumed, summarised, fresh): its counts restart.
  if (event.kind === "chat" && typeof event.chat_id === "string" && event.chat_id && typeof event.mode === "string") return startOver(event.chat_id);
  if (event.kind !== "usage") return;
  const raw = Array.isArray(event.limits) ? event.limits : [];
  const limits = raw
    .filter((l): l is { window: string; used: number; resets_at?: number } => !!l && typeof l === "object" && typeof (l as { window?: unknown }).window === "string" && typeof (l as { used?: unknown }).used === "number")
    .map((l) => ({ window: l.window, used: Math.min(Math.max(l.used, 0), 1), resetsAt: num(l.resets_at) }));
  if (limits.length) {
    usage.limits = limits;
    usage.limitsAgent = agent;
  }
  const chat = chatOf(event);
  if (!chat) return;
  const now: Totals = { input: num(event.input_tokens), output: num(event.output_tokens), cached: num(event.cached_tokens), cost: num(event.cost_usd) };
  const c = counts.get(chat) ?? { before: ZERO, now: ZERO };
  // A count that went down (all zero after a compaction or a fresh start): a new session.
  if (now.input < c.now.input || now.output < c.now.output || now.cost < c.now.cost) c.before = plus(c.before, c.now);
  c.now = now;
  counts.set(chat, c);
  const all = plus(c.before, c.now);
  const was = usage.chats[chat];
  usage.chats[chat] = {
    model: (typeof event.model === "string" && event.model) || was?.model || "",
    contextUsed: num(event.context_used),
    // A session starting over holds nothing yet; the model's window is still the same.
    contextWindow: num(event.context_window) || was?.contextWindow || 0,
    inputTokens: all.input,
    outputTokens: all.output,
    cachedTokens: all.cached,
    costUsd: all.cost,
  };
}

let started = false;
/** Follow the host's usage events. Once. `agent` names the agent at work now. */
export function startUsage(agent: () => string) {
  if (started) return;
  started = true;
  void onHostEvent((event) => takeUsage(event as Record<string, unknown>, agent())).catch(() => {});
}

/** "45k", "1.2M", "900". */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${+(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${+(n / 1_000).toFixed(n >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(n));
}
