import { Environment, Template } from "@huggingface/jinja";
import type { RenderContext, RenderResult } from "./types";

const cache = new Map<string, Template>();

function compile(template: string): Template {
  let compiled = cache.get(template);
  if (!compiled) {
    if (cache.size > 256) cache.clear();
    compiled = new Template(template);
    cache.set(template, compiled);
  }
  return compiled;
}

/** Thrown by the template's own raise_exception(), so it can be told apart from a failed render. */
class TemplateRaised extends Error {}

// The library throws a plain Error from raise_exception, as it does for a failed
// render, and refuses to let the context redefine it. Its globals are set with
// Environment.set, so swap in one that throws TemplateRaised with the same message.
const declare = Environment.prototype.set;
Environment.prototype.set = function (name: string, value: unknown) {
  if (name !== "raise_exception") return declare.call(this, name, value);
  return declare.call(this, name, (message: unknown) => {
    throw new TemplateRaised(String(message));
  });
};

/**
 * Renders with @huggingface/jinja the way transformers.js does: the context is
 * passed as is, with `tools`, `documents` and `add_generation_prompt` defaulted.
 */
export function renderHfJinja(template: string, context: RenderContext): RenderResult {
  try {
    const output = compile(template).render({
      tools: null,
      documents: null,
      add_generation_prompt: false,
      ...context,
    });
    return { ok: true, output };
  } catch (err) {
    if (err instanceof TemplateRaised) return { ok: false, error: err.message, kind: "TemplateError" };
    const error = err instanceof Error ? err : new Error(String(err));
    return { ok: false, error: error.message, kind: error.name };
  }
}
