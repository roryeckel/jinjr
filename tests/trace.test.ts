import { afterAll, describe, expect, it } from "vitest";
import { lex } from "../src/core/lexer";
import { tracedRender } from "../src/core/trace";
import type { Engine } from "../src/engines/types";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

const CHATML = `{%- for message in messages %}
    {{- '<|im_start|>' + message['role'] + '\\n' + message['content'] + '<|im_end|>' + '\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}`;

const messages = [
  { role: "system", content: "Be brief." },
  { role: "user", content: "Hi" },
];

const engines: [string, Engine][] = [
  ["jinja2", python],
  ["hf", hfEngine],
];

describe.each(engines)("tracedRender (%s)", (_name, engine) => {
  it("maps output back to template segments", async () => {
    const result = await tracedRender(engine, CHATML, { messages, add_generation_prompt: true });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe(
      "<|im_start|>system\nBe brief.<|im_end|>\n<|im_start|>user\nHi<|im_end|>\n<|im_start|>assistant\n",
    );
    const trace = result.trace!;
    expect(trace.untraced).toEqual([]);
    const segments = lex(CHATML).segments;
    const spans = trace.spans.map((s) => ({
      src: CHATML.slice(segments[s.seg].start, segments[s.seg].start + 14),
      out: result.output.slice(s.start, s.end),
      loop: s.loops.map((l) => l.index),
    }));
    expect(spans).toEqual([
      { src: "{{- '<|im_star", out: "<|im_start|>system\nBe brief.<|im_end|>\n", loop: [0] },
      { src: "{{- '<|im_star", out: "<|im_start|>user\nHi<|im_end|>\n", loop: [1] },
      { src: "{{- '<|im_star", out: "<|im_start|>assistant\n", loop: [] },
    ]);
    expect(trace.iterations.get(0)).toBe(2);
  });

  it("records which branches ran", async () => {
    const template = "{% if tools %}T{% elif add_generation_prompt %}G{% else %}N{% endif %}";
    const result = await tracedRender(engine, template, { messages: [], add_generation_prompt: true });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("G");
    const hit = [...result.trace!.branchHits.keys()].map((tag) => {
      const seg = lex(template).segments[tag];
      return template.slice(seg.start, seg.end);
    });
    expect(hit).toEqual(["{% elif add_generation_prompt %}"]);
  });

  it("falls back when a captured block is post-processed", async () => {
    const template = "{% set body %}  {{ messages[0].content }}  {% endset %}[{{ body | trim }}]";
    const result = await tracedRender(engine, template, { messages });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("[Be brief.]");
    expect(result.trace?.untraced).toContain("set");
    expect(result.trace?.spans.map((s) => result.output.slice(s.start, s.end))).toEqual(["[", "Be brief.", "]"]);
  });

  it("does not report a branch that only ran because of its own markers", async () => {
    // With markers inside the capture, an empty `c` is no longer empty and `{% if c %}` runs.
    const template = "{% for m in messages %}{% set c %}{{ m.content }}{% endset %}{% if c %}{{ c }}{% endif %}{% endfor %}";
    const result = await tracedRender(engine, template, { messages: [{ role: "user", content: "" }] });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("");
    const ifTag = lex(template).segments.findIndex((seg) => seg.kind === "stmt" && seg.name === "if");
    expect(result.trace!.branchHits.get(ifTag) ?? 0).toBe(0);
    expect(result.trace!.untraced).toContain("set");

    // The same template keeps its full trace when the capture is not empty.
    const filled = await tracedRender(engine, template, { messages: [{ role: "user", content: "Hi" }] });
    if (!filled.ok) throw new Error(filled.error);
    expect(filled.output).toBe("Hi");
    expect(filled.trace!.untraced).toEqual([]);
    expect(filled.trace!.branchHits.get(ifTag)).toBe(1);
  });

  it("traces through macros", async () => {
    const template =
      "{% macro turn(m) %}<{{ m.role }}>{{ m.content }}{% endmacro %}{% for m in messages %}{{ turn(m) }}\n{% endfor %}";
    const result = await tracedRender(engine, template, { messages });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("<system>Be brief.\n<user>Hi\n");
    const trace = result.trace!;
    expect(trace.untraced).toEqual([]);
    const inner = trace.spans.filter((s) => s.parent !== null);
    expect(inner.map((s) => result.output.slice(s.start, s.end))).toEqual([
      "<", "system", ">", "Be brief.", "<", "user", ">", "Hi",
    ]);
    expect(inner[4].loops.map((l) => l.index)).toEqual([1]);
  });

  it("returns engine errors unchanged", async () => {
    const result = await tracedRender(engine, "{{ raise_exception('Only user turns') }}", { messages });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("Only user turns");
  });
});

describe("jinja2 reference engine", () => {
  it("tracks generation blocks", async () => {
    const template = "{% for m in messages %}{% generation %}{{ m.content }}{% endgeneration %}|{% endfor %}";
    const result = await tracedRender(python, template, { messages });
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("Be brief.|Hi|");
    expect(result.trace!.generation).toEqual([
      [0, 9],
      [10, 12],
    ]);
  });

  it("keeps raw blocks intact", async () => {
    const result = await tracedRender(python, "a {% raw %}{{ x }} {%+ endraw %} b", {});
    if (!result.ok) throw new Error(result.error);
    expect(result.output).toBe("a {{ x }}  b");
    expect(result.trace).not.toBeNull();
  });

  it("reports the template line of an error", async () => {
    const result = await python.render("line one\n{% if true %}\n{{ raise_exception('boom') }}\n{% endif %}", {});
    expect(result).toMatchObject({ ok: false, error: "boom", kind: "TemplateError", line: 3 });
    const syntax = await python.render("ok\n{% if %}", {});
    expect(syntax).toMatchObject({ ok: false, kind: "TemplateSyntaxError", line: 2 });
  });

  it("lists the variables a template reads", async () => {
    const found = await python.variables(
      "{% for m in messages %}{{ m.x }}{% endfor %}{{ bos_token }}{% if enable_thinking %}{{ raise_exception('x') }}{% endif %}",
    );
    expect(found.variables).toEqual(["bos_token", "enable_thinking", "messages"]);
  });

  it("drops None keys and aliases reasoning like transformers", async () => {
    const template = "{{ messages[0].reasoning_content }}|{{ messages[0].thinking }}|{{ 'content' in messages[0] }}";
    const result = await python.render(template, { messages: [{ role: "assistant", content: null, reasoning: "hm" }] });
    expect(result).toEqual({ ok: true, output: "hm|hm|False" });
  });

  it("continues the final message", async () => {
    const context = { messages: [...messages, { role: "assistant", content: "Sure, " }] };
    const result = await python.renderContinue(CHATML, context);
    expect(result).toMatchObject({ ok: true });
    if (result.ok) expect(result.output.endsWith("<|im_start|>assistant\nSure, ")).toBe(true);
  });
});
