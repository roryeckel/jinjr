/** Side-by-side differences: between engines, with and without a generation prompt, across turns, or against another template. */
import { diffWordsWithSpace } from "diff";
import { useEffect, useMemo, useState } from "react";
import { buildContext } from "../../core/workspace";
import { getEngines } from "../../engines/pool";
import type { RenderResult } from "../../engines/types";
import { useStore } from "../../state/store";
import { Badge, cx, Empty } from "../kit";

type Mode = "engines" | "generation" | "prefix" | "template";

const visible = (text: string) => text.replace(/\n/g, "↵\n");

export function DiffText({ before, after }: { before: string; after: string }) {
  const parts = useMemo(() => diffWordsWithSpace(before, after), [before, after]);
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

function Verdict({ before, after, labels }: { before: RenderResult | undefined; after: RenderResult | undefined; labels: [string, string] }) {
  if (!before || !after) return <Empty>Rendering…</Empty>;
  if (!before.ok || !after.ok) {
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
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-1.5 text-[12px]">
        {before.output === after.output ? (
          <Badge tone="good">identical</Badge>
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

export function DiffPanel() {
  const ws = useStore((s) => s.ws);
  const results = useStore((s) => s.results);
  const prefix = useStore((s) => s.prefix);
  const flipped = useStore((s) => s.flipped);
  const pythonReady = useStore((s) => s.engineStatus.jinja2.state === "ready");
  const [mode, setMode] = useState<Mode>("engines");
  const [other, setOther] = useState<string>("");
  /** The other template's render, kept with the template it belongs to. */
  const [otherRender, setOtherRender] = useState<{ template: string; result: RenderResult }>();
  const siblings = ws.siblings.filter((t) => t.template !== ws.template);
  const reference = results.jinja2 ?? results.hf;
  const otherTemplate = siblings.find((t) => t.name === other) ?? siblings[0];
  // A render of the variant chosen before is not shown under the new one's name.
  const otherResult = otherRender && otherRender.template === otherTemplate?.template ? otherRender.result : undefined;

  useEffect(() => {
    if (mode !== "template" || !otherTemplate) return;
    let cancelled = false;
    const engines = getEngines();
    const engine = pythonReady ? engines.jinja2 : engines.hf;
    const template = otherTemplate.template;
    void engine.render(template, buildContext(ws)).then((result) => !cancelled && setOtherRender({ template, result }));
    return () => {
      cancelled = true;
    };
  }, [mode, otherTemplate, ws, pythonReady]);

  const modes: { id: Mode; label: string; hint: string }[] = [
    { id: "engines", label: "Python vs JS", hint: "The same template and inputs in both engines." },
    { id: "generation", label: "Generation prompt", hint: "What add_generation_prompt adds or changes." },
    { id: "prefix", label: "Across turns", hint: "What the model saw and wrote at an earlier turn against the full conversation." },
    ...(siblings.length ? [{ id: "template" as const, label: "Other template", hint: "Another template from the same model." }] : []),
  ];
  const broken = prefix?.checks.find((c) => !c.stable) ?? prefix?.checks[prefix.checks.length - 1];
  const genOn = ws.vars.add_generation_prompt ? reference : (flipped ?? undefined);
  const genOff = ws.vars.add_generation_prompt ? (flipped ?? undefined) : reference;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-line px-2.5 py-1.5">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            title={m.hint}
            onClick={() => setMode(m.id)}
            className={cx(
              "h-6 rounded-md px-2 text-[11.5px] font-medium",
              mode === m.id ? "bg-accent-soft text-accent" : "text-muted hover:bg-sunken",
            )}
          >
            {m.label}
          </button>
        ))}
        {mode === "template" && siblings.length > 1 && (
          <select
            aria-label="Template to compare with"
            className="ml-auto h-6 rounded-md border border-line bg-panel px-1 text-[11.5px]"
            value={otherTemplate?.name}
            onChange={(event) => setOther(event.target.value)}
          >
            {siblings.map((t) => <option key={t.name}>{t.name}</option>)}
          </select>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {mode === "engines" &&
          (pythonReady || results.jinja2 ? (
            <>
              {ws.continueFinal && (
                <p className="border-b border-line bg-warn-soft px-3 py-1.5 text-[12px] text-warn">
                  continue_final_message is on, and only the Python engine applies it. Differences at the end of the prompt come from that, not from the template.
                </p>
              )}
              <Verdict before={results.jinja2} after={results.hf} labels={["Python Jinja2 only", "@huggingface/jinja only"]} />
            </>
          ) : (
            <Empty>Python Jinja2 is still loading.</Empty>
          ))}
        {mode === "generation" && (
          <Verdict before={genOff} after={genOn} labels={["without add_generation_prompt", "with add_generation_prompt"]} />
        )}
        {mode === "prefix" &&
          (broken ? (
            <>
              <p className="border-b border-line px-3 py-1.5 text-[12px] text-muted">
                {broken.kind === "reply"
                  ? `The conversation right after message ${broken.turn + 1} was written, compared with the start of the full conversation.`
                  : `Prompt that produced message ${broken.turn + 1}, compared with the start of the full conversation.`}{" "}
                {broken.stable ? "It is an exact prefix, so caches stay valid." : `They part ways at character ${broken.divergesAt}.`}
              </p>
              <Verdict
                before={{ ok: true, output: broken.prompt }}
                after={{ ok: true, output: broken.later.slice(0, Math.max(broken.prompt.length, broken.divergesAt + 200)) }}
                labels={["earlier render only", "later prompt only"]}
              />
            </>
          ) : (
            <Empty>{prefix?.note ?? "Waiting for Python Jinja2…"}</Empty>
          ))}
        {mode === "template" && otherTemplate && (
          <Verdict before={reference} after={otherResult} labels={["this template", `“${otherTemplate.name}” template`]} />
        )}
      </div>
    </div>
  );
}
