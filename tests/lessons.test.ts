import { afterAll, describe, expect, it } from "vitest";
import type { Engine, RenderContext } from "../src/engines/types";
import { LESSONS } from "../src/lessons";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

const engines: [string, Engine][] = [
  ["jinja2", python],
  ["hf", hfEngine],
];

/** Renders and returns the output, failing with the engine's error and the template when the render fails. */
async function output(engine: Engine, template: string, context: RenderContext): Promise<string> {
  const result = await engine.render(template, context);
  if (!result.ok) throw new Error(`${engine.id} failed: ${result.error}\n--- template ---\n${template}`);
  return result.output;
}

/** The fenced `jinja` examples of a lesson body. */
function jinjaExamples(body: string): string[] {
  return [...body.matchAll(/```jinja\n([\s\S]*?)\n```/g)].map((match) => match[1]);
}

describe("lesson list", () => {
  it("has 8 lessons with unique kebab-case ids", () => {
    expect(LESSONS).toHaveLength(8);
    const ids = LESSONS.map((lesson) => lesson.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it.each(LESSONS.map((lesson) => [lesson.id, lesson] as const))("%s is complete", (_id, lesson) => {
    for (const text of [lesson.title, lesson.summary, lesson.body, lesson.task, lesson.starter, lesson.solution]) {
      expect(text.trim()).not.toBe("");
    }
    expect(lesson.target).not.toBe("");
    expect(lesson.starter).not.toBe(lesson.solution);
    expect(lesson.hints.length).toBeGreaterThanOrEqual(2);
    expect(lesson.hints.length).toBeLessThanOrEqual(4);
    expect(lesson.checks.length).toBeGreaterThanOrEqual(1);
    expect(lesson.checks.length).toBeLessThanOrEqual(2);
    const labels = lesson.checks.map((check) => check.label);
    expect(new Set(labels).size).toBe(labels.length);
    expect(jinjaExamples(lesson.body).length).toBeGreaterThanOrEqual(1);
    // Every opened code fence is closed.
    expect((lesson.body.match(/^```/gm) ?? []).length % 2).toBe(0);
    // A template that just prints the target must fail a check, or the checks add nothing.
    expect(lesson.checks.some((check) => check.target !== lesson.target)).toBe(true);
  });

  it.each(LESSONS.map((lesson) => [lesson.id, lesson] as const))(
    "%s keeps to what both engines support",
    (_id, lesson) => {
      for (const template of [lesson.starter, lesson.solution]) {
        expect(template).not.toMatch(/\{%-?\s*(end)?(generation|raw|include)\b/);
        expect(template).not.toMatch(/\bdict\s*\(/);
      }
    },
  );
});

describe.each(engines)("lessons (%s)", (_name, engine) => {
  describe.each(LESSONS.map((lesson) => [lesson.id, lesson] as const))("%s", (_id, lesson) => {
    it("solution renders the target", async () => {
      expect(await output(engine, lesson.solution, lesson.context)).toBe(lesson.target);
    });

    it.each(lesson.checks.map((check) => [check.label, check] as const))(
      "solution passes the check %s",
      async (_label, check) => {
        expect(await output(engine, lesson.solution, check.context)).toBe(check.target);
      },
    );

    it("starter renders without error and misses the target", async () => {
      const result = await engine.render(lesson.starter, lesson.context);
      if (!result.ok) throw new Error(`${engine.id} failed on the starter: ${result.error}`);
      expect(result.output).not.toBe(lesson.target);
    });

    it("starter also renders the check inputs without error", async () => {
      for (const check of lesson.checks) await output(engine, lesson.starter, check.context);
    });
  });

  it("the guard-rails solution raises on an unsupported role", async () => {
    const lesson = LESSONS.find((candidate) => candidate.id === "system-prompts-and-guard-rails")!;
    const result = await engine.render(lesson.solution, {
      ...lesson.context,
      messages: [
        { role: "user", content: "Hi" },
        { role: "tool", content: "42" },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Unsupported role: tool");
  });

  it("the single-BOS starter really emits one BOS per message", async () => {
    const lesson = LESSONS.find((candidate) => candidate.id === "double-bos-and-generation-mask")!;
    const bos = String(lesson.context.bos_token);
    const messages = lesson.context.messages as unknown[];
    expect((await output(engine, lesson.starter, lesson.context)).split(bos).length - 1).toBe(messages.length);
    expect(lesson.target.split(bos).length - 1).toBe(1);
  });
});

// The examples in the lesson bodies are shown to learners as working Jinja, so they have to
// compile and render under the transformers environment. Several are fragments meant to sit
// inside the messages loop, so each one is rendered once per message with `message` set.
// Real Jinja2 is the reference here: the JavaScript engine treats `{% generation %}` in its own way.
describe("examples in lesson bodies (jinja2)", () => {
  it.each(LESSONS.map((lesson) => [lesson.id, lesson] as const))("%s", async (_id, lesson) => {
    for (const example of jinjaExamples(lesson.body)) {
      for (const message of lesson.context.messages as unknown[]) {
        await output(python, example, { ...lesson.context, message });
      }
    }
  });
});
