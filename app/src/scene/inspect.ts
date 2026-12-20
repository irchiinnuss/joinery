// The Inspector's reading and writing of Godot's own text for a value (var_to_str): what a
// field shows, and the text a changed field sends back. Godot's Variant.Type and PropertyHint
// numbers are 4.x's and stable.
import type { InspectProp } from "./api";

export const T = {
  NIL: 0, BOOL: 1, INT: 2, FLOAT: 3, STRING: 4, V2: 5, V2I: 6, RECT2: 7, RECT2I: 8, V3: 9, V3I: 10, T2D: 11, V4: 12, V4I: 13,
  PLANE: 14, QUAT: 15, AABB: 16, BASIS: 17, T3D: 18, PROJ: 19, COLOR: 20, SNAME: 21, NPATH: 22, OBJECT: 24, DICT: 27, ARRAY: 28,
} as const;
export const H = { RANGE: 1, ENUM: 2, ENUM_SUGGESTION: 3, FLAGS: 6, RESOURCE_TYPE: 17, MULTILINE: 18, PLACEHOLDER: 20, COLOR_NO_ALPHA: 21 } as const;

/** Values made of numbers: Godot's name for them, the letter over each number, and how many to a row. */
export const TUPLES: Record<number, { ctor: string; axes: string[]; cols: number; int?: boolean }> = {
  [T.V2]: { ctor: "Vector2", axes: ["x", "y"], cols: 2 },
  [T.V2I]: { ctor: "Vector2i", axes: ["x", "y"], cols: 2, int: true },
  [T.V3]: { ctor: "Vector3", axes: ["x", "y", "z"], cols: 3 },
  [T.V3I]: { ctor: "Vector3i", axes: ["x", "y", "z"], cols: 3, int: true },
  [T.V4]: { ctor: "Vector4", axes: ["x", "y", "z", "w"], cols: 4 },
  [T.V4I]: { ctor: "Vector4i", axes: ["x", "y", "z", "w"], cols: 4, int: true },
  [T.QUAT]: { ctor: "Quaternion", axes: ["x", "y", "z", "w"], cols: 4 },
  [T.PLANE]: { ctor: "Plane", axes: ["x", "y", "z", "d"], cols: 4 },
  [T.RECT2]: { ctor: "Rect2", axes: ["x", "y", "w", "h"], cols: 2 },
  [T.RECT2I]: { ctor: "Rect2i", axes: ["x", "y", "w", "h"], cols: 2, int: true },
  [T.AABB]: { ctor: "AABB", axes: ["x", "y", "z", "w", "h", "d"], cols: 3 },
  [T.T2D]: { ctor: "Transform2D", axes: ["", "", "", "", "", ""], cols: 2 },
  [T.BASIS]: { ctor: "Basis", axes: Array(9).fill(""), cols: 3 },
  [T.T3D]: { ctor: "Transform3D", axes: Array(12).fill(""), cols: 3 },
  [T.PROJ]: { ctor: "Projection", axes: Array(16).fill(""), cols: 4 },
};

/** The numbers in Godot's text: inside the brackets of "Vector3(1, 2, 3)", not the 3 of its name. */
export function nums(text: string): number[] {
  const body = text.includes("(") ? text.slice(text.indexOf("(") + 1, text.lastIndexOf(")")) : text;
  return (body.match(/-?(?:inf|nan|\d+(?:\.\d*)?(?:e[-+]?\d+)?|\.\d+(?:e[-+]?\d+)?)/gi) ?? []).map((n) => (/^-?inf$/i.test(n) ? (n.startsWith("-") ? -Infinity : Infinity) : /nan/i.test(n) ? NaN : Number(n)));
}
/** A number as Godot reads it back ("inf", "1e-05"). */
export const godotNum = (n: number, int = false) => (!Number.isFinite(n) ? (n > 0 ? "inf" : n < 0 ? "-inf" : "nan") : int ? String(Math.round(n)) : String(+n.toPrecision(9)));
/** A number as a field shows it: up to four decimals, no trailing zeros. */
export const shownNum = (n: number) => (Number.isFinite(n) ? String(+n.toFixed(4)) : n > 0 ? "∞" : n < 0 ? "-∞" : "–");

export interface Range {
  min: number;
  max: number;
  step: number;
  /** Shown in degrees, kept in radians. */
  degrees: boolean;
  unit: string;
  /** Both ends are real limits (a slider fill makes sense). */
  bounded: boolean;
}
/** A number property's range, step and unit from its hint ("0,1,0.01,or_greater,suffix:m"). */
export function rangeOf(p: InspectProp): Range {
  const parts = p.hint_string.split(",").map((s) => s.trim());
  const unit = parts.find((s) => s.startsWith("suffix:"))?.slice(7) ?? "";
  const degrees = parts.includes("radians_as_degrees") || parts.includes("radians");
  if (p.hint !== H.RANGE) return { min: -Infinity, max: Infinity, step: 0, degrees, unit: degrees ? "°" : unit, bounded: false };
  const [min, max, step] = parts.slice(0, 3).map(Number);
  const open = parts.includes("or_greater") || parts.includes("or_less");
  return {
    min: parts.includes("or_less") || !Number.isFinite(min) ? -Infinity : min,
    max: parts.includes("or_greater") || !Number.isFinite(max) ? Infinity : max,
    step: Number.isFinite(step) && step > 0 ? step : 0,
    degrees,
    unit: degrees ? "°" : unit,
    bounded: Number.isFinite(min) && Number.isFinite(max) && !open && !parts.includes("hide_slider") && max > min,
  };
}

/** "A,B:5,C" → [[0,"A"],[5,"B"],[6,"C"]]: Godot's enum hint, explicit values carried on. */
export function enumOf(hint: string): [string, string][] {
  let next = 0;
  return hint.split(",").filter(Boolean).map((part) => {
    const [label, v] = part.split(":");
    const value = v !== undefined ? Number(v) : next;
    next = value + 1;
    return [String(value), label.trim()];
  });
}
/** "Fire,Water:4,Earth" → [[1,"Fire"],[4,"Water"],[8,"Earth"]]: Godot's flags hint, as bits. */
export function flagsOf(hint: string): [number, string][] {
  let bit = 1;
  return hint.split(",").filter(Boolean).map((part) => {
    const [label, v] = part.split(":");
    const value = v !== undefined ? Number(v) : bit;
    bit = value * 2;
    return [value, label.trim()];
  });
}

/** Escapes Godot reads in a string (anything else after a backslash is that character). */
const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
/** Godot's text for a string ("…", &"…", NodePath("…")), and back. Godot keeps a text's line
 *  breaks as they are and escapes only quotes and backslashes; what the app sends is JSON's
 *  text, whose escapes Godot reads the same. */
export function unquote(text: string): string {
  const body = text.startsWith("&") ? text.slice(1) : text.startsWith("NodePath(") && text.endsWith(")") ? text.slice(9, -1) : text;
  if (body.length < 2 || !body.startsWith('"') || !body.endsWith('"')) return body;
  return body.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|U[0-9a-fA-F]{6}|[\s\S])/g, (_, e: string) => (e.length > 1 ? String.fromCodePoint(parseInt(e.slice(1), 16)) : (ESCAPES[e] ?? e)));
}
export const quote = (s: string) => JSON.stringify(s);
export function textOf(type: number, s: string): string {
  return type === T.SNAME ? `&${quote(s)}` : type === T.NPATH ? `NodePath(${quote(s)})` : quote(s);
}

export const hex = (c: number[]) => "#" + c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string): number[] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  return m ? [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255) : null;
};
export const colorText = (c: number[]) => `Color(${c.map((v) => godotNum(v)).join(", ")})`;

/** A resource file's path from Godot's text, Resource("res://…"). */
export const resourcePath = (text: string) => /^Resource\("(.*)"\)$/.exec(text)?.[1] ?? "";

/** A node path from one node of the scene to another, as Godot writes it ("../Door/Shape"). */
export function relativePath(from: string, to: string): string {
  const a = from === "." ? [] : from.split("/");
  const b = to === "." ? [] : to.split("/");
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common++;
  const parts = [...Array(a.length - common).fill(".."), ...b.slice(common)];
  return parts.length ? parts.join("/") : ".";
}

/** Whether a field can change this property here (compound values like lists are shown only). */
export function editable(p: InspectProp): boolean {
  if (p.read_only || p.big || p.node_ref) return false;
  if (p.type === T.OBJECT) return p.hint === H.RESOURCE_TYPE;
  return [T.BOOL, T.INT, T.FLOAT, T.STRING, T.SNAME, T.NPATH, T.COLOR].includes(p.type as never) || p.type in TUPLES;
}
