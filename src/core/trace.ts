/**
 * Traced rendering: render a template and work out which template code
 * produced each part of the output.
 *
 * The clean render is always the source of truth. The trace comes from a second
 * render of an instrumented copy; it is only used when removing its markers
 * gives exactly the clean output, so a trace can never show a wrong result.
 *
 * Markers inside a value the template captures (`{% set x %}…{% endset %}`, a
 * macro's result) can also change what the template decides without changing
 * the text: an empty capture is no longer empty, so `{% if x %}` runs. A trace
 * with markers inside captures is therefore also checked against one without:
 * both must have taken the same branches and loop iterations. (Branches inside
 * a macro or capture cannot be checked this way; they have no marker-free trace.)
 */
import type { Engine, RenderContext, RenderFailure } from "../engines/types";
import { decode, type Decoded, MalformedTraceError } from "./decode";
import { instrument, LEVELS, MARK_RE } from "./instrument";
import { lex, type LexResult } from "./lexer";
import { buildStructure, walkBlocks, type BlockType, type Structure } from "./structure";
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

  const attempt = async (verbatim: readonly BlockType[]): Promise<Decoded | null> => {
    const result = await engine.render(instrument(lexed, effective, structure, verbatim), context);
    if (!result.ok) return null;
    try {
      const decoded = decode(result.output, structure);
      return decoded.clean === clean.output ? decoded : null;
    } catch (err) {
      if (!(err instanceof MalformedTraceError)) throw err;
      return null;
    }
  };

  // With every capturing block copied through untouched, markers only ever reach
  // the output, so the branches that trace records are the ones really taken.
  const safest = LEVELS[LEVELS.length - 1];
  const checked = decisionTags(structure, safest);
  const captures = checked.length > 0 && hasBlocks(structure, safest);
  const reference = captures ? await attempt(safest) : null;

  for (const verbatim of LEVELS) {
    const decoded = verbatim === safest && captures ? reference : await attempt(verbatim);
    if (!decoded) continue;
    if (reference && decoded !== reference && !sameDecisions(decoded, reference, checked)) continue;
    return { ok: true, output: clean.output, trace: { ...decoded, untraced: verbatim } };
  }
  return untraced("Not traced: this template transforms its own output in a way jinjr can't follow.");
}

function hasBlocks(structure: Structure, types: readonly BlockType[]): boolean {
  let found = false;
  walkBlocks(structure.root, (block) => {
    if (types.includes(block.type)) found = true;
  });
  return found;
}

/** Branch and loop tags that are traced even when blocks of `verbatim` types are copied through. */
function decisionTags(structure: Structure, verbatim: readonly BlockType[]): number[] {
  const tags: number[] = [];
  walkBlocks(structure.root, (block) => {
    if (block.type !== "if" && block.type !== "for") return;
    if (structure.info[block.open].blocks.some((type) => verbatim.includes(type))) return;
    for (const branch of block.branches) tags.push(branch.tag);
  });
  return tags;
}

function sameDecisions(a: Decoded, b: Decoded, tags: number[]): boolean {
  return tags.every((tag) => (a.branchHits.get(tag) ?? 0) === (b.branchHits.get(tag) ?? 0));
}
