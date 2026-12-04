// The Details sheet behind an error's short line (components/ErrorDetails.svelte):
// the command, its exit code and what it printed, in monospace, with Copy.
import type { Failure } from "./errors";

export const details = $state({
  open: false,
  /** The short line the toast or notice showed. */
  title: "",
  command: "",
  code: null as number | null,
  /** stderr, or a game's log. */
  text: "",
  /** What `text` is: "stderr" or "Log". */
  label: "stderr",
});

export function showDetails(title: string, f: Failure, label = "stderr") {
  Object.assign(details, { open: true, title, command: f.command, code: f.code, text: f.stderr || f.message, label });
}

export function closeDetails() {
  details.open = false;
}

/** Everything the sheet shows, as plain text for Copy. */
export function detailsText(): string {
  return [
    details.title,
    details.command ? `$ ${details.command}` : "",
    details.code !== null ? `exit code ${details.code}` : "",
    "",
    details.text,
  ]
    .filter((l, i) => l || i === 3)
    .join("\n")
    .trim();
}
