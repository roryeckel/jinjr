import { afterAll, describe, expect, it } from "vitest";
import { SAMPLE_TOOL_CALL, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { buildTemplate, FAMILIES, type BuilderOptions } from "../src/core/builder";
import { analyze, tracedRender } from "../src/core/trace";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

const parts = (text: string) => [{ type: "text", text }];
const call = (id: string, city: string) => ({ id, type: "function", function: { name: "get_weather", arguments: { city } } });

/**
 * Conversations a template built with the right options must render: unlike the
 * Matrix's scenarios, which may fail, these must succeed on both engines and
 * show every text they hold.
 */
const system = (o: BuilderOptions) => (o.system === "reject" ? [] : [{ role: "system", content: parts("Answer in one word.") }]);
const systemText = (o: BuilderOptions) => (o.system === "reject" ? [] : ["Answer in one word."]);

const MUST_RENDER: { id: string; applies(o: BuilderOptions): boolean; context(o: BuilderOptions): Record<string, unknown>; texts(o: BuilderOptions): string[] }[] = [
  {
    id: "every message as content parts, without tools",
    applies: (o) => o.contentParts && !o.tools,
    context: (o) => ({
      messages: [...system(o), { role: "user", content: parts("Weather in Lisbon?") }, { role: "assistant", content: parts("Sunny.") }, { role: "user", content: parts("Thanks") }],
      add_generation_prompt: true,
    }),
    texts: (o) => [...systemText(o), "Weather in Lisbon?", "Sunny.", "Thanks"],
  },
  {
    id: "every message as content parts",
    applies: (o) => o.contentParts && o.tools,
    context: (o) => ({
      messages: [
        ...system(o),
        { role: "user", content: parts("Weather in Lisbon?") },
        { role: "assistant", content: "", tool_calls: [SAMPLE_TOOL_CALL] },
        { role: "tool", tool_call_id: SAMPLE_TOOL_CALL.id, content: parts("Sunny all day") },
        { role: "assistant", content: parts("Sunny.") },
        { role: "user", content: parts("Thanks") },
      ],
      tools: [WEATHER_TOOL],
      add_generation_prompt: true,
    }),
    texts: (o) => [...systemText(o), "Weather in Lisbon?", "Sunny all day", "Sunny.", "Thanks"],
  },
  {
    id: "parallel tool calls",
    applies: (o) => o.tools,
    context: () => ({
      messages: [
        { role: "user", content: "Is Paris or Oslo warmer?" },
        { role: "assistant", content: "", tool_calls: [call("pAr15Wx01", "Paris"), call("o5L0qTz02", "Oslo")] },
        { role: "tool", tool_call_id: "pAr15Wx01", content: "cloudy, 18 degrees" },
        { role: "tool", tool_call_id: "o5L0qTz02", content: "clear, 9 degrees" },
        { role: "assistant", content: "Paris is warmer." },
        { role: "user", content: "Thanks" },
      ],
      tools: [WEATHER_TOOL],
      add_generation_prompt: true,
    }),
    texts: () => ["cloudy, 18 degrees", "clear, 9 degrees", "Paris is warmer.", "Thanks"],
  },
];

function* allOptions(): Generator<BuilderOptions> {
  for (const family of FAMILIES)
    for (const bos of [false, true])
      for (const system of ["native", "merge", "reject"] as const)
        for (const tools of [false, true])
          for (const reasoning of ["none", "last", "all"] as const)
            for (const strictAlternation of [false, true])
              yield {
                family: family.id, bos, system, tools, reasoning, strictAlternation,
                // Half of the combinations handle content parts.
                contentParts: (Number(bos) + Number(tools) + Number(strictAlternation)) % 2 === 0,
                generationPrompt: true,
                defaultSystem: system === "reject" ? "" : "Be kind.",
              };
}

describe("template builder", () => {
  it("renders the same on both engines for every option combination", async () => {
    const problems: string[] = [];
    let rendered = 0;
    for (const options of allOptions()) {
      const template = buildTemplate(options);
      const analysis = analyze(template);
      const tokens = FAMILIES.find((f) => f.id === options.family)!.tokens;
      for (const scenario of SCENARIOS) {
        const context = { ...tokens, ...scenario.context };
        const label = `${JSON.stringify(options)} / ${scenario.id}`;
        const reference = await tracedRender(python, template, context, analysis);
        const js = await hfEngine.render(template, context);
        if (reference.ok !== js.ok) problems.push(`${label}: engines disagree on success`);
        if (!reference.ok) {
          if (reference.kind !== "TemplateError") problems.push(`${label}: ${reference.kind} ${reference.error}`);
          continue;
        }
        rendered++;
        // Printing a raw list differs between Python and JavaScript; only templates that handle parts are compared.
        const comparable = options.contentParts || scenario.id !== "multimodal";
        if (comparable && js.ok && js.output !== reference.output) problems.push(`${label}: outputs differ`);
        if (options.contentParts && scenario.id === "multimodal" && !reference.output.includes(scenario.probes[0].text)) {
          problems.push(`${label}: text part missing`);
        }
        if (!reference.trace || reference.trace.untraced.length) problems.push(`${label}: not fully traced`);
      }
      for (const conversation of MUST_RENDER.filter((c) => c.applies(options))) {
        const context = { ...tokens, ...conversation.context(options) };
        const label = `${JSON.stringify(options)} / ${conversation.id}`;
        const reference = await tracedRender(python, template, context, analysis);
        const js = await hfEngine.render(template, context);
        if (!reference.ok || !js.ok) {
          problems.push(`${label}: ${reference.ok ? "" : `jinja2 ${reference.error}`} ${js.ok ? "" : `hf ${js.error}`}`);
          continue;
        }
        rendered++;
        if (js.output !== reference.output) problems.push(`${label}: outputs differ`);
        if (/['"]type['"]\s*:\s*['"]text['"]/.test(reference.output)) problems.push(`${label}: content parts printed as data`);
        for (const text of conversation.texts(options)) if (!reference.output.includes(text)) problems.push(`${label}: ${text} missing`);
        if (!reference.trace || reference.trace.untraced.length) problems.push(`${label}: not fully traced`);
      }
    }
    expect(problems.slice(0, 8)).toEqual([]);
    expect(rendered).toBeGreaterThan(1500);
  });

  it("supports what it says it supports", async () => {
    const template = buildTemplate({
      family: "chatml", bos: false, system: "native", defaultSystem: "", tools: true, reasoning: "last",
      generationPrompt: true, strictAlternation: false, contentParts: true,
    });
    for (const id of ["system", "multi_turn", "tools", "tool_call"]) {
      const scenario = SCENARIOS.find((s) => s.id === id)!;
      const result = await python.render(template, scenario.context);
      if (!result.ok) throw new Error(`${id}: ${result.error}`);
      for (const probe of scenario.probes) expect(result.output, `${id}: ${probe.label}`).toContain(probe.text);
    }
  });
});
