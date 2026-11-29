// A chat as the reading column shows it: messages, collapsible runs of tool
// steps, and change cards, built from a chat record or from live host events.
import { inferTool } from "./format";
import type { ChatEntry, HostEvent } from "./types";

export interface Step {
  id: string;
  text: string;
  state: string;
}

export type Item =
  | { kind: "user"; text: string; at?: string }
  | { kind: "agent"; text: string; at?: string }
  | { kind: "steps"; tool: string; steps: Step[] }
  | { kind: "change"; id: string; summary: string }
  | { kind: "notice"; text: string; level: string };

/** The block for `tool`'s steps: the last item when it is that tool's block, else a new
 *  one. Steps run in one block per tool, in the order the work happened. */
function lastSteps(items: Item[], tool: string): Extract<Item, { kind: "steps" }> {
  const last = items.at(-1);
  if (last && last.kind === "steps" && last.tool === tool) return last;
  const fresh: Item = { kind: "steps", tool, steps: [] };
  items.push(fresh);
  return fresh;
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
        items.push({ kind: "agent", text, at: e.at });
        break;
      case "step":
        lastSteps(items, inferTool(text)).steps.push({ id: "", text, state: "done" });
        break;
      case "change":
        if (e.transaction_id) {
          items.push({ kind: "change", id: e.transaction_id, summary: String(e.summary ?? "") });
        }
        break;
      case "notice":
        if (text) items.push({ kind: "notice", text, level: e.level ?? "info" });
        break;
      case "refusal": {
        // A tool call the gate turned away: shown with the gate's own reason.
        const reason = String(e.reason ?? "").replace(/^.*?Blocked by Joinery policy:\s*/s, "");
        const what = [e.server, e.tool].filter(Boolean).join(" · ");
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

/** Apply one live host event to `items` (the turn in progress). True when it changed them. */
export function applyEvent(items: Item[], event: HostEvent): boolean {
  switch (event.kind) {
    case "message_delta": {
      const last = items.at(-1);
      if (last && last.kind === "agent" && !event.new_message) last.text += str(event.text);
      else items.push({ kind: "agent", text: str(event.text) });
      return true;
    }
    case "message":
      if (event.level === "info" || !event.level) items.push({ kind: "agent", text: str(event.text) });
      else items.push({ kind: "notice", text: str(event.text), level: str(event.level) });
      return true;
    case "notice":
      items.push({ kind: "notice", text: str(event.text), level: str(event.level) || "info" });
      return true;
    case "trail": {
      const id = str(event.id);
      const text = str(event.text);
      // A call reported again (done, failed) updates its line wherever it is.
      const found = id
        ? items.flatMap((i) => (i.kind === "steps" ? i.steps : [])).find((s) => s.id === id)
        : undefined;
      const group = found ? null : lastSteps(items, event.note === "thought" ? "joinery" : inferTool(text));
      if (found) {
        found.text = str(event.text) || found.text;
        found.state = str(event.state) || found.state;
      } else {
        group!.steps.push({ id, text, state: str(event.state) || "running" });
      }
      return true;
    }
    case "step": {
      const tool = str(event.tool) || inferTool(str(event.text));
      lastSteps(items, tool).steps.push({ id: "", text: str(event.text), state: str(event.status) || "planned" });
      return true;
    }
    case "preview":
      if (event.transaction_id) {
        items.push({ kind: "change", id: str(event.transaction_id), summary: "" });
        return true;
      }
      return false;
    default:
      return false;
  }
}
