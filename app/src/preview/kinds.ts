// What kind of preview a project file gets, by its extension.
export type PreviewKind = "model" | "image" | "audio" | "video" | "shader" | "midi" | "material" | "text" | "other";

const EXT: Record<string, PreviewKind> = {
  glb: "model", gltf: "model",
  png: "image", jpg: "image", jpeg: "image", webp: "image", bmp: "image", svg: "image",
  wav: "audio", ogg: "audio", mp3: "audio", flac: "audio",
  mp4: "video", webm: "video", ogv: "video", mov: "video",
  gdshader: "shader", shader: "shader",
  mid: "midi", midi: "midi",
  tres: "material", material: "material",
  gd: "text", tscn: "text", json: "text", toml: "text", md: "text", txt: "text", cfg: "text", scd: "text", godot: "text", import: "text", csv: "text",
};

export function kindOf(path: string): PreviewKind {
  return EXT[path.split(".").pop()?.toLowerCase() ?? ""] ?? "other";
}

export const KIND_LABEL: Record<PreviewKind, string> = {
  model: "3D model", image: "Image", audio: "Sound", video: "Video", shader: "Shader", midi: "MIDI", material: "Resource", text: "Text", other: "File",
};

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const GD_WORDS = new Set("extends class_name func var const signal enum static if elif else for while match break continue return pass await yield and or not in is as self super true false null void export onready tool".split(" "));

export interface Token { t: string; c: string }

/** A small, safe highlighter for GDScript, Godot scenes/resources, shaders, config, JSON and Markdown. */
export function highlight(text: string, path: string): Token[][] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const lines = text.split("\n");
  return lines.map((line) => {
    const out: Token[] = [];
    if ((ext === "tscn" || ext === "tres" || ext === "godot" || ext === "toml" || ext === "cfg" || ext === "import") && /^\s*\[.*\]\s*$/.test(line)) {
      return [{ t: line, c: "sec" }];
    }
    // Markdown: headings as sections, `code` as strings, the prose itself plain.
    if (ext === "md") {
      if (/^\s{0,3}#{1,6}\s/.test(line)) return [{ t: line, c: "sec" }];
      for (const part of line.split(/(`[^`]*`)/)) if (part) out.push({ t: part, c: part.startsWith("`") && part.endsWith("`") && part.length > 1 ? "str" : "" });
      return out;
    }
    const re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#.*$|\/\/.*$|;.*$)|(\b\d+(?:\.\d+)?\b)|(@\w+|\b[A-Za-z_]\w*\b)|(\s+|.)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m[1]) out.push({ t: m[1], c: "str" });
      else if (m[2]) {
        // ";" starts a comment only in config files.
        if (m[2].startsWith(";") && !["godot", "cfg", "import", "scd"].includes(ext)) out.push({ t: m[2], c: "" });
        else out.push({ t: m[2], c: "com" });
      } else if (m[3]) out.push({ t: m[3], c: "num" });
      else if (m[4]) out.push({ t: m[4], c: m[4].startsWith("@") || GD_WORDS.has(m[4]) ? "kw" : /^[A-Z]/.test(m[4]) ? "type" : "" });
      else out.push({ t: m[5] ?? "", c: "" });
    }
    return out;
  });
}
