/**
 * Traced rendering: render a template and work out which template code
 * produced each part of the output.
 *
 * The clean render is always the source of truth. The trace comes from a second
 * render of an instrumented copy; it is only used when removing its markers
 * gives exactly the clean output, so a trace can never show a wrong result.
 */
import type { Engine, RenderContext, RenderFailure } from "../engines/types";
import { decode, type Decoded, MalformedTraceError } from "./decode";
import { instrument, LEVELS, MARK_RE } from "./instrument";
import { lex, type LexResult } from "./lexer";
import { buildStructure, type BlockType, type Structure } from "./structure";
import { applyWhitespace, type EffectiveText } from "./whitespace";

export interface Analysis {
  lexed: LexResult;
  effective: (EffectiveText | null)[];
  structure: Structure;
}

/** Static analysis of a template; cheap enough to run on every keystroke. */
export function analyze(template: string): Analysis {
  const lexed = lex(template);
  return { lexed, effective: applyWhitespace(lexed), structure: buildStructure(lexed) };
}

export interface Trace extends Decoded {
  /** Block types whose inside could not be traced (see instrument.ts LEVELS). */
  untraced: readonly BlockType[];
}

export type TracedRender =
  | { ok: true; output: string; trace: Trace | null; traceNote?: string }
  | ({ ok: false } & Omit<RenderFailure, "ok">);

function containsMarker(value: unknown): boolean {
  if (typeof value === "string") return MARK_RE.test(value);
  if (Array.isArray(value)) return value.some(containsMarker);
  if (value && typeof value === "object") {
    return Object.entries(value).some(([k, v]) => MARK_RE.test(k) || containsMarker(v));
  }
  return false;
}

export async function tracedRender(
  engine: Engine,
  template: string,
  context: RenderContext,
  analysis: Analysis = analyze(template),
): Promise<TracedRender> {
  const clean = await engine.render(template, context);
  if (!clean.ok) return clean;
  const untraced = (traceNote: string): TracedRender => ({ ok: true, output: clean.output, trace: null, traceNote });

  const { lexed, effective, structure } = analysis;
  if (lexed.error) return untraced(`Not traced: ${lexed.error.message}`);
  if (structure.error) return untraced(`Not traced: ${structure.error.message}`);
  if (MARK_RE.test(template) || containsMarker(context)) {
    return untraced("Not traced: the template or inputs contain jinjr's reserved marker characters.");
  }

  for (const verbatim of LEVELS) {
    const result = await engine.render(instrument(lexed, effective, structure, verbatim), context);
    if (!result.ok) continue;
    try {
      const decoded = decode(result.output, structure);
      if (decoded.clean === clean.output) return { ok: true, output: clean.output, trace: { ...decoded, untraced: verbatim } };
    } catch (err) {
      if (!(err instanceof MalformedTraceError)) throw err;
    }
  }
  return untraced("Not traced: this template transforms its own output in a way jinjr can't follow.");
}
