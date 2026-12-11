import { describe, expect, it } from "vitest";
import { SAMPLE_DOCUMENT, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { inputsForTemplate, isExampleInputs, scenarioPatch, type InputsChange } from "../src/core/examples";
import { defaultWorkspace, type Workspace } from "../src/core/workspace";
import { renderHfJinja } from "../src/engines/hfjinja";

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;

describe("examples", () => {
  it("keep the user's variables but take the scenario's generation prompt", () => {
    const patch = scenarioPatch(scenario("training"), { add_generation_prompt: true, bos_token: "<s>" });
    expect(patch.vars).toEqual({ bos_token: "<s>", add_generation_prompt: false });
    expect(patch.tools).toBeNull();
  });

  it("are recognised until the conversation is edited", () => {
    const ws = defaultWorkspace();
    expect(isExampleInputs(ws)).toBe(true);
    expect(isExampleInputs({ ...ws, ...scenarioPatch(scenario("tool_call"), {}) })).toBe(true);
    expect(isExampleInputs({ ...ws, messages: [{ role: "user", content: "mine" }] })).toBe(false);
  });
});

describe("switching to a named template", () => {
  it("loads the matching example over an unedited one", () => {
    const ws = defaultWorkspace();
    const fit = inputsForTemplate("rag", ws);
    expect(fit.patch).toEqual(scenarioPatch(scenario("documents"), ws.vars));
    expect(inputsForTemplate("tool_use", ws).patch).toEqual(scenarioPatch(scenario("tools"), ws.vars));
  });

  it("keeps a conversation the user wrote and passes only what is missing", () => {
    const ws = { ...defaultWorkspace(), messages: [{ role: "user", content: "mine" }] };
    expect(inputsForTemplate("rag", ws).patch).toEqual({ documents: [SAMPLE_DOCUMENT] });
    expect(inputsForTemplate("tool_use", ws).patch).toEqual({ tools: [WEATHER_TOOL] });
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
      expect(inputsForTemplate(name, inputs)).toMatchObject({ patch: {}, note: null });
    }
  });
});

/** Switches template the way the header does, carrying the last change along. */
function switchTo(names: string[], start: Workspace = defaultWorkspace(), from = "default") {
  let ws = start;
  let last: InputsChange | null = null;
  const notes: (string | null)[] = [];
  for (const name of names) {
    const fit = inputsForTemplate(name, ws, last, from);
    ws = { ...ws, ...fit.patch };
    last = fit.change;
    notes.push(fit.note);
    from = name;
  }
  return { ws, notes };
}

describe("switching back from a named template", () => {
  it("puts back the inputs the switch replaced", () => {
    const { ws, notes } = switchTo(["tool_use", "default"]);
    expect(ws).toEqual(defaultWorkspace());
    expect(notes[1]).toMatch(/Put back/);
    expect(switchTo(["rag", "default"]).ws).toEqual(defaultWorkspace());
  });

  it("goes from one named template to another without keeping the first one's input", () => {
    const ws = defaultWorkspace();
    expect(switchTo(["tool_use", "rag"]).ws).toEqual({ ...ws, ...scenarioPatch(scenario("documents"), ws.vars) });
    expect(switchTo(["tool_use", "rag", "default"]).ws).toEqual(ws);
  });

  it("removes only the sample it added to a conversation the user wrote", () => {
    const mine = { ...defaultWorkspace(), messages: [{ role: "user", content: "mine" }] };
    expect(switchTo(["tool_use"], mine).ws.tools).toEqual([WEATHER_TOOL]);
    expect(switchTo(["tool_use", "default"], mine).ws).toEqual(mine);
  });

  it("takes away what the template being left brought, however it arrived", () => {
    // The Library opens a model on tool_use by itself when tools are passed, so no switch recorded them.
    const ws = defaultWorkspace();
    const onToolUse = { ...ws, ...scenarioPatch(scenario("tools"), ws.vars) };
    expect(switchTo(["rag", "default"], onToolUse, "tool_use").ws).toEqual(ws);
    expect(switchTo(["default"], onToolUse, "tool_use").ws).toEqual(ws);
    const mine = { ...ws, messages: [{ role: "user", content: "mine" }] };
    expect(switchTo(["default"], { ...mine, tools: [WEATHER_TOOL] }, "tool_use").ws).toEqual(mine);
  });

  it("leaves examples the user picked and tools the user wrote", () => {
    const ws = defaultWorkspace();
    const toolCall = { ...ws, ...scenarioPatch(scenario("tool_call"), ws.vars) };
    expect(inputsForTemplate("default", toolCall, null, "tool_use").note).toBeNull();
    const own = { ...ws, tools: [{ type: "function", function: { name: "mine" } }] };
    expect(inputsForTemplate("default", own, null, "tool_use").note).toBeNull();
  });

  it("keeps the inputs once the user has edited them", () => {
    const ws = defaultWorkspace();
    const fit = inputsForTemplate("tool_use", ws, null, "default");
    const edited = { ...ws, ...fit.patch, messages: [{ role: "user", content: "mine" }] };
    expect(inputsForTemplate("default", edited, fit.change, "tool_use")).toMatchObject({ patch: {}, note: null });
  });

  it("keeps inputs the user set before switching to a template that needed nothing", () => {
    const ws = defaultWorkspace();
    const toolsExample = { ...ws, ...scenarioPatch(scenario("tools"), ws.vars) };
    expect(switchTo(["tool_use", "default"], toolsExample).ws).toEqual(toolsExample);
    const passTools = { ...ws, messages: [{ role: "user", content: "mine" }], tools: [WEATHER_TOOL] };
    expect(switchTo(["tool_use", "default"], passTools)).toEqual({ ws: passTools, notes: [null, null] });
    const documentsExample = { ...ws, ...scenarioPatch(scenario("documents"), ws.vars) };
    expect(switchTo(["rag", "default"], documentsExample).ws).toEqual(documentsExample);
  });
});

describe("JavaScript engine errors", () => {
  it("call only raise_exception a template error", () => {
    expect(renderHfJinja("{{ raise_exception('no system role') }}", {})).toEqual({
      ok: false,
      error: "no system role",
      kind: "TemplateError",
    });
    const failed = renderHfJinja("{% for d in documents %}{{ d }}{% endfor %}", {});
    expect(failed.ok).toBe(false);
    expect(failed.ok === false && failed.kind).not.toBe("TemplateError");
  });
});
