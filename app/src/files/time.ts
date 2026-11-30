/** "3 hours ago", "yesterday", "on 12 Nov": how long ago a unix time (seconds) was. */
export function ago(t: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - t);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 2 * 3600) return "an hour ago";
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`;
  if (s < 2 * 86400) return "yesterday";
  if (s < 7 * 86400) return `${Math.round(s / 86400)} days ago`;
  return `on ${new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;
}
