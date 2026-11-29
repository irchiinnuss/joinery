// The new-project wizard's state: one object per opening, shared by its steps.
import * as api from "./api";
import type { Blueprint, Blueprints, Catalogue, Feature, Loaded, NewProjectSpec, Question, Questions, StepEvent, Tool, ToolList, WizardError } from "./setup-types";
import { blueprintFeatures, dirName, splitArgs, steamError, toggleFeature } from "./wizard";

export const STEP_TITLES = ["What are you making?", "Features and apps", "The look"];
export const CREATE_ROWS = [
  "Copying Joinery into the project",
  "Setting up git",
  "Copying the starting point",
  "Saving your apps",
  "Writing the game brief",
  "Writing the art direction",
];
export const HISTORY = [
  ["keep-50", "Last 50 changes, up to 2 GB"],
  ["keep-10", "Last 10 changes, up to 1 GB"],
  ["latest", "Only the newest"],
] as const;

const ok = <T>(l: Loaded | undefined): T | null => (l && "ok" in l ? (l.ok as T) : null);
const err = (l: Loaded | undefined): WizardError | null => (l && "error" in l ? l.error : null);
const questionsOf = (q: Questions | null): Question[] => (q ? (q.pages ? q.pages.flatMap((p) => p.questions) : (q.questions ?? [])) : []);

export interface Custom {
  command: string;
  args: string;
}

export function createWizard() {
  const w = $state({
    step: 0,
    loading: true,
    catalogue: null as Catalogue | null,
    // Step 1
    name: "New Game Project",
    parent: "",
    dir: dirName("New Game Project"),
    dirTouched: false,
    folderMessage: "",
    blueprint: "",
    pitch: "",
    renderer: "forward_plus",
    advancedOpen: false,
    // Step 2
    featuresOn: new Set<string>(),
    featureNotes: {} as Record<string, string>,
    featuresFor: "",
    steamId: "",
    connect: "steam",
    tools: [] as Tool[],
    toolsLoading: false,
    toolsError: null as WizardError | null,
    chosenTools: new Set<string>(),
    connector: {} as Record<string, string>,
    custom: {} as Record<string, Custom>,
    appsOpen: false,
    appsAdvanced: false,
    customError: "",
    customErrorTool: "",
    history: "keep-50",
    // Step 3
    references: [] as { path: string; note: string }[],
    refError: "",
    refDetail: "",
    palette: ["", "", "", "", ""],
    look: {} as Record<string, string>,
    briefPitch: "",
    briefAudience: "",
    typed: new Set<string>(),
    documents: [] as string[],
    docError: "",
    roundOpen: false,
    round: {} as Record<string, string>,
    preset: "",
    summaryOpen: false,
    // Creating
    creating: false,
    rows: CREATE_ROWS.map(() => ({ state: "pending" as StepEvent["state"] | "pending", warning: "" })),
    failedAt: -1,
    failure: "",
    details: "",
    finished: "",
    warning: false,
  });

  const blueprints = () => ok<Blueprints>(w.catalogue?.blueprints);
  const bp = (): Blueprint | undefined => blueprints()?.blueprints.find((b) => b.id === w.blueprint);
  const features = (): Feature[] => {
    const b = bp();
    return b ? blueprintFeatures(b, blueprints()?.features ?? []) : [];
  };
  const bibleQuestions = () => questionsOf(ok<Questions>(w.catalogue?.bible));
  const briefQuestions = () => questionsOf(ok<Questions>(w.catalogue?.brief));
  const totalSteps = () => (w.catalogue && !bibleQuestions().length && !briefQuestions().length ? 2 : 3);
  const path = () => (w.parent ? `${w.parent.replace(/\/$/, "")}/${w.dir}` : "");

  /** The banner that replaces step 1 when the catalogue didn't load. */
  function catalogueProblem(): { text: string; details: string } | null {
    const c = w.catalogue;
    if (!c) return null;
    const helper = "The helper is uv. Install it from https://docs.astral.sh/uv/ and run Joinery's installer again.";
    const be = err(c.blueprints);
    if (be?.kind === "no-home")
      return { text: "Joinery's files weren't found next to this editor, so it can't list your starting points. Reinstall Joinery, or create a plain Godot project.", details: "Set JOINERY_HOME to the Joinery folder, or keep the editor inside it." };
    if (be?.kind === "failed")
      return be.helper_missing
        ? { text: "Joinery is missing a helper it needs to list the starting points. Install it (see Details), then try again, or create a plain Godot project.", details: `${helper}\n${be.details}` }
        : { text: "Joinery couldn't list the starting points. Try again, or create a plain Godot project.", details: be.details };
    if (!blueprints()?.blueprints.length) return { text: "Joinery couldn't list the starting points. Try again, or create a plain Godot project.", details: "" };
    const te = err(c.tools);
    if (te?.kind === "failed")
      return te.helper_missing
        ? { text: "Joinery is missing a helper it needs to list your apps. Install it (see Details), then retry, or create a plain Godot project.", details: `${helper}\n${te.details}` }
        : { text: "Joinery couldn't list your apps. Retry, or create a plain Godot project.", details: te.details };
    if (!ok<ToolList>(c.tools)?.tools.length) return { text: "Joinery's app list came back empty. Try again, or create a plain Godot project.", details: "" };
    return null;
  }

  async function load() {
    w.loading = true;
    if (!w.parent) w.parent = await api.defaultProjectsDir();
    const c = await api.wizardCatalogue();
    w.catalogue = c;
    w.loading = false;
    const list = blueprints()?.blueprints ?? [];
    if (!list.some((b) => b.id === w.blueprint) && list.length) chooseBlueprint(list[0].id);
    const tl = ok<ToolList>(c.tools);
    if (tl) setTools(tl, true);
    // Step 3's prefill: the starting rules preset and the brief pitch.
    prefillBrief();
    void checkFolder();
  }

  function setTools(tl: ToolList, fresh: boolean) {
    w.tools = tl.tools;
    if (fresh) {
      const b = bp();
      w.chosenTools = new Set(tl.tools.filter((t) => t.required || t.enabled || (b && (b as unknown as { suggested_tools?: string[] }).suggested_tools?.includes(t.id))).map((t) => t.id));
      for (const t of tl.tools) {
        const chosen = t.mcp_options?.find((o) => o.state === "chosen") ?? t.mcp_options?.[0];
        if (chosen) w.connector[t.id] = chosen.label;
      }
    }
  }

  async function checkTools() {
    w.toolsLoading = true;
    const r = await api.wizardTools();
    w.toolsLoading = false;
    const tl = ok<ToolList>(r);
    if (tl) setTools(tl, false);
    w.toolsError = err(r);
  }

  function chooseBlueprint(id: string) {
    w.blueprint = id;
    const b = bp();
    if (!b) return;
    // Choosing a card resets the renderer default.
    w.renderer = b.dimension === "2d" || b.dimension === "ui" ? "gl_compatibility" : "forward_plus";
    if (w.featuresFor !== id) {
      w.featuresFor = id;
      w.featuresOn = new Set(features().filter((f) => f.default && f.available !== false).map((f) => f.id));
      w.featureNotes = {};
    }
    w.preset = b.bible_preset ?? "";
    prefillBrief();
  }

  function prefillBrief() {
    const b = bp();
    if (!w.typed.has("pitch")) w.briefPitch = w.pitch || b?.brief?.pitch || "";
    if (!w.typed.has("audience")) w.briefAudience = b?.brief?.audience ?? "";
  }

  function setName(name: string) {
    w.name = name;
    if (!w.dirTouched) w.dir = dirName(name) || "new-game-project";
    void checkFolder();
  }

  let checkSeq = 0;
  async function checkFolder() {
    const seq = ++checkSeq;
    const p = path();
    const m = p ? await api.checkNewProjectFolder(p) : "The path specified is invalid.";
    if (seq === checkSeq) w.folderMessage = m;
  }

  function nameError() {
    return w.name.trim() ? "" : "Write a name for your game.";
  }

  function step1Blocked(): string {
    if (nameError() || w.folderMessage) return nameError() || w.folderMessage;
    if (!blueprints() || !w.blueprint) return "The starting points are still loading.";
    return "";
  }

  function toggle(id: string, value: boolean) {
    const r = toggleFeature(features(), w.featuresOn, id, value);
    w.featuresOn = r.on;
    w.featureNotes = r.notes;
  }

  function step2Blocked(): string {
    if (w.featuresOn.has("steam") && steamError(w.steamId)) return "Fix the Steam app ID first.";
    return "";
  }

  /** Custom connector checks on Next (step 2). */
  function checkCustom(): boolean {
    w.customError = "";
    w.customErrorTool = "";
    for (const [id, c] of Object.entries(w.custom)) {
      if (w.connector[id] !== "__own__") continue;
      if (!c.command.trim()) {
        w.customError = "Enter the command that starts this connector.";
      } else if (splitArgs(c.args) === null) {
        w.customError = "Close the quote in Arguments.";
      }
      if (w.customError) {
        w.customErrorTool = id;
        w.appsOpen = true;
        w.appsAdvanced = true;
        return false;
      }
    }
    return true;
  }

  function spec(): NewProjectSpec {
    const b = bp();
    const customs = Object.entries(w.custom)
      .filter(([id]) => w.connector[id] === "__own__" && w.chosenTools.has(id))
      .map(([id, c]) => {
        const t = w.tools.find((x) => x.id === id);
        return { id: `${id}-own`, name: `${t?.name ?? id} (your connector)`, domain: (t?.domains ?? "").split("/")[0], server: `${id}-own`, command: c.command.trim(), args: splitArgs(c.args) ?? [] };
      });
    const alt = Object.entries(w.connector)
      .filter(([id, label]) => w.chosenTools.has(id) && label !== "__own__")
      .map(([id, label]) => w.tools.find((t) => t.id === id)?.mcp_options?.find((o) => o.label === label && o.state !== "chosen")?.custom)
      .filter((c): c is Record<string, unknown> => !!c);
    const steam = w.featuresOn.has("steam");
    const bible = bibleQuestions().length
      ? Object.fromEntries([
          ...bibleQuestions().filter((q) => q.key !== "references" && q.key !== "palette").map((q) => [q.key, w.look[q.key] ?? ""]),
          ...(bibleQuestions().some((q) => q.key === "palette") ? [["palette", w.palette.filter(Boolean).join(", ")]] : []),
          ["title", w.name.trim()],
          ["_preset", w.preset],
        ])
      : null;
    const brief = briefQuestions().length
      ? {
          pitch: w.briefPitch,
          audience: w.briefAudience,
          ...(w.roundOpen ? { questions: Object.fromEntries((b?.questions?.questions ?? []).map((q) => [q.key, w.round[q.key] ?? "default"])) } : {}),
        }
      : null;
    return {
      name: w.name.trim(),
      path: path(),
      renderer: w.renderer,
      blueprint: w.blueprint || null,
      features: features().filter((f) => w.featuresOn.has(f.id)).map((f) => f.id),
      tools: w.tools.filter((t) => w.chosenTools.has(t.id) && w.connector[t.id] !== "__own__").map((t) => t.id),
      custom_mcps: [...customs, ...alt],
      steam_app_id: steam && w.steamId.trim() ? w.steamId.trim() : null,
      connect: steam && w.featuresOn.has("online-play") ? w.connect : null,
      history: w.history,
      bible,
      brief,
      references: w.references,
      documents: w.documents,
    };
  }

  async function create(from = 0) {
    w.creating = true;
    w.failedAt = -1;
    w.failure = "";
    w.details = "";
    if (from === 0) w.rows = CREATE_ROWS.map(() => ({ state: "pending", warning: "" }));
    const off = await api.onSetupStep((e) => {
      w.rows[e.index] = { state: e.state, warning: e.warning };
      if (e.warning) w.warning = true;
      if (e.state === "failed") {
        w.failedAt = e.index;
        w.failure = e.failure;
        w.details = e.details;
      }
    });
    try {
      w.finished = await api.createProject(spec(), from);
    } catch (e) {
      if (w.failedAt < 0) {
        // Failed before the steps (the folder): back to step 1 with the reason.
        w.creating = false;
        w.step = 0;
        w.folderMessage = String(e);
      }
    } finally {
      off();
    }
  }

  return { w, load, bp, features, bibleQuestions, briefQuestions, totalSteps, path, catalogueProblem, chooseBlueprint, setName, checkFolder, nameError, step1Blocked, toggle, step2Blocked, checkCustom, checkTools, create, prefillBrief, blueprints };
}

export type Wizard = ReturnType<typeof createWizard>;
