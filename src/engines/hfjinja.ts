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

/** The name of the error the template's own raise_exception() throws, to tell it apart from a failed render. */
const RAISED = "TemplateRaised";

// The library throws a plain Error from raise_exception, as it does for a failed
// render, and refuses to let the context redefine it. Its globals are set with
// Environment.set, so register a raise_exception that throws the same message
// under its own name. The original set is kept on the prototype, so loading this
// module again (hot reload, a second copy) wraps the original, not the wrapper.
type Patched = typeof Environment.prototype & { jinjrOriginalSet?: typeof Environment.prototype.set };
const proto = Environment.prototype as Patched;
const declare = (proto.jinjrOriginalSet ??= proto.set);
proto.set = function (name, value) {
  if (name !== "raise_exception") return declare.call(this, name, value);
  return declare.call(this, name, (message: string) => {
    const error = new Error(message);
    error.name = RAISED;
    throw error;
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
    const error = err instanceof Error ? err : new Error(String(err));
    return { ok: false, error: error.message, kind: error.name === RAISED ? "TemplateError" : error.name };
  }
}
