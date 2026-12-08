import { afterAll, describe, expect, it } from "vitest";
import { SCENARIOS } from "../src/core/analyze/scenarios";
import { buildTemplate, FAMILIES, type BuilderOptions } from "../src/core/builder";
import { analyze, tracedRender } from "../src/core/trace";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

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
