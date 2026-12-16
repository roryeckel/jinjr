/**
 * Which inputs a template reads (src/engines/template_variables.py, through
 * real Jinja2), and the value the Variables tab offers for each.
 */
import { afterAll, describe, expect, it } from "vitest";
import { comparedLiterals, unsetControls, variableExample, variableKind } from "../src/core/analyze/variables";
import { createPythonEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

const reads = async (template: string) => {
  const answer = await python.variables(template);
  if (!answer.ok) throw new Error(answer.error);
  return answer.variables;
};

describe("the inputs a template reads", () => {
  it("leave out a macro's parameters, even when the name is set elsewhere later", async () => {
    const template =
      "{% macro text_of(content) %}{{ content if content is string else '' }}{% endmacro %}" +
      "{% for m in messages %}{% if m.content %}{% set content = text_of(m.content) %}{% endif %}{{ content }}{% endfor %}";
    expect(await reads(template)).toEqual(["messages"]);
  });

  it("leave out a macro defined inside a block and called after it", async () => {
    const template = "{% if tools %}{% macro show(t) %}{{ t.name }}{% endmacro %}{% endif %}{% for t in tools or [] %}{{ show(t) }}{% endfor %}";
    expect(await reads(template)).toEqual(["tools"]);
  });

  it("leave out a call block's parameters", async () => {
    const template = "{% macro each(items) %}{% for i in items %}{{ caller(i) }}{% endfor %}{% endmacro %}{% call(part) each(messages) %}{{ part.content }}{% endcall %}";
    expect(await reads(template)).toEqual(["messages"]);
  });

  it("still list a name a macro takes as a parameter when the template also reads it outside", async () => {
    const template = "{% macro f(content) %}{{ content }}{% endmacro %}{{ f(messages) }}{{ content }}";
    expect(await reads(template)).toEqual(["content", "messages"]);
  });

  it("still list a name a macro's default value reads", async () => {
    expect(await reads("{% macro f(x=default_text) %}{{ x }}{% endmacro %}{{ f() }}")).toEqual(["default_text"]);
  });

  it("leave out a name a macro's default takes from an earlier parameter", async () => {
    // Defaults run when the macro is called, with the parameters before them bound.
    const template = "{% macro show(content, text=content | trim) %}{{ text }}{% endmacro %}{% if messages %}{% set content = 'a' %}{% endif %}{{ content }}{{ show('b') }}";
    expect(await reads(template)).toEqual(["messages"]);
  });

  it("still list an input that a macro's body sets for itself", async () => {
    // What a macro sets, loops over or defines stays inside it; the template's own read is an input.
    for (const template of [
      "{% macro f() %}{% set enable_thinking = true %}{% endmacro %}{{ f() }}{{ enable_thinking }}",
      "{% macro f() %}{% for enable_thinking in [1] %}{% endfor %}{% endmacro %}{{ f() }}{{ enable_thinking }}",
      "{% macro f() %}{% macro enable_thinking() %}{% endmacro %}{% endmacro %}{{ f() }}{{ enable_thinking }}",
    ]) {
      expect(await reads(template), template).toEqual(["enable_thinking"]);
    }
  });
});

describe("the defaults a template gives its inputs", () => {
  /** The defaults a render with `context` uses; checks that looking for them leaves the output alone. */
  const defaults = async (template: string, context: Record<string, unknown> = {}) => {
    const answer = await python.variables(template, context);
    if (!answer.ok) throw new Error(answer.error);
    const clean = await python.render(template, context);
    expect(answer.output, template).toBe(clean.ok ? clean.output : null);
    return answer.defaults;
  };

  it("are found however the template writes them", async () => {
    for (const template of [
      "{% set x = x if x is defined else True %}{{ x }}",
      "{% set x = True if x is not defined else x %}{{ x }}",
      "{% set x = x if x is not undefined else True %}{{ x }}",
      "{% set x = x | default(true) %}{{ x }}",
      "{% set x = x | d(true) %}{{ x }}",
      "{% if x is not defined %}{% set x = true %}{% endif %}{{ x }}",
      "{% if not x is defined %}{% set x = true %}{% endif %}{{ x }}",
      "{% if x is undefined or x is none %}{% set x = true %}{% endif %}{{ x }}",
      "{% if x is defined %}{{ x }}{% else %}{% set x = true %}{% endif %}{{ x }}",
      "{% set resolved = x | default(true) %}{{ resolved }}",
      "{% if x is undefined %}{% set x = x or true %}{% endif %}{{ x }}",
      "{% if y %}a{% elif x is defined %}b{% else %}{% set x = true %}{% endif %}{{ x }}",
      "{% if y %}a{% elif x is not defined %}{% set x = true %}{% endif %}{{ x }}",
      "{% set x = x or true %}{{ x }}",
      "{% if not x %}{% set x = true %}{% endif %}{{ x }}",
      "{% set resolved = x or true %}{{ resolved }}",
      "{{ x or y or true }}",
    ]) {
      expect(await defaults(template), template).toEqual({ x: { value: true } });
      expect(await defaults(template, { x: false }), template).toEqual({});
    }
  });

  it("keep values of every JSON type", async () => {
    for (const value of ["none", "[]", "{'a': [1, 2.5]}", "'é'"]) {
      const [found] = Object.values((await defaults(`{{ x | default(${value}) }}`))!);
      expect(found, value).toEqual({ value: { none: null, "[]": [], "{'a': [1, 2.5]}": { a: [1, 2.5] }, "'é'": "é" }[value] });
    }
  });

  it("are the value before a later filter, which is what a caller would pass", async () => {
    expect(await defaults("{% set x = x | default('off') | upper %}{{ x }}")).toEqual({ x: { value: "off" } });
  });

  it("follow the other inputs", async () => {
    const template = "{% if mode is not defined %}{% set mode = 'chat' if fast else 'thinking' %}{% endif %}{{ mode }}";
    expect(await defaults(template)).toEqual({ mode: { value: "thinking" } });
    expect(await defaults(template, { fast: true })).toEqual({ mode: { value: "chat" } });
  });

  it("are found inside macros, and left out when the render does not reach them", async () => {
    const template = "{% macro f() %}{% if x is not defined %}{% set x = 'me' %}{% endif %}{{ x }}{% endmacro %}{% if go %}{{ f() }}{% endif %}";
    expect(await defaults(template, { go: true })).toEqual({ x: { value: "me" } });
    expect(await defaults(template)).toEqual({});
  });

  it("have no value when the template then sets another", async () => {
    const template = "{% set low = low if low is defined else false %}{% if effort %}{% set low = effort == 'low' %}{% endif %}{{ low }}";
    expect(await defaults(template, { effort: "low" })).toEqual({ low: {} });
    expect(await defaults(template, { effort: "high" })).toEqual({ low: { value: false } });
    expect(await defaults("{% set x = x | default('a') %}{% set x %}b{% endset %}{{ x }}")).toEqual({ x: {} });
    expect(await defaults("{% set x = x | default('a') %}{% set x, y = 'b', 'c' %}{{ x }}")).toEqual({ x: {} });
  });

  it("have no value when JSON cannot hold it", async () => {
    expect(await defaults("{% set x = x | default(namespace(a=1)) %}{{ x.a }}")).toEqual({ x: {} });
  });

  it("leave out what is only assigned, or stays undefined", async () => {
    expect(await defaults("{{ x }}{% set x = 1 %}{{ x }}")).toEqual({});
    expect(await defaults("{{ x | default(y) }}")).toEqual({});
    expect(await defaults("{% if x is defined and x is false %}off{% endif %}")).toEqual({});
  });

  it("do not mistake a macro's parameter or a loop's own name for the input", async () => {
    for (const template of [
      "{{ x }}{% macro f(x) %}{{ x | default('p') }}{% endmacro %}{{ f() }}",
      "{{ x }}{% for x in [1] %}{{ x | default('p') }}{% endfor %}",
      "{{ x }}{% with (x, y) = (missing, 2) %}{{ x | default('p') }}{% endwith %}",
      "{{ x }}{% with x = none %}{{ x | default('p') }}{% endwith %}",
      "{{ x }}{% macro f() %}{% set x = 1 %}{{ x | default('p') }}{% endmacro %}{{ f() }}",
    ]) {
      expect(await defaults(template), template).toEqual({});
    }
  });

  it("are only those given because the variable was undefined", async () => {
    // Already set by the template when the filter runs.
    expect(await defaults("{{ x }}{% set x = 1 %}{{ x | default(2) }}")).toEqual({});
    // Set whether or not x was passed.
    expect(await defaults("{% if on or x is defined %}{% set x = 'forced' %}{% endif %}{{ x }}", { on: true })).toEqual({});
    expect(await defaults("{% if on or x is undefined %}{% set x = 'forced' %}{% endif %}{{ x }}", { on: true })).toEqual({});
    expect(await defaults("{{ x if x is defined and on else 'fallback' }}")).toEqual({});
    expect(await defaults("{% if true or x is undefined %}{% set x = 3 %}{% endif %}{{ x }}")).toEqual({});
    expect(await defaults("{{ x if x is defined and false else 3 }}")).toEqual({});
    expect(await defaults("{% if x is undefined or 1 == 1 %}{% set x = 3 %}{% endif %}{{ x }}")).toEqual({});
    // Only the whole chain gives a value.
    expect(await defaults("{% set x = x or '' or y %}{{ x }}", { y: "yes" })).toEqual({ x: { value: "yes" } });
    expect(await defaults("{{ x or '' or y }}", { y: "yes" })).toEqual({});
    // Undefined, but a field of the message and not the input.
    const field = "{{ mode }}{% for m in messages %}{% set mode = m.mode %}{{ mode | default('chat') }}{% endfor %}";
    expect(await defaults(field, { messages: [{ role: "user", content: "hi" }] })).toEqual({});
    // The second assignment holds a default, but takes the other branch.
    const twice = "{% set x = x | default(true) %}{% set x = false if on else x | default(true) %}{{ x }}";
    expect(await defaults(twice, { on: true })).toEqual({ x: {} });
    expect(await defaults(twice)).toEqual({ x: { value: true } });
    // A condition, not a value for x; and text around x, not x.
    expect(await defaults("{{ 'on' if x or messages else 'off' }}{{ 'Effort: ' + x if x is defined else 'none' }}")).toEqual({});
  });

  it("are not changed by assignments that stay in a scope further in", async () => {
    for (const [open, close] of [
      ["{% set s %}", "{% endset %}"],
      ["{% block b %}", "{% endblock %}"],
      ["{% for i in [1] %}", "{% endfor %}"],
      ["{% macro f() %}", "{% endmacro %}{{ f() }}"],
      ["{% filter upper %}", "{% endfilter %}"],
      ["{% autoescape false %}", "{% endautoescape %}"],
    ]) {
      const template = `{% set x = x | default(1) %}${open}{% set x = 2 %}{{ x }}${close}{{ x }}`;
      expect(await defaults(template), template).toEqual({ x: { value: 1 } });
    }
  });

  it("are found after an assignment that did not run", async () => {
    for (const [open, close] of [
      ["{% macro f() %}", "{% endmacro %}{{ f() }}"],
      ["{% for i in [1] %}", "{% endfor %}"],
      ["{% with %}", "{% endwith %}"],
    ]) {
      const template = `{{ x }}${open}{% if flag %}{% set x = 1 %}{% endif %}{{ x | default(2) }}${close}`;
      expect(await defaults(template), template).toEqual({ x: { value: 2 } });
    }
  });

  it("have no value when JSON or JavaScript would change it", async () => {
    expect(await defaults("{{ x | default({1: 'a', '1': 'b'}) }}")).toEqual({ x: {} });
    expect(await defaults("{{ x | default({'1': 'a'}) }}{{ x | default({1: 'a'}) }}")).toEqual({ x: {} });
    expect(await defaults("{{ x | default(9007199254740993) }}")).toEqual({ x: {} });
    expect(await defaults("{{ x | default(1.0) }}")).toEqual({ x: {} });
    expect(await defaults("{{ x | default(0.5) }}")).toEqual({ x: { value: 0.5 } });
  });

  it("come from the same render as the prompt, continue_final_message included", async () => {
    const template = "{{ x | default(messages[-1].content | length) }}:{{ messages[-1].content }}";
    const context = { messages: [{ role: "assistant", content: "hi" }] };
    const answer = await python.variables(template, context, true);
    expect(answer.output).toBe("29:hi");
    expect(answer.defaults).toEqual({ x: { value: 29 } });
    // Refused before the template runs.
    expect((await python.variables("{{ x | default(1) }}", {}, true)).defaults).toEqual({});
  });

  it("are noted without the template being able to see it", async () => {
    const template = "{% if jinjr_note is defined %}{{ x | default(1) }}{% endif %}{% set jinjr_note = 1 %}{{ y | default(2) }}";
    expect(await defaults(template)).toEqual({ y: { value: 2 } });
  });

  it("leave the arguments a macro accepts alone", async () => {
    for (const name of ["kwargs", "varargs", "caller"]) {
      const template = `{{ ${name} }}{% macro f() %}{% set ${name} = 1 %}{% endmacro %}{{ f(${name === "varargs" ? "1" : "a=1"}) }}{{ x | default(1) }}`;
      expect(await defaults(template), template).toEqual({});
    }
  });

  it("have no value when it is too long to show, however small the template keeps it", async () => {
    expect(await defaults("{{ x | default('a' * 30000) | length }}")).toEqual({ x: {} });
    // 2^40 items written out, but only 40 lists.
    const shared = "{% set ns = namespace(a=1) %}{% for i in range(40) %}{% set ns.a = [ns.a, ns.a] %}{% endfor %}{% set x = x | default(ns.a) %}ok";
    expect(await defaults(shared)).toEqual({ x: {} });
  });

  it("do not take long to find when a long one is given in a loop", async () => {
    const template = "{% for i in range(50000) %}{% set y = x | default(messages) %}{% endfor %}ok";
    const start = Date.now();
    expect(await defaults(template, { messages: [{ role: "user", content: "a".repeat(30_000) }] })).toEqual({ x: {} });
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it("answer with the error when the template does not parse", async () => {
    expect(await python.variables("{% if", {})).toMatchObject({ ok: false });
  });

  it("still count when the render fails after them", async () => {
    expect(await defaults("{% set x = x | default(true) %}{{ raise_exception('no') }}")).toEqual({ x: { value: true } });
  });

  it("are not looked for without inputs, and never include what transformers always passes", async () => {
    expect((await python.variables("{{ x | default(1) }}")).defaults).toEqual({});
    expect(await defaults("{{ tools | default([]) }}{% if not add_generation_prompt is defined %}{% set add_generation_prompt = false %}{% endif %}")).toEqual({});
  });
});

describe("the value the Variables tab offers", () => {
  it("is a value the template compares the variable against", () => {
    const deepseek = `{%- if thinking_mode not in ["chat", "thinking"] -%}{{ raise_exception("bad") }}{%- endif -%}`;
    const minimax = `{%- if thinking_mode == "enabled" -%}on{%- elif thinking_mode == "disabled" -%}off{%- endif -%}`;
    expect(variableExample("thinking_mode", deepseek)).toBe("chat");
    expect(variableExample("thinking_mode", minimax)).toBe("enabled");
    expect(comparedLiterals("mode", "{{ 'b' != mode }}{% if mode == 'a' %}{% endif %}{% if mode in ('c', 'd') %}{% endif %}")).toEqual(["b", "a", "c"]);
    // Attributes and longer names that end in the same word are not the variable.
    expect(comparedLiterals("mode", "{% if m.mode == 'x' or effective_mode == 'y' %}{% endif %}")).toEqual([]);
  });

  it("is joined, never replaced, by what the template's default suggests", () => {
    const tested = "{% set x = x if x is defined else V %}";
    expect(unsetControls("x", tested)).toEqual({ toggle: true });
    expect(unsetControls("x", tested, { value: true })).toEqual({ toggle: true });
    expect(unsetControls("x", tested, { value: "false" })).toEqual({ toggle: true, set: { value: "false" } });
    expect(unsetControls("x", "{{ x | default('a') }}", { value: "a" })).toEqual({ toggle: false, set: { value: "a" } });
    expect(unsetControls("x", "{{ x | default(true) }}", { value: true })).toEqual({ toggle: true, set: { value: null } });
    // false stands for "none of the names", or for no list.
    expect(unsetControls("effort", "{% set effort = effort | default(false) %}{{ effort == 'high' }}", { value: false })).toEqual({ toggle: true, set: { value: "high" } });
    expect(unsetControls("builtin_tools", "{{ builtin_tools | default(false) }}", { value: false })).toEqual({ toggle: true, set: { value: ["brave_search"] } });
  });

  it("falls back to the known example, then to an empty value of the right kind", () => {
    expect(variableExample("thinking_mode", "{{ thinking_mode }}")).toBe("thinking");
    expect(variableExample("response_format", "{% if response_format %}json{% endif %}")).toEqual({ type: "json_object" });
    expect(variableExample("my_text", "{{ 'a' + my_text }}")).toBe("");
    expect(variableExample("my_list", "{% for x in my_list %}{% endfor %}")).toBeNull();
  });

  it("has the kind templates use, not the one the template text suggests", () => {
    // Read with `if`, which on its own suggests a boolean.
    expect(variableKind("response_format", "{% if response_format %}{{ response_format.type }}{% endif %}")).toBe("json");
    expect(variableKind("tool_definition", "{% if tool_definition %}{{ tool_definition }}{% endif %}")).toBe("string");
    expect(variableKind("tools_ts_str", "{%- if tools_ts_str -%}{{ tools_ts_str }}{%- endif -%}")).toBe("string");
    for (const name of ["preserve_thinking", "clear_thinking", "truncate_history_thinking", "keep_cots", "drop_thinking", "skip_thinking", "reasoning", "add_vision_id", "low_effort", "medium_effort"]) {
      expect(variableKind(name, `{{ ${name} }}`), name).toBe("boolean");
    }
  });
});
