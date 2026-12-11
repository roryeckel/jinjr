/**
 * Runs the tracer over the chat templates of popular models (downloaded by
 * `pnpm corpus`). For every template and scenario that renders, the trace must
 * reproduce the clean output exactly.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { SAMPLE_DOCUMENT, SCENARIOS } from "../src/core/analyze/scenarios";
import { inputsForTemplate } from "../src/core/examples";
import type { NamedTemplate } from "../src/core/hub";
import { buildContext, defaultWorkspace, type Workspace } from "../src/core/workspace";
import { analyze, tracedRender } from "../src/core/trace";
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
});
