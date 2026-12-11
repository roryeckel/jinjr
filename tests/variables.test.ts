/**
 * Which inputs a template reads (src/engines/template_variables.py, through
 * real Jinja2), and the value the Variables tab offers for each.
 */
import { afterAll, describe, expect, it } from "vitest";
import { comparedLiterals, variableExample, variableKind } from "../src/core/analyze/variables";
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
