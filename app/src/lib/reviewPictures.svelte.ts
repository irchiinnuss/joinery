// The pictures a change card and the inspector show: what Joinery's review shows.
//
// While a change waits, the chat host sends its review media (`file_preview`, then
// `review_media` once the renders finish): those are the source of truth, picked
// the way the editor addon picks them (review_media.gd thumbnail(), review_items.gd).
// Without live media (a decided change, or the host isn't running) the change's
// model is rendered with three.js (modelThumb.ts), and its Before comes from the
// transaction's kept `original/` files. Material maps (albedo, ORM, normal, …) are
// never the picture: they are listed as small swatches.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { fileUrl, onHostEvent, thumbnailUrl } from "./api";
import { modelThumbnail } from "./modelThumb";
import type { HostEvent, Transaction } from "./types";

/** One review media item, as the host sends it (joinery/gateway.py open_review). Paths are absolute. */
export interface ReviewMedia {
  path: string;
  media?: string;
  before?: string;
  after?: string;
  before_back?: string;
  after_back?: string;
  before_model?: string;
  after_model?: string;
  model_resource?: string;
  part?: string;
  label?: string;
  error?: string;
  reference?: unknown;
}

/** One picture of the change: its After and Before (URLs), and the project file it shows. */
export interface Shot {
  after: string | null;
  before: string | null;
  path: string;
  /** The model itself (glTF/GLB URLs), when the picture is a render of one: the
   *  inspector turns it in 3D (ModelOrbit). */
  afterModel?: string | null;
  beforeModel?: string | null;
}

/** A material map, shown as a small labelled swatch. */
export interface Swatch {
  name: string;
  path: string;
  url: string | null;
}

export interface Pictures {
  shots: Shot[];
  swatches: Swatch[];
}

// ---------- live media from the chat host ----------

class Live {
  /** Review media per change id, while the host runs. */
  media = $state.raw<Record<string, ReviewMedia[]>>({});
}
export const live = new Live();

const itemKey = (i: ReviewMedia) => `${i.path}#${i.part ?? ""}#${i.label ?? ""}`;
const isItem = (v: unknown): v is ReviewMedia => !!v && typeof v === "object" && typeof (v as ReviewMedia).path === "string";

/** Keep a change's review media from a host event. `review_media` brings the
 *  rendered items again; it replaces those and keeps the rest. */
export function noteReviewMedia(event: HostEvent) {
  if (event.kind !== "file_preview" && event.kind !== "review_media") return;
  const id = typeof event.transaction_id === "string" ? event.transaction_id : "";
  if (!id || !Array.isArray(event.media)) return;
  const items = event.media.filter(isItem);
  let next = items;
  if (event.kind === "review_media" && live.media[id]) {
    const fresh = new Map(items.map((i) => [itemKey(i), i]));
    const kept = live.media[id].map((i) => fresh.get(itemKey(i)) ?? i);
    const seen = new Set(kept.map(itemKey));
    next = [...kept, ...items.filter((i) => !seen.has(itemKey(i)))];
  }
  live.media = { ...live.media, [id]: next };
}

let listening = false;
/** Listen for review media from the chat host (once). */
export function listenReviewMedia() {
  if (listening) return;
  listening = true;
  onHostEvent(noteReviewMedia).catch(() => {
    listening = false;
  });
}
// Started as soon as the app loads, so a file_preview before its card is kept.
if (typeof window !== "undefined") listenReviewMedia();

// ---------- what is a picture ----------

const MODEL = /\.(blend|glb|gltf|fbx|obj)$/i;
const RENDERABLE = /\.(glb|gltf)$/i;
const PICTURE = /\.(png|jpe?g|webp)$/i;
/** Material map suffixes (Material Maker, Blender bakes, common PBR names). */
const MAP =
  /(^|[_\-. ])(albedo|base_?colou?r|basecolou?r|diffuse|col|orm|arm|normal|normals|nrm|nor|norm|normalgl|normaldx|rough|roughness|metal|metallic|metalness|ao|occlusion|ambient_?occlusion|height|disp|displacement|bump|emission|emissive|emit|opacity|alpha|mask|spec|specular|gloss|glossiness|sss|transmission)(\d+)?$/i;

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, "");

/** True for a texture's material map (cigarette_paper_albedo.png, rock_orm.png, …). */
export function isMaterialMap(path: string): boolean {
  return PICTURE.test(path) && MAP.test(stem(path));
}

/** "image", "model", "audio", "clip", "dialogue" or "text" (review_items.gd kind_of). */
export function mediaKind(item: ReviewMedia): string {
  const media = item.media ?? "image";
  if (["audio", "text", "clip", "dialogue"].includes(media)) return media;
  if (item.before_back || item.after_back) return "model";
  if (MODEL.test(item.path) && !item.part) return "model";
  return "image";
}

/** Model-first, like the review's file list (review_items.gd grouped); otherwise as they came. */
function modelFirst<T>(list: T[], isModel: (t: T) => boolean): T[] {
  return [...list.filter(isModel), ...list.filter((t) => !isModel(t))];
}

function relative(project: string, abs: string): string {
  return abs.startsWith(`${project}/`) ? abs.slice(project.length + 1) : abs;
}

// ---------- live media -> pictures ----------

/** The pictures of a waiting change from its live review media. */
export function fromLive(project: string, media: ReviewMedia[]): Pictures {
  const items = modelFirst(
    media.filter((i) => !["audio", "text", "dialogue", "clip"].includes(mediaKind(i))),
    (i) => mediaKind(i) === "model" && !i.part,
  );
  const shots: Shot[] = [];
  const swatches: Swatch[] = [];
  for (const i of items) {
    const after = i.after ? convertFileSrc(i.after) : null;
    const before = i.before ? convertFileSrc(i.before) : null;
    if (mediaKind(i) === "image" && isMaterialMap(i.path)) {
      swatches.push({ name: baseName(i.path), path: relative(project, i.path), url: after ?? before });
    } else if (after || before) {
      const model = (p?: string) => (p && RENDERABLE.test(p) ? convertFileSrc(p) : null);
      shots.push({ after, before, path: relative(project, i.path), afterModel: model(i.after_model), beforeModel: model(i.before_model) });
    }
  }
  return { shots, swatches };
}

// ---------- kept files -> pictures ----------

interface Sides {
  original: string[];
  stage: string[];
}

const memo = new Map<string, Promise<Pictures>>();
/** At most this many models are rendered looking for a picture. */
const MAX_MODELS = 2;

/** The pictures of a change from its files: models rendered, pictures as they are. */
export function fromFiles(project: string, tx: Transaction): Promise<Pictures> {
  const key = `${project}\n${tx.id}\n${tx.state}\n${(tx.files ?? []).length}`;
  let p = memo.get(key);
  if (!p) {
    p = buildFromFiles(project, tx);
    memo.set(key, p);
  }
  return p;
}

async function buildFromFiles(project: string, tx: Transaction): Promise<Pictures> {
  const sides = await invoke<Sides>("change_sides", { project, transactionId: tx.id }).catch((): Sides => ({ original: [], stage: [] }));
  const original = new Set(sides.original ?? []);
  const stage = new Set(sides.stage ?? []);
  const tmp = `.joinery/transactions/${tx.id}`;
  const files = (tx.files ?? []).filter((f) => !f.path.endsWith(".import"));
  // Where each side of a file is now: a waiting change's After is in its stage, an
  // accepted one's is the project file; a Before is only in `original/`.
  const afterOf = (path: string, change: string): string | null => {
    if (change === "deleted") return null;
    if (tx.state === "review") return stage.has(path) ? `${tmp}/stage/${path}` : path;
    return tx.state === "accepted" ? path : null;
  };
  const beforeOf = (path: string, change: string): string | null =>
    change !== "created" && original.has(path) ? `${tmp}/original/${path}` : null;

  // Everything is looked up at once (models still render one at a time, in modelThumb.ts),
  // so a change's pictures come in together; the first three that exist are kept, in order.
  const candidates = modelFirst(
    files.filter((f) => RENDERABLE.test(f.path) || (PICTURE.test(f.path) && !isMaterialMap(f.path))),
    (f) => RENDERABLE.test(f.path),
  );
  const looked: Promise<Shot | null>[] = [];
  let rendered = 0;
  for (const f of candidates) {
    const a = afterOf(f.path, f.change);
    const b = beforeOf(f.path, f.change);
    if (!a && !b) continue;
    if (RENDERABLE.test(f.path)) {
      if (rendered >= MAX_MODELS) continue;
      rendered++;
      looked.push(
        Promise.all([a ? modelThumbnail(project, a) : null, b ? modelThumbnail(project, b) : null]).then(([after, before]) =>
          after || before ? { after, before, path: f.path, afterModel: a ? fileUrl(project, a) : null, beforeModel: b ? fileUrl(project, b) : null } : null,
        ),
      );
    } else {
      looked.push(Promise.resolve({ after: a ? fileUrl(project, a) : null, before: b ? fileUrl(project, b) : null, path: f.path }));
    }
  }

  const maps = files.flatMap((f) => {
    const src = isMaterialMap(f.path) ? (afterOf(f.path, f.change) ?? beforeOf(f.path, f.change)) : null;
    return src ? [{ f, src }] : [];
  });
  const [shots, swatches] = await Promise.all([
    Promise.all(looked).then((all) => all.filter((s): s is Shot => !!s).slice(0, 3)),
    Promise.all(maps.map(async ({ f, src }): Promise<Swatch> => ({ name: baseName(f.path), path: f.path, url: (await thumbnailUrl(project, src)) ?? fileUrl(project, src) }))),
  ]);
  return { shots, swatches };
}

// ---------- per component ----------

/** A change's pictures for one view, falling back past pictures that fail to load. */
export class ChangePictures {
  pics = $state.raw<Pictures | null>(null);
  bad = $state.raw<Set<string>>(new Set());
  /** The first shot with a side that loads; a side that failed is left out. */
  shot = $derived.by((): Shot | null => {
    for (const s of this.pics?.shots ?? []) {
      const after = s.after && !this.bad.has(s.after) ? s.after : null;
      const before = s.before && !this.bad.has(s.before) ? s.before : null;
      if (after || before) return { after, before, path: s.path, afterModel: s.afterModel ?? null, beforeModel: s.beforeModel ?? null };
    }
    return null;
  });

  private id = "";

  constructor(get: () => { project: string | undefined; tx: Transaction | undefined }) {
    $effect(() => {
      const { project, tx } = get();
      if (!project || !tx) {
        this.id = "";
        this.pics = null;
        return;
      }
      const media = tx.state === "review" ? live.media[tx.id] : undefined;
      if (this.id !== `${project}\n${tx.id}`) this.bad = new Set();
      if (media?.length) {
        this.id = `${project}\n${tx.id}`;
        this.pics = fromLive(project, media);
        return;
      }
      // The same change again (a refreshed listing) keeps its picture while it resolves.
      if (this.id !== `${project}\n${tx.id}`) this.pics = null;
      this.id = `${project}\n${tx.id}`;
      let gone = false;
      void fromFiles(project, tx).then((p) => {
        if (!gone) this.pics = p;
      });
      return () => {
        gone = true;
      };
    });
  }

  /** A picture that didn't load: the next one shows instead. */
  fail(url: string | null) {
    if (url) this.bad = new Set([...this.bad, url]);
  }
}
