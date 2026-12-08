import { Template } from "@huggingface/jinja";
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
    return { ok: false, error: error.message, kind: error.name === "Error" ? "TemplateError" : error.name };
  }
}
