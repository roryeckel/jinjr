/**
 * Turns the output of an instrumented template (see instrument.ts) back into
 * the clean output plus a record of where each piece came from.
 */
import { MARK } from "./instrument";
import type { Structure } from "./structure";

export interface LoopContext {
  /** Segment index of the `{% for %}` tag. */
  tag: number;
  /** Zero-based iteration. */
  index: number;
}

export interface Span {
  /** Position in `Decoded.spans`. */
  id: number;
  /** Segment index of the text or expression that produced this output. */
  seg: number;
  kind: "text" | "expr";
  /** Range in the clean output (UTF-16 offsets, like every JS string index). */
  start: number;
  end: number;
  /** Enclosing span, when output passed through a macro, call or captured variable. */
  parent: number | null;
  /** Loop iterations this output belongs to, outermost first. */
  loops: LoopContext[];
}

export type TraceEvent =
  | { type: "span"; span: number; at: number }
  | { type: "branch"; tag: number; at: number }
  | { type: "iteration"; tag: number; index: number; at: number };

export interface Decoded {
  clean: string;
  spans: Span[];
  /** Everything that happened, in render order. `at` is the output length at that moment. */
  events: TraceEvent[];
  /** Branch tag → number of times the branch was entered. */
  branchHits: Map<number, number>;
  /** `for` tag → number of iterations. */
  iterations: Map<number, number>;
  /** Segment index → number of times it produced output (possibly empty). */
  segHits: Map<number, number>;
  /** `{% generation %}` ranges in the clean output. */
  generation: [number, number][];
}

export class MalformedTraceError extends Error {}

const FIRST = MARK.TEXT.codePointAt(0)!;
const LAST = MARK.CLOSE.codePointAt(0)!;
const CP = {
  TEXT: MARK.TEXT.codePointAt(0)!,
  EXPR: MARK.EXPR.codePointAt(0)!,
  BRANCH: MARK.BRANCH.codePointAt(0)!,
  LOOP: MARK.LOOP.codePointAt(0)!,
  GEN_START: MARK.GEN_START.codePointAt(0)!,
  GEN_END: MARK.GEN_END.codePointAt(0)!,
  SEP: MARK.SEP.codePointAt(0)!,
  CLOSE: MARK.CLOSE.codePointAt(0)!,
};

function bump(map: Map<number, number>, key: number) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function decode(marked: string, structure: Structure): Decoded {
  const pieces: string[] = [];
  let length = 0;
  const spans: Span[] = [];
  const events: TraceEvent[] = [];
  const branchHits = new Map<number, number>();
  const iterations = new Map<number, number>();
  const segHits = new Map<number, number>();
  const generation: [number, number][] = [];
  const stack: number[] = [];
  const currentIteration = new Map<number, number>();
  let genStart: number | null = null;

  let i = 0;
  /** Reads decimal digits up to the next separator marker. */
  const readNumber = (): number => {
    let n = 0;
    let digits = 0;
    while (i < marked.length) {
      const code = marked.charCodeAt(i);
      if (code >= 48 && code <= 57) {
        n = n * 10 + (code - 48);
        digits++;
        i++;
      } else break;
    }
    if (digits === 0 || marked.codePointAt(i) !== CP.SEP) throw new MalformedTraceError("broken marker");
    i += 2;
    return n;
  };

  let plainFrom = 0;
  const flush = (to: number) => {
    if (to > plainFrom) {
      pieces.push(marked.slice(plainFrom, to));
      length += to - plainFrom;
    }
  };

  while (i < marked.length) {
    const code = marked.charCodeAt(i);
    // All markers share one high surrogate, so plain text is skipped quickly.
    if (code !== 0xdbfc) {
      i++;
      continue;
    }
    const cp = marked.codePointAt(i)!;
    if (cp < FIRST || cp > LAST) {
      i += 2;
      continue;
    }
    flush(i);
    i += 2;
    switch (cp) {
      case CP.TEXT:
      case CP.EXPR: {
        const seg = readNumber();
        if (seg >= structure.info.length) throw new MalformedTraceError("unknown segment");
        const parent = stack.length ? stack[stack.length - 1] : null;
        const loops: LoopContext[] = parent === null ? [] : spans[parent].loops.slice();
        for (const tag of structure.info[seg].loops) {
          if (!loops.some((l) => l.tag === tag)) loops.push({ tag, index: currentIteration.get(tag) ?? 0 });
        }
        const span: Span = {
          id: spans.length,
          seg,
          kind: cp === CP.TEXT ? "text" : "expr",
          start: length,
          end: length,
          parent,
          loops,
        };
        spans.push(span);
        stack.push(span.id);
        events.push({ type: "span", span: span.id, at: length });
        bump(segHits, seg);
        break;
      }
      case CP.CLOSE: {
        const id = stack.pop();
        if (id === undefined) throw new MalformedTraceError("unbalanced markers");
        spans[id].end = length;
        break;
      }
      case CP.BRANCH: {
        const tag = readNumber();
        bump(branchHits, tag);
        events.push({ type: "branch", tag, at: length });
        break;
      }
      case CP.LOOP: {
        const tag = readNumber();
        const index = readNumber();
        currentIteration.set(tag, index);
        bump(iterations, tag);
        bump(branchHits, tag);
        events.push({ type: "iteration", tag, index, at: length });
        break;
      }
      case CP.GEN_START:
        genStart = length;
        break;
      case CP.GEN_END:
        if (genStart !== null) generation.push([genStart, length]);
        genStart = null;
        break;
      default:
        throw new MalformedTraceError("stray marker");
    }
    plainFrom = i;
  }
  flush(marked.length);
  // Output cut short on purpose (continue_final_message) leaves spans open; they end where the output ends.
  for (const id of stack) spans[id].end = length;

  return { clean: pieces.join(""), spans, events, branchHits, iterations, segHits, generation };
}
