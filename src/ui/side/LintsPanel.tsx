import { AlertTriangle, CheckCircle2, Info } from "lucide-react";
import { useMemo } from "react";
import { runLints, type Lint } from "../../core/analyze/lints";
import { useStore } from "../../state/store";
import { cx } from "../kit";

const ICON = {
  warn: <AlertTriangle size={14} className="text-warn" />,
  info: <Info size={14} className="text-info" />,
  good: <CheckCircle2 size={14} className="text-good" />,
};

export function useLints(): Lint[] {
  const analysis = useStore((s) => s.analysis);
  const variables = useStore((s) => s.variables);
  const defaults = useStore((s) => s.defaults);
  const workspace = useStore((s) => s.ws);
  const results = useStore((s) => s.results);
  const flipped = useStore((s) => s.flipped);
  const prefix = useStore((s) => s.prefix);
  return useMemo(
    () =>
      runLints({
        analysis,
        variables,
        defaults,
        workspace,
        results,
        flippedGenerationPrompt: flipped ?? undefined,
        prefix: prefix ?? undefined,
      }),
    [analysis, variables, defaults, workspace, results, flipped, prefix],
  );
}

export function LintsPanel() {
  const lints = useLints();
  const selected = useStore((s) => s.lintRange);
  return (
    <div className="h-full space-y-1.5 overflow-auto p-2.5">
      {lints.map((lint) => {
        const active = lint.range && selected && lint.range[0] === selected[0] && lint.range[1] === selected[1];
        return (
          <button
            key={lint.id}
            type="button"
            disabled={!lint.range}
            onClick={() => useStore.setState({ lintRange: active ? null : (lint.range ?? null) })}
            className={cx(
              "flex w-full gap-2 rounded-lg border border-line p-2 text-left disabled:cursor-default",
              lint.range && "hover:bg-sunken",
              active && "!border-warn bg-warn-soft/50",
            )}
          >
            <span className="mt-0.5 shrink-0">{ICON[lint.severity]}</span>
            <span>
              <span className="block text-[12.5px] font-semibold whitespace-pre-wrap">{lint.title}</span>
              <span className="block text-[12px] text-muted">{lint.detail}</span>
              {lint.range && <span className="mt-0.5 block text-[11px] text-faint">Click to {active ? "clear the highlight" : "show it in the template"}.</span>}
            </span>
          </button>
        );
      })}
      {!lints.length && <p className="p-1.5 text-muted">No findings yet.</p>}
    </div>
  );
}
