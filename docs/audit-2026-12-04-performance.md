# Joinery performance and stutter audit — 2026-12-04

Source audited: `9c73fb26b3279e45e0b54979dc5b0ee60b0657ad` plus the uncommitted audit probes. Production source was not changed by this audit.

## Method and evidence

- Apple M2, macOS arm64, Node v24.7.0. CPU measurements below use seven measured repetitions after one warm-up. Full E2E and Rust verification ran concurrently on this machine: these are **loaded-machine wall times**, not isolated performance budgets or measured browser frame times. The substantial min/max variation is preserved in the raw results.
- Run `node app/perf/audit-functions.mjs`. It transpiles the checked-in TypeScript source without modifying it, benchmarks the real tree/outline/indent functions, benchmarks Marked's full-document lexer, and extracts the actual ModelViewer hover/render closures for instrumented execution. Three.js materials are real; the render-loop test uses a stub renderer and a controlled animation-frame queue.
- Raw measurements: [`app/perf/audit-2026-12-04-functions.jsonl`](../app/perf/audit-2026-12-04-functions.jsonl). Reproduction: [`app/perf/audit-functions.mjs`](../app/perf/audit-functions.mjs).
- Interactive browser profiling could not start: the project's hook denied `mcp__node_repl__js` because MCP server `node_repl` is not enabled. No policy change or alternative browser-control bypass was attempted. Existing E2E runs are reported in the main audit.

## Findings

### PERF-01 — P1: building a large file tree blocks the UI thread

**Evidence:** `app/src/files/tree.ts:48` calls `localeCompare` with a newly constructed options object for every sort comparison. `FileTree.svelte:50` invokes `buildTree(shown)` synchronously inside a derived value. Virtualizing the rendered rows does not remove this construction cost.

| Actual function | Fixture | Median | Min–max |
|---|---:|---:|---:|
| buildTree | 1,000 files | 12.956 ms | 4.763–135.114 ms |
| buildTree | 10,000 files | 262.401 ms | 136.094–406.469 ms |
| buildTree | 50,000 files | 1,321.403 ms | 538.390–1,543.162 ms |
| flatten, all folders expanded | 50,000 files | 5.537 ms | 2.854–27.955 ms |
| quick-open rank, filter, sort | 50,000 files | 63.322 ms | 9.762–86.066 ms |

The fixture spreads `game/areaN/actorN.gd` across 40 folders. Reproduce in the app by opening Files in a project with that listing, then changing the kind filter or refreshing its listing. Expected risk: a noticeable stall before virtualized rows appear. The measured pure function already takes hundreds of milliseconds; this is not a measured UI stall duration.

**Suggested fix:** reuse one `Intl.Collator(undefined, {sensitivity: 'base', numeric: true})` comparator; benchmark its effect on the entire real tree builder, then consider moving construction/ranking off the UI thread. A separate diagnostic sorting the same 50,000 path strings took median 3,497.151 ms with option-bearing `localeCompare` versus 236.024 ms with a reused collator. That comparison is diagnostic, not a measured patched tree builder.

### PERF-02 — P2: every picking pointer move allocates undisposed materials

**Evidence:** `app/src/preview/ModelViewer.svelte:154–164` clones each selected mesh's material in `light()`. `unlight()` restores the original material but never calls `dispose()` on the clone. `onMove()` calls `light(meshes)` on every pointermove, including repeated movements over the same object (`:174–182`).

**Verified probe:** running these exact source closures against a real Three `MeshStandardMaterial` for 1,000 updates produced **1,000 clones, zero dispose events**, and correctly restored the original material. This proves the missing disposal and allocation churn. It does not measure retained GPU bytes: no WebGL context is used by this probe.

**Reproduce:** open a model, enable Pick a part, and keep moving over one mesh. For a multi-mesh object the allocation count scales with its mesh count. Suggested fix: reuse the highlight while the picked object/material is unchanged and dispose temporary highlight materials when replacing or removing them. Preserve the originals for final model disposal.

### PERF-03 — P2: static model preview redraws continuously

**Evidence:** `ModelViewer.svelte:73–77` unconditionally renders and queues another animation frame. It ignores `animator.tick()`'s playing result and has no visibility/intersection gate. Animations start paused (`lib/modelAnim.ts`). Its WebGL renderer also requests `preserveDrawingBuffer: true`.

**Verified source-loop probe:** 120 animation-frame callbacks with a paused animator and unchanged camera produced **120 render calls and one further pending callback**. Actual CPU/GPU utilization was not measured. This causes unnecessary ongoing renderer work whenever this preview stays mounted. `components/ModelOrbit.svelte:61–110` already demonstrates the app's demand-driven rendering and intersection gating pattern.

**Suggested fix:** apply the same demand-driven pattern to ModelViewer; render during animation, camera damping/easing, resize, wire/pick changes, and model load. Profile the real native WebKit renderer afterward.

### PERF-04 — P2: large streaming replies still re-lex the entire accumulated text

**Evidence:** `lib/markdown.svelte.ts:270–297` settles the full text, then runs `marked.lexer(src)` before its per-block cache lookup. Caching avoids repeated HTML construction for stable blocks but does not make parsing incremental. `lib/transcript.ts:228–232` appends every message delta to the same growing reply.

| Marked lexer, paragraph fixture | Characters | Median | Min–max |
|---|---:|---:|---:|
| 100 paragraphs | 6,090 | 1.498 ms | 0.731–1.783 ms |
| 1,000 paragraphs | 61,890 | 27.549 ms | 8.149–120.834 ms |
| 5,000 paragraphs | 313,890 | 61.667 ms | 48.499–209.325 ms |

This benchmarks the same installed Marked lexer on simple paragraph content, **not the complete app renderer**, DOMPurify, Svelte, layout, or the renderer's custom extensions. It demonstrates the scaling cost of the full-document lexer alone. A preliminary separate run under different concurrent load measured 80.003 ms median for the largest fixture, so the exact timing is load-sensitive.

**Reproduce:** stream one very long reply in small deltas while interacting with the composer. Suggested fix: coalesce display updates to one frame and keep an incremental stable-block boundary so only the mutable tail is re-lexed; test unfinished lists/tables/fences/math and reference links before adopting that change.

### PERF-05 — P2: file outline rescans large source synchronously

`FilesView.svelte:26–31` derives the outline and splits the whole active text for line count; `files/outline.ts` splits and scans every line. The outline probe measured **36.855 ms median** for 100,000 lines (min 27.381, max 242.411 ms), versus 4.359 ms for 10,000. The 100,000-line fixture has 25,000 function declarations. Repeated typing edits can trigger this work on the UI thread. Indentation detection is capped at 4,000 lines and stayed below 1 ms median; it is not the measured bottleneck.

**Suggested fix:** debounce or incrementally update outlines, apply a supported large-file mode, and measure keystroke latency with CodeMirror plus all derived work. This probe does not establish a browser keystroke-latency number.

### PERF-06 — P2: startup measurement can silently report an unusable run

`app/perf/measure.py:35–36` waits only for marks and never checks whether the process has exited. At timeout it returns partial or empty marks; `main():64–70` silently omits any unavailable metric and still exits successfully. A deterministic mock with an already exited child and advancing fake clock produced `({}, 0)` after 60 simulated seconds, without an error. It therefore cannot serve as a readiness gate.

The RSS measurement (`:41–45`) queries WebKit process IDs but discards them, reporting **only the app process**. Its printed label does say app process, but this must not be used as whole-app memory usage. Stdout/stderr are discarded, which also removes startup failure diagnostics.

**Suggested fix:** require each mark for every run, fail on child exit/timeout, retain logs/stderr, report successful-run count, and measure app plus attributable WebKit helper processes separately. Keep process-relative monotonic timings where possible.

## Native startup

The existing release binary (11,291,024 bytes, mtime Dec 4 01:15; SHA-256 `a13f909d5dc7f6f96538386c7e3fb6a4dd5a8109912c1d7bbdda8ad9acdf05fe`) was started five times using `app/perf/measure.py` with an isolated temporary minimal `project.godot` named Audit fixture. It emitted `ui-start` on all five launches: median **1,173 ms**, min 678, max 2,039. **None emitted first-frame or project-ready within the 60-second run window.** The helper still exited 0 and printed app-process-only idle RSS 50.5 MB. No startup or project-open timing can be claimed from those runs, and the old binary is not proof of a defect in current source.

The current source was rebuilt successfully with:

```sh
cargo build --manifest-path rs/Cargo.toml --profile release-app --locked -p joinery-app --features tauri/custom-protocol
```

The build finished in **5m27s**. The resulting 11,291,152-byte binary has SHA-256 `b3f5ad37def1734406607ff1da7ab1a3e30d0d7effef7d801e627c38d0b7b69a`. Three further launches retained stdout/stderr and marks with a strict 20-second readiness deadline. They emitted `ui-start` at **1,203.2 / 368.3 / 353.3 ms**, remained alive until stopped, and **all three lacked first-frame and project-ready**. Stdout/stderr were empty. App-process RSS at the observation deadline was 98,928 / 101,552 / 101,760 KB; WebKit helper memory was not included.

Raw evidence is in [`audit-2026-12-04/performance/native/results.json`](audit-2026-12-04/performance/native/results.json) with separate per-run mark/stdout/stderr logs. This confirms that native readiness instrumentation is unresolved on the fresh current build. It **does not establish that the native window was blank**, the cause of the missing marks, or the actual time to an interactive project; visual inspection was unavailable. The observed `ui-start` is only JavaScript-entry timing. PERF-06 prevents the old helper's successful exit from being treated as verified readiness.

## Browser performance suite (run by the primary audit agent)

The existing `app/tests/e2e/perf.spec.ts` ran successfully inside `npx playwright test --ignore-snapshots --workers=3`. The broader run ended with 632 passed, 1 failed, and 141 skipped in 6.7 minutes; that failure is described in the combined report. This uses Chromium with the real Svelte UI and mocked Tauri/CLI responses, not native WebKit or live tools. Trace capture is disabled for these performance tests so trace snapshots do not contaminate long-task measurements.

| Browser check | Observed result |
|---|---:|
| Command palette, key to next matching frame | 26.0 ms |
| Review up/down, median of 10 key events | 26.6 ms |
| Accept to toast | 30.2 ms |
| Long chat (fixture repeated 20 times), open | 244.3 ms |
| Long chat, longest main-thread task | **207.0 ms**, 1 long task |
| Pane folding/unfolding, frame interval p95 | 17.1–18.8 ms |
| 1,351 assets, scroll frame interval p95 | 18.9 ms |
| Assets during measured scroll | 0 long tasks, 47 DOM cards |
| Quick-open activation with 50,000-file tree | 41.9 ms |
| 20,000-line file, scroll frame interval p95 | 18.5 ms, 63 DOM lines |
| 50,000-file tree, scroll frame interval p95 | 18.6 ms |
| Files measurement window, longest main-thread task | 67.0 ms |

These establish that already loaded virtualized views scroll smoothly in this fixture run. They do not disprove PERF-01: the big-tree test waits until the tree's first row is visible **before clearing the long-task buffer**, excluding the initial tree construction from its reported maximum. Quick-open activation starts with an empty query and recent files, so it also does not time the worst-case 50,000-file query ranking. The long-chat test passes its permissive local threshold of 300 ms despite a 207 ms task; that is an observed interruption worth improving, not evidence that no stutter exists.

A focused rerun (`perf.spec.ts` and `whiteboard-perf.spec.ts`, `--repeat-each=3 --workers=1`) passed **21/21** in 50.5 seconds. Long chat opened in 241.8/269.9/253.0 ms and produced one long task of 192/222/213 ms respectively: the interruption reproduced in every rerun. The 12-tile whiteboard test fed 36 mocked image frames over three seconds at the backend's 12 Hz ceiling while panning; all three runs recorded 60.3 observed animation callbacks/second, frame-interval p95 17.9–18.3 ms, and no tasks above 50 ms. This covers cached fixture images in Chromium, not native decoding, Godot capture, or live backend transport. In these repetitions asset scroll p95 was 18.5–19.2 ms and file/tree scroll p95 18.2–18.7 ms. The raw rerun log is retained with the combined audit evidence.

The primary agent also captured a Chromium CPU sampling profile of long-chat opening in the development harness. Its self-time summary includes garbage collection 31.741 ms, Svelte runtime getters 9.789 ms, runtime `capture` 7.854 ms, the Markdown component anonymous frame 6.308 ms, and `cloneNode` 5.083 ms. Idle/program samples dominate the capture. These are sampled self times, not total causal attribution for the observed task; development instrumentation and profiling add overhead. This profile supports investigating allocation/reactive/render work together, not assigning the whole stall to one named function.

## Areas checked without an additional confirmed issue

- File tree and text diffs virtualize visible DOM rows (`files/FileTree.svelte`, `diff/TextDiff.svelte`); the tree issue is preparation work before that optimization.
- Chat limits initially displayed items to 120 and uses content visibility; the long-reply issue is within an individual message, not necessarily history length (`views/ChatView.svelte`).
- Whiteboard image pacing has per-tile 500 ms intervals, global ~12 Hz, 512 px thumbnails, a 64-work cap, and a visibility set. Decode/encode runs in `spawn_blocking` (`src-tauri/src/live.rs`). Canvas reports visible tiles and batches wheel updates into animation frames. No measured whiteboard frame-rate defect is asserted here.
- Godot status polling skips nonvisible documents and clears its interval on teardown (`lib/godot.svelte.ts:63–76`). The backend live pacer skips missed ticks and offloads image work. Real network/IPC and tool-load behavior still need native interaction profiling.
- Model load completion checks `dead` in success and error paths; a suspected late-load render-loop leak was rejected after reading both paths.

## Remaining measurement limits

No genuine user conversation, external agent API, LAN phone, large production model, GPU memory trace, native WebKit interaction trace, or creative-tool/Godot integration load was exercised by these CPU probes. Findings above separate reproduced source behavior from scaling risks and unavailable measurements. See the combined audit for broad suite coverage, remote control, design, and backend probes.
