// The new chat's greeting: plain and short, varied lightly by day, time of day and project.
// The same day and project always give the same kind, so it doesn't change while you look.

/** "Good morning" / "Good afternoon" / "Good evening" by the hour; "Working late?" after 22:00. */
export function timeOfDay(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  if (hour >= 18 && hour < 22) return "Good evening";
  return "Working late?";
}

/** A small stable hash of a string (FNV-1a). */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Which greeting `at` (local day) and `project` get: 0 time of day, 1 "Hello!", 2 the project. */
export function greetingKind(at: Date, project: string): 0 | 1 | 2 {
  const day = `${at.getFullYear()}-${at.getMonth() + 1}-${at.getDate()}`;
  return (hash(`${day}|${project}`) % 3) as 0 | 1 | 2;
}

/** The greeting for `at` in `project` (its name; "" when none). */
export function greeting(at: Date, project: string): string {
  const kind = greetingKind(at, project);
  if (kind === 2 && project) return `Back to ${project}?`;
  if (kind === 1) return "Hello!";
  return timeOfDay(at.getHours());
}
