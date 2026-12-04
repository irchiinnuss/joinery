// The Add-ons hub's Tauri commands (src-tauri/src/addons.rs). Change actions are
// called only from the user's clicks in the hub; nothing here is reachable by
// Journeyman, and the webview never builds a command line.
import { convertFileSrc } from "@tauri-apps/api/core";
// A failed command rejects with a CommandError: a short line, its detail kept (lib/errors.ts).
import { invoke } from "../lib/errors";
import { open } from "@tauri-apps/plugin-dialog";
import type { AddonInfo, AddonRow, ConfigField, ImportReport, LibraryItem, LibraryPage } from "./types";

export const listAddons = (project: string) => invoke<{ addons: AddonRow[] }>("addons_list", { project });
export const addonInfo = (project: string, target: string) => invoke<AddonInfo>("addons_info", { project, target });
export const availableManifests = (project: string) => invoke<string[]>("addons_available", { project });
export const configFields = (project: string, target: string) => invoke<ConfigField[]>("addons_config_fields", { project, target });

/** The user pressed Install on the review step (the Rust side adds --yes). */
export const installAddon = (project: string, file: string, by: string) =>
  invoke<Record<string, unknown>>("addons_install", { project, file, by });
export const setAddonEnabled = (project: string, id: string, on: boolean) =>
  invoke<Record<string, unknown>>("addons_set_enabled", { project, id, on });
export const removeAddon = (project: string, id: string) => invoke<Record<string, unknown>>("addons_remove", { project, id });
/** Settings go to the CLI's stdin as one JSON object; the answer names keys only. */
export const configureAddon = (project: string, id: string, values: Record<string, string | boolean>) =>
  invoke<{ id: string; set: string[]; missing: string[] }>("addons_configure", { project, id, values });

export const searchLibrary = (project: string, id: string, query: string) =>
  invoke<LibraryPage>("addons_library_search", { project, id, query });
/** The user pressed Import: the app downloads, records and credits, now. */
export const importItems = (project: string, id: string, items: LibraryItem[], by: string) =>
  invoke<ImportReport>("addons_library_import", { project, id, items, by });

/** Install from file…: a manifest picked by the user. */
export const pickManifest = async (): Promise<string | null> => {
  const chosen = await open({ multiple: false, directory: false, title: "Install an add-on from a file", filters: [{ name: "Add-on manifest", extensions: ["json"] }] });
  return typeof chosen === "string" ? chosen : null;
};

/** A library item's picture: a data URL as it is, a local cached file through the asset protocol. */
export const previewSrc = (preview: string) => (!preview ? "" : preview.startsWith("data:") ? preview : convertFileSrc(preview));
