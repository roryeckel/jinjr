/** Two texts as one, with what differs marked. */
import { useMemo } from "react";
import { wordDiff } from "../../core/compare";
import type { RenderResult } from "../../engines/types";
import { Badge, cx, Empty } from "../kit";

export const visible = (text: string) => text.replace(/\n/g, "↵\n");

export function DiffText({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => wordDiff(before, after), [before, after]);
  if (before === after) {
    return <pre className="out p-3">{after}</pre>;
  }
  return (
    <pre className="out p-3">
      {parts.map((part, i) => (
        <span key={i} className={cx(part.added && "diff-add", part.removed && "diff-del")}>
          {part.added || part.removed ? visible(part.value) : part.value}
        </span>
      ))}
    </pre>
  );
}

/** Says which side a render failed on, and why. */
export function RenderErrors({ before, after, labels }: { before: RenderResult; after: RenderResult; labels: [string, string] }) {
  return (
    <div className="space-y-2 p-3 text-[12px]">
      {[before, after].map((r, i) => (
        <p key={i}>
          <span className="font-semibold">{labels[i]}:</span>{" "}
          {r.ok ? <span className="text-good">renders</span> : <span className="text-accent">{r.error}</span>}
        </p>
      ))}
    </div>
  );
}

export function Verdict({ before, after, labels }: { before: RenderResult | undefined; after: RenderResult | undefined; labels: [string, string] }) {
  if (!before || !after) return <Empty>Rendering…</Empty>;
  if (!before.ok || !after.ok) return <RenderErrors before={before} after={after} labels={labels} />;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[12px]">
        {before.output === after.output ? (
          <Badge tone="good">identical for these inputs</Badge>
        ) : (
          <>
            <span className="diff-del rounded px-1">{labels[0]}</span>
            <span className="diff-add rounded px-1">{labels[1]}</span>
            <span className="text-muted">Unmarked text is the same in both.</span>
          </>
        )}
      </div>
      <DiffText before={before.output} after={after.output} />
    </>
  );
}
