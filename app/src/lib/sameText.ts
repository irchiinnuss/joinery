// One sentence, shown once: a change's title, its summary, the request it answers and
// its commit message are often the same words. Panels compare them with `sameText`
// and show a line only when it adds something (`newText`).

/** Text as compared: no surrounding quotes or closing punctuation, one space, lower case. */
export function textKey(text: string | undefined | null): string {
  return (text ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^["'“”‘’«»\s]+|["'“”‘’«»\s]+$/g, "")
    .replace(/[\s.!?…:;,。]+$/u, "")
    .replace(/^["'“”‘’«»\s]+|["'“”‘’«»\s]+$/g, "")
    .toLowerCase();
}

/** Whether two texts say the same thing (case, spacing, quotes and the closing stop aside). */
export function sameText(a: string | undefined | null, b: string | undefined | null): boolean {
  const ka = textKey(a);
  return ka !== "" && ka === textKey(b);
}

/** `text` when it is non-empty and differs from every one of `shown`, else "". */
export function newText(text: string | undefined | null, ...shown: (string | undefined | null)[]): string {
  const t = (text ?? "").trim();
  if (!textKey(t)) return "";
  return shown.some((s) => sameText(t, s)) ? "" : t;
}
