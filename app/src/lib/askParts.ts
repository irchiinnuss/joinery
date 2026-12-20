/** A sent request split back into what the user wrote and what came with it
 *  (store.svelte.ts composeRequest): the words, the context lines as things to show,
 *  and the tool choice. Text that doesn't follow that shape stays words. */

export interface AskItem {
  /** The project file it names, when it names one. */
  path?: string;
  /** What the chip says: a file's name, a node, a commit or change summary. */
  label: string;
  /** Under the name: lines, node, part, or "commit"/"change". */
  detail?: string;
  picture: boolean;
}

export interface AskParts {
  words: string;
  items: AskItem[];
  tools: string[];
}

const PICTURE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;
const base = (p: string) => p.split("/").pop() ?? p;

function item(line: string): AskItem {
  const text = line.replace(/^-\s*/, "");
  const ref = /^(Commit|Change) (\w+): (.*)$/.exec(text);
  if (ref) return { label: ref[3], detail: `${ref[1].toLowerCase()} ${ref[2]}`, picture: false };
  // "path:12-30 › node X" / "path › part" / "path (in change abc1234)"
  const m = /^(.+?)(?::(\d+(?:-\d+)?))?(?: › (.+?))?(?: \(in change (\w+)\))?$/.exec(text)!;
  const path = m[1];
  const detail = m[3] ?? (m[2] ? `lines ${m[2]}` : undefined);
  return { path, label: base(path), detail, picture: PICTURE.test(path) && !m[3] && !m[2] };
}

export function askParts(text: string): AskParts {
  let words = text;
  let tools: string[] = [];
  const t = /\n\nUse only these tools: (.+)\.$/.exec(words);
  if (t) {
    tools = t[1].split(", ");
    words = words.slice(0, t.index);
  }
  const c = /(?:^|\n\n)Context:\n((?:- .*(?:\n|$))+)$/.exec(words);
  if (!c) return { words, items: [], tools };
  const items = c[1].trim().split("\n").map(item);
  return { words: words.slice(0, c.index).trim(), items, tools };
}
