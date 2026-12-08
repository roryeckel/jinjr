import { describe, expect, it } from "vitest";
import { deadSegments, unseenCaptures } from "../src/core/coverage";
import { analyze, tracedRender } from "../src/core/trace";
import { hfEngine } from "./helpers/engines";

/** Source text of the segments the coverage calls dead, and of those it cannot judge. */
async function coverage(template: string, context: Record<string, unknown>) {
  const analysis = analyze(template);
  const result = await tracedRender(hfEngine, template, context, analysis);
  if (!result.ok || !result.trace) throw new Error("expected a traced render");
  const source = (index: number) => template.slice(analysis.lexed.segments[index].start, analysis.lexed.segments[index].end);
  return {
    output: result.output,
    untraced: result.trace.untraced,
    dead: [...deadSegments(analysis, result.trace)].map(source),
    unseen: [...unseenCaptures(analysis, result.trace)].map(source),
  };
}

describe("coverage", () => {
  it("marks a branch that was not taken", async () => {
    const found = await coverage("{% if tools %}T{% else %}N{% endif %}", {});
    expect(found.output).toBe("N");
    // A tag is judged with the code around it; what it guards is what did not run.
    expect(found.dead).toEqual(["T"]);
    expect(found.unseen).toEqual([]);
  });

  it("does not call code dead when its capture never reached the prompt", async () => {
    // The branch inside the capture runs, but `note` is never printed, so no marker of it is in the output.
    const template = "{% set note %}{% if messages %}has messages{% else %}empty{% endif %}{% endset %}done";
    const found = await coverage(template, { messages: [{ role: "user", content: "Hi" }] });
    expect(found.output).toBe("done");
    expect(found.untraced).toEqual([]);
    expect(found.dead).toEqual([]);
    expect(found.unseen).toEqual(["{% if messages %}", "has messages", "{% else %}", "empty", "{% endif %}"]);
  });

  it("still judges a capture that was printed", async () => {
    const template = "{% set note %}{% if messages %}has messages{% else %}empty{% endif %}{% endset %}{{ note }}";
    const found = await coverage(template, { messages: [{ role: "user", content: "Hi" }] });
    expect(found.output).toBe("has messages");
    expect(found.unseen).toEqual([]);
    expect(found.dead).toEqual(["empty"]);
  });

  it("calls an unprinted capture dead when the code around it did not run", async () => {
    const template = "{% if tools %}{% set note %}{% if messages %}a{% endif %}{% endset %}{% endif %}done";
    const found = await coverage(template, { messages: [] });
    expect(found.dead).toContain("{% if messages %}");
    expect(found.dead).toContain("a");
    expect(found.unseen).toEqual([]);
  });
});
