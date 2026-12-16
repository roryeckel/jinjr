/** Side-by-side differences: between engines, with and without a generation prompt, across turns, or against another template. */
import { useStore, type DiffMode } from "../../state/store";
import { cx, Empty } from "../kit";
import { Verdict } from "./DiffText";
import { TemplateDiff } from "./TemplateDiff";

export function DiffPanel() {
  const ws = useStore((s) => s.ws);
  const results = useStore((s) => s.results);
  const prefix = useStore((s) => s.prefix);
  const flipped = useStore((s) => s.flipped);
  const pythonReady = useStore((s) => s.engineStatus.jinja2.state === "ready");
  const mode = useStore((s) => s.diff.mode);
  const setDiff = useStore((s) => s.setDiff);
  const reference = results.jinja2 ?? results.hf;

  const modes: { id: DiffMode; label: string; hint: string }[] = [
    { id: "engines", label: "Python vs JS", hint: "The same template and inputs in both engines." },
    { id: "generation", label: "Generation prompt", hint: "What add_generation_prompt adds or changes." },
    { id: "prefix", label: "Across turns", hint: "What the model saw and wrote at an earlier turn against the full conversation." },
    { id: "template", label: "Other template", hint: "Another model's template, a saved one, another from the same model, or this one before your edits." },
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
            onClick={() => setDiff({ mode: m.id })}
            className={cx(
              "h-6 rounded-md px-2 text-[11.5px] font-medium",
              mode === m.id ? "bg-accent-soft text-accent" : "text-muted hover:bg-sunken",
            )}
          >
            {m.label}
          </button>
        ))}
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
        {mode === "template" && <TemplateDiff />}
      </div>
    </div>
  );
}
