import { afterAll, describe, expect, it } from "vitest";
import { formatTemplate } from "../src/core/format";
import { STARTER_TEMPLATE } from "../src/core/workspace";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

function format(source: string) {
  const result = formatTemplate(source);
  if (!result.ok) throw new Error(result.error);
  expect(formatTemplate(result.text)).toEqual({ ok: true, text: result.text, changes: [] });
  return result.text;
}

describe("formatTemplate", () => {
  it("expands a one-line template, aligning branches and adding only the necessary trim signs", () => {
    const compact = "{%for m in messages%}{%if m.role=='user'%}{{m.content|trim}}{%else%}{{m.content}}{%endif%}{%endfor%}";
    expect(format(compact)).toBe(`{% for m in messages %}
    {% if m.role == 'user' %}
        {{- m.content | trim }}
    {%- else %}
        {{- m.content }}
    {%- endif %}
{% endfor %}`);
  });

  it("indents captures and macros, leaving inline assignments at the current depth", () => {
    expect(format("{%macro f(a,b=1)%}{%set x=a+b%}{%set y%}{{x}}{%endset%}{{y}}{%endmacro%}")).toBe(
      `{% macro f(a, b=1) %}
    {% set x = a + b %}
    {% set y %}
        {{- x }}
    {%- endset %}
    {{- y }}
{%- endmacro %}`,
    );
  });

  it("spaces operators, calls, dicts, slices and signed numbers, preserving strings", () => {
    const input = `{{  f (x [ 1 : -1 ],n = -2)|default({'a':1,'b':"{{  x  }}"})~'  ab  '}}`;
    expect(format(input)).toBe(`{{ f(x[1:-1], n=-2) | default({'a': 1, 'b': "{{  x  }}"}) ~ '  ab  ' }}`);
    expect(format("{{ -1+2**-1 }}")).toBe("{{ -1 + 2 ** -1 }}");
    expect(format("{{ - (x+1) }}")).toBe("{{ -(x + 1) }}");
    expect(format("{{0xff + 1_000}}")).toBe("{{ 0xff + 1_000 }}");
    expect(format("{{café}}")).toBe("{{ café }}");
  });

  it("distinguishes call blocks from a tool call variable", () => {
    expect(format("{%call(item) show(items)%}{{call['name']}}{%endcall%}")).toBe(
      "{% call (item) show(items) %}\n    {{- call['name'] }}\n{%- endcall %}",
    );
  });

  it("aligns closing brackets with an opener on a continuation line", () => {
    expect(format("{{\n[\n1,\nf(\n2\n)\n]\n}}")).toBe(`{{
    [
        1,
        f(
            2
        )
    ]
}}`);
  });

  it("indents continuations and keeps embedded newlines and escaped quotes in strings", () => {
    expect(format("{{ f(\n'a\\'b',\n'x\n y'\n) }}")).toBe("{{ f(\n    'a\\'b',\n    'x\n y'\n) }}");
  });

  it("keeps comments, raw text, existing signs, trailing newline and prompt whitespace", () => {
    const raw = "{% raw %}\n  {%if x%}{{ foo }} \n{% endraw %}";
    expect(format(`{#  note  #}${raw}\n{{-x-}}\n`)).toBe(`{#  note  #}\n${raw}\n{{- x -}}\n`);
    expect(format("Hello {{name}}!  \n\n")).toBe("Hello {{ name }}!  \n\n");
    expect(format("{%+if ok+%}\n  {{ x }}\n{%+endif+%}")).toBe("{%+ if ok +%}\n  {{ x }}\n{%+ endif +%}");
    expect(format(STARTER_TEMPLATE)).toBe(STARTER_TEMPLATE);
  });

  it("keeps a blank line between sections when trim signs absorb it", () => {
    const source = "{% macro f() %}{{- 1 }}{%- endmacro %}\n\n\n{#- Main -#}\n   \n{{ f() }}";
    expect(format(source)).toBe(`{% macro f() %}
    {{- 1 }}
{%- endmacro %}

{#- Main -#}

{{ f() }}`);
  });

  it("keeps spaces beside generation markers when the JS engine removes them", async () => {
    const source = "Assistant: {%generation%}{{messages[-1].content}}{%endgeneration%}";
    const formatted = format(source);
    expect(formatted).toBe("Assistant: {% generation -%}\n    {{ messages[-1].content }}\n{%- endgeneration %}");
    for (const engine of [python, hfEngine]) {
      const context = { messages: [{ role: "user", content: "Hi" }] };
      expect(await engine.render(formatted, context)).toMatchObject({ ok: true, output: "Assistant: Hi" });
    }
  });

  it("leaves incomplete or mismatched blocks alone", () => {
    for (const source of ["{% if a %}{{b}}", "{% if a %}{% endfor %}", "{{ 'hello", "{# comment"]) {
      expect(formatTemplate(source).ok).toBe(false);
    }
  });

  it("refuses an edit that would strip a character on only the JS engine", () => {
    // JS trimEnd removes the zero-width no-break space. Python's rstrip keeps it.
    const result = formatTemplate("{%if flag%}x\ufeff{%endif%}");
    expect(result).toMatchObject({ ok: false, error: "Formatting could change the rendered prompt" });
  });

  it("preserves prompts on both engines including untaken branches, captures and whitespace-sensitive text", async () => {
    const templates = [
      "{%if flag%}Hello {{name}}!{%elif name%}OK{%else%}bye{%endif%}",
      "{%for m in messages%}{{m.role}}: {{m.content}}\n{%else%}Empty{%endfor%}",
      "{%if flag%}  {{name}}  {%else%}\n   {{name}}\n{%endif%}\n\n",
      "{%set x%}{%if flag%}Yes{%endif%}{%endset%}{%if x%}{{x}}{%else%}No{%endif%}",
      "{{name}}{%generation%}{{name|upper}}{%endgeneration%}{{name}}",
      "{{-name-}} \n {# comment #}\n{%-if flag-%}\t{{name|trim}}  {%-endif%}",
      "{% if flag %}{% raw %}  {{literal}}  {% endraw %}{% endif %}",
      "{%+if flag+%}\n   {{name}}\n{%+endif+%}",
    ];
    for (const template of templates) {
      const text = format(template);
      for (const engine of [python, hfEngine]) {
        for (const name of ["", " Hi "]) {
          for (const flag of [false, true]) {
            const context = { name, flag, messages: flag ? [{ role: "user", content: name }] : [] };
            const before = await engine.render(template, context);
            const after = await engine.render(text, context);
            if (engine === python) expect(before.ok, template).toBe(true);
            expect(after.ok, template).toBe(before.ok);
            if (after.ok && before.ok) expect(after.output, template).toBe(before.output);
          }
        }
      }
    }
  });
});
