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

/**
 * Saves a workspace. `openedId` is the saved entry the workspace was opened
 * from or last saved as: that entry is updated, so saving twice does not leave
 * two copies. A workspace that has been renamed since, or that came from
 * anywhere else, gets an entry of its own; nothing is replaced on a matching
 * name alone, because unrelated templates often share one ("pasted text").
 */
export async function saveTemplate(
  workspace: SharedWorkspace,
  openedId?: string | null,
): Promise<{ item: SavedTemplate; replaced: boolean }> {
  const opened = openedId ? await get<SavedTemplate>(PREFIX + openedId) : undefined;
  const replaced = opened !== undefined && opened.workspace?.name === workspace.name;
  const item: SavedTemplate = {
    id: replaced ? opened.id : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
    savedAt: Date.now(),
    workspace,
  };
  await set(PREFIX + item.id, item);
  return { item, replaced };
}

export async function deleteSaved(id: string): Promise<void> {
  await del(PREFIX + id);
}
