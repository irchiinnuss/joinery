// Each tool's own icon, copied out of the files the tool installs inside
// Joinery's local worker images (scripts/extract-tool-icons.py). Shown when
// the app isn't installed on this computer, so a tool that runs only in its
// image still shows its real icon; a locally installed app's icon wins.
// Sources, copyrights and licences: src/assets/tools/NOTICE.txt.
import audacity from "../assets/tools/audacity.svg";
import blender from "../assets/tools/blender.svg";
import gimp from "../assets/tools/gimp.svg";
import godot from "../assets/tools/godot.svg";
import inkscape from "../assets/tools/inkscape.svg";
import krita from "../assets/tools/krita.svg";
import materialMaker from "../assets/tools/material-maker.png";
import supercollider from "../assets/tools/supercollider.png";
import surgeXt from "../assets/tools/surge-xt.svg";

const ICONS: Record<string, string> = {
  audacity,
  blender,
  gimp,
  godot,
  inkscape,
  krita,
  "material-maker": materialMaker,
  supercollider,
  "surge-xt": surgeXt,
};

/** The bundled icon for a tool id, or null when there is none (its letter badge stays). */
export const bundledToolIcon = (tool: string): string | null => ICONS[tool] ?? null;
