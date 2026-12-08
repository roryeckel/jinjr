/**
 * Jinja2 whitespace control, applied to the text segments of a lexed template.
 *
 * Jinja2 never changes text in the middle of a segment: it only strips a prefix
 * (after the previous tag) and a suffix (before the next tag). So the effective
 * text of every segment is a slice of the source, which keeps offsets exact.
 *
 * Rules (jinja2/lexer.py):
 * - `-%}`, `-}}`, `-#}` strip all whitespace after the tag;
 * - `{%-`, `{{-`, `{#-` strip all whitespace before the tag;
 * - trim_blocks removes one newline after `%}` and `#}` (not `}}`, not after
 *   `{% raw %}`), unless the tag ends with `+%}`;
 * - lstrip_blocks removes spaces and tabs from the start of a line up to a
 *   `{%` or `{#` tag (not `{{`), unless the tag starts with `{%+`.
 */
import { isAllPyWhitespace, isPyWhitespace, type LexResult, type Segment, type TagSeg } from "./lexer";

export interface WhitespaceOptions {
  trimBlocks: boolean;
  lstripBlocks: boolean;
}

/** What transformers uses for chat templates. */
export const TRANSFORMERS_WHITESPACE: WhitespaceOptions = { trimBlocks: true, lstripBlocks: true };

/** Source range of the text that survives whitespace control. */
export interface EffectiveText {
  from: number;
  to: number;
}

function trimsNewlineAfter(tag: TagSeg, opts: WhitespaceOptions): boolean {
  if (!opts.trimBlocks || tag.signR !== "") return false;
  if (tag.kind === "comment") return true;
  return tag.kind === "stmt" && tag.rawTag !== "begin";
}

/**
 * Returns, for every segment index, the effective source range of a text
 * segment, or null for tags.
 */
export function applyWhitespace(
  lexed: LexResult,
  opts: WhitespaceOptions = TRANSFORMERS_WHITESPACE,
): (EffectiveText | null)[] {
  const { source: src, segments } = lexed;
  return segments.map((seg: Segment, i: number) => {
    if (seg.kind !== "text") return null;
    const prev = segments[i - 1] as TagSeg | undefined;
    const next = segments[i + 1] as TagSeg | undefined;
    let a = seg.start;
    let b = seg.end;

    // Jinja2's `line_starting`: did the previous lexer match end with a newline?
    let lineStarting = true;
    if (prev) {
      lineStarting = false;
      if (prev.signR === "-") {
        while (a < b && isPyWhitespace(src[a])) a++;
        lineStarting = a > seg.start && src[a - 1] === "\n";
      } else if (trimsNewlineAfter(prev, opts) && src[a] === "\n" && a < b) {
        a++;
        lineStarting = true;
      }
    }

    if (next) {
      if (next.signL === "-") {
        while (b > a && isPyWhitespace(src[b - 1])) b--;
      } else if (next.signL !== "+" && opts.lstripBlocks && next.kind !== "expr") {
        const lineStart = src.lastIndexOf("\n", b - 1) + 1;
        const lPos = lineStart > a ? lineStart : a;
        if ((lineStart > a || lineStarting) && lPos < b && isAllPyWhitespace(src.slice(lPos, b))) {
          b = lPos;
        }
      }
    }
    return { from: a, to: b };
  });
}
