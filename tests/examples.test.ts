import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { judge, SAMPLE_DOCUMENT, SAMPLE_TOOL_CALL, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import {
  fixedByParsingArguments,
  inputsForTemplate,
  isExampleInputs,
  nextToolMessage,
  noneInputs,
  parseArguments,
  parseInputsChange,
  sampleFor,
  scenarioPatch,
  STRING_ARGUMENTS_HINT,
  type InputsChange,
} from "../src/core/examples";
import { defaultWorkspace, workspaceFromBundle, type Message, type Workspace } from "../src/core/workspace";
import { TRANSFORMERS_PARITY_VERSION, type RenderContext } from "../src/engines/types";
import { modelBundle } from "./helpers/bundle";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;
/** A workspace holding an example, loaded the way the Examples menu does. */
const example = (id: string, ws: Workspace = defaultWorkspace()): Workspace => ({ ...ws, ...scenarioPatch(scenario(id), ws.vars) });
const conversation = ({ messages, tools, documents }: Workspace) => ({ messages, tools, documents });
const mine = (ws: Workspace = defaultWorkspace()): Workspace => ({ ...ws, messages: [{ role: "user", content: "mine" }] });

const BUNDLE = modelBundle();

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

describe("the sample tool call", () => {
  it("has an id Mistral's templates accept, and the tool-call example uses it", () => {
    expect(SAMPLE_TOOL_CALL.id).toMatch(/^[a-zA-Z0-9]{9}$/);
    const messages = scenario("tool_call").context.messages as Message[];
    expect(messages[1].tool_calls).toEqual([SAMPLE_TOOL_CALL]);
    expect(messages[2].tool_call_id).toBe(SAMPLE_TOOL_CALL.id);
  });

  it("is judged by an argument that appears nowhere else in the example", () => {
    const toolCall = scenario("tool_call");
    const argument = toolCall.probes.find((p) => p.label === "tool call arguments")!.text;
    const { tool_calls: _calls, ...rest } = (toolCall.context.messages as Message[])[1];
    const elsewhere = JSON.stringify({ ...toolCall.context, messages: (toolCall.context.messages as Message[]).map((m, i) => (i === 1 ? rest : m)) });
    expect(elsewhere).not.toContain(argument);
    expect(judge(toolCall, { ok: true, output: "user: What's the weather in Lisbon? tool: clear" }).status).toBe("dropped");
  });
});

describe("a printed list of content parts", () => {
  it("is reported, from either engine", () => {
    const multimodal = scenario("multimodal");
    for (const output of [`[{'type': 'image'}, {'type': 'text', 'text': "What's the weather in Lisbon?"}]`, `{"type": "image"},{"type": "text", "text": "What's the weather in Lisbon?"}`]) {
      expect(judge(multimodal, { ok: true, output }).status).toBe("stringified");
    }
    expect(judge(multimodal, { ok: true, output: "<image>What's the weather in Lisbon?" }).status).toBe("ok");
  });
});

describe("a tool message added in the Messages tab", () => {
  const call = (id: string | undefined, name: string) => ({ ...(id ? { id } : {}), type: "function", function: { name, arguments: {} } });
  const asked = (...calls: object[]): Message[] => [{ role: "user", content: "Hi" }, { role: "assistant", content: "", tool_calls: calls }];

  it("answers the first call of the last assistant turn that has no answer yet", () => {
    const messages = asked(call("aaaaaaaa1", "first"), call("bbbbbbbb2", "second"));
    expect(nextToolMessage(messages)).toEqual({ role: "tool", tool_call_id: "aaaaaaaa1", name: "first", content: "" });
    messages.push({ role: "tool", tool_call_id: "aaaaaaaa1", content: "1" });
    expect(nextToolMessage(messages)).toEqual({ role: "tool", tool_call_id: "bbbbbbbb2", name: "second", content: "" });
    // Answers are matched by id, not by position.
    const outOfOrder = [...asked(call("aaaaaaaa1", "first"), call("bbbbbbbb2", "second")), { role: "tool", tool_call_id: "bbbbbbbb2", content: "2" }];
    expect(nextToolMessage(outOfOrder).tool_call_id).toBe("aaaaaaaa1");
  });

  it("matches answers by position when the calls have no ids", () => {
    const messages = [...asked(call(undefined, "first"), call(undefined, "second")), { role: "tool", content: "1" }];
    expect(nextToolMessage(messages)).toEqual({ role: "tool", name: "second", content: "" });
  });

  it("matches answers without ids to calls with ids by position", () => {
    // Conversations from elsewhere often leave tool_call_id out.
    const messages = [...asked(call("aaaaaaaa1", "first"), call("bbbbbbbb2", "second")), { role: "tool", content: "1" }];
    expect(nextToolMessage(messages)).toEqual({ role: "tool", tool_call_id: "bbbbbbbb2", name: "second", content: "" });
  });

  it("counts by position only the answers that name no call", () => {
    const messages = [...asked(call(undefined, "first"), call("bbbbbbbb2", "second")), { role: "tool", tool_call_id: "bbbbbbbb2", content: "2" }];
    expect(nextToolMessage(messages)).toEqual({ role: "tool", name: "first", content: "" });
  });

  it("reads the name of a call written without a function wrapper", () => {
    const messages = asked({ id: "aaaaaaaa1", name: "flat", arguments: {} });
    expect(nextToolMessage(messages)).toEqual({ role: "tool", tool_call_id: "aaaaaaaa1", name: "flat", content: "" });
  });

  it("looks only at the last assistant turn", () => {
    const messages = [...asked(call("aaaaaaaa1", "old")), { role: "tool", tool_call_id: "aaaaaaaa1", content: "1" }, ...asked(call("cccccccc3", "new"))];
    expect(nextToolMessage(messages).name).toBe("new");
  });

  it("falls back to the sample call when there is nothing to answer", () => {
    const sample = { role: "tool", tool_call_id: SAMPLE_TOOL_CALL.id, name: "get_weather", content: "" };
    expect(nextToolMessage([])).toEqual(sample);
    expect(nextToolMessage([{ role: "user", content: "Hi" }, { role: "assistant", content: "Hello" }])).toEqual(sample);
    expect(nextToolMessage([...asked(call("aaaaaaaa1", "first")), { role: "tool", tool_call_id: "aaaaaaaa1", content: "1" }])).toEqual(sample);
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
    // The Tools example is put back and at once replaced, so only the replacement is announced.
    expect(notes[1]).toBe("Loaded the Documents (RAG) example for the rag template");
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

  it("is not used once the selected template has another name", () => {
    // A model loaded later opens on default: the rag switch's record must not undo anything there.
    const { ws: onRag, last } = switchTo(["rag"], defaultWorkspace());
    const onDefault = { ...onRag, source: { ...onRag.source, templateName: "default" } };
    const { ws: after, notes } = switchTo(["tool_use", "default"], onDefault, "default", last);
    expect(notes[0]).toBe("Loaded the Tool definitions example for the tool_use template");
    expect(conversation(after)).toEqual(conversation(example("documents")));
  });

  it("decides what the next template needs after putting the inputs back", () => {
    // tool_use swaps the Documents example for the Tools one; going on to rag puts the
    // Documents example back, which already has what rag reads, so nothing more is added.
    const { ws: onRag, notes, last } = switchTo(["tool_use", "rag"], example("documents"));
    expect(conversation(onRag)).toEqual(conversation(example("documents")));
    expect(notes[1]).toBe("Restored the inputs from before you switched to tool_use");
    expect(last?.applied).toEqual({});
  });

  it("can still be undone after switching back to the template it was for", () => {
    // Switch to rag, open another model and then this one again: it opens on default.
    const { ws: onRag, last } = switchTo(["rag"], workspaceFromBundle(BUNDLE, defaultWorkspace()));
    const reopened = workspaceFromBundle(BUNDLE, workspaceFromBundle(modelBundle("acme/other"), onRag));
    expect(reopened.source?.templateName).toBe("default");
    const { ws: back, notes } = switchTo(["rag", "default"], reopened, "default", last);
    expect(notes).toEqual([null, "Restored the inputs from before you switched to rag"]);
    expect(conversation(back)).toEqual(conversation(defaultWorkspace()));
  });

  it("never changes variables", () => {
    const ws = { ...defaultWorkspace(), vars: { add_generation_prompt: false, bos_token: "<s>" } };
    for (const names of [["tool_use"], ["rag"], ["tool_use", "rag", "default"]]) {
      const { ws: after } = switchTo(names, ws);
      expect(after.vars).toEqual(ws.vars);
    }
  });
});

describe("a switch record read back from storage", () => {
  it("survives a round trip through JSON", () => {
    const { change } = inputsForTemplate("tool_use", defaultWorkspace(), null, "default");
    expect(parseInputsChange(JSON.parse(JSON.stringify(change)))).toEqual(change);
  });

  it("is dropped when it has the wrong shape, so it cannot set anything but the conversation", () => {
    const messages = [{ role: "user", content: "hi" }];
    for (const value of [
      null,
      "tool_use",
      { to: "tool_use" },
      { to: 3, applied: {}, previous: {} },
      { to: "tool_use", applied: {}, previous: { messages: null } },
      { to: "tool_use", applied: { messages }, previous: { messages: ["not a message"] } },
      { to: "tool_use", applied: { template: "x" }, previous: { template: "y" } },
      { to: "tool_use", applied: { vars: {} }, previous: { vars: {} } },
      { to: "tool_use", applied: { siblings: [] }, previous: { siblings: [] } },
      { to: "tool_use", applied: { tools: [] }, previous: {} },
      { to: "tool_use", applied: { tools: {} }, previous: { tools: null } },
    ]) {
      expect(parseInputsChange(value)).toBeNull();
    }
  });
});

describe("the sample a named template is missing", () => {
  it("is added to the conversation as it is, never swapping an example", () => {
    expect(sampleFor("tool_use", defaultWorkspace())).toEqual({ patch: { tools: [WEATHER_TOOL] }, what: "a sample tool", field: "tools" });
    expect(sampleFor("rag", mine())).toEqual({ patch: { documents: [SAMPLE_DOCUMENT] }, what: "a sample document", field: "documents" });
    expect(sampleFor("tool_use", { ...mine(), tools: [] })).toBeNull();
    expect(sampleFor("default", defaultWorkspace())).toBeNull();
  });
});

describe("a render that failed on an input passed as None", () => {
  const none = defaultWorkspace();
  const failures = async (template: string) => {
    const results = [await python.render(template, { messages: [] }), await hfEngine.render(template, { messages: [] })];
    return results.map((result) => {
      if (result.ok) throw new Error(`${template} rendered`);
      return result;
    });
  };

  it("names the input, from either engine's error", async () => {
    for (const [template, field] of [
      ["{% for t in tools %}{{ t.name }}{% endfor %}", "tools"],
      ["{{ documents | length }}", "documents"],
    ] as const) {
      for (const failure of await failures(template)) expect(noneInputs(failure, template, none), failure.error).toEqual([field]);
    }
  });

  it("names only the input on the failing line when the error has one", async () => {
    const template = "{% if documents %}{% endif %}\n{% for t in tools %}{% endfor %}";
    const [jinja2] = await failures(template);
    expect(jinja2.line).toBe(2);
    expect(noneInputs(jinja2, template, none)).toEqual(["tools"]);
    // Without a line, every input the template uses as a list or value; only testing it does not count.
    expect(noneInputs({ error: jinja2.error }, template, none)).toEqual(["tools"]);
    expect(noneInputs({ error: jinja2.error }, "{{ documents[0] }}{% for t in render(tools) %}{% endfor %}", none)).toEqual(["tools", "documents"]);
  });

  it("does not blame tools for a None from elsewhere", async () => {
    // An assistant turn that only calls tools often has content null; Python drops it, the JS engine iterates it.
    const template = "{%- if tools %}You can use tools.{%- endif %}\n{%- for m in messages %}{%- for c in m.content %}{{ c.text }}{%- endfor %}{%- endfor %}";
    const js = await hfEngine.render(template, { messages: [{ role: "assistant", content: null }] });
    expect(js.ok).toBe(false);
    if (!js.ok) expect(noneInputs(js, template, none)).toEqual([]);
    // A None variable on a line that does not use tools, in a template that does.
    const twoLoops = "{%- for t in tools or [] %}{{ t }}{%- endfor %}\n{%- for k in custom %}{%- endfor %}";
    const result = await python.render(twoLoops, { messages: [], custom: null });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.line).toBe(2);
      expect(noneInputs(result, twoLoops, none)).toEqual([]);
    }
    // "tools" in a string is text, not code.
    expect(noneInputs({ error: "'NoneType' object is not iterable" }, "{{ 'Loop over tools | names' }}{% for x in y %}{% endfor %}", none)).toEqual([]);
  });

  it("names nothing for other errors, or for inputs that are passed", async () => {
    const template = "{% for t in tools %}{% endfor %}";
    const [jinja2] = await failures(template);
    expect(noneInputs(jinja2, template, { ...none, tools: [] })).toEqual([]);
    expect(noneInputs({ error: "Conversation roles must alternate" }, template, none)).toEqual([]);
    expect(noneInputs(jinja2, "{% for t in xml_tools %}{% endfor %}", none)).toEqual([]);
  });
});

describe("a render that failed on tool-call arguments passed as a JSON string", () => {
  const call = (args: unknown) => ({ id: "c1", type: "function", function: { name: "get_weather", arguments: args } });
  const withArgs = (args: unknown): Message[] => [
    { role: "user", content: "Weather in Lisboa?" },
    { role: "assistant", content: "", tool_calls: [call(args)] },
    { role: "tool", tool_call_id: "c1", content: "22 °C" },
  ];
  const STRING = withArgs('{"city": "Lisboa"}');
  const ITERATES =
    "{%- for m in messages %}{%- for c in m.tool_calls or [] %}\n{%- for k, v in c.function.arguments | items %}{{ k }}={{ v }}{%- endfor %}{%- endfor %}{%- endfor %}";
  const render = (template: string) => (context: RenderContext) => python.render(template, context);

  it("parses JSON-string arguments of assistant tool calls, nested or flat, and nothing else", () => {
    const parsed = parseArguments(STRING)!;
    expect(parsed[1].tool_calls).toEqual([call({ city: "Lisboa" })]);
    // Messages it does not change are the same objects.
    expect(parsed[0]).toBe(STRING[0]);
    expect(parsed[2]).toBe(STRING[2]);
    expect(STRING[1].tool_calls).toEqual([call('{"city": "Lisboa"}')]);
    const flat: Message[] = [{ role: "assistant", tool_calls: [{ name: "f", arguments: '{"a": 1}' }] }];
    expect(parseArguments(flat)![0].tool_calls).toEqual([{ name: "f", arguments: { a: 1 } }]);

    expect(parseArguments(withArgs({ city: "Lisboa" }))).toBeNull();
    expect(parseArguments(withArgs("not json"))).toBeNull();
    expect(parseArguments(withArgs("[1, 2]"))).toBeNull();
    expect(parseArguments(withArgs('"Lisboa"'))).toBeNull();
    expect(parseArguments([{ role: "user", tool_calls: [call('{"a": 1}')] }])).toBeNull();
    expect(parseArguments(defaultWorkspace().messages)).toBeNull();
  });

  it("leaves arguments whose numbers would reach Python as other values", () => {
    // Rounded beyond 2^53, null when out of range, or an integer where Python reads a float.
    for (const changed of ['{"id": 9007199254740993}', '{"n": [-9007199254740993]}', '{"n": 1e400}', '{"n": 1.0}', '{"n": -0.0}', '{"n": 2e3}']) {
      expect(parseArguments(withArgs(changed)), changed).toBeNull();
    }
    // Numbers that arrive as they were sent, and number-like text inside strings.
    const kept = '{"ids": [1, -2], "f": 1.5, "big": {"n": 1e300, "m": 1e21}, "tiny": 0.12345678901234567890, "s": "9007199254740993 1.0 \\" 1e400"}';
    expect(parseArguments(withArgs(kept))![1].tool_calls).toEqual([call(JSON.parse(kept))]);
  });

  it("explains nothing when the engine cannot take the parsed arguments", async () => {
    const throws = async () => {
      throw new RangeError("Maximum call stack size exceeded");
    };
    expect(await fixedByParsingArguments(throws, { messages: STRING })).toBe(false);
  });

  it("keeps entries that are not messages, and renders with them as they are", async () => {
    const odd = [null, ...STRING] as unknown as Message[];
    const parsed = parseArguments(odd)!;
    expect(parsed[0]).toBeNull();
    expect(parsed[2].tool_calls).toEqual([call({ city: "Lisboa" })]);
    // The retry differs from the failed render only in the arguments, so the entry is still there.
    const contexts: RenderContext[] = [];
    await fixedByParsingArguments(async (context) => (contexts.push(context), { ok: true, output: "" }), { messages: odd });
    expect(contexts[0].messages).toEqual(parsed);
  });

  it("is explained when the template iterates them and the render works with them parsed", async () => {
    const failed = await python.render(ITERATES, { messages: STRING });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error).toMatch(/mapping/);
    expect(await fixedByParsingArguments(render(ITERATES), { messages: STRING })).toBe(true);
    const fixed = await python.render(ITERATES, { messages: parseArguments(STRING) });
    expect(fixed).toEqual({ ok: true, output: "city=Lisboa" });
  });

  it("is not explained when the arguments are a dict or the failure has another cause", async () => {
    expect(await fixedByParsingArguments(render(ITERATES), { messages: withArgs({ city: "Lisboa" }) })).toBe(false);
    // Fails whatever the arguments are.
    const refuses = `{{ raise_exception('Conversation roles must alternate') }}${ITERATES}`;
    expect(await fixedByParsingArguments(render(refuses), { messages: STRING })).toBe(false);
    expect(await fixedByParsingArguments(render(ITERATES), { messages: withArgs("not json") })).toBe(false);
  });

  it("names the transformers version it was checked against, the one transformers_env.py names", () => {
    expect(STRING_ARGUMENTS_HINT).toContain(`transformers ${TRANSFORMERS_PARITY_VERSION}`);
    const env = readFileSync(new URL("../src/engines/transformers_env.py", import.meta.url), "utf8");
    expect(env).toMatch(new RegExp(`Last checked against transformers ${TRANSFORMERS_PARITY_VERSION.replaceAll(".", "\\.")}\\b`));
  });
});
