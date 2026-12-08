/** Which parts of a template did not run in a traced render? */
import type { Segment } from "./lexer";
import { walkBlocks, type BlockType } from "./structure";
import type { Analysis, Trace } from "./trace";

const MARKED_BLOCKS: BlockType[] = ["if", "for", "macro"];
const CAPTURING: BlockType[] = ["set", "filter", "call"];

export interface Coverage {
  /** Segments that were never reached. Parts jinjr could not trace are left out. */
  dead: Set<number>;
  /**
   * Segments inside a capture (`{% set x %}…{% endset %}`, `filter`, `call`)
   * that was reached, but whose text never got to the prompt: the variable is
   * only tested, say, or printed in a branch that did not run.
   *
   * The trace is read off the output, so for these it has nothing to say: the
   * code may well have run. They are unknown, never "did not run".
   */
  unseen: Set<number>;
}

export function coverage(analysis: Analysis, trace: Trace): Coverage {
  const { segments } = analysis.lexed;
  const { info, root } = analysis.structure;
  const blockOfBranch = new Map<number, BlockType>();
  const hidden = new Set<number>();
  walkBlocks(root, (block) => {
    for (const branch of block.branches) blockOfBranch.set(branch.tag, block.type);
    if (!CAPTURING.includes(block.type) || trace.untraced.includes(block.type)) return;
    // Nested captures are covered by the outermost one.
    if (info[block.open].blocks.some((type) => CAPTURING.includes(type))) return;
    for (let seg = block.open + 1; seg < block.close; seg++) {
      if (trace.segHits.has(seg) || trace.branchHits.has(seg)) return;
    }
    for (let seg = block.open + 1; seg < block.close; seg++) hidden.add(seg);
  });

  const memo = new Map<number, boolean>();
  const ran = (tag: number | null): boolean => {
    if (tag === null) return true;
    const known = memo.get(tag);
    if (known !== undefined) return known;
    const type = blockOfBranch.get(tag)!;
    let result: boolean;
    if (trace.untraced.includes(type)) result = true;
    // Nothing was seen of this capture, so it counts as run whenever the code around it ran.
    else if (hidden.has(tag)) result = ran(info[tag].branch);
    else if (MARKED_BLOCKS.includes(type)) result = (trace.branchHits.get(tag) ?? 0) > 0;
    else result = ran(info[tag].branch);
    memo.set(tag, result);
    return result;
  };

  const dead = new Set<number>();
  segments.forEach((seg: Segment, i) => {
    if (seg.kind === "comment") return;
    const { blocks, branch } = info[i];
    if (blocks.some((type) => trace.untraced.includes(type))) return;
    if (seg.kind === "stmt") {
      if (!ran(branch)) dead.add(i);
      return;
    }
    if (seg.kind === "text") {
      const eff = analysis.effective[i];
      if (!eff || eff.to <= eff.from) {
        if (!ran(branch)) dead.add(i);
        return;
      }
    }
    // Output captured into a variable is not seen directly, so judge it by its branch.
    const captured = blocks.some((type) => CAPTURING.includes(type));
    if (captured ? !ran(branch) : !trace.segHits.has(i)) dead.add(i);
  });

  // A capture in code that did not run is dead, not unknown.
  const unseen = new Set([...hidden].filter((seg) => segments[seg].kind !== "comment" && !dead.has(seg)));
  return { dead, unseen };
}

export const deadSegments = (analysis: Analysis, trace: Trace): Set<number> => coverage(analysis, trace).dead;
export const unseenCaptures = (analysis: Analysis, trace: Trace): Set<number> => coverage(analysis, trace).unseen;

/** The segment containing a source offset. */
export function segmentAt(segments: Segment[], offset: number): Segment | undefined {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const seg = segments[mid];
    if (offset < seg.start) hi = mid - 1;
    else if (offset >= seg.end) lo = mid + 1;
    else return seg;
  }
  return undefined;
}
