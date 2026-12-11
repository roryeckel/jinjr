/** What does this template support? Standard conversations, rendered by both engines. */
import { AlertTriangle, Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { judge, SCENARIOS, type Scenario, type ScenarioOutcome } from "../../core/analyze/scenarios";
import { scenarioPatch } from "../../core/examples";
import { getEngines } from "../../engines/pool";
import { ENGINE_LABELS, type EngineId } from "../../engines/types";
import { useStore } from "../../state/store";
import { Button, cx } from "../kit";

type Row = Record<EngineId, ScenarioOutcome>;

function Cell({ outcome }: { outcome: ScenarioOutcome | undefined }) {
  if (!outcome) return <span className="text-faint">…</span>;
  if (outcome.status === "unavailable") return <span className="text-faint">loading</span>;
  if (outcome.status === "ok") {
    return <span className="inline-flex items-center gap-1 text-good"><Check size={13} /> works</span>;
  }
  if (outcome.status === "dropped") {
    return (
      <span className="inline-flex items-start gap-1 text-warn" title="The template rendered, but this input does not appear in the prompt.">
        <AlertTriangle size={13} className="mt-0.5 shrink-0" /> drops {outcome.missing.join(", ")}
      </span>
    );
  }
  if (outcome.status === "stringified") {
    return (
      <span
        className="inline-flex items-start gap-1 text-warn"
        title={'The template printed the list of content parts itself, so the model would read raw data such as {"type": "image"} instead of the text and an image.'}
      >
        <AlertTriangle size={13} className="mt-0.5 shrink-0" /> prints the parts as data
      </span>
    );
  }
  return (
    <span className="inline-flex items-start gap-1 text-accent" title={outcome.error}>
      <X size={13} className="mt-0.5 shrink-0" /> <span className="line-clamp-2">{outcome.error}</span>
    </span>
  );
}

export function MatrixPanel() {
  const template = useStore((s) => s.ws.template);
  const vars = useStore((s) => s.ws.vars);
  const pythonReady = useStore((s) => s.engineStatus.jinja2.state === "ready");
  const patchWs = useStore((s) => s.patchWs);
  const [rows, setRows] = useState<Record<string, Partial<Row>>>({});

  useEffect(() => {
    let cancelled = false;
    setRows({});
    const timer = setTimeout(async () => {
      const engines = getEngines();
      const { add_generation_prompt: _flag, ...kept } = vars;
      for (const scenario of SCENARIOS) {
        const context = { ...kept, ...scenario.context };
        const [hf, jinja2] = await Promise.all([
          engines.hf.render(template, context),
          pythonReady ? engines.jinja2.render(template, context) : null,
        ]);
        if (cancelled) return;
        setRows((current) => ({
          ...current,
          [scenario.id]: { hf: judge(scenario, hf), jinja2: jinja2 ? judge(scenario, jinja2) : { status: "unavailable" } },
        }));
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [template, vars, pythonReady]);

  const load = (scenario: Scenario) => patchWs(scenarioPatch(scenario, vars));

  return (
    <div className="h-full overflow-auto">
      <table className="w-full border-collapse text-[12px]">
        <thead className="sticky top-0 bg-panel text-left text-[11px] tracking-wider text-muted uppercase">
          <tr>
            <th className="border-b border-line px-3 py-1.5 font-semibold">Conversation</th>
            {(["jinja2", "hf"] as const).map((id) => (
              <th key={id} className="w-[27%] border-b border-line px-2 py-1.5 font-semibold">{ENGINE_LABELS[id]}</th>
            ))}
            <th className="border-b border-line" />
          </tr>
        </thead>
        <tbody>
          {SCENARIOS.map((scenario) => {
            const row = rows[scenario.id];
            const differ = row?.hf && row.jinja2 && row.jinja2.status !== "unavailable" && row.hf.status !== row.jinja2.status;
            return (
              <tr key={scenario.id} className={cx("align-top", differ && "bg-warn-soft/40")}>
                <td className="border-b border-line px-3 py-1.5">
                  <div className="font-medium">{scenario.title}</div>
                  <div className="text-[11.5px] text-muted">{scenario.description}</div>
                </td>
                <td className="border-b border-line px-2 py-1.5"><Cell outcome={row?.jinja2} /></td>
                <td className="border-b border-line px-2 py-1.5"><Cell outcome={row?.hf} /></td>
                <td className="border-b border-line px-2 py-1.5 text-right">
                  <Button size="sm" variant="ghost" onClick={() => load(scenario)} title="Use this conversation as the inputs">Load</Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="p-3 text-[11.5px] text-faint">
        Each row renders a small standard conversation with this template. “Drops” means it rendered, but that input is missing from the prompt, so the model would never see it. “Prints the parts as data” means the template wrote the list of content parts into the prompt as it is, instead of its text.
      </p>
    </div>
  );
}
