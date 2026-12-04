// Colours for the code blocks of a chat reply. The same small line tokenizer and the
// same classes (kw, str, com, num, type, sec) as the Files viewer (preview/kinds
// `highlight`), with the words of the languages coding agents write. Loaded only
// when a reply has a code block (lib/markdown.ts); every line is tokenized once.
import { escapeHtml } from "./format";
import { highlight as godotHighlight, type Token } from "../preview/kinds";

interface Lang {
  name: string;
  words: Set<string>;
  /** Line comment starts. */
  line: string[];
  /** Block delimiters that may run over lines: [open, close]. */
  block: [string, string][];
  /** Keywords match in any case (SQL). */
  anyCase?: boolean;
  /** A leading "@word" or "#word" is a keyword (decorators, preprocessor). */
  sigil?: string;
  /** Its tokens' pattern, built on first use. */
  re?: RegExp;
}

const set = (words: string) => new Set(words.split(" "));
const C_BLOCK: [string, string][] = [["/*", "*/"]];

const JS = "abstract any as async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in instanceof interface is keyof let namespace never new null number of private protected public readonly return satisfies set static string super switch symbol this throw true try type typeof undefined unknown var void while yield";
const LANGS: Record<string, Lang> = {
  python: { name: "Python", words: set("and as assert async await break case class continue def del elif else except False finally for from global if import in is lambda match None nonlocal not or pass raise return self True try while with yield"), line: ["#"], block: [['"""', '"""'], ["'''", "'''"]], sigil: "@" },
  javascript: { name: "JavaScript", words: set(JS), line: ["//"], block: C_BLOCK },
  typescript: { name: "TypeScript", words: set(JS), line: ["//"], block: C_BLOCK, sigil: "@" },
  json: { name: "JSON", words: set("true false null"), line: ["//"], block: C_BLOCK },
  rust: { name: "Rust", words: set("as async await break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait true type unsafe use where while"), line: ["//"], block: C_BLOCK },
  c: { name: "C", words: set("auto bool break case char class const constexpr continue default delete do double else enum explicit extern false float for friend goto if inline int long namespace new nullptr operator private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while"), line: ["//"], block: C_BLOCK, sigil: "#" },
  csharp: { name: "C#", words: set("abstract as async await base bool break case catch class const continue default delegate do double else enum event false finally float for foreach get if in int interface internal is long namespace new null object out override partial private protected public readonly ref return sealed set static string struct switch this throw true try typeof using var virtual void while yield"), line: ["//"], block: C_BLOCK },
  java: { name: "Java", words: set("abstract boolean break byte case catch char class const continue default do double else enum extends false final finally float for if implements import instanceof int interface long new null package private protected public record return short static super switch this throw throws true try var void while"), line: ["//"], block: C_BLOCK, sigil: "@" },
  go: { name: "Go", words: set("break case chan const continue default defer else fallthrough false for func go goto if import interface map nil package range return select struct switch true type var"), line: ["//"], block: C_BLOCK },
  glsl: { name: "Shader", words: set("shader_type render_mode uniform varying const in out inout void bool int uint float vec2 vec3 vec4 mat2 mat3 mat4 sampler2D if else for while do return discard break continue struct true false lowp mediump highp"), line: ["//"], block: C_BLOCK },
  bash: { name: "Shell", words: set("if then else elif fi for while until do done case esac in function return exit export local readonly set unset cd echo source"), line: ["#"], block: [] },
  yaml: { name: "YAML", words: set("true false null yes no on off"), line: ["#"], block: [] },
  sql: { name: "SQL", words: set("select from where and or not null is in as join left right inner outer on group by order having limit offset insert into values update set delete create table index view drop alter add primary key foreign references distinct union all case when then else end asc desc"), line: ["--"], block: C_BLOCK, anyCase: true },
  lua: { name: "Lua", words: set("and break do else elseif end false for function goto if in local nil not or repeat return then true until while"), line: ["--"], block: [["--[[", "]]"]] },
  css: { name: "CSS", words: set("important"), line: [], block: C_BLOCK, sigil: "@" },
  html: { name: "HTML", words: new Set(), line: [], block: [["<!--", "-->"]] },
  supercollider: { name: "SuperCollider", words: set("var arg this super true false nil inf"), line: ["//"], block: C_BLOCK },
};

/** The names a fence may give a language, and the file extension the Files
 *  highlighter knows it by (Godot's own formats, config, Markdown). */
const ALIAS: Record<string, string> = {
  py: "python", python3: "python", js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript", node: "javascript",
  ts: "typescript", tsx: "typescript", jsonc: "json", json5: "json", rs: "rust", "c++": "c", cpp: "c", cc: "c", h: "c", hpp: "c", objc: "c",
  cs: "csharp", "c#": "csharp", kotlin: "java", kt: "java", swift: "java", golang: "go", gdshader: "glsl", shader: "glsl", hlsl: "glsl", wgsl: "glsl",
  sh: "bash", shell: "bash", zsh: "bash", console: "bash", terminal: "bash", fish: "bash", powershell: "bash", ps1: "bash", dockerfile: "bash", makefile: "bash",
  yml: "yaml", scss: "css", less: "css", xml: "html", svg: "html", svelte: "html", vue: "html", scd: "supercollider", sclang: "supercollider",
};
const GODOT: Record<string, { ext: string; name: string }> = {
  gdscript: { ext: "gd", name: "GDScript" }, gd: { ext: "gd", name: "GDScript" }, godot: { ext: "godot", name: "Godot" },
  tscn: { ext: "tscn", name: "Scene" }, tres: { ext: "tres", name: "Resource" }, toml: { ext: "toml", name: "TOML" },
  ini: { ext: "cfg", name: "Config" }, cfg: { ext: "cfg", name: "Config" }, markdown: { ext: "md", name: "Markdown" }, md: { ext: "md", name: "Markdown" },
};
const PLAIN: Record<string, string> = { "": "Text", text: "Text", txt: "Text", plaintext: "Text", plain: "Text", diff: "Diff", patch: "Diff", latex: "LaTeX", tex: "LaTeX", csv: "CSV", log: "Log" };

const key = (lang: string) => {
  const l = lang.trim().toLowerCase();
  return ALIAS[l] ?? l;
};

/** A fence's language as its label: "gd" is "GDScript"; an unknown one is shown as written. */
export function languageName(lang: string): string {
  const k = key(lang);
  return LANGS[k]?.name ?? GODOT[k]?.name ?? PLAIN[k] ?? lang.trim();
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** One line's tokens, and the block comment or string still open after it (its closing delimiter). */
function tokenize(line: string, lang: Lang, open: string): { tokens: Token[]; open: string } {
  const out: Token[] = [];
  let at = 0;
  if (open) {
    const end = line.indexOf(open);
    if (end < 0) return { tokens: line ? [{ t: line, c: open === '"""' || open === "'''" ? "str" : "com" }] : [], open };
    at = end + open.length;
    out.push({ t: line.slice(0, at), c: open === '"""' || open === "'''" ? "str" : "com" });
    open = "";
  }
  if (!lang.re) {
    const starts = [...lang.block.map(([a]) => esc(a)), ...lang.line.map(esc)];
    lang.re = new RegExp(
      `(${starts.length ? starts.join("|") : "(?!)"})|("(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|\`(?:[^\`\\\\]|\\\\.)*\`)|(\\b\\d[\\w.]*\\b|#[0-9a-fA-F]{3,8}\\b)|([@#$]?[A-Za-z_]\\w*)|(\\s+|.)`,
      "g",
    );
  }
  const re = lang.re;
  re.lastIndex = at;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m[1]) {
      const block = lang.block.find(([a]) => a === m![1]);
      if (!block) {
        out.push({ t: line.slice(m.index), c: "com" });
        break;
      }
      const cls = block[0] === '"""' || block[0] === "'''" ? "str" : "com";
      const end = line.indexOf(block[1], m.index + block[0].length);
      if (end < 0) {
        out.push({ t: line.slice(m.index), c: cls });
        open = block[1];
        break;
      }
      out.push({ t: line.slice(m.index, end + block[1].length), c: cls });
      re.lastIndex = end + block[1].length;
    } else if (m[2]) out.push({ t: m[2], c: "str" });
    else if (m[3]) out.push({ t: m[3], c: "num" });
    else if (m[4]) {
      const w = m[4];
      const bare = /^[@#$]/.test(w) ? w.slice(1) : w;
      const isWord = lang.words.has(lang.anyCase ? bare.toLowerCase() : bare) && bare === w;
      const sigil = !!lang.sigil && w.startsWith(lang.sigil);
      out.push({ t: w, c: isWord || sigil ? "kw" : w.startsWith("$") ? "type" : /^[A-Z][A-Za-z0-9]*[a-z]/.test(w) && !lang.anyCase ? "type" : "" });
    } else out.push({ t: m[5] ?? "", c: "" });
  }
  return { tokens: out, open };
}

/** A diff's lines: added, removed, and the hunk headers. */
function diffLine(line: string): Token[] {
  const c = /^(\+\+\+|---|@@|diff |index )/.test(line) ? "sec" : line.startsWith("+") ? "add" : line.startsWith("-") ? "del" : "";
  return [{ t: line, c }];
}

const html = (tokens: Token[]) => tokens.map((t) => (t.c ? `<span class="${t.c}">${escapeHtml(t.t)}</span>` : escapeHtml(t.t))).join("");

/** Each line coloured once: a block that grows while it streams only costs its new line. */
const lineCache = new Map<string, { html: string; open: string }>();

/** A code block as HTML: escaped text in spans, one line per line. Unknown languages come back plain. */
export function highlightCode(code: string, lang: string): string {
  const k = key(lang);
  const lines = code.split("\n");
  const godot = GODOT[k];
  const known = LANGS[k];
  if (!godot && !known && k !== "diff" && k !== "patch") return escapeHtml(code);
  let open = "";
  const out: string[] = [];
  for (const line of lines) {
    const id = `${k}\u0000${open}\u0000${line}`;
    let hit = lineCache.get(id);
    if (!hit) {
      if (lineCache.size > 20_000) lineCache.clear();
      if (godot) hit = { html: html(godotHighlight(line, `x.${godot.ext}`)[0] ?? []), open: "" };
      else if (!known) hit = { html: html(diffLine(line)), open: "" };
      else {
        const r = tokenize(line, known, open);
        hit = { html: html(r.tokens), open: r.open };
      }
      lineCache.set(id, hit);
    }
    out.push(hit.html);
    open = hit.open;
  }
  return out.join("\n");
}
