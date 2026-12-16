/** The Diff tab's "Other template": the current template against one of its siblings, another model's, a saved one or a file. */
import { ArrowRightLeft, ChevronDown, ChevronRight, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SCENARIOS } from "../../core/analyze/scenarios";
import { guessVariables } from "../../core/analyze/variables";
import { commentsKnown, comparedFromBundle, comparedInputs, countChanges, readDifference, sourceDiff, type DiffPart, type SourceHunk, type UnsharedInput } from "../../core/compare";
import { samplesFor, withSamples } from "../../core/examples";
import { analyze } from "../../core/trace";
import { buildContext, type ComparedModel, type Workspace } from "../../core/workspace";
import { getEngines } from "../../engines/pool";
import type { RenderContext, RenderResult } from "../../engines/types";
import { useStore } from "../../state/store";
import { countTokens } from "../../tokenizer/tokenize";
import { Badge, Button, cx, Empty, IconButton, Toggle } from "../kit";
import { fetchRepo } from "../left/LibraryPanel";
import { DiffText, RenderErrors, visible } from "./DiffText";
import { ExampleDiff, tellingApart, useExamples } from "./ExampleDiff";

/** Unchanged lines kept around a change; a longer run is folded. */
const CONTEXT_LINES = 3;
const note = "border-b border-line px-3 py-1.5 text-[12px]";

/** The other side of the comparison. */
interface Other {
  template: string;
  /** Its name in the source it came from, which says whether it reads tools or documents. */
  name: string;
  label: string;
  /** Set when it is not one of this model's own templates. */
  model?: ComparedModel;
}

/** This model's other templates, and the current one as it was before the edits in the editor. `base` is the name without that remark. */
function siblingsOf(ws: Workspace) {
  const current = ws.source?.templateName;
  const entry = ws.siblings.find((t) => t.name === current);
  return [
    ...ws.siblings.filter((t) => (current !== undefined ? t.name !== current : t.template !== ws.template)).map((t) => ({ ...t, base: t.name })),
    ...(entry && entry.template !== ws.template ? [{ ...entry, base: entry.name, name: `${entry.name} (before your edits)` }] : []),
  ];
}

const modelLabel = (model: ComparedModel) => (model.templates.length > 1 ? `${model.title} (${model.templateName})` : model.title);

/**
 * A text once it has been left alone for a moment. Comparing two sources takes
 * long enough (0.2 s for two large, unrelated templates) to hold up typing.
 */
function useSettled(text: string, delay = 250): string {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), delay);
    return () => clearTimeout(timer);
  }, [text, delay]);
  return settled;
}

interface Renders {
  current: RenderResult;
  other: RenderResult;
  /** They are of an earlier template or earlier inputs, or by the JS engine while Python loaded; the new ones are on their way. */
  stale: boolean;
}

/** Both templates rendered by the same engine, a moment after the last change. The last answer stays until the next one, marked `stale`. */
function useRenders(current: string, other: string | undefined, currentContext: RenderContext, otherContext: RenderContext, continueFinal: boolean, pythonReady: boolean): Renders | undefined {
  const [renders, setRenders] = useState<{ of: unknown[]; template: string; current: RenderResult; other: RenderResult }>();
  const of = [current, currentContext, otherContext, continueFinal, pythonReady];
  useEffect(() => {
    if (other === undefined) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      const engines = getEngines();
      const render = (template: string, context: RenderContext) =>
        pythonReady ? engines.jinja2.render(template, context, continueFinal) : engines.hf.render(template, context);
      void Promise.all([render(current, currentContext), render(other, otherContext)]).then(
        ([a, b]) => !cancelled && setRenders({ of, template: other, current: a, other: b }),
      );
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [current, other, currentContext, otherContext, continueFinal, pythonReady]);
  // A render of the template chosen before is not shown under this one's name.
  if (!renders || renders.template !== other) return undefined;
  return { current: renders.current, other: renders.other, stale: renders.of.some((value, i) => value !== of[i]) };
}

/** The inputs both templates read; exact when Python Jinja2 could parse both. */
function useReads(current: string, other: string | undefined, pythonReady: boolean) {
  const [reads, setReads] = useState<{ current: string; other: string; names: [string[], string[]]; exact: boolean }>();
  useEffect(() => {
    if (other === undefined) return;
    let cancelled = false;
    const ask = (template: string) => (pythonReady ? getEngines().jinja2.variables(template, null) : Promise.resolve(null));
    void Promise.all([ask(current), ask(other)]).then(([a, b]) => {
      if (cancelled) return;
      const guess = (template: string) => guessVariables(analyze(template));
      setReads({ current, other, names: [a?.variables ?? guess(current), b?.variables ?? guess(other)], exact: a !== null && b !== null });
    });
    return () => {
      cancelled = true;
    };
  }, [current, other, pythonReady]);
  return reads?.current === current && reads.other === other ? reads : undefined;
}

function Unshared({ label, ignoredBy, inputs, estimated }: { label: string; ignoredBy: string; inputs: UnsharedInput[]; estimated: boolean }) {
  if (!inputs.length) return null;
  const set = inputs.filter((input) => input.set);
  return (
    <p>
      <span className="text-muted">Only {label} reads{estimated ? " (estimated)" : ""}:</span>{" "}
      {inputs.map(({ name }, i) => (
        <span key={name}>
          {i > 0 && ", "}
          <code className="inline-code">{name}</code>
        </span>
      ))}
      {set.length > 0 && (
        <span className="text-warn">
          {" "}
          You pass {set.map(({ name }) => name).join(", ")}, which {ignoredBy} ignores.
        </span>
      )}
    </p>
  );
}

function Tokens({ before, after }: { before: string; after: string }) {
  const tokenizer = useStore((s) => s.tokenizer);
  const counts = useMemo(() => {
    if (!tokenizer) return null;
    try {
      return [countTokens(tokenizer, before), countTokens(tokenizer, after)];
    } catch {
      return null;
    }
  }, [tokenizer, before, after]);
  if (!tokenizer) {
    return (
      <span className="text-muted">
        <button type="button" className="underline hover:text-ink" onClick={() => useStore.setState({ sideTab: "tokens" })}>
          Load a tokenizer
        </button>{" "}
        to compare token counts
      </span>
    );
  }
  if (!counts) return null;
  const delta = counts[1] - counts[0];
  return (
    <span data-testid="diff-tokens" title={`Both counted with ${tokenizer.repo}'s tokenizer`}>
      {counts[0].toLocaleString()} → {counts[1].toLocaleString()} tokens ({delta > 0 ? "+" : delta < 0 ? "−" : "±"}
      {Math.abs(delta).toLocaleString()})
    </span>
  );
}

const gutter = "w-5 shrink-0 text-center text-faint select-none";

function Changed({ parts, kind }: { parts: DiffPart[]; kind: "removed" | "added" }) {
  if (!parts.length) return null;
  const tone = kind === "removed" ? "diff-del" : "diff-add";
  return (
    <div className={cx("flex", kind === "removed" ? "bg-accent-soft" : "bg-good-soft")}>
      <span className={gutter}>{kind === "removed" ? "−" : "+"}</span>
      <pre className="out min-w-0 flex-1">
        {parts.map((part, i) => {
          const marked = part.added || part.removed;
          const value = marked ? visible(part.value) : part.value;
          // The line break that ends the block would only draw an empty line.
          const text = i === parts.length - 1 ? value.replace(/\n$/, "") : value;
          return (
            <span key={i} className={cx(marked && tone, marked && "rounded-sm outline outline-1 outline-current/40 !no-underline")}>
              {text}
            </span>
          );
        })}
      </pre>
    </div>
  );
}

function Same({ lines, first, last }: { lines: string[]; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const head = first ? 0 : CONTEXT_LINES;
  const tail = last ? 0 : CONTEXT_LINES;
  const hidden = lines.length - head - tail;
  const block = (text: string[]) =>
    text.length > 0 && (
      <div className="flex">
        <span className={gutter} />
        <pre className="out min-w-0 flex-1 text-muted">{text.join("\n")}</pre>
      </div>
    );
  if (open || hidden < 2) return block(lines);
  return (
    <>
      {block(lines.slice(0, head))}
      <button type="button" className="block w-full bg-sunken px-5 py-0.5 text-left text-[11.5px] text-muted hover:text-ink" onClick={() => setOpen(true)}>
        Show {hidden} unchanged lines
      </button>
      {block(lines.slice(lines.length - tail))}
    </>
  );
}

/**
 * The title row of one of the two comparisons, which folds it. The second one's
 * row stays at the bottom edge while a long output pushes it out of view, so
 * the template diff is never out of sight; pressed there, it scrolls up to it.
 */
function SectionHead({ title, open, onToggle, sticky, children }: { title: string; open: boolean; onToggle(): void; sticky?: boolean; children?: ReactNode }) {
  const head = useRef<HTMLDivElement>(null);
  const press = () => {
    const scroller = head.current?.parentElement;
    const body = head.current?.nextElementSibling;
    if (open && sticky && scroller && body && head.current) {
      const top = body.getBoundingClientRect().top;
      const box = scroller.getBoundingClientRect();
      if (top >= box.bottom - 4) {
        scroller.scrollTop += top - box.top - head.current.offsetHeight;
        return;
      }
    }
    onToggle();
  };
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div ref={head} className={cx("flex flex-wrap items-center gap-x-2.5 gap-y-1 border-y border-line bg-sunken px-2 py-1.5 text-[12px] -mt-px", sticky && "sticky top-0 bottom-0 z-10")}>
      <button type="button" aria-expanded={open} className="flex items-center gap-1 font-semibold" onClick={press}>
        <Chevron size={13} className="text-muted" /> {title}
      </button>
      {children}
    </div>
  );
}

const places = (count: number) => `${count} ${count === 1 ? "place differs" : "places differ"}`;

function SourceHunks({ hunks }: { hunks: SourceHunk[] }) {
  return (
    <div className="py-1">
      {hunks.map((hunk, i) =>
        hunk.kind === "same" ? (
          // Keyed by its text, so a run opened by hand does not stay open for another template.
          <Same key={`${i}:${hunk.lines.length}:${hunk.lines[0]}`} lines={hunk.lines} first={i === 0} last={i === hunks.length - 1} />
        ) : (
          <div key={i}>
            <Changed parts={hunk.removed} kind="removed" />
            <Changed parts={hunk.added} kind="added" />
          </div>
        ),
      )}
    </div>
  );
}

/** A verdict, or that a new one is on its way: an old one says nothing about what is there now. */
function Verdict({ stale, tone, children }: { stale: boolean; tone: "good" | "accent" | "warn" | "neutral"; children: ReactNode }) {
  return stale ? <Badge>updating…</Badge> : <Badge tone={tone}>{children}</Badge>;
}

/** What the two templates write for the current inputs and for the examples, then how the templates themselves differ. */
function Comparison({ current, currentName, before, other, pythonReady, renders, labels, inputNotes, sourceNotes, sampled }: {
  /** The template in the editor. */
  current: string;
  /** Its name among its model's, if it has one. */
  currentName: string | undefined;
  /** The same once typing has paused: the source that is compared. */
  before: string;
  other: Other;
  pythonReady: boolean;
  renders: Renders | undefined;
  labels: [string, string];
  /** Shown with the outputs: what was passed to each side. */
  inputNotes: ReactNode;
  /** Shown with the sources: what each side reads. */
  sourceNotes: ReactNode;
  /** A sample input was added, so the prompt here is not the one in the Output pane. */
  sampled: boolean;
}) {
  const { ignoreComments, outputOpen, examplesOpen, sourceOpen } = useStore((s) => s.diff);
  const setDiff = useStore((s) => s.setDiff);
  const after = other.template;
  const [total, inCode] = useMemo(() => [countChanges(before, after), countChanges(before, after, { ignoreComments: true })], [before, after]);
  const known = useMemo(() => commentsKnown(before, after), [before, after]);
  const hunks = useMemo(() => (sourceOpen ? sourceDiff(before, after, { ignoreComments }) : []), [before, after, ignoreComments, sourceOpen]);
  const sourceStale = before !== current;

  const examples = useExamples(current, currentName, other, pythonReady);
  // Examples of an earlier template or earlier variables are no evidence for what is said now.
  const apart = examples?.stale ? [] : tellingApart(examples);
  const stale = renders?.stale ?? false;
  const faded = (old: boolean) => cx(old && "opacity-50");

  const a = renders?.current;
  const b = renders?.other;
  const rendered = a?.ok && b?.ok ? { before: a.output, after: b.output } : null;
  const same = rendered !== null && rendered.before === rendered.after;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-[12px]">
        <span className="diff-del rounded px-1 !no-underline">− {labels[0]}</span>
        <span className="diff-add rounded px-1">+ {labels[1]}</span>
      </p>
      <SectionHead title="Output for these inputs" open={outputOpen} onToggle={() => setDiff({ outputOpen: !outputOpen })}>
        {a && b && (
          <Verdict stale={stale} tone={same ? "good" : rendered ? "accent" : "warn"}>
            {same ? "same for these inputs" : rendered ? "differs" : a.ok || b.ok ? "one side fails" : "both fail"}
          </Verdict>
        )}
        {rendered && !stale && <Tokens {...rendered} />}
      </SectionHead>
      {outputOpen && (
        <div data-testid="output-diff" className={faded(stale)}>
          {!same && inputNotes}
          {!a || !b ? (
            <Empty>Rendering…</Empty>
          ) : !rendered ? (
            <RenderErrors before={a} after={b} labels={labels} />
          ) : (
            <>
              {same && !stale && (
                <p className="px-3 py-1.5 text-[12px]">
                  Both templates write the same prompt for the messages, tools and variables you have now.{" "}
                  {total > 0 && <>The templates themselves are not the same, so <strong>other inputs can still give different prompts</strong>{apart.length > 0 && <>, as {apart.length === 1 ? `“${apart[0].scenario.title}” does` : `${apart.length} of the examples do`} below</>}.</>}
                </p>
              )}
              {same && inputNotes}
              {(!same || sampled) && <DiffText {...rendered} />}
            </>
          )}
        </div>
      )}
      <SectionHead title="Example conversations" open={examplesOpen} onToggle={() => setDiff({ examplesOpen: !examplesOpen })}>
        {examples && (
          <Verdict stale={examples.stale} tone={examples.stopped ? "warn" : apart.length ? "accent" : "neutral"}>
            {examples.stopped
              ? `${apart.length ? `${apart.length} ${apart.length === 1 ? "differs" : "differ"}, ` : ""}stopped after ${examples.results.length} of ${SCENARIOS.length}`
              : `${apart.length || "none"} of ${examples.results.length} ${apart.length === 1 ? "differs" : "differ"}`}
          </Verdict>
        )}
      </SectionHead>
      {examplesOpen && (
        <div className={faded(examples?.stale ?? false)}>
          <ExampleDiff run={examples} names={[currentName, other.name]} labels={labels} />
        </div>
      )}
      <SectionHead title="Template source" sticky open={sourceOpen} onToggle={() => setDiff({ sourceOpen: !sourceOpen })}>
        <Verdict stale={sourceStale} tone={total === 0 ? "good" : "accent"}>{total === 0 ? "the same template" : places(total)}</Verdict>
        {!sourceStale && !known && ignoreComments && <span className="text-warn">comments are shown while a template has a syntax error</span>}
        {!sourceStale && known && total > 0 && inCode !== total && (
          <span className="text-muted">{inCode === 0 ? "only in comments and blank lines" : `${inCode} without comments and blank lines`}</span>
        )}
        {total > 0 && sourceOpen && (
          <span className="ml-auto">
            <Toggle
              checked={ignoreComments}
              onChange={(value) => setDiff({ ignoreComments: value })}
              label="Ignore comments and blank lines"
              title="A blank line in a template can still reach the prompt."
            />
          </span>
        )}
      </SectionHead>
      {sourceOpen && (
        <div data-testid="source-diff" className={faded(sourceStale)}>
          {sourceNotes}
          {hunks.some((hunk) => hunk.kind === "change") && <SourceHunks hunks={hunks} />}
        </div>
      )}
    </>
  );
}

/** A comparison that came with a share link: the link names the repo, and nothing is downloaded until this is pressed. */
function LoadCompared({ model }: { model: ComparedModel }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    setBusy(true);
    setError(null);
    const found = await fetchRepo(model.repo!, model.revision);
    setBusy(false);
    const state = useStore.getState();
    // Another template was chosen while this one downloaded.
    if (state.ws.compare !== model) return;
    if (typeof found === "string") {
      setError(found);
      return;
    }
    const compare = comparedFromBundle(found, state.ws.tools !== null, model.templateName);
    state.patchWs({ compare });
    if (compare.templateName !== model.templateName) {
      state.notify(`${model.repo} has no “${model.templateName}” template, so ${compare.templateName} is shown`);
    }
  };
  return (
    <div className="space-y-2 p-3 text-[12px]">
      <p>
        This link compares the template with <code className="inline-code">{model.repo}</code>
        {model.templateName !== "default" && <> ({model.templateName})</>}.
      </p>
      <Button variant="primary" disabled={busy} onClick={() => void load()}>
        {busy ? "Loading…" : `Load ${model.repo} to compare`}
      </Button>
      <p className="text-muted">Its template is downloaded from the Hugging Face Hub{model.revision ? `, as it was at ${model.revision.slice(0, 12)}` : ""}.</p>
      {error && <p className="rounded-md bg-accent-soft px-2 py-1.5 text-accent">{error}</p>}
    </div>
  );
}

export function TemplateDiff() {
  const ws = useStore((s) => s.ws);
  const sibling = useStore((s) => s.diff.sibling);
  const setDiff = useStore((s) => s.setDiff);
  const patchWs = useStore((s) => s.patchWs);
  const pythonReady = useStore((s) => s.engineStatus.jinja2.state === "ready");
  const { compare } = ws;

  const siblings = useMemo(() => siblingsOf(ws), [ws]);
  // The one picked; else the compared model; else the first of this model's own.
  const own = siblings.find((t) => t.name === sibling) ?? (compare ? undefined : siblings[0]);
  const other = useMemo<Other | undefined>(() => {
    if (own) return { template: own.template, name: own.base, label: `“${own.name}” template` };
    const entry = compare?.templates.find((t) => t.name === compare.templateName);
    return compare && entry ? { template: entry.template, name: entry.name, label: modelLabel(compare), model: compare } : undefined;
  }, [own?.name, own?.template, compare]);

  // The inputs either template reads and none is passed for: samples are added, as a switch would, for both sides.
  const currentName = ws.source?.templateName;
  const samples = other ? samplesFor([currentName, other.name], ws) : [];
  const [currentContext, otherContext] = useMemo(() => {
    const inputs = other ? withSamples([currentName, other.name], ws) : ws;
    return [buildContext(inputs), buildContext(other?.model ? comparedInputs(inputs, other.model) : inputs)];
  }, [ws.messages, ws.tools, ws.documents, ws.vars, currentName, other]);
  const renders = useRenders(ws.template, other?.template, currentContext, otherContext, ws.continueFinal, pythonReady);
  const settled = useSettled(ws.template);
  const reads = useReads(settled, other?.template, pythonReady);
  const [onlyCurrent, onlyOther] = useMemo(() => (reads ? readDifference(reads.names[0], reads.names[1], ws) : [[], []]), [reads, ws]);

  const openDialog = () => useStore.setState({ dialog: "compare" });
  const choices = siblings.length + (compare ? Math.max(compare.templates.length, 1) : 0);
  const pending = !own && compare !== null && !compare.templates.length;

  let body: ReactNode;
  if (pending) body = <LoadCompared key={compare.repo} model={compare} />;
  else if (!other) body = <Empty>Compare this template with another model's, a saved one or a file. Both are rendered with the inputs you have now.</Empty>;
  else {
    const labels: [string, string] = ["this template", other.label];
    const ownTokens = other.model && Object.keys(other.model.specialTokens).length > 0;
    body = (
      <Comparison
        current={ws.template}
        currentName={currentName}
        before={settled}
        other={other}
        pythonReady={pythonReady}
        renders={renders}
        labels={labels}
        sampled={samples.length > 0}
        inputNotes={
          <>
            {samples.length > 0 && (
              <p className={cx(note, "text-muted")} data-testid="diff-sample-note">
                {samples.map(({ field, what, name }) => (
                  <span key={field}>No {field} are passed, and the “{name}” template reads them, so both templates are rendered here with {what} added. </span>
                ))}
                Your inputs are unchanged.
              </p>
            )}
            {other.model && (
              <p className={cx(note, "text-muted")}>
                {ownTokens
                  ? "Each side has its own model's special tokens; every other input is the same."
                  : `${other.model.title} comes without special tokens, so this model's are used for both.`}
              </p>
            )}
          </>
        }
        sourceNotes={
          onlyCurrent.length + onlyOther.length > 0 && (
            <div className={cx(note, "space-y-0.5")} data-testid="diff-status">
              <Unshared label={labels[0]} ignoredBy={other.label} inputs={onlyCurrent} estimated={!reads?.exact} />
              <Unshared label={other.label} ignoredBy={labels[0]} inputs={onlyOther} estimated={!reads?.exact} />
            </div>
          )
        }
      />
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-1.5">
        {choices > 1 && (
          <select
            aria-label="Template to compare with"
            className="h-6 max-w-64 min-w-0 rounded-md border border-line bg-panel px-1 text-[11.5px]"
            value={own ? `own:${own.name}` : `model:${compare?.templateName}`}
            onChange={(event) => {
              const [, from, name] = /^(own|model):(.*)$/s.exec(event.target.value)!;
              if (from === "own") setDiff({ sibling: name });
              else {
                setDiff({ sibling: null });
                if (compare && compare.templateName !== name) patchWs({ compare: { ...compare, templateName: name } });
              }
            }}
          >
            {siblings.length > 0 && (
              <optgroup label="This model">
                {siblings.map((t) => <option key={t.name} value={`own:${t.name}`}>{t.name}</option>)}
              </optgroup>
            )}
            {compare && (
              <optgroup label={compare.title}>
                {(compare.templates.length ? compare.templates.map((t) => t.name) : [compare.templateName]).map((name) => (
                  <option key={name} value={`model:${name}`}>{siblings.length > 0 && name === "default" ? `${compare.title}` : name}</option>
                ))}
              </optgroup>
            )}
          </select>
        )}
        <Button size="sm" onClick={openDialog}>
          <ArrowRightLeft size={12} /> Compare with…
        </Button>
        {compare && !own && (
          <IconButton label={`Stop comparing with ${compare.title}`} onClick={() => patchWs({ compare: null })}>
            <X size={13} />
          </IconButton>
        )}
      </div>
      {body}
    </>
  );
}
