// A settings row backed by the `joinery` CLI (src-tauri/src/settings.rs): read
// each time the page shows, written at once, put back when a write fails.
import { settingsRead, settingsWrite } from "../../lib/api";
import { app } from "../../lib/store.svelte";
import { toast } from "../../lib/toast";

/** The words to show for a failed CLI call. A failure with no message of its own
 *  (the CLI crashed) points at Output, where its details go. */
export function failure(e: unknown, label: string, verb: "read" | "change" = "read"): string {
  const text = e instanceof Error ? e.message : String(e);
  if (text.startsWith("`joinery ")) {
    for (const line of text.split("\n")) app.logs.push({ stream: "stderr", line });
    return `Couldn't ${verb} the ${label} setting. Details are in Output.`;
  }
  return text;
}

export class CliSetting<T extends object = Record<string, unknown>> {
  /** null: not known yet (a skeleton shows). */
  value = $state<T | null>(null);
  error = $state("");
  busy = $state(false);

  constructor(
    readonly key: string,
    readonly label: string,
  ) {}

  async load(project: string, arg?: unknown): Promise<void> {
    try {
      this.value = await settingsRead<T>(project, this.key, arg);
      this.error = "";
    } catch (e) {
      this.error = failure(e, this.label);
    }
  }

  /** Write `key` = `value`, showing `next` at once; false (and the old value back) on failure. */
  async write(project: string, key: string, value?: unknown, next?: Partial<T>): Promise<boolean> {
    const old = this.value;
    if (next && this.value) this.value = { ...this.value, ...next };
    this.busy = true;
    // One toast per setting: a later save replaces it. The reason for a failure
    // stays in the row (this.error); the toast offers Retry.
    const id = `setting:${this.key}`;
    try {
      await settingsWrite(project, key, value);
      this.error = "";
      toast.success("Setting saved", { id });
      return true;
    } catch (e) {
      this.value = old;
      this.error = failure(e, this.label, "change");
      toast.error("Couldn't save the setting", { id, action: { label: "Retry", run: () => void this.write(project, key, value, next) } });
      return false;
    } finally {
      this.busy = false;
    }
  }
}

/** Decimal sizes: B, KB, MB, GB, TB; one decimal for GB and up under 10. */
export function size(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let n = Math.max(0, bytes);
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  const text = i >= 3 && n < 10 ? n.toFixed(1) : String(Math.round(n));
  return `${text} ${units[i]}`;
}

/** "10:42" today, "Mon 10:42" this week, else the date (remote_devices.gd _when). */
export function when(seconds: number, now = Date.now() / 1000): string {
  const d = new Date(seconds * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (now - seconds < 20 * 3600) return clock;
  if (now - seconds < 6 * 86400) return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]} ${clock}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
