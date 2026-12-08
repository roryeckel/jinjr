/** Saved templates, kept in the browser's IndexedDB. Nothing leaves the device. */
import { del, get, keys, set } from "idb-keyval";
import type { SharedWorkspace } from "./workspace";

export interface SavedTemplate {
  id: string;
  savedAt: number;
  workspace: SharedWorkspace;
}

const PREFIX = "jinjr:template:";

export async function listSaved(): Promise<SavedTemplate[]> {
  const all = (await keys()).filter((k): k is string => typeof k === "string" && k.startsWith(PREFIX));
  const items = await Promise.all(all.map((k) => get<SavedTemplate>(k)));
  return items.filter((x): x is SavedTemplate => Boolean(x)).sort((a, b) => b.savedAt - a.savedAt);
}

export async function saveTemplate(workspace: SharedWorkspace, id?: string): Promise<SavedTemplate> {
  const item: SavedTemplate = {
    id: id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    savedAt: Date.now(),
    workspace,
  };
  await set(PREFIX + item.id, item);
  return item;
}

export async function deleteSaved(id: string): Promise<void> {
  await del(PREFIX + id);
}
