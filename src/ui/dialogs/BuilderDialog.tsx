/** Build a new template from a few choices, with a live preview of the code. */
import { useMemo, useState } from "react";
import { buildTemplate, DEFAULT_OPTIONS, FAMILIES, type BuilderOptions } from "../../core/builder";
import { useStore } from "../../state/store";
import { Button, cx, Dialog, inputClass, Toggle } from "../kit";

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string; hint?: string; disabled?: boolean }[];
  onChange(value: T): void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">{label}</legend>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            title={option.hint}
            disabled={option.disabled}
            aria-pressed={value === option.id}
            onClick={() => onChange(option.id)}
            className={cx(
              "h-7 rounded-md border px-2 text-[12px] font-medium disabled:opacity-40",
              value === option.id ? "border-accent bg-accent-soft text-accent" : "border-line hover:bg-sunken",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function BuilderDialog({ onClose }: { onClose(): void }) {
  const [options, setOptions] = useState<BuilderOptions>(DEFAULT_OPTIONS);
  const set = <K extends keyof BuilderOptions>(key: K, value: BuilderOptions[K]) => setOptions((o) => ({ ...o, [key]: value }));
  const family = FAMILIES.find((f) => f.id === options.family)!;
  const template = useMemo(() => buildTemplate(options), [options]);

  const use = () => {
    const state = useStore.getState();
    state.replaceWs({
      ...state.ws,
      name: `${family.title} template`,
      template,
      vars: { ...Object.fromEntries(Object.entries(state.ws.vars).filter(([k]) => !/_token$/.test(k))), ...family.tokens },
      source: null,
      siblings: [],
      tokenizer: { addBosToken: null, addedTokens: family.special, hasTokenizerJson: false },
    });
    onClose();
  };

  return (
    <Dialog title="Build a template" onClose={onClose} wide>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="space-y-3">
          <Choice label="Prompt format" value={options.family} onChange={(v) => set("family", v)} options={FAMILIES.map((f) => ({ id: f.id, label: f.title, hint: f.description }))} />
          <p className="-mt-1.5 text-[11.5px] text-muted">{family.description}</p>
          <Choice
            label="System prompt"
            value={options.system === "native" && !family.nativeSystem ? "merge" : options.system}
            onChange={(v) => set("system", v)}
            options={[
              { id: "native", label: "Own turn", hint: "A separate system turn.", disabled: !family.nativeSystem },
              { id: "merge", label: "Merge into first user turn", hint: "For formats without a system role." },
              { id: "reject", label: "Refuse", hint: "Raise an error when a system message is passed." },
            ]}
          />
          {options.system !== "reject" && (
            <label className="block">
              <span className="mb-1 block text-[11px] font-semibold tracking-wider text-muted uppercase">Default system prompt</span>
              <input className={inputClass} placeholder="None" value={options.defaultSystem} onChange={(event) => set("defaultSystem", event.target.value)} />
            </label>
          )}
          <Choice
            label="Reasoning (reasoning_content)"
            value={options.reasoning}
            onChange={(v) => set("reasoning", v)}
            options={[
              { id: "none", label: "Ignore" },
              { id: "last", label: "Final turn only", hint: "Drops reasoning from earlier turns; saves tokens but rewrites history." },
              { id: "all", label: "Every turn", hint: "Keeps prompts prefix-stable." },
            ]}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Toggle checked={options.tools} onChange={(v) => set("tools", v)} label="Tools and tool calls" />
            <Toggle checked={options.bos} onChange={(v) => set("bos", v)} label="Write the BOS token" />
            <Toggle checked={options.generationPrompt && options.family !== "inst"} onChange={(v) => set("generationPrompt", v)} label="Generation prompt" title="[INST] formats need none: the answer follows [/INST] directly." />
            <Toggle checked={options.strictAlternation} onChange={(v) => set("strictAlternation", v)} label="Require alternating turns" />
            <Toggle checked={options.contentParts} onChange={(v) => set("contentParts", v)} label="Accept content parts" title="Message content given as a list of {type, text} parts." />
          </div>
        </div>
        <div className="flex min-h-0 flex-col">
          <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted uppercase">Template</div>
          <pre className="max-h-[52vh] min-h-48 flex-1 overflow-auto rounded-lg border border-line bg-sunken p-2.5 font-mono text-[11.5px] leading-relaxed">{template}</pre>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-[11.5px] text-muted">Replaces the template in the editor; your messages stay.</span>
            <Button variant="primary" className="ml-auto" onClick={use}>Use this template</Button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
