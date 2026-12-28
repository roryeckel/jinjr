/** Format Jinja source without changing the text emitted by any branch. */
import { tokenize } from "@huggingface/jinja";
import { isPyWhitespace, tokenizeTag, type ExprSeg, type StmtSeg, type TagSeg, type Token } from "./lexer";
import { analyze, type Analysis } from "./trace";

export const INDENT = "    ";

interface Edit {
  from: number;
  to: number;
  insert: string;
}

type FormatResult = { ok: true; text: string; changes: Edit[] } | { ok: false; error: string };
type Replace = (from: number, to: number, insert: string) => void;

const keywords = new Set(["if", "else", "in", "not", "and", "or", "is"]);
const opens = ["(", "[", "{"];
const closes = [")", "]", "}"];

/** Whether a name/operator introduces an operand, e.g. `if (x)`, `a * -b`, `x in [1, 2]`. */
function beforeOperand(t: Token): boolean {
  return t.type === "op" ? !closes.includes(t.text) : keywords.has(t.text);
}

function spaceBetween(tokens: Token[], i: number, bracket: string | undefined, statement: boolean): boolean {
  const prev = tokens[i - 1];
  const a = prev.text;
  const b = tokens[i].text;
  if (opens.includes(a) || closes.includes(b) || a === "." || b === "." || b === "," || b === ":") return false;
  // A statement starts with a keyword, but e.g. `call` in `call['name']` is a variable.
  if (statement && i === 1) return true;
  if (a === ":" && bracket === "[") return false;
  if (bracket === "(" && (a === "=" || b === "=")) return false;
  if (["+", "-", "*", "**"].includes(a) && (i === 1 || beforeOperand(tokens[i - 2]))) return false;
  if (b === "(" || b === "[") return beforeOperand(prev);
  return true;
}

/** Edit only gaps between tokens. In particular, never reflow the inside of a string. */
function formatTag(source: string, tag: StmtSeg | ExprSeg, depth: number, replace: Replace) {
  const tokens = tokenizeTag(source, tag.innerStart, tag.innerEnd).filter((t) => t.type !== "ws");
  if (!tokens.length) return;
  // The highlighting tokenizer doesn't fully understand Unicode identifiers or Python's
  // numeric separators and base prefixes. Keep those tags' internal spacing verbatim.
  const simple = tokens.every((t, i) =>
    !(t.type === "op" && /[^\x00-\x7f]/.test(t.text)) &&
    !(t.type === "name" && tokens[i - 1]?.type === "number" && tokens[i - 1].end === t.start),
  );
  const brackets: { open: string; indent: number }[] = [];
  let indent = depth;
  let end = tag.innerStart;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const closing = closes.includes(t.text) ? brackets.pop() : undefined;
    if (simple || !i) {
      if (source.slice(end, t.start).includes("\n")) {
        // An opening bracket may itself be on a continuation line.
        indent = closing?.indent ?? (brackets.at(-1)?.indent ?? depth) + 1;
        replace(end, t.start, "\n" + INDENT.repeat(indent));
      } else {
        const space = !i || spaceBetween(tokens, i, brackets.at(-1)?.open, tag.kind === "stmt");
        replace(end, t.start, space ? " " : "");
      }
    }
    if (opens.includes(t.text)) brackets.push({ open: t.text, indent });
    end = t.end;
  }
  replace(end, tag.innerEnd, source.slice(end, tag.innerEnd).includes("\n") ? "\n" + INDENT.repeat(depth) : " ");
}

/**
 * Between tags, only the prefix and suffix removed by Jinja are available for
 * indentation. Never put a new minus next to surviving whitespace: it would eat
 * that whitespace too. Leave the inside of raw blocks entirely alone.
 */
function formatGap(analysis: Analysis, prev: TagSeg | undefined, next: TagSeg | undefined, replace: Replace) {
  if ((prev?.kind === "stmt" && prev.rawTag === "begin") || (next?.kind === "stmt" && next.rawTag === "end")) return;
  const { source } = analysis.lexed;
  const start = prev?.end ?? 0;
  const end = next?.start ?? (source.endsWith("\n") ? source.length - 1 : source.length);
  const index = prev ? prev.index + 1 : 0;
  const { from, to } = analysis.effective[index] ?? { from: start, to: start };
  const indent = (i: number) => INDENT.repeat(analysis.structure.info[i].blocks.length);

  if (from === to) {
    if (!next) return;
    if (!prev) return replace(start, end, "");
    const pad = indent(next.index);
    // trim_blocks eats one newline after a statement/comment. lstrip_blocks
    // eats indentation before a statement/comment, but never before {{ ... }}.
    const strip = prev.signR === "-" || next.signL === "-";
    const trimmed = strip ||
      (prev.kind !== "expr" && !prev.signR && (!pad || (next.kind !== "expr" && !next.signL)));
    // The JS engine removes generation tags before reading expressions.
    // A new {{- could reach past one and strip part of the preceding prompt.
    const generation = prev.kind === "stmt" && (prev.name === "generation" || prev.name === "endgeneration");
    const trimLeft = !trimmed && !next.signL && !(next.kind === "stmt" && next.rawTag) && !generation;
    if (!trimmed && !trimLeft) {
      if (prev.signR || (prev.kind === "stmt" && prev.rawTag)) return;
      replace(prev.end - 2, prev.end - 2, "-");
    }
    // Preserve a blank line between sections when a minus already strips it.
    const blank = strip && /\n[ \t]*\n/.test(source.slice(start, end));
    replace(start, end, (blank ? "\n\n" : "\n") + pad);
    if (trimLeft) replace(next.start + 2, next.start + 2, "-");
    return;
  }

  // Keep interpolations with their surrounding prose. Put control statements
  // on their own lines where literal text can be moved without changing it.
  if (prev?.kind === "stmt" && !prev.rawTag && prev.signR !== "+" && !isPyWhitespace(source[from])) {
    const pad = indent(index);
    if (pad && !prev.signR) replace(prev.end - 2, prev.end - 2, "-");
    replace(start, from, "\n" + pad);
  }
  if (next?.kind === "stmt" && !next.rawTag && next.signL !== "+") {
    if (!isPyWhitespace(source[to - 1])) {
      replace(to, end, "\n" + indent(next.index));
      if (!next.signL) replace(next.start + 2, next.start + 2, "-");
    } else if (source[to - 1] === "\n") {
      replace(to, end, indent(next.index));
    }
  }
}

// Compare literal text in place, interleaved with the same instructions. A
// successful render of today's inputs would say nothing about an untaken branch.
function instructions({ lexed: { source, segments }, effective }: Analysis): string {
  const items: unknown[] = [];
  for (const seg of segments) {
    if (seg.kind === "text") {
      const { from, to } = effective[seg.index]!;
      if (from < to) items.push(["text", source.slice(from, to)]);
    } else if (seg.kind === "comment") {
      items.push(["comment", source.slice(seg.start + 2 + seg.signL.length, seg.end - 2 - seg.signR.length)]);
    } else {
      const tokens = tokenizeTag(source, seg.innerStart, seg.innerEnd);
      items.push([seg.kind, ...tokens.filter((t) => t.type !== "ws").map((t) => t.text)]);
    }
  }
  return JSON.stringify(items);
}

/** The JS engine has its own whitespace rules, including preprocessing generation tags. */
function hfInstructions(source: string): string | null {
  try {
    return JSON.stringify(tokenize(source, { trim_blocks: true, lstrip_blocks: true }));
  } catch {
    // A valid Python template can be outside the JS engine's language.
    return null;
  }
}

/** Takes LF-normalized source, like lex(). Edits use the original offsets so
 * an editor can map the selection through them in a single undoable change. */
export function formatTemplate(source: string): FormatResult {
  const before = analyze(source);
  const error = before.lexed.error ?? before.structure.error;
  if (error) return { ok: false, error: error.message };
  const changes: Edit[] = [];
  const replace: Replace = (from, to, insert) => {
    if (source.slice(from, to) !== insert) changes.push({ from, to, insert });
  };
  let prev: TagSeg | undefined;
  for (const seg of before.lexed.segments) {
    if (seg.kind === "text") continue;
    formatGap(before, prev, seg, replace);
    if (seg.kind === "expr" || (seg.kind === "stmt" && !seg.rawTag)) {
      formatTag(source, seg, before.structure.info[seg.index].blocks.length, replace);
    }
    prev = seg;
  }
  formatGap(before, prev, undefined, replace);
  if (!changes.length) return { ok: true, text: source, changes };

  let text = "";
  let pos = 0;
  for (const change of changes) {
    text += source.slice(pos, change.from) + change.insert;
    pos = change.to;
  }
  text += source.slice(pos);
  const after = analyze(text);
  if (after.lexed.error || after.structure.error || instructions(before) !== instructions(after) ||
      hfInstructions(source) !== hfInstructions(text)) {
    return { ok: false, error: "Formatting could change the rendered prompt" };
  }
  return { ok: true, text, changes };
}
