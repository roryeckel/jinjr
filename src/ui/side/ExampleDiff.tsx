/** Which of the example conversations two templates render differently, whatever they do with the current inputs. */
import { ChevronDown, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { SCENARIOS, type Scenario } from "../../core/analyze/scenarios";
import { compareRenders, exampleContexts, type RenderComparison } from "../../core/compare";
import { samplesFor, scenarioPatch } from "../../core/examples";
import type { ComparedModel } from "../../core/workspace";
import { getEngines } from "../../engines/pool";
import type { RenderResult } from "../../engines/types";
import { useStore } from "../../state/store";
import { Button } from "../kit";
import { DiffText, RenderErrors } from "./DiffText";

export interface ExampleResult {
  scenario: Scenario;
  outcome: RenderComparison;
  before: RenderResult;
  after: RenderResult;
}

export interface ExampleRun {
  template: string;
  results: ExampleResult[];
  /** A template ran out of time, so the examples after that one were not tried. */
  stopped: boolean;
}

/** The template compared with, and what decides its inputs. */
interface Other {
  template: string;
  name: string;
  model?: ComparedModel;
}

/**
 * Renders every example with both templates, with the variables that are set.
 * `currentName` is the current template's name among its model's, if it has one.
 * The last answer stays until the next one is complete, marked `stale`; undefined before the first.
 */
export function useExamples(current: string, currentName: string | undefined, { template: other, name, model }: Other, pythonReady: boolean): (ExampleRun & { stale: boolean }) | undefined {
  const vars = useStore((s) => s.ws.vars);
  const [run, setRun] = useState<ExampleRun & { of: unknown[] }>();
  const of = [current, currentName, name, model, vars, pythonReady];
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(async () => {
      const engines = getEngines();
      const engine = pythonReady ? engines.jinja2 : engines.hf;
      const results: ExampleResult[] = [];
      let stopped = false;
      for (const scenario of SCENARIOS) {
        const [a, b] = exampleContexts(scenario, vars, [currentName, name], model);
        const [before, after] = await Promise.all([engine.render(current, a), engine.render(other, b)]);
        if (cancelled) return;
        // It would most likely run out of time on the rest too, stopping the engine for seconds each time.
        if ((!before.ok && before.timeout) || (!after.ok && after.timeout)) {
          stopped = true;
          break;
        }
        results.push({ scenario, outcome: compareRenders(before, after), before, after });
      }
      setRun({ template: other, results, stopped, of });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current, currentName, other, name, model, vars, pythonReady]);
  if (run?.template !== other) return undefined;
  return { ...run, stale: run.of.some((value, i) => value !== of[i]) };
}

/** The examples that tell the two templates apart. */
export const tellingApart = (run: ExampleRun | undefined) =>
  run?.results.filter(({ outcome }) => outcome !== "same" && outcome !== "both fail") ?? [];

function Row({ result, labels }: { result: ExampleResult; labels: [string, string] }) {
  const [open, setOpen] = useState(false);
  const { scenario, outcome, before, after } = result;
  const Chevron = open ? ChevronDown : ChevronRight;
  const load = () => {
    const { ws, patchWs } = useStore.getState();
    patchWs(scenarioPatch(scenario, ws.vars));
  };
  return (
    <li className="border-b border-line last:border-b-0">
      <div className="flex items-center gap-2 px-2 py-1">
        <button type="button" aria-expanded={open} title={scenario.description} className="flex min-w-0 flex-1 items-center gap-1 text-left hover:text-accent" onClick={() => setOpen(!open)}>
          <Chevron size={13} className="shrink-0 text-muted" />
          <span className="font-medium">{scenario.title}</span>
          {outcome !== "differ" && (
            <span className="min-w-0 truncate text-warn">{outcome === "first fails" ? labels[0] : labels[1]} fails</span>
          )}
        </button>
        <Button size="sm" variant="ghost" onClick={load} title="Use this conversation as the inputs, in place of yours">Load</Button>
      </div>
      {open && (before.ok && after.ok ? <DiffText before={before.output} after={after.output} /> : <RenderErrors before={before} after={after} labels={labels} />)}
    </li>
  );
}

const titles = (results: ExampleResult[]) => results.map(({ scenario }) => scenario.title).join(", ");

/** An example's inputs without anything set, to see what the templates find missing in it. */
const NOTHING = { messages: [], tools: null, documents: null };

export function ExampleDiff({ run, names, labels }: { run: ExampleRun | undefined; names: readonly (string | undefined)[]; labels: [string, string] }) {
  const continueFinal = useStore((s) => s.ws.continueFinal);
  if (!run) return <p className="px-3 py-1.5 text-[12px] text-muted">Trying the examples…</p>;
  const apart = tellingApart(run);
  const same = run.results.filter(({ outcome }) => outcome === "same");
  const failing = run.results.filter(({ outcome }) => outcome === "both fail");
  return (
    <div className="text-[12px]" data-testid="example-diff">
      {apart.length > 0 && <ul>{apart.map((result) => <Row key={result.scenario.id} result={result} labels={labels} />)}</ul>}
      <div className="space-y-0.5 px-3 py-1.5 text-muted">
        {same.length > 0 && <p>Same prompt: {titles(same)}.</p>}
        {failing.length > 0 && <p>Both fail: {titles(failing)}.</p>}
        {run.stopped && <p className="text-warn">Stopped early: a template ran out of time, so the remaining examples were not tried.</p>}
        {samplesFor(names, NOTHING).map(({ field, what, name }) => (
          <p key={field}>Examples without {field} are rendered with {what} added, since the “{name}” template reads them.</p>
        ))}
        <p>
          Rendered with the variables you have set, except add_generation_prompt, which each example sets itself.
          {continueFinal && " continue_final_message is not applied."}
        </p>
      </div>
    </div>
  );
}
