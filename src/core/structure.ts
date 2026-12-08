/**
 * Block structure of a lexed template: which tags open and close blocks, which
 * branch every segment belongs to, and which loops enclose it.
 */
import type { LexResult, Segment, StmtSeg } from "./lexer";

export type BlockType =
  | "if"
  | "for"
  | "macro"
  | "call"
  | "filter"
  | "set"
  | "generation"
  | "with"
  | "block"
  | "autoescape";

export type BranchLabel = "if" | "elif" | "else" | "for" | "body";

export interface Branch {
  /** Segment index of the tag that starts this branch. */
  tag: number;
  label: BranchLabel;
  children: Node[];
}

export interface BlockNode {
  kind: "block";
  type: BlockType;
  /** Segment index of the opening tag. */
  open: number;
  /** Segment index of the closing tag. */
  close: number;
  branches: Branch[];
}

export interface LeafNode {
  kind: "leaf";
  seg: number;
}

export type Node = BlockNode | LeafNode;

export interface SegInfo {
  /** Tag of the innermost branch this segment is inside, or null at top level. */
  branch: number | null;
  /** Opening tags of the enclosing `for` blocks, outermost first. */
  loops: number[];
  /** Types of all enclosing blocks, outermost first. */
  blocks: BlockType[];
}

export interface Structure {
  root: Node[];
  /** One entry per segment. */
  info: SegInfo[];
  error?: { message: string; offset: number };
}

const OPENERS: Record<string, BlockType> = {
  if: "if",
  for: "for",
  macro: "macro",
  call: "call",
  filter: "filter",
  generation: "generation",
  with: "with",
  block: "block",
  autoescape: "autoescape",
};

const CLOSERS: Record<string, BlockType> = {
  endif: "if",
  endfor: "for",
  endmacro: "macro",
  endcall: "call",
  endfilter: "filter",
  endset: "set",
  endgeneration: "generation",
  endwith: "with",
  endblock: "block",
  endautoescape: "autoescape",
};

/** `{% set x %}…{% endset %}` has no top-level `=`; `{% set x = 1 %}` does. */
export function isBlockSet(source: string, seg: StmtSeg): boolean {
  let depth = 0;
  for (let p = seg.innerStart; p < seg.innerEnd; p++) {
    const ch = source[p];
    if (ch === "'" || ch === '"') {
      p++;
      while (p < seg.innerEnd && source[p] !== ch) p += source[p] === "\\" ? 2 : 1;
    } else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") depth--;
    else if (ch === "=" && depth === 0) {
      const prev = source[p - 1];
      if (source[p + 1] === "=") p++;
      else if (prev !== "!" && prev !== "<" && prev !== ">" && prev !== "=") return false;
    }
  }
  return true;
}

export function buildStructure(lexed: LexResult): Structure {
  const { source, segments } = lexed;
  const root: Node[] = [];
  const info: SegInfo[] = [];
  const stack: BlockNode[] = [];
  let error: Structure["error"];

  const currentChildren = (): Node[] => {
    const top = stack[stack.length - 1];
    return top ? top.branches[top.branches.length - 1].children : root;
  };
  const currentInfo = (): SegInfo => {
    const top = stack[stack.length - 1];
    return {
      branch: top ? top.branches[top.branches.length - 1].tag : null,
      loops: stack.filter((b) => b.type === "for").map((b) => b.open),
      blocks: stack.map((b) => b.type),
    };
  };
  const fail = (seg: Segment, message: string) => {
    error ??= { message, offset: seg.start };
  };

  for (const seg of segments) {
    if (seg.kind !== "stmt" || seg.rawTag) {
      info.push(currentInfo());
      currentChildren().push({ kind: "leaf", seg: seg.index });
      continue;
    }
    const name = seg.name;
    const opener: BlockType | undefined = name === "set" ? (isBlockSet(source, seg) ? "set" : undefined) : OPENERS[name];
    if (opener) {
      info.push(currentInfo());
      const node: BlockNode = {
        kind: "block",
        type: opener,
        open: seg.index,
        close: -1,
        branches: [{ tag: seg.index, label: opener === "if" ? "if" : opener === "for" ? "for" : "body", children: [] }],
      };
      currentChildren().push(node);
      stack.push(node);
      continue;
    }
    const top = stack[stack.length - 1];
    if (name === "elif" || name === "else") {
      const ok = top && (top.type === "if" || (top.type === "for" && name === "else"));
      if (!ok) {
        fail(seg, `'${name}' outside of an if/for block`);
        info.push(currentInfo());
        currentChildren().push({ kind: "leaf", seg: seg.index });
        continue;
      }
      // The tag itself belongs to the enclosing context of its block.
      stack.pop();
      info.push(currentInfo());
      stack.push(top);
      top.branches.push({ tag: seg.index, label: name, children: [] });
      continue;
    }
    const closes = CLOSERS[name];
    if (closes) {
      if (!top || top.type !== closes) {
        fail(seg, `Unexpected '${name}'`);
        info.push(currentInfo());
        currentChildren().push({ kind: "leaf", seg: seg.index });
        continue;
      }
      top.close = seg.index;
      stack.pop();
      info.push(currentInfo());
      continue;
    }
    // Inline statement: set x = …, break, continue, include, …
    info.push(currentInfo());
    currentChildren().push({ kind: "leaf", seg: seg.index });
  }

  if (stack.length) {
    const open = segments[stack[stack.length - 1].open];
    fail(open, `Unclosed '${(open as StmtSeg).name}' block`);
  }
  return { root, info, error };
}

/** Depth-first walk over every block node. */
export function walkBlocks(nodes: Node[], visit: (block: BlockNode, depth: number) => void, depth = 0): void {
  for (const node of nodes) {
    if (node.kind !== "block") continue;
    visit(node, depth);
    for (const branch of node.branches) walkBlocks(branch.children, visit, depth + 1);
  }
}
