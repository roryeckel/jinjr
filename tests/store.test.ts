/**
 * The record of the last switch between a model's named templates: when the
 * store keeps it, when it clears it, and that it survives a reload.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WEATHER_TOOL } from "../src/core/analyze/scenarios";
import type { TemplateBundle } from "../src/core/hub";
import { defaultWorkspace, workspaceFromBundle, type Workspace } from "../src/core/workspace";

const storage = new Map<string, string>();
Object.assign(globalThis, {
  location: { hash: "", pathname: "/", search: "" },
  history: { replaceState() {} },
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
    removeItem: (key: string) => void storage.delete(key),
  },
});

const bundle = (repo: string): TemplateBundle => ({
  repo,
  templates: [
    { name: "default", template: "{{ messages }}", origin: "tokenizer_config.json" },
    { name: "tool_use", template: "{{ tools }}{{ messages }}", origin: "tokenizer_config.json" },
    { name: "rag", template: "{{ documents }}{{ messages }}", origin: "tokenizer_config.json" },
  ],
  specialTokens: {},
  addBosToken: null,
  addedTokens: [],
  hasTokenizerJson: false,
  notes: [],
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
const open = (repo = "acme/model") => store.getState().replaceWs(workspaceFromBundle(bundle(repo), store.getState().ws));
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
  it("still undoes a switch once the same model is opened again", async () => {
    for (const name of ["tool_use", "rag"]) {
      storage.clear();
      store = await load();
      open();
      store.getState().switchTemplate(name);
      saved();
      store = await load();
      expect(store.getState().templateSwitch?.to).toBe(name);
      open();
      expect(ws().source?.templateName).toBe(name);
      store.getState().switchTemplate("default");
      expect(conversation(ws())).toEqual(STARTING);
    }
  });

  it("ignores a damaged record", async () => {
    open();
    saved();
    storage.set("jinjr:templateSwitch", JSON.stringify({ to: "tool_use", applied: {}, previous: { messages: null } }));
    store = await load();
    expect(store.getState().templateSwitch).toBeNull();
  });
});
