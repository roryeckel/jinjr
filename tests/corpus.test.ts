/**
 * Runs the tracer over the chat templates of popular models (downloaded by
 * `pnpm corpus`). For every template and scenario that renders, the trace must
 * reproduce the clean output exactly.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { compareRenders, exampleContexts, readDifference, sourceDiff } from "../src/core/compare";
import { judge, SAMPLE_DOCUMENT, SAMPLE_TOOL_CALL, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { ALWAYS_PASSED, unsetControls } from "../src/core/analyze/variables";
import { inputsForTemplate, nextToolMessage } from "../src/core/examples";
import { formatTemplate } from "../src/core/format";
import type { NamedTemplate } from "../src/core/hub";
import { analyze, tracedRender } from "../src/core/trace";
import { buildContext, defaultWorkspace, type Message, type Workspace } from "../src/core/workspace";
import type { RenderContext } from "../src/engines/types";
import { LESSONS } from "../src/lessons";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const DIR = fileURLToPath(new URL("./corpus/.cache/", import.meta.url));
interface Entry {
  id: string;
  templates: NamedTemplate[];
  specialTokens: Record<string, string>;
}
const corpus: Entry[] = existsSync(DIR)
  ? readdirSync(DIR)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(DIR + f, "utf8")))
  : [];

const python = createPythonEngine();
afterAll(() => python.close());

describe.skipIf(corpus.length === 0)("real chat templates", () => {
  it("format idempotently and keep each engine's own prompts across the matrix", async () => {
    const problems: string[] = [];
    for (const entry of corpus) {
      for (const { name, template } of entry.templates) {
        const id = `${entry.id}/${name}`;
        const formatted = formatTemplate(template);
        if (!formatted.ok) {
          problems.push(`${id}: ${formatted.error}`);
          continue;
        }
        const again = formatTemplate(formatted.text);
        if (!again.ok || again.text !== formatted.text) problems.push(`${id}: changed on second format`);
        for (const scenario of SCENARIOS) {
          const context = { ...entry.specialTokens, ...scenario.context };
          for (const engine of [python, hfEngine]) {
            const before = await engine.render(template, context);
            const after = await engine.render(formatted.text, context);
            if (before.ok !== after.ok || (before.ok && after.ok && before.output !== after.output)) {
              problems.push(`${id}/${scenario.id} (${engine.id})`);
            }
          }
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("are traced exactly by the Jinja2 reference engine", async () => {
    const problems: string[] = [];
    const levels = new Map<string, number>();
    let rendered = 0;
    for (const entry of corpus) {
      for (const { name, template } of entry.templates) {
        const analysis = analyze(template);
        if (analysis.lexed.error || analysis.structure.error) {
          problems.push(`${entry.id}/${name}: ${analysis.lexed.error?.message ?? analysis.structure.error?.message}`);
          continue;
        }
        for (const scenario of SCENARIOS) {
          const context = { ...entry.specialTokens, ...scenario.context };
          const result = await tracedRender(python, template, context, analysis);
          if (!result.ok) continue;
          rendered++;
          if (!result.trace) problems.push(`${entry.id}/${name}/${scenario.id}: ${result.traceNote}`);
          else {
            const key = result.trace.untraced.join("+") || "full";
            levels.set(key, (levels.get(key) ?? 0) + 1);
            // Top-level spans must tile the output without gaps or overlaps.
            let at = 0;
            for (const span of result.trace.spans.filter((s) => s.parent === null)) {
              if (span.start !== at) problems.push(`${entry.id}/${name}/${scenario.id}: gap at ${at}`);
              at = span.end;
            }
            if (at !== result.output.length) problems.push(`${entry.id}/${name}/${scenario.id}: tail not covered`);
          }
        }
      }
    }
    console.log(`jinja2: ${rendered} renders traced;`, Object.fromEntries(levels));
    expect(problems).toEqual([]);
    expect(rendered).toBeGreaterThan(corpus.length * 3);
  });

  it("are traced by @huggingface/jinja whenever it agrees with Jinja2", async () => {
    const problems: string[] = [];
    let agree = 0;
    let differ = 0;
    let traced = 0;
    for (const entry of corpus) {
      for (const { name, template } of entry.templates) {
        const analysis = analyze(template);
        for (const scenario of SCENARIOS) {
          const context = { ...entry.specialTokens, ...scenario.context };
          const reference = await python.render(template, context);
          const result = await tracedRender(hfEngine, template, context, analysis);
          if (!reference.ok || !result.ok) continue;
          if (reference.output !== result.output) {
            differ++;
            continue;
          }
          agree++;
          if (result.trace) traced++;
          else problems.push(`${entry.id}/${name}/${scenario.id}: ${result.traceNote}`);
        }
      }
    }
    console.log(`hf: ${agree} renders agree with Jinja2 (${traced} traced), ${differ} differ`);
    expect(problems).toEqual([]);
  });

  it("print the sample document's text on both engines", async () => {
    // The sample must carry every field these templates read: Granite 3.3 reads doc_id.
    // tools is [] because Command A+ loops over tools whenever documents are passed.
    const problems: string[] = [];
    let checked = 0;
    for (const entry of corpus) {
      for (const { name, template } of entry.templates) {
        if (!/\bdocuments\b/.test(template)) continue;
        checked++;
        const context = { ...entry.specialTokens, messages: [{ role: "user", content: "Hi" }], documents: [SAMPLE_DOCUMENT], tools: [], add_generation_prompt: true };
        for (const [engine, render] of [["jinja2", python.render], ["hf", hfEngine.render]] as const) {
          const result = await render(template, context);
          if (!result.ok) problems.push(`${entry.id}/${name} (${engine}): ${result.error}`);
          else if (!result.output.includes(SAMPLE_DOCUMENT.text)) problems.push(`${entry.id}/${name} (${engine}): text missing`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });

  it("render on both engines with the inputs picked for their name", async () => {
    // Switching to a named template, as the header's menu does.
    const problems: string[] = [];
    let checked = 0;
    for (const entry of corpus) {
      if (entry.templates.length < 2) continue;
      for (const { name, template } of entry.templates) {
        // From the starting sample (an example is swapped in) and from a conversation the user wrote (a sample is added).
        const starts: [string, Workspace][] = [
          ["sample", defaultWorkspace()],
          ["own", { ...defaultWorkspace(), messages: [{ role: "user", content: "Hi" }] }],
        ];
        for (const [from, ws] of starts) {
          checked++;
          const context = { ...entry.specialTokens, ...buildContext({ ...ws, ...inputsForTemplate(name, ws).patch }) };
          for (const [engine, render] of [["jinja2", python.render], ["hf", hfEngine.render]] as const) {
            const result = await render(template, context);
            if (!result.ok) problems.push(`${entry.id}/${name} from ${from} (${engine}): ${result.error}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });

  describe("sample conversations", () => {
    const engines = [["jinja2", python.render], ["hf", hfEngine.render]] as const;
    const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;
    /** Every template of the corpus, with the special tokens of its model. */
    const templates = () => corpus.flatMap((entry) => entry.templates.map(({ name, template }) => ({ id: `${entry.id}/${name}`, template, tokens: entry.specialTokens })));
    const find = (id: string) => {
      const found = templates().find((t) => t.id === id);
      if (!found) throw new Error(`${id} is not in the corpus`);
      return found;
    };

    it("render the tool call on Mistral's templates, which accept only nine-character ids", async () => {
      const problems: string[] = [];
      for (const id of ["mistralai/Mistral-7B-Instruct-v0.3/default", "mistralai/Mistral-Nemo-Instruct-2407/default", "mistralai/Mistral-Small-3.1-24B-Instruct-2503/default"]) {
        const { template, tokens } = find(id);
        for (const [engine, render] of engines) {
          const outcome = judge(scenario("tool_call"), await render(template, { ...tokens, ...scenario("tool_call").context }));
          if (outcome.status !== "ok") problems.push(`${id} (${engine}): ${outcome.status === "error" ? outcome.error : outcome.status}`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("include a tool reply from the Messages tab that answers the call it follows", async () => {
      // As built in the Messages tab: an assistant turn with a call (not the sample: a reply that
      // fell back to the sample's id would then show), then "Add tool".
      const call = { id: "Xy7Kp2Qr9", type: "function", function: { name: "get_weather", arguments: { city: "Lisboa" } } };
      const messages: Message[] = [{ role: "user", content: "What's the weather in Lisbon?" }, { role: "assistant", content: "", tool_calls: [call] }];
      messages.push({ ...nextToolMessage(messages), content: '{"temp_c": 24}' });
      const problems: string[] = [];
      const printing = new Set<string>();
      for (const { id, template, tokens } of templates()) {
        for (const [engine, render] of engines) {
          if (!(await render(template, { ...tokens, ...scenario("tool_call").context })).ok) continue;
          const result = await render(template, { ...tokens, messages, tools: [WEATHER_TOOL], add_generation_prompt: true });
          if (!result.ok) problems.push(`${id} (${engine}): ${result.error}`);
          else if (result.output.includes(call.id)) {
            // Templates that print ids (Mistral, Kimi, Falcon) show which call the reply answers.
            printing.add(id);
            if (result.output.includes(SAMPLE_TOOL_CALL.id)) problems.push(`${id} (${engine}): the reply answers the sample call`);
          }
        }
      }
      expect(problems).toEqual([]);
      expect(printing).toContain("mistralai/Mistral-7B-Instruct-v0.3/default");
    });

    it("judge a tool call the template never prints as dropped", async () => {
      // The user message names Lisbon; only the call's own argument shows the call was printed.
      const silent = [
        "HuggingFaceTB/SmolLM2-1.7B-Instruct/default", "HuggingFaceTB/SmolLM3-3B/default", "HuggingFaceTB/SmolVLM2-2.2B-Instruct/default",
        "NousResearch/Hermes-3-Llama-3.1-8B/default", "Qwen/Qwen2.5-VL-7B-Instruct/default", "deepseek-ai/DeepSeek-V3/default",
        "deepseek-ai/deepseek-coder-6.7b-instruct/default", "ibm-granite/granite-3.3-8b-instruct/default",
        "internlm/internlm3-8b-instruct/default", "microsoft/Phi-4-mini-instruct/default",
      ];
      const problems: string[] = [];
      for (const id of silent) {
        const { template, tokens } = find(id);
        for (const [engine, render] of engines) {
          const outcome = judge(scenario("tool_call"), await render(template, { ...tokens, ...scenario("tool_call").context }));
          if (outcome.status === "ok") problems.push(`${id} (${engine}) is judged ok`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("never judge a printed list of content parts ok", async () => {
      const multimodal = scenario("multimodal");
      const printed = new Set<string>();
      const problems: string[] = [];
      for (const { id, template, tokens } of templates()) {
        for (const [engine, render] of engines) {
          const result = await render(template, { ...tokens, ...multimodal.context });
          // JSON from the JS engine, a Python dict from Jinja2.
          if (!result.ok || !(result.output.includes('"type": "image"') || result.output.includes("'type': 'image'"))) continue;
          printed.add(id);
          if (judge(multimodal, result).status === "ok") problems.push(`${id} (${engine})`);
        }
      }
      expect(problems).toEqual([]);
      expect(printed).toContain("HuggingFaceH4/zephyr-7b-beta/default");
    });

    it("include lesson conversations that render wherever a conversation of the same kind does", async () => {
      // The tools lesson teaches two calls answered at once, which these templates refuse.
      const parallelCallsRefused = ["meta-llama/Llama-3.1-8B-Instruct/default", "meta-llama/Llama-3.2-3B-Instruct/default", "meta-llama/Llama-3.3-70B-Instruct/default"];
      const conversations = LESSONS.flatMap((lesson) =>
        [{ label: lesson.id, context: lesson.context }, ...lesson.checks.map((check) => ({ label: `${lesson.id} ${check.label}`, context: check.context }))].map(
          ({ label, context }) => {
            // The lesson's own tokens belong to its exercise; each template gets its model's.
            const inputs = Object.fromEntries(Object.entries(context).filter(([key]) => !/_token$/.test(key))) as RenderContext;
            const messages = inputs.messages as Message[];
            const parallel = messages.some((m) => Array.isArray(m.tool_calls) && m.tool_calls.length > 1);
            // Compared with the examples that have the same kinds of message.
            const like = [
              messages.some((m) => m.role === "system") ? "system" : "single",
              ...(messages.some((m) => m.role === "assistant") ? ["multi_turn"] : []),
              ...(messages.some((m) => m.role === "tool" || m.tool_calls) ? ["tool_call"] : []),
            ];
            return { label, inputs, parallel, like };
          },
        ),
      );
      const problems: string[] = [];
      for (const { id, template, tokens } of templates()) {
        for (const [engine, render] of engines) {
          for (const { label, inputs, parallel, like } of conversations) {
            if (parallel && parallelCallsRefused.includes(id)) continue;
            const examples = await Promise.all(like.map((example) => render(template, { ...tokens, ...scenario(example).context })));
            if (examples.some((example) => !example.ok)) continue;
            const result = await render(template, { ...tokens, ...inputs });
            if (!result.ok) problems.push(`${id} (${engine}) / ${label}: ${result.error}`);
          }
        }
      }
      expect(problems).toEqual([]);
    });
  });

  describe("variables", () => {
    const named = (id: string) => {
      const entry = corpus.find((e) => id.startsWith(`${e.id}/`));
      const found = entry?.templates.find((t) => `${entry.id}/${t.name}` === id);
      if (!entry || !found) throw new Error(`${id} is not in the corpus`);
      return { template: found.template, tokens: entry.specialTokens };
    };

    it("do not include a macro's name or parameters", async () => {
      const own: Record<string, string[]> = {
        // Macro parameters: visible_text(content), render_content(content, …), joined_text(blocks).
        "MiniMaxAI/MiniMax-M3/default": ["content"],
        "Qwen/Qwen3.8-27B/default": ["content"],
        "zai-org/GLM-4.5/default": ["content"],
        "deepseek-ai/DeepSeek-V4.1-Flash/default": ["blocks"],
        // Also macros defined inside {% if tools %}, which Jinja2 cannot prove exist where they are called.
        "zai-org/GLM-5.3/default": ["content", "tool_to_json", "tool_references_to_response"],
      };
      const problems: string[] = [];
      for (const [id, names] of Object.entries(own)) {
        const answer = await python.variables(named(id).template);
        for (const name of names) if (answer.variables?.includes(name)) problems.push(`${id} lists ${name}`);
      }
      expect(problems).toEqual([]);
    });

    it("have their defaults found without changing the render", async () => {
      const problems: string[] = [];
      const defaulting = new Set<string>();
      for (const entry of corpus) {
        for (const { name, template } of entry.templates) {
          for (const scenario of SCENARIOS) {
            const context = { ...entry.specialTokens, ...scenario.context };
            const clean = await python.render(template, context);
            const answer = await python.variables(template, context);
            if (answer.output !== (clean.ok ? clean.output : null)) problems.push(`${entry.id}/${name}/${scenario.id}`);
            if (Object.keys(answer.defaults ?? {}).length) defaulting.add(`${entry.id}/${name}`);
          }
        }
      }
      expect(problems).toEqual([]);
      expect(defaulting.size).toBeGreaterThan(15);
    });

    it("tell Nemotron 3 Ultra's template from Nano's, whose source is nearly the same", async () => {
      const ultra = named("nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16/default").template;
      const nano = named("nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16/default").template;
      const reads = async (template: string) => (await python.variables(template)).variables ?? [];
      const ws = { ...defaultWorkspace(), vars: { medium_effort: true } };
      expect(readDifference(await reads(ultra), await reads(nano), ws)).toEqual([[{ name: "medium_effort", set: true }], []]);
      const changed = sourceDiff(ultra, nano, { ignoreComments: true }).flatMap((hunk) => (hunk.kind === "change" ? [hunk] : []));
      const lines = (parts: { value: string }[]) => parts.map((part) => part.value).join("").split("\n").filter(Boolean).length;
      expect(changed.length).toBeGreaterThan(0);
      expect(Math.max(...[changed.flatMap((h) => h.removed), changed.flatMap((h) => h.added)].map(lines))).toBeLessThan(20);
    });

    it("tell Ultra's prompts from Nano's only in some of the example conversations", async () => {
      const ultra = named("nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16/default");
      const nano = named("nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16/default");
      const outcomes: Record<string, string> = {};
      for (const scenario of SCENARIOS) {
        const [a, b] = exampleContexts(scenario, ultra.tokens, ["default", "default"], { specialTokens: nano.tokens });
        outcomes[scenario.id] = compareRenders(await python.render(ultra.template, a), await python.render(nano.template, b));
      }
      // An earlier turn's reasoning is dropped by both, but Nano keeps the line break after </think>.
      expect(outcomes).toMatchObject({ reasoning: "differ", multi_turn: "same", single: "same" });
    });

    it("render the example conversations with a tool_use template on either side, given the sample it reads", async () => {
      const id = "NousResearch/Hermes-3-Llama-3.1-8B";
      const [own, tools] = ["default", "tool_use"].map((name) => named(`${id}/${name}`));
      const failing = async (first: typeof own, second: typeof own, names: [string, string]) => {
        const ids: string[] = [];
        for (const scenario of SCENARIOS) {
          const [a, b] = exampleContexts(scenario, own.tokens, names);
          const outcome = compareRenders(await python.render(first.template, a), await python.render(second.template, b));
          if (outcome.includes("fail")) ids.push(`${scenario.id}: ${outcome}`);
        }
        return ids;
      };
      // Neither takes content as parts; nothing else may fail, for want of tools least of all.
      expect(await failing(own, tools, ["default", "tool_use"])).toEqual(["multimodal: both fail"]);
      expect(await failing(tools, own, ["tool_use", "default"])).toEqual(["multimodal: both fail"]);
      expect(await failing({ ...tools, template: `${tools.template} ` }, tools, ["tool_use", "tool_use"])).toEqual(["multimodal: both fail"]);
    });

    it("have the defaults the template gives them", async () => {
      const defaults = async (id: string, vars = {}) => {
        const { template, tokens } = named(id);
        return (await python.variables(template, { ...tokens, ...buildContext(defaultWorkspace()), ...vars })).defaults;
      };
      expect(await defaults("nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16/default")).toEqual({
        enable_thinking: { value: true },
        medium_effort: { value: false },
        truncate_history_thinking: { value: true },
      });
      expect(await defaults("meta-llama/Llama-3.1-8B-Instruct/default")).toEqual({
        date_string: { value: "26 Jul 2024" },
        tools_in_user_message: { value: true },
      });
      // Used only when no system message comes first.
      const minimax = "MiniMaxAI/MiniMax-M3/default";
      expect(await defaults(minimax)).not.toHaveProperty("model_identity");
      expect(await defaults(minimax, { messages: [{ role: "user", content: "hi" }] })).toHaveProperty("model_identity.value");
      const deepseek = "deepseek-ai/DeepSeek-V4.1-Flash/default";
      expect(await defaults(deepseek)).toMatchObject({ thinking_mode: { value: "thinking" } });
      expect(await defaults(deepseek, { enable_thinking: false })).toMatchObject({ thinking_mode: { value: "chat" } });
      // Set inside a macro.
      expect(await defaults("openai/gpt-oss-20b/default")).toMatchObject({ reasoning_effort: { value: "medium" } });
      // Assigned to another name.
      expect(await defaults("Qwen/Qwen3.8-27B/default")).toEqual({ reasoning_effort: { value: "xhigh" } });
      // The default is false, but reasoning_effort then decides.
      const granite = await defaults("ibm-granite/granite-4.2-8b/default", { reasoning_effort: "low" });
      expect(granite?.low_effort).toEqual({});
    });

    it("render with the value the Variables tab offers for them", async () => {
      // Rules a template sets on the conversation or engine limits, not on the variable's value.
      const exceptions: Record<string, string> = {
        // With thinking on, every earlier assistant reply must contain </think>.
        "NousResearch/Hermes-4.3-36B/default thinking": "both",
        // builtin_tools is read through the reject filter, which @huggingface/jinja lacks.
        "meta-llama/Llama-3.1-8B-Instruct/default builtin_tools": "hf",
        "meta-llama/Llama-3.3-70B-Instruct/default builtin_tools": "hf",
      };
      const problems: string[] = [];
      let checked = 0;
      for (const entry of corpus) {
        for (const { name, template } of entry.templates) {
          const base = { ...entry.specialTokens, ...buildContext(defaultWorkspace()) };
          const answer = await python.variables(template, base);
          const read = (answer.variables ?? []).filter((v) => !ALWAYS_PASSED.includes(v) && !/_token$/.test(v));
          for (const [engine, render] of [["jinja2", python.render], ["hf", hfEngine.render]] as const) {
            if (!(await render(template, base)).ok) continue;
            for (const variable of read) {
              const skip = exceptions[`${entry.id}/${name} ${variable}`];
              if (skip === "both" || skip === engine) continue;
              // The boolean buttons offer true and false; Set offers variableExample.
              const controls = unsetControls(variable, template, answer.defaults?.[variable]);
              const values = [...(controls.toggle ? [true, false] : []), ...(controls.set ? [controls.set.value] : [])];
              for (const value of values) {
                checked++;
                const result = await render(template, { ...base, [variable]: value });
                if (!result.ok) problems.push(`${entry.id}/${name} (${engine}) ${variable}=${JSON.stringify(value)}: ${result.error}`);
              }
            }
          }
        }
      }
      expect(problems).toEqual([]);
      expect(checked).toBeGreaterThan(100);
    });
  });
});
