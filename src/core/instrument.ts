/**
 * Rewrites a template so that its output says where every piece came from.
 *
 * Neither Jinja engine exposes source positions at render time, so tracing
 * works on the template text instead: whitespace control is applied here (see
 * whitespace.ts), and every output-producing segment is wrapped in marker
 * characters from a Unicode private-use plane. Rendering the rewritten template
 * with any engine gives the normal output with markers woven in; decode.ts
 * turns those back into spans.
 *
 * Because every text segment starts and ends with a marker, the engine's own
 * whitespace handling has nothing left to strip.
 */
import type { LexResult, StmtSeg } from "./lexer";
import type { BlockNode, BlockType, Node, Structure } from "./structure";
import type { EffectiveText } from "./whitespace";

/** Marker characters (Supplementary Private Use Area-B; transformers reserves U+F0000/1). */
export const MARK = {
  TEXT: "\u{10F0E0}",
  EXPR: "\u{10F0E1}",
  BRANCH: "\u{10F0E2}",
  LOOP: "\u{10F0E3}",
  GEN_START: "\u{10F0E4}",
  GEN_END: "\u{10F0E5}",
  SEP: "\u{10F0E6}",
  CLOSE: "\u{10F0E7}",
} as const;

export const MARK_RE = /[\u{10F0E0}-\u{10F0E7}]/u;
export const MARK_RE_GLOBAL = /[\u{10F0E0}-\u{10F0E7}]/gu;

/**
 * Tracing levels, tried in order. Each lists the block types that are copied
 * through untouched, because their output is captured into a variable where
 * markers could change the template's behaviour (`| trim`, `| length`, …).
 */
export const LEVELS: readonly (readonly BlockType[])[] = [
  [],
  ["set", "filter", "call"],
  ["set", "filter", "call", "macro"],
];

export function instrument(
  lexed: LexResult,
  effective: (EffectiveText | null)[],
  structure: Structure,
  verbatim: readonly BlockType[] = [],
): string {
  const { source: src, segments } = lexed;
  const out: string[] = [];

  const tag = (seg: StmtSeg) => out.push("{%", src.slice(seg.innerStart, seg.innerEnd), "%}");

  const leaf = (index: number) => {
    const seg = segments[index];
    switch (seg.kind) {
      case "text": {
        const eff = effective[index]!;
        if (eff.to <= eff.from) return;
        const text = src.slice(eff.from, eff.to);
        out.push(MARK.TEXT, String(index), MARK.SEP);
        // Raw content may contain tag delimiters, so it stays inside a raw block.
        if (seg.raw) out.push("{% raw %}", text, "{%+ endraw %}");
        else out.push(text);
        out.push(MARK.CLOSE);
        return;
      }
      case "expr":
        out.push(
          `{{"${MARK.EXPR}${index}${MARK.SEP}"}}{{`,
          src.slice(seg.innerStart, seg.innerEnd),
          `}}{{"${MARK.CLOSE}"}}`,
        );
        return;
      case "stmt":
        if (!seg.rawTag) tag(seg);
        return;
      case "comment":
        return;
    }
  };

  const block = (node: BlockNode) => {
    if (verbatim.includes(node.type)) {
      out.push(src.slice(segments[node.open].start, segments[node.close].end));
      return;
    }
    for (const branch of node.branches) {
      tag(segments[branch.tag] as StmtSeg);
      if (branch.label === "for") {
        out.push(`{{"${MARK.LOOP}${branch.tag}${MARK.SEP}"~loop.index0~"${MARK.SEP}"}}`);
      } else if (node.type === "if" || node.type === "for" || node.type === "macro") {
        out.push(MARK.BRANCH, String(branch.tag), MARK.SEP);
      } else if (node.type === "generation") {
        out.push(MARK.GEN_START);
      }
      nodes(branch.children);
    }
    if (node.type === "generation") out.push(MARK.GEN_END);
    tag(segments[node.close] as StmtSeg);
  };

  const nodes = (list: Node[]) => {
    for (const node of list) {
      if (node.kind === "leaf") leaf(node.seg);
      else block(node);
    }
  };

  nodes(structure.root);
  return out.join("");
}

/** Removes every marker (and the ids between an opening marker and its separator). */
export function stripMarkers(text: string): string {
  return text
    .replace(/[\u{10F0E0}-\u{10F0E2}]\d*\u{10F0E6}/gu, "")
    .replace(/\u{10F0E3}\d*\u{10F0E6}\d*\u{10F0E6}/gu, "")
    .replace(MARK_RE_GLOBAL, "");
}
