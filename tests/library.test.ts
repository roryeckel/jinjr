/** Saved templates: which save updates the entry the workspace was opened from. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveTemplate } from "../src/core/library";
import { defaultWorkspace, toSaved, workspaceFromBundle } from "../src/core/workspace";
import { modelBundle } from "./helpers/bundle";

const db = new Map<string, unknown>();
vi.mock("idb-keyval", () => ({
  get: async (key: string) => db.get(key),
  set: async (key: string, value: unknown) => void db.set(key, value),
  del: async (key: string) => void db.delete(key),
  keys: async () => [...db.keys()],
}));

beforeEach(() => db.clear());

const opened = (repo = "acme/model") => workspaceFromBundle(modelBundle(repo), defaultWorkspace());
/** The workspace after the header switched it to another of the model's templates, which renames it. */
const switched = (ws: ReturnType<typeof opened>, name: string) => ({
  ...ws,
  name: name === "default" ? ws.source!.repo! : `${ws.source!.repo} (${name})`,
  source: { ...ws.source, templateName: name },
});

describe("saving a model's template again", () => {
  it("updates the entry after a switch renamed the workspace", async () => {
    const ws = opened();
    const { item } = await saveTemplate(toSaved(ws));
    const again = await saveTemplate(toSaved(switched(ws, "tool_use")), item.id);
    expect(again).toMatchObject({ replaced: true, item: { id: item.id } });
    expect(db.size).toBe(1);
  });

  it("keeps the entry when the user renamed the workspace", async () => {
    const ws = opened();
    const { item } = await saveTemplate(toSaved(ws));
    const again = await saveTemplate(toSaved({ ...switched(ws, "tool_use"), name: "Mine" }), item.id);
    expect(again.replaced).toBe(false);
    expect(db.size).toBe(2);
  });

  it("keeps the entry of another model under a generated name", async () => {
    const { item } = await saveTemplate(toSaved(opened("acme/model")));
    const other = await saveTemplate(toSaved(opened("acme/other")), item.id);
    expect(other.replaced).toBe(false);
  });
});
