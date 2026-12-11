import { describe, expect, it } from "vitest";
import { SAMPLE_DOCUMENT, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { inputsForTemplate, isExampleInputs, scenarioPatch, type InputsChange } from "../src/core/examples";
import type { TemplateBundle } from "../src/core/hub";
import { defaultWorkspace, workspaceFromBundle, type Workspace } from "../src/core/workspace";

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;
/** A workspace holding an example, loaded the way the Examples menu does. */
const example = (id: string, ws: Workspace = defaultWorkspace()): Workspace => ({ ...ws, ...scenarioPatch(scenario(id), ws.vars) });
const conversation = ({ messages, tools, documents }: Workspace) => ({ messages, tools, documents });
const mine = (ws: Workspace = defaultWorkspace()): Workspace => ({ ...ws, messages: [{ role: "user", content: "mine" }] });

/** A model with a default and a tool_use template, as the Library or the Import dialog loads it. */
const BUNDLE: TemplateBundle = {
  repo: "acme/two-templates",
  templates: [
    { name: "default", template: "{{ messages }}", origin: "tokenizer_config.json" },
    { name: "tool_use", template: "{{ tools }}{{ messages }}", origin: "tokenizer_config.json" },
  ],
  specialTokens: {},
  addBosToken: null,
  addedTokens: [],
  hasTokenizerJson: false,
  notes: [],
};

/** Switches template the way the header does, carrying the last switch along. */
function switchTo(names: string[], start: Workspace, from = start.source?.templateName ?? "default", last: InputsChange | null = null) {
  let ws = start;
  const notes: (string | null)[] = [];
  for (const name of names) {
    const fit = inputsForTemplate(name, ws, last, from);
    ws = { ...ws, ...fit.patch, source: { ...ws.source, templateName: name } };
    last = fit.change;
    notes.push(fit.note);
    from = name;
  }
  return { ws, notes, last };
}

describe("examples", () => {
  it("keep the user's variables but take the scenario's generation prompt", () => {
    const patch = scenarioPatch(scenario("training"), { add_generation_prompt: true, bos_token: "<s>" });
    expect(patch.vars).toEqual({ bos_token: "<s>", add_generation_prompt: false });
    expect(patch.tools).toBeNull();
  });

  it("are recognised until the conversation is edited", () => {
    expect(isExampleInputs(defaultWorkspace())).toBe(true);
    expect(isExampleInputs(example("tool_call"))).toBe(true);
    expect(isExampleInputs(mine())).toBe(false);
  });
});

describe("switching to a named template", () => {
  it("loads the matching example over an unedited one and leaves variables alone", () => {
    const ws = { ...defaultWorkspace(), vars: { add_generation_prompt: false, bos_token: "<s>" } };
    const rag = inputsForTemplate("rag", ws);
    expect(rag.patch).toEqual(conversation(example("documents")));
    expect(rag.note).toBe("Loaded the Documents (RAG) example for the rag template");
    expect(inputsForTemplate("tool_use", ws).patch).toEqual(conversation(example("tools")));
  });

  it("keeps a conversation the user wrote and adds only what is missing", () => {
    const rag = inputsForTemplate("rag", mine());
    expect(rag.patch).toEqual({ documents: [SAMPLE_DOCUMENT] });
    expect(rag.note).toBe("Added a sample document, which the rag template reads");
    expect(inputsForTemplate("tool_use", mine()).patch).toEqual({ tools: [WEATHER_TOOL] });
  });

  it("changes nothing when the input is already passed or the name is not special", () => {
    const ws = defaultWorkspace();
    const cases: [string, Workspace][] = [
      ["rag", { ...ws, documents: [] }],
      ["tool_use", { ...ws, tools: [{ type: "function" }] }],
      ["default", ws],
      ["vision", ws],
    ];
    for (const [name, inputs] of cases) {
      const fit = inputsForTemplate(name, inputs);
      expect(fit.patch).toEqual({});
      expect(fit.note).toBeNull();
    }
  });
});

describe("switching away from a named template", () => {
  it("puts back the inputs the switch replaced", () => {
    const ws = defaultWorkspace();
    const { ws: back, notes } = switchTo(["tool_use", "default"], ws);
    expect(conversation(back)).toEqual(conversation(ws));
    expect(notes[1]).toBe("Restored the inputs from before you switched to tool_use");
    expect(conversation(switchTo(["rag", "default"], ws).ws)).toEqual(conversation(ws));
  });

  it("goes from one named template to another without keeping the first one's input", () => {
    const ws = defaultWorkspace();
    const { ws: onRag, notes } = switchTo(["tool_use", "rag"], ws);
    expect(conversation(onRag)).toEqual(conversation(example("documents")));
    expect(notes[1]).toBe("Restored the inputs from before you switched to tool_use and loaded the Documents (RAG) example for the rag template");
    expect(conversation(switchTo(["tool_use", "rag", "default"], ws).ws)).toEqual(conversation(ws));
  });

  it("takes back only the sample it added to a conversation the user wrote, and says so", () => {
    expect(switchTo(["tool_use"], mine()).ws.tools).toEqual([WEATHER_TOOL]);
    expect(conversation(switchTo(["tool_use", "default"], mine()).ws)).toEqual(conversation(mine()));
    const { ws: onRag, notes } = switchTo(["tool_use", "rag"], mine());
    expect(conversation(onRag)).toEqual({ ...conversation(mine()), documents: [SAMPLE_DOCUMENT] });
    expect(notes[1]).toBe("Restored the inputs from before you switched to tool_use and added a sample document, which the rag template reads");
  });

  it("keeps the inputs once the user has edited them", () => {
    const ws = defaultWorkspace();
    const fit = inputsForTemplate("tool_use", ws, null, "default");
    const edited = { ...ws, ...fit.patch, messages: [{ role: "user", content: "mine" }] };
    const back = inputsForTemplate("default", edited, fit.change, "tool_use");
    expect(back.patch).toEqual({});
    expect(back.note).toBeNull();
  });

  it("keeps inputs the user set before switching to a template that needed nothing", () => {
    const passTools = { ...mine(), tools: [WEATHER_TOOL] };
    for (const [ws, via] of [
      [example("tools"), "tool_use"],
      [passTools, "tool_use"],
      [example("documents"), "rag"],
    ] as const) {
      const { ws: back, notes } = switchTo([via, "default"], ws);
      expect(conversation(back)).toEqual(conversation(ws));
      expect(notes).toEqual([null, null]);
    }
  });

  it("keeps inputs that came in without a switch, as when a model opens on tool_use because tools are passed", () => {
    const passTools = workspaceFromBundle(BUNDLE, { ...mine(), tools: [WEATHER_TOOL] });
    expect(passTools.source?.templateName).toBe("tool_use");
    expect(switchTo(["default"], passTools).notes).toEqual([null]);
    expect(switchTo(["default"], passTools).ws.tools).toEqual([WEATHER_TOOL]);

    const toolsExample = workspaceFromBundle(BUNDLE, example("tools"));
    expect(conversation(switchTo(["rag", "default"], toolsExample).ws)).toEqual(conversation(example("tools")));
  });

  it("still undoes a switch after the model is loaded again with the inputs it left", () => {
    // Switch, reload the page, open the same model from the Library: it opens on tool_use, the record is kept.
    const opened = workspaceFromBundle(BUNDLE, defaultWorkspace());
    const { ws: onToolUse, last } = switchTo(["tool_use"], opened);
    const reopened = workspaceFromBundle(BUNDLE, onToolUse);
    expect(reopened.source?.templateName).toBe("tool_use");
    const { ws: back, notes } = switchTo(["rag", "default"], reopened, "tool_use", last);
    expect(conversation(back)).toEqual(conversation(defaultWorkspace()));
    expect(notes[1]).toBe("Restored the inputs from before you switched to rag");
  });

  it("never changes variables", () => {
    const ws = { ...defaultWorkspace(), vars: { add_generation_prompt: false, bos_token: "<s>" } };
    for (const names of [["tool_use"], ["rag"], ["tool_use", "rag", "default"]]) {
      const { ws: after } = switchTo(names, ws);
      expect(after.vars).toEqual(ws.vars);
    }
  });
});
