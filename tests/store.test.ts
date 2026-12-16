/**
 * The record of the last switch between a model's named templates: when the
 * store keeps it, when it clears it, and that it survives a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { encodeShare } from "../src/core/share";
import { defaultWorkspace, toShared, type Workspace } from "../src/core/workspace";
import { modelBundle } from "./helpers/bundle";

const storage = new Map<string, string>();
const location = { hash: "", pathname: "/", search: "" };
Object.assign(globalThis, {
  location,
  history: { replaceState() {} },
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  },
});

type Store = typeof import("../src/state/store").useStore;
let store: Store;

/** A fresh page: the store module evaluated again, reading what the last one saved. */
async function load(): Promise<Store> {
  vi.resetModules();
  return (await import("../src/state/store")).useStore;
}

/** Waits out the store's debounced save to localStorage. */
const saved = () => vi.advanceTimersByTime(1000);

const conversation = ({ messages, tools, documents }: Workspace) => ({ messages, tools, documents });
/** Opens a model as the Library and the Import dialog do. */
const open = (repo = "acme/model") => store.getState().openBundle(modelBundle(repo));
const ws = () => store.getState().ws;
const STARTING = conversation(defaultWorkspace());

beforeEach(async () => {
  vi.useFakeTimers();
  storage.clear();
  store = await load();
});
afterEach(() => vi.useRealTimers());

describe("switching between named templates", () => {
  it("puts back what the switch set when switching away", () => {
    open();
    store.getState().switchTemplate("tool_use");
    expect(ws().tools).toEqual([WEATHER_TOOL]);
    expect(store.getState().toast).toBe("Loaded the Tool definitions example for the tool_use template");
    store.getState().switchTemplate("default");
    expect(conversation(ws())).toEqual(STARTING);
    expect(store.getState().toast).toBe("Restored the inputs from before you switched to tool_use");
  });

  it("forgets the switch once the user changes the conversation", () => {
    open();
    store.getState().switchTemplate("tool_use");
    store.getState().patchWs({ messages: [{ role: "user", content: "mine" }] });
    expect(store.getState().templateSwitch).toBeNull();
    store.getState().switchTemplate("default");
    expect(ws().tools).toEqual([WEATHER_TOOL]);
  });

  it("forgets the switch when a saved template with another conversation is opened", () => {
    open();
    store.getState().patchWs({ messages: [{ role: "user", content: "mine" }] });
    store.getState().switchTemplate("tool_use");
    store.getState().replaceWs({ ...ws(), messages: [{ role: "user", content: "saved" }] }, { savedId: "saved" });
    expect(store.getState().templateSwitch).toBeNull();
  });

  it("keeps the switch when only variables change, even through the JSON tab's new arrays", () => {
    open();
    store.getState().switchTemplate("tool_use");
    const { messages, tools, vars } = ws();
    store.getState().patchWs({ messages: structuredClone(messages), tools: structuredClone(tools), vars: { ...vars, add_generation_prompt: false } });
    store.getState().switchTemplate("default");
    expect(conversation(ws())).toEqual(STARTING);
  });

  it("keeps the switch through a lesson, which sets the conversation aside and gives it back", () => {
    open();
    store.getState().switchTemplate("tool_use");
    // As LearnPanel starts and leaves a lesson.
    store.setState({ lessonId: "lesson", lessonBackup: ws() });
    store.getState().replaceWs({ ...defaultWorkspace(), messages: [{ role: "user", content: "lesson" }] }, { lesson: true });
    store.getState().patchWs({ messages: [{ role: "user", content: "edited in the lesson" }] });
    store.getState().replaceWs(store.getState().lessonBackup!, { savedId: null });
    store.getState().switchTemplate("default");
    expect(conversation(ws())).toEqual(STARTING);
  });

  it("is undone before another model opens, so the sample it added does not follow", () => {
    for (const name of ["tool_use", "rag"]) {
      open();
      store.getState().switchTemplate(name);
      open("acme/other");
      // With the tool sample still passed, transformers would have picked tool_use.
      expect(ws().source).toMatchObject({ repo: "acme/other", templateName: "default" });
      expect(conversation(ws())).toEqual(STARTING);
      expect(store.getState().templateSwitch).toBeNull();
    }
  });

  it("is not undone before another model opens once the user has changed the conversation", () => {
    open();
    store.getState().patchWs({ messages: [{ role: "user", content: "mine" }] });
    store.getState().switchTemplate("tool_use");
    store.getState().patchWs({ messages: [{ role: "user", content: "mine, edited" }] });
    open("acme/other");
    expect(ws().tools).toEqual([WEATHER_TOOL]);
    expect(ws().source?.templateName).toBe("tool_use");
  });

  it("renames a workspace that still has the name it was opened with", () => {
    open();
    expect(ws().name).toBe("acme/model");
    store.getState().switchTemplate("tool_use");
    expect(ws().name).toBe("acme/model (tool_use)");
    store.getState().switchTemplate("default");
    expect(ws().name).toBe("acme/model");
    store.getState().patchWs({ name: "Mine" });
    store.getState().switchTemplate("rag");
    expect(ws().name).toBe("Mine");
  });

  it("keeps edits with the template they were made to", () => {
    open();
    const original = (name: string) => modelBundle().templates.find((t) => t.name === name)!.template;
    store.getState().patchWs({ template: "edited default" });
    store.getState().switchTemplate("tool_use");
    expect(ws().template).toBe(original("tool_use"));
    expect(store.getState().toast).toBe(
      "Loaded the Tool definitions example for the tool_use template. Kept your edits to default: they come back when you switch to it",
    );
    store.getState().patchWs({ template: "edited tool_use" });
    store.getState().switchTemplate("default");
    expect(ws().template).toBe("edited default");
    store.getState().switchTemplate("tool_use");
    expect(ws().template).toBe("edited tool_use");
    // An unedited template switched away from is not announced.
    store.getState().switchTemplate("rag");
    expect(store.getState().toast).not.toContain("Kept your edits");
    expect(ws().siblings.find((t) => t.name === "rag")!.template).toBe(original("rag"));
  });

  it("forgets the switch when a model is loaded during a lesson, keeping the lesson's conversation", () => {
    // The switch adds only the sample tool to a conversation the user wrote.
    open();
    store.getState().patchWs({ messages: [{ role: "user", content: "mine" }] });
    store.getState().switchTemplate("tool_use");
    expect(store.getState().templateSwitch?.applied).toEqual({ tools: [WEATHER_TOOL] });
    // In a lesson the user turns on Pass tools, the same sample, then opens another model.
    store.setState({ lessonId: "lesson", lessonBackup: ws() });
    store.getState().replaceWs({ ...defaultWorkspace(), messages: [{ role: "user", content: "lesson" }] }, { lesson: true });
    store.getState().patchWs({ tools: [WEATHER_TOOL] });
    open("acme/other");
    expect(ws().source?.templateName).toBe("tool_use");
    store.getState().switchTemplate("default");
    expect(ws().tools).toEqual([WEATHER_TOOL]);
  });
});

describe("after a reload", () => {
  it("keeps the model's templates, the chosen one and edits to the others", async () => {
    open();
    store.getState().patchWs({ template: "edited default" });
    store.getState().switchTemplate("tool_use");
    saved();
    store = await load();
    expect(ws().source?.templateName).toBe("tool_use");
    expect(ws().siblings.map((t) => t.name)).toEqual(["default", "tool_use", "rag"]);
    store.getState().switchTemplate("default");
    expect(ws().template).toBe("edited default");
  });

  it("still undoes a switch, and does so when the same model is opened again", async () => {
    for (const name of ["tool_use", "rag"]) {
      storage.clear();
      store = await load();
      open();
      store.getState().switchTemplate(name);
      saved();
      store = await load();
      expect(store.getState().templateSwitch?.to).toBe(name);
      open();
      // transformers' choice for the inputs from before the switch.
      expect(ws().source?.templateName).toBe("default");
      expect(conversation(ws())).toEqual(STARTING);
    }
  });

  it("starts without a switch when opened from a share link", async () => {
    open();
    store.getState().switchTemplate("tool_use");
    saved();
    location.hash = encodeShare(toShared(ws()));
    try {
      store = await load();
    } finally {
      location.hash = "";
    }
    expect(store.getState().templateSwitch).toBeNull();
  });

  it("ignores a damaged record", async () => {
    open();
    saved();
    storage.set("jinjr:templateSwitch", JSON.stringify({ to: "tool_use", applied: {}, previous: { messages: null } }));
    store = await load();
    expect(store.getState().templateSwitch).toBeNull();
  });
});

describe("the loaded tokenizer", () => {
  const tokenizer = { repo: "acme/model" } as never;

  it("stays loaded while the model does, and goes with it", () => {
    open();
    store.setState({ tokenizer });
    store.getState().switchTemplate("rag");
    open();
    expect(store.getState().tokenizer).toBe(tokenizer);
    store.getState().openBundle({ ...modelBundle(), revision: "v2" });
    expect(store.getState().tokenizer).toBeNull();
    store.setState({ tokenizer });
    open("acme/next");
    expect(store.getState().tokenizer).toBeNull();
  });
});

describe("a comparison", () => {
  const compare = { title: "acme/other", repo: "acme/other", templateName: "default", templates: [], specialTokens: {} };

  it("is kept when a lesson starts and a model is opened during it", () => {
    store.getState().patchWs({ compare });
    const before = ws();
    store.setState({ lessonId: "loop", lessonBackup: before });
    store.getState().replaceWs({ ...defaultWorkspace(), name: "Lesson" }, { lesson: true });
    open();
    expect(store.getState().lessonId).toBeNull();
    expect(ws().compare).toEqual(compare);
  });

  it("chosen or removed during a lesson is still so after it", () => {
    for (const chosen of [compare, null]) {
      const before = { ...ws(), compare: chosen ? null : compare };
      store.setState({ ws: before, lessonId: "loop", lessonBackup: before });
      store.getState().replaceWs({ ...defaultWorkspace(), name: "Lesson" }, { lesson: true });
      store.getState().patchWs({ compare: chosen });
      store.getState().replaceWs(before);
      expect(store.getState().lessonBackup).toBeNull();
      expect(ws()).toEqual({ ...before, compare: chosen });
    }
  });

  it("in a share link opens the Diff tab on it, and is kept across a reload", async () => {
    location.hash = encodeShare(toShared({ ...defaultWorkspace(), compare }));
    try {
      store = await load();
    } finally {
      location.hash = "";
    }
    expect(store.getState()).toMatchObject({ sideTab: "diff", diff: { mode: "template" }, ws: { compare } });
    store.getState().patchWs({ name: "Changed" });
    saved();
    store = await load();
    expect(store.getState()).toMatchObject({ sideTab: "explain", diff: { mode: "engines" }, ws: { compare } });
  });
});
