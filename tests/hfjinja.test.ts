import { describe, expect, it } from "vitest";
import { renderHfJinja } from "../src/engines/hfjinja";

describe("@huggingface/jinja errors", () => {
  it("are template errors only when the template calls raise_exception", () => {
    expect(renderHfJinja("{{ raise_exception('no system role') }}", {})).toEqual({
      ok: false,
      error: "no system role",
      kind: "TemplateError",
    });
    const failed = renderHfJinja("{% for d in documents %}{{ d }}{% endfor %}", {});
    expect(failed.ok).toBe(false);
    expect(failed.ok === false && failed.kind).toBe("Error");
  });

  it("keep raise_exception's message as the library gave it", () => {
    // The library threw new Error(argument): no argument gives an empty message, not "undefined".
    expect(renderHfJinja("{{ raise_exception() }}", {})).toMatchObject({ error: "", kind: "TemplateError" });
    expect(renderHfJinja("{{ raise_exception(3) }}", {})).toMatchObject({ error: "3", kind: "TemplateError" });
  });
});
