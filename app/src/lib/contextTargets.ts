// What a right-click offers on each kind of target (lib/contextMenu.svelte.ts).
import { invoke } from "@tauri-apps/api/core";
import { ask, copyText, type MenuEntry } from "./contextMenu.svelte";
import { app, newChat, openChat, openInTool, openPreview, projectPath, refreshChats, toast } from "./store.svelte";
import { toolInfo } from "./format";
import { addChip } from "../context/state.svelte";
import { assetChip, fileChip } from "../context/chips";
import type { Item } from "./assetItems";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** The system's file manager by name. */
export const fileManager = isMac ? "Finder" : navigator.userAgent.includes("Windows") ? "Explorer" : "file manager";

async function reveal(path: string) {
  if (!app.project) return;
  try {
    await invoke("files_reveal", { project: app.project.path, path: projectPath(path) });
  } catch (e) {
    toast.failure(`Couldn't show ${path.split("/").pop()} in ${fileManager}`, e);
  }
}
async function openWithSystem(path: string) {
  if (!app.project) return;
  try {
    await invoke("files_open_external", { project: app.project.path, path: projectPath(path) });
  } catch (e) {
    toast.failure(`Couldn't open ${path.split("/").pop()}`, e);
  }
}
async function copied(text: string, what = text) {
  await copyText(text);
  toast.success(`Copied ${what}`, { id: "ctx:copy" });
}

/** A chat in the sidebar. */
export function chatItems(chat: { id: string; title: string }): MenuEntry[] {
  return [
    { label: "Open", icon: "chat", run: () => openChat(chat.id) },
    { label: "Rename…", icon: "pencil", run: () => renameChat(chat) },
    { label: "Copy title", icon: "copy", run: () => copied(chat.title, "the title") },
    "sep",
    { label: "Delete…", icon: "trash", danger: true, run: () => deleteChat(chat) },
  ];
}

function renameChat(chat: { id: string; title: string }) {
  ask({
    title: "Rename chat",
    field: { label: "Name", value: chat.title },
    confirm: "Rename",
    done: async (title) => {
      if (!app.project || !title.trim() || title.trim() === chat.title) return;
      try {
        await invoke("chat_rename", { project: app.project.path, chatId: chat.id, title: title.trim() });
        await refreshChats();
      } catch (e) {
        toast.failure("Couldn't rename the chat", e);
      }
    },
  });
}

function deleteChat(chat: { id: string; title: string }) {
  ask({
    title: "Delete chat?",
    body: `“${chat.title}” and its record are deleted. The changes it made stay in the project and on the Timeline.`,
    confirm: "Delete",
    danger: true,
    done: async () => {
      if (!app.project) return;
      try {
        await invoke("chat_delete", { project: app.project.path, chatId: chat.id });
        if (app.chatId === chat.id) newChat();
        await refreshChats();
        toast.success(`Deleted “${chat.title}”`, { id: "ctx:chat-delete" });
      } catch (e) {
        toast.failure("Couldn't delete the chat", e);
      }
    },
  });
}

/** An asset card. */
export function assetItems(i: Item, pick: () => void): MenuEntry[] {
  const tool = i.asset.tool;
  const name = tool ? (toolInfo(tool)?.name ?? tool) : "";
  return [
    { label: "Open", icon: "eye", run: pick },
    { label: "Add to chat", icon: "msgPlus", run: () => addChip(assetChip(i.asset, i.picture.image)) },
    ...(tool && i.path ? [{ label: `Open in ${name}`, icon: "external", run: () => openInTool(tool, i.path, name) }] : []),
    "sep",
    { label: `Show in ${fileManager}`, icon: "folderOpen", run: () => reveal(i.path) },
    { label: "Copy path", icon: "copy", run: () => copied(`res://${projectPath(i.path)}`) },
  ];
}

/** A project file (the Files tree, a preview's file). */
export function fileItems(path: string, opts: { open?: () => void } = {}): MenuEntry[] {
  const rel = projectPath(path);
  return [
    { label: "Open", icon: "file", run: opts.open ?? (() => openPreview(rel)) },
    { label: "Add to chat", icon: "msgPlus", run: () => addChip(fileChip(rel)) },
    { label: "Open with default app", icon: "external", run: () => openWithSystem(rel) },
    "sep",
    { label: `Show in ${fileManager}`, icon: "folderOpen", run: () => reveal(rel) },
    { label: "Copy path", icon: "copy", run: () => copied(`res://${rel}`) },
    ...(app.project ? [{ label: "Copy full path", icon: "copy", run: () => copied(`${app.project!.path.replace(/\/$/, "")}/${rel}`) }] : []),
  ];
}

/** A folder in the Files tree. */
export function folderItems(path: string, toggle: () => void, open: boolean): MenuEntry[] {
  const rel = projectPath(path);
  return [
    { label: open ? "Collapse" : "Expand", icon: open ? "chevD" : "chevR", run: toggle },
    "sep",
    { label: `Show in ${fileManager}`, icon: "folderOpen", run: () => reveal(rel) },
    { label: "Copy path", icon: "copy", run: () => copied(`res://${rel}`) },
  ];
}
