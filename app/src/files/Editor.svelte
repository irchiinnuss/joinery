<script lang="ts" module>
  import { EditorSelection, EditorState, RangeSetBuilder, StateEffect, type Extension, type Text } from "@codemirror/state";
  import { Decoration, EditorView, ViewPlugin, WidgetType, drawSelection, highlightActiveLine, keymap, lineNumbers, type DecorationSet, type ViewUpdate } from "@codemirror/view";
  import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
  import { indentService, indentUnit } from "@codemirror/language";
  import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
  import { highlight, type Token } from "../preview/kinds";
  import type { Problem } from "./api";
  import { detectIndent } from "./indent";

  /** Each open file's editor state (its text, selection and undo history), kept while
   *  its tab is open, and its text as last read or saved (for the dirty mark). */
  const states = new Map<string, EditorState>();
  const savedDocs = new Map<string, Text>();

  /** Colours a line with the viewer's own tokens (preview/kinds `highlight`), cached by
   *  the line's text, so the editor shows the same syntax colours as everywhere else. */
  const tokenCache = new Map<string, Token[]>();
  function tokensOf(line: string, path: string): Token[] {
    const key = `${path.slice(path.lastIndexOf("."))}\u0000${line}`;
    let t = tokenCache.get(key);
    if (!t) {
      if (tokenCache.size > 20_000) tokenCache.clear();
      t = highlight(line, path)[0] ?? [];
      tokenCache.set(key, t);
    }
    return t;
  }

  /** Redraw the line marks (picked lines, the flash, problems) from `marks`. */
  const remark = StateEffect.define<null>();

  /** An open file's text and new saved text while its editor isn't the one showing. */
  function storedText(file: string) {
    return states.get(file)?.doc.toString();
  }
  function storedReplace(file: string, doc: string) {
    const st = states.get(file);
    if (!st) return;
    const next = st.doc.toString() === doc ? st : st.update({ changes: { from: 0, to: st.doc.length, insert: doc } }).state;
    states.set(file, next);
    savedDocs.set(file, next.doc);
  }
  function storedForget(file: string) {
    states.delete(file);
    savedDocs.delete(file);
  }

  class ProblemNote extends WidgetType {
    p: Problem;
    constructor(p: Problem) {
      super();
      this.p = p;
    }
    eq(o: ProblemNote) {
      return o.p.message === this.p.message && o.p.severity === this.p.severity;
    }
    toDOM() {
      const s = document.createElement("span");
      s.className = `cm-problem-note ${this.p.severity}`;
      s.textContent = this.p.message;
      return s;
    }
  }
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { app } from "../lib/store.svelte";
  import { editorDocs, files, isDirty, openFile, saveFile, setDirty } from "./state.svelte";

  /** The open file, in CodeMirror: coloured with the app's syntax colours, numbered,
   *  editable when the file may be edited (read-only otherwise), drawn only where you
   *  look. ⌘S saves (files/state `saveFile`); ⌘F finds, ⌥⌘F replaces, ⌘Z/⇧⌘Z undo and
   *  redo; Enter keeps the line's indent (one more after a ":" or an opening bracket);
   *  Tab indents with the file's own tabs or spaces. Lines are picked from the numbers
   *  (shift extends) or by selecting text, for "Add to chat". ⌘-click a `res://` path
   *  (a plain click when read-only) to open the file it names. */
  let { path, text, editable, minimap = false, top = $bindable(1) }: { path: string; text: string; editable: boolean; minimap?: boolean; top?: number } = $props();

  const H = 20;
  let host: HTMLDivElement | undefined = $state();
  let view: EditorView | undefined;
  let shown = "";
  /** What the line plugin reads; bumped through `remark`. */
  const marks = { sel: null as null | { from: number; to: number }, flash: 0, problems: [] as Problem[] };
  let flash = $state(0);

  // ---------- extensions ----------
  const syntax = (file: string) =>
    ViewPlugin.fromClass(
      class {
        decorations: DecorationSet;
        constructor(v: EditorView) {
          this.decorations = this.build(v);
        }
        update(u: ViewUpdate) {
          if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
        }
        build(v: EditorView) {
          const b = new RangeSetBuilder<Decoration>();
          for (const { from, to } of v.visibleRanges) {
            for (let pos = from; pos <= to; ) {
              const line = v.state.doc.lineAt(pos);
              let at = line.from;
              for (const tok of tokensOf(line.text, file)) {
                const end = at + tok.t.length;
                if (tok.c && end > at) {
                  const res = tok.c === "str" ? /res:\/\/[^"']+/.exec(tok.t) : null;
                  if (res) {
                    const s = at + res.index;
                    if (s > at) b.add(at, s, Decoration.mark({ class: "str" }));
                    b.add(s, s + res[0].length, Decoration.mark({ class: "str res", attributes: { "data-res": res[0], title: `${isMac ? "⌘" : "Ctrl"}-click to open ${res[0]}` } }));
                    if (s + res[0].length < end) b.add(s + res[0].length, end, Decoration.mark({ class: "str" }));
                  } else b.add(at, end, Decoration.mark({ class: tok.c }));
                }
                at = end;
              }
              pos = line.to + 1;
            }
          }
          return b.finish();
        }
      },
      { decorations: (p) => p.decorations },
    );

  /** data-line on each line in sight, the picked lines, the line just gone to, and Godot's problems. */
  const lineMarks = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(v: EditorView) {
        this.decorations = this.build(v);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.some((e) => e.is(remark)))) this.decorations = this.build(u.view);
      }
      build(v: EditorView) {
        const b = new RangeSetBuilder<Decoration>();
        const byLine = new Map<number, Problem>();
        for (const p of marks.problems) if (!byLine.has(p.line) || p.severity === "error") byLine.set(p.line, p);
        for (const { from, to } of v.visibleRanges) {
          for (let pos = from; pos <= to; ) {
            const line = v.state.doc.lineAt(pos);
            const n = line.number;
            const cls = [marks.sel && n >= marks.sel.from && n <= marks.sel.to ? "picked" : "", marks.flash === n ? "flash" : "", byLine.has(n) ? `cm-problem ${byLine.get(n)!.severity}` : ""].filter(Boolean).join(" ");
            b.add(line.from, line.from, Decoration.line({ attributes: { "data-line": String(n), ...(cls ? { class: cls } : {}), ...(byLine.has(n) ? { title: byLine.get(n)!.message } : {}) } }));
            const p = byLine.get(n);
            if (p) b.add(line.to, line.to, Decoration.widget({ widget: new ProblemNote(p), side: 1 }));
            pos = line.to + 1;
          }
        }
        return b.finish();
      }
    },
    { decorations: (p) => p.decorations },
  );

  /** Enter keeps the line's indent, one more after a block opener. */
  const opens = (file: string) => (/\.(gd|py)$/.test(file) ? /:\s*(#.*)?$/ : /[{[(]\s*(\/\/.*)?$/);
  const autoIndent = (file: string) =>
    indentService.of((cx, pos) => {
      const line = cx.state.doc.lineAt(pos);
      const prev = pos > line.from ? line : line.number > 1 ? cx.state.doc.line(line.number - 1) : null;
      if (!prev) return 0;
      const lead = /^\s*/.exec(prev.text)![0];
      let col = 0;
      for (const ch of lead) col = ch === "\t" ? col + cx.state.tabSize - (col % cx.state.tabSize) : col + 1;
      const before = prev.text.slice(0, pos > line.from && prev === line ? pos - line.from : undefined);
      return opens(file).test(before) ? col + cx.unit : col;
    });

  function pickLine(n: number, shift: boolean) {
    const s = files.sel;
    files.sel = shift && s ? { from: Math.min(s.from, n), to: Math.max(s.to, n) } : s && s.from === n && s.to === n ? null : { from: n, to: n };
  }

  function openReplace(v: EditorView) {
    openSearchPanel(v);
    requestAnimationFrame(() => v.dom.querySelector<HTMLInputElement>(".cm-search input[name=replace]")?.focus());
    return true;
  }

  function extensionsFor(file: string, canEdit: boolean, doc: string): Extension[] {
    const indent = detectIndent(doc, file);
    return [
      lineNumbers({
        domEventHandlers: {
          mousedown: (v, block, e) => {
            pickLine(v.state.doc.lineAt(block.from).number, (e as MouseEvent).shiftKey);
            return true;
          },
        },
      }),
      history(),
      drawSelection(),
      highlightActiveLine(),
      EditorState.tabSize.of(4),
      indentUnit.of(indent.unit),
      autoIndent(file),
      EditorState.readOnly.of(!canEdit),
      search({ top: true }),
      // The find bar in the app's own words (sentence case).
      EditorState.phrases.of({ next: "Next", previous: "Previous", all: "All", "match case": "Match case", regexp: "Regex", "by word": "Whole word", replace: "Replace", "replace all": "Replace all", close: "Close", Find: "Find", Replace: "Replace with" }),
      keymap.of([
        { key: "Mod-s", run: () => (void saveFile(file), true), preventDefault: true },
        { key: "Mod-Alt-f", run: openReplace, preventDefault: true },
        // ⌘G is the app's go to line (the keymap's "go-to-line"), not find next.
        ...searchKeymap.filter((k) => k.key !== "Mod-g" && k.key !== "Shift-Mod-g"),
        ...historyKeymap,
        ...defaultKeymap,
        ...(canEdit ? [indentWithTab] : []),
      ]),
      syntax(file),
      lineMarks,
      EditorView.contentAttributes.of({ "aria-label": `Source of ${file}`, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) {
          const saved = savedDocs.get(file);
          setDirty(file, !saved || u.state.doc.length !== saved.length || !u.state.doc.eq(saved));
          if (minimap) mapText = u.state.doc;
        }
        if (u.selectionSet && file === shown) {
          const r = u.state.selection.main;
          const user = u.transactions.some((t) => t.isUserEvent("select") || t.docChanged);
          if (!r.empty) {
            const a = u.state.doc.lineAt(r.from).number;
            const z = u.state.doc.lineAt(r.to === r.from ? r.to : Math.max(r.from, r.to - 1)).number;
            files.sel = { from: Math.min(a, z), to: Math.max(a, z) };
          } else if (user) files.sel = null;
        }
      }),
      EditorView.domEventHandlers({
        mousedown: (e, v) => {
          const el = (e.target as Element | null)?.closest?.("[data-res]") as HTMLElement | null;
          if (!el || !(e.metaKey || e.ctrlKey || !canEdit)) return false;
          e.preventDefault();
          void openFile(el.dataset.res!);
          void v;
          return true;
        },
      }),
    ];
  }

  function makeState(file: string, doc: string, canEdit: boolean) {
    const s = EditorState.create({ doc, extensions: extensionsFor(file, canEdit, doc) });
    savedDocs.set(file, s.doc);
    return s;
  }

  // ---------- the open file ----------
  $effect(() => {
    if (!host) return;
    const file = path;
    const doc = text;
    const canEdit = editable;
    if (!view) {
      const st = states.get(file) ?? makeState(file, doc, canEdit);
      states.set(file, st);
      view = new EditorView({ state: st, parent: host });
      view.scrollDOM.addEventListener("scroll", onScroll, { passive: true });
      shown = file;
      mapText = st.doc;
      return;
    }
    if (shown !== file) {
      if (shown && states.has(shown)) states.set(shown, view.state);
      const st = states.get(file) ?? makeState(file, doc, canEdit);
      states.set(file, st);
      view.setState(st);
      shown = file;
      mapText = st.doc;
      if (!files.line) view.scrollDOM.scrollTop = 0;
      onScroll();
    } else if (view.state.readOnly === canEdit) {
      // The file became editable (or not) once it was read in full: same text, new rules.
      const st = makeState(file, view.state.doc.toString(), canEdit);
      states.set(file, st);
      view.setState(st);
    }
  });

  // The editor's side of state.svelte.ts: its text now, and new saved text.
  editorDocs.text = (file) => (view && file === shown ? view.state.doc.toString() : storedText(file));
  editorDocs.replace = (file, doc) => {
    if (!view || file !== shown) return storedReplace(file, doc);
    if (view.state.doc.toString() !== doc) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc } });
    savedDocs.set(file, view.state.doc);
    states.set(file, view.state);
  };
  editorDocs.forget = (file) => {
    storedForget(file);
    if (file === shown) shown = "";
  };

  onDestroy(() => {
    if (view && shown && states.has(shown)) states.set(shown, view.state);
    view?.scrollDOM.removeEventListener("scroll", onScroll);
    view?.destroy();
    view = undefined;
    // Unsaved edits outlive the view (another view, a tab still loading): saved from the store.
    editorDocs.text = storedText;
    editorDocs.replace = storedReplace;
    editorDocs.forget = storedForget;
  });

  // Picked lines, the flash and problems come from the Files state.
  $effect(() => {
    marks.sel = files.sel;
    marks.problems = files.problems[path] ?? [];
    marks.flash = flash;
    view?.dispatch({ effects: remark.of(null) });
  });

  // Go to the asked line (go to line, a search hit, an outline symbol).
  $effect(() => {
    void files.seq;
    const line = files.line;
    const v = view;
    if (!v || !line || !host) return;
    const at = v.state.doc.line(Math.min(line, v.state.doc.lines));
    // Scrolled by hand: the line a third of the way down (lines are a fixed 20px, so its
    // block's top is exact even before it is drawn).
    v.dispatch({ selection: EditorSelection.cursor(at.from) });
    v.scrollDOM.scrollTop = Math.max(0, v.lineBlockAt(at.from).top - v.scrollDOM.clientHeight / 3);
    onScroll();
    flash = line;
    const t = setTimeout(() => (flash = 0), 1200);
    return () => clearTimeout(t);
  });

  // ---------- scroll: the top line (the breadcrumb's symbol) and the minimap ----------
  let scrollTop = $state(0);
  let height = $state(600);
  function onScroll() {
    if (!view) return;
    scrollTop = view.scrollDOM.scrollTop;
    height = view.scrollDOM.clientHeight;
    top = view.state.doc.lineAt(view.lineBlockAtHeight(scrollTop).from).number;
  }

  let canvas: HTMLCanvasElement | undefined = $state();
  let mapH = $state(0);
  let mapText = $state.raw<Text | null>(null);
  const lineCount = $derived(mapText?.lines ?? 1);
  const scale = $derived(lineCount ? Math.min(3, mapH / lineCount) : 1);
  $effect(() => {
    void app.theme;
    const doc = mapText;
    if (!minimap || !canvas || !mapH || !doc) return;
    const dpr = devicePixelRatio || 1;
    canvas.width = 72 * dpr;
    canvas.height = mapH * dpr;
    const g = canvas.getContext("2d");
    if (!g) return;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, 72, mapH);
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue("--text-3").trim() || "#888";
    const strong = css.getPropertyValue("--text-2").trim() || "#aaa";
    const h = Math.max(1, scale * 0.7);
    let i = 0;
    for (const l of doc.iterLines()) {
      const raw = l.replace(/\t/g, "    ");
      const lead = raw.length - raw.trimStart().length;
      const len = raw.trimEnd().length - lead;
      if (len > 0) {
        g.globalAlpha = /^\s*(#|\/\/)/.test(raw) ? 0.35 : 0.7;
        g.fillStyle = /^(static\s+)?func\s|^class\s|^\[node/.test(raw) ? strong : ink;
        g.fillRect(4 + lead * 0.6, i * scale, Math.min(64 - lead * 0.6, len * 0.6), h);
      }
      i++;
    }
  });
  function mapJump(e: MouseEvent) {
    if (!view || (!(e.buttons & 1) && e.type !== "mousedown")) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const line = (e.clientY - r.top) / scale;
    view.scrollDOM.scrollTop = Math.max(0, line * H - view.scrollDOM.clientHeight / 2);
  }
  const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
  const dirty = $derived(isDirty(path));
</script>

<div class="code-wrap" class:with-map={minimap} class:readonly={!editable} data-dirty={dirty}>
  <div class="ed" bind:this={host} data-testid="code-view" role="region" aria-label="Editor for {path}"></div>
  {#if minimap}
    <div class="map" bind:clientHeight={mapH} role="presentation" onmousedown={mapJump} onmousemove={mapJump} data-testid="minimap">
      <canvas bind:this={canvas} style:height="{mapH}px"></canvas>
      <span class="view" style:top="{(scrollTop / H) * scale}px" style:height="{Math.max(8, (height / H) * scale)}px"></span>
    </div>
  {/if}
</div>

<style>
  .code-wrap { display: grid; grid-template-columns: minmax(0, 1fr); height: 100%; min-height: 0; background: var(--bg); }
  .code-wrap.with-map { grid-template-columns: minmax(0, 1fr) 72px; }
  .ed { position: relative; min-height: 0; height: 100%; overflow: hidden; }
  .ed :global(.cm-editor) { height: 100%; font-size: 12px; color: var(--text); background: var(--bg); }
  .ed :global(.cm-editor.cm-focused) { outline: none; }
  .ed :global(.cm-scroller) { font-family: var(--mono); line-height: 20px; overflow: auto; }
  .ed :global(.cm-content) { padding: 8px 0 16px; caret-color: var(--text); }
  .ed :global(.cm-line) { padding: 0 24px 0 4px; }
  .ed :global(.cm-cursor) { border-left: 2px solid var(--brass); }
  .ed :global(.cm-selectionBackground) { background: color-mix(in srgb, var(--tint) 22%, transparent) !important; }
  .ed :global(.cm-activeLine) { background: color-mix(in srgb, var(--text) 4%, transparent); }
  .readonly .ed :global(.cm-activeLine) { background: none; }
  .ed :global(.cm-gutters) { background: var(--bg); border-right: none; color: var(--text-3); user-select: none; }
  .ed :global(.cm-lineNumbers .cm-gutterElement) { min-width: 4ch; padding: 0 16px 0 12px; cursor: pointer; }
  .ed :global(.cm-lineNumbers .cm-gutterElement:hover) { color: var(--text-2); }
  .ed :global(.cm-line.picked) { background: var(--bg-active); }
  .ed :global(.cm-line.flash) { animation: flash 1.2s var(--ease-out); }
  @keyframes flash { from { background: var(--brass-soft); } to { background: transparent; } }
  .ed :global(.cm-line.cm-problem.error) { box-shadow: inset 2px 0 0 var(--bad); background: color-mix(in srgb, var(--bad) 7%, transparent); }
  .ed :global(.cm-line.cm-problem.warning) { box-shadow: inset 2px 0 0 var(--pending); }
  .ed :global(.cm-problem-note) { margin-left: 24px; font-family: var(--font); font-size: 12px; font-style: normal; color: var(--bad-text); }
  .ed :global(.cm-problem-note.warning) { color: var(--pending-text); }
  .ed :global(.res) { text-decoration: underline; text-decoration-color: color-mix(in srgb, currentColor 40%, transparent); text-underline-offset: 2px; }
  .readonly .ed :global(.res) { cursor: pointer; }
  /* Find and replace: the app's own inputs and buttons, in a bar over the code. */
  .ed :global(.cm-panels) { background: var(--bg-side); color: var(--text); border-color: var(--line); }
  .ed :global(.cm-panels-top) { border-bottom: 1px solid var(--line); }
  .ed :global(.cm-search) { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 6px 36px 6px 12px; font-family: var(--font); font-size: 12px; position: relative; }
  .ed :global(.cm-search br) { flex-basis: 100%; height: 0; content: ""; }
  .ed :global(.cm-search .cm-textfield) { height: 24px; width: 200px; margin: 0; padding: 0 8px; font: inherit; color: var(--text); background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-sm); }
  .ed :global(.cm-search .cm-textfield:focus) { outline: none; border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .ed :global(.cm-search .cm-button) { height: 24px; margin: 0; padding: 0 8px; font: 500 12px var(--font); color: var(--text); background: var(--bg-raised); background-image: none; border: 1px solid var(--line-strong); border-radius: var(--r-sm); }
  .ed :global(.cm-search .cm-button:hover) { background: var(--bg-hover); }
  .ed :global(.cm-search label) { display: inline-flex; align-items: center; gap: 4px; height: 24px; color: var(--text-2); }
  .ed :global(.cm-search button[name=close]) { position: absolute; right: 8px; top: 6px; width: 24px; height: 24px; display: grid; place-items: center; padding: 0; font-size: 16px; color: var(--text-3); background: none; border: 0; border-radius: var(--r-sm); cursor: pointer; }
  .ed :global(.cm-search button[name=close]:hover) { background: var(--bg-hover); color: var(--text); }
  .ed :global(.cm-searchMatch) { background: color-mix(in srgb, var(--brass) 22%, transparent); outline: 1px solid var(--brass-line); }
  .ed :global(.cm-searchMatch-selected) { background: color-mix(in srgb, var(--brass) 40%, transparent); }
  /* Syntax colours: the proposed syntax-* colours (design/proposals/files-*.DESIGN.md), until they are tokens. */
  .ed { --syn-kw: #c678dd; --syn-str: #98c379; --syn-num: #d19a66; --syn-type: #61afef; --syn-sec: #e5c07b; }
  :global(:root:not([data-theme="dark"])) .ed { --syn-kw: #a626a4; --syn-str: #3f7f3e; --syn-num: #8f6100; --syn-type: #2f62c9; --syn-sec: #866000; }
  .ed :global(.kw) { color: var(--syn-kw); }
  .ed :global(.str) { color: var(--syn-str); }
  .ed :global(.num) { color: var(--syn-num); }
  .ed :global(.type) { color: var(--syn-type); }
  .ed :global(.sec) { color: var(--syn-sec); }
  .ed :global(.com) { color: var(--text-3); }
  .map { position: relative; border-left: 1px solid var(--line); overflow: hidden; cursor: pointer; }
  .map canvas { display: block; width: 72px; }
  .view { position: absolute; left: 0; right: 0; background: color-mix(in srgb, var(--text) 8%, transparent); border-block: 1px solid var(--line-strong); pointer-events: none; }
</style>
