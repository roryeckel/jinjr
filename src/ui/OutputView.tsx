/**
 * The rendered prompt. Every piece knows which template segment produced it, so
 * pointing at output lights up the code, and the other way round.
 */
import { Copy } from "lucide-react";
import { memo, useEffect, useMemo, useRef, type ReactNode } from "react";
import { unseenCaptures } from "../core/coverage";
import { noneInputs, parseArguments, SAMPLE_INPUTS, STRING_ARGUMENTS_HINT } from "../core/examples";
import type { Span } from "../core/decode";
import type { StmtSeg } from "../core/lexer";
import { findTokens, type TokenMatch } from "../core/tokens";
import type { Trace } from "../core/trace";
import { ENGINE_LABELS, ENGINE_NOTES, type EngineId } from "../engines/types";
import { useActiveResult, useStore, type EnginePref } from "../state/store";
import { keepCards } from "./InputsPanel";
import { Badge, Button, copyText, cx, IconButton, Pane, revealIn, Toggle } from "./kit";

interface Piece {
  start: number;
  end: number;
  span: Span | null;
}

/** Cuts the output into the smallest ranges that came from a single template segment. */
export function buildPieces(output: string, trace: Trace | null): Piece[] {
  if (!trace) return output ? [{ start: 0, end: output.length, span: null }] : [];
  const children = new Map<number, Span[]>();
  const top: Span[] = [];
  for (const span of trace.spans) {
    if (span.parent === null) top.push(span);
    else {
      const list = children.get(span.parent);
      if (list) list.push(span);
      else children.set(span.parent, [span]);
    }
  }
  const pieces: Piece[] = [];
  const add = (start: number, end: number, span: Span | null) => {
    if (end > start) pieces.push({ start, end, span });
  };
  const visit = (span: Span) => {
    let at = span.start;
    for (const child of children.get(span.id) ?? []) {
      add(at, child.start, span);
      visit(child);
      at = Math.max(at, child.end);
    }
    add(at, span.end, span);
  };
  let at = 0;
  for (const span of top) {
    add(at, span.start, null);
    visit(span);
    at = Math.max(at, span.end);
  }
  add(at, output.length, null);
  return pieces;
}

const WS_RE = /\n|\t|(?<=^|\n) +| +(?=\n|$)| {2,}/g;

/** Text with newlines, tabs and easily-missed spaces wrapped so CSS can show them. */
function whitespace(text: string, key: string, edges: boolean): ReactNode[] {
  const nodes: ReactNode[] = [];
  let at = 0;
  const push = (from: number, to: number) => {
    if (to > from) nodes.push(text.slice(from, to));
  };
  const mark = (from: number, to: number) => {
    const chunk = text.slice(from, to);
    const cls = chunk === "\n" ? "ws-nl" : chunk === "\t" ? "ws-tab" : null;
    if (cls) nodes.push(<span key={`${key}:${from}`} className={cls}>{chunk}</span>);
    else for (let i = from; i < to; i++) nodes.push(<span key={`${key}:${i}`} className="ws-sp"> </span>);
  };
  // Spaces at the edges of a piece are where templates most often go wrong, so always show those.
  let lead = 0;
  let trail = text.length;
  if (edges) {
    while (lead < text.length && text[lead] === " ") lead++;
    while (trail > lead && text[trail - 1] === " ") trail--;
    mark(0, lead);
    at = lead;
  }
  WS_RE.lastIndex = at;
  for (const m of text.slice(0, trail).matchAll(WS_RE)) {
    if (m.index < at) continue;
    push(at, m.index);
    mark(m.index, m.index + m[0].length);
    at = m.index + m[0].length;
  }
  push(at, trail);
  if (edges) mark(trail, text.length);
  return nodes;
}

function pieceContent(output: string, piece: Piece, tokens: TokenMatch[], index: number): ReactNode[] {
  const nodes: ReactNode[] = [];
  let at = piece.start;
  for (const token of tokens) {
    if (token.end <= piece.start) continue;
    if (token.start >= piece.end) break;
    const from = Math.max(token.start, piece.start);
    const to = Math.min(token.end, piece.end);
    if (from > at) nodes.push(...whitespace(output.slice(at, from), `${index}:${at}`, true));
    nodes.push(
      <span key={`${index}:t${from}`} className={token.kind === "special" ? "tok" : "tag"}>
        {output.slice(from, to)}
      </span>,
    );
    at = to;
  }
  if (at < piece.end) nodes.push(...whitespace(output.slice(at, piece.end), `${index}:${at}`, true));
  return nodes;
}

const OutputText = memo(function OutputText({
  output,
  trace,
  known,
  reveal,
  current,
}: {
  output: string;
  trace: Trace | null;
  known: string[];
  /** Output offset up to which the step-through has got; null when not stepping. */
  reveal: number | null;
  /** Span being stepped on. */
  current: number | null;
}) {
  const pieces = useMemo(() => buildPieces(output, trace), [output, trace]);
  const tokens = useMemo(() => findTokens(output, known), [output, known]);
  const generation = trace?.generation ?? [];
  return (
    <>
      {pieces.map((piece, i) => {
        const span = piece.span;
        const turn = span?.loops[0]?.index;
        const inGeneration = generation.some(([from, to]) => piece.start >= from && piece.end <= to);
        return (
          <span
            key={i}
            data-seg={span?.seg}
            data-span={span?.id}
            className={cx(
              "p",
              span?.kind === "expr" && "p-expr",
              turn !== undefined && `t${turn % 6}`,
              inGeneration && "gen",
              reveal !== null && piece.start >= reveal && "future",
              current !== null && span?.id === current && "cur",
            )}
          >
            {pieceContent(output, piece, tokens, i)}
          </span>
        );
      })}
    </>
  );
});

function EngineSwitch() {
  const pref = useStore((s) => s.enginePref);
  const status = useStore((s) => s.engineStatus);
  const setSetting = useStore((s) => s.setSetting);
  const options: { id: EnginePref; label: string; title: string }[] = [
    { id: "auto", label: "Auto", title: "Python Jinja2 once it has loaded; the JavaScript engine until then." },
    { id: "jinja2", label: "Python", title: ENGINE_NOTES.jinja2 },
    { id: "hf", label: "JS", title: ENGINE_NOTES.hf },
  ];
  const dot = (id: EngineId) => {
    const state = status[id].state;
    return (
      <span
        className={cx(
          "h-1.5 w-1.5 rounded-full",
          state === "ready" ? "bg-good" : state === "failed" ? "bg-accent" : "animate-pulse bg-warn",
        )}
      />
    );
  };
  return (
    <div className="flex items-center rounded-md border border-line p-0.5" role="group" aria-label="Rendering engine">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          title={
            option.id === "auto"
              ? option.title
              : `${option.title} ${status[option.id].state === "ready" ? "" : `(${status[option.id].state})`}`
          }
          onClick={() => setSetting("enginePref", option.id)}
          className={cx(
            "flex h-5 items-center gap-1 rounded px-1.5 text-[11px] font-medium",
            pref === option.id ? "bg-accent-soft text-accent" : "text-muted hover:text-ink",
          )}
        >
          {option.id !== "auto" && dot(option.id)}
          {option.label}
        </button>
      ))}
    </div>
  );
}

const SAMPLE_NAMES = { tools: "a sample tool", documents: "a sample document" } as const;

/** Why a render that used tools or documents as a list failed when none were passed, and a way out. */
function NoneInputHelp({ failure }: { failure: { error: string; line?: number } }) {
  const template = useStore((s) => s.ws.template);
  const tools = useStore((s) => s.ws.tools);
  const documents = useStore((s) => s.ws.documents);
  const missing = noneInputs(failure, template, { messages: [], tools, documents });
  if (!missing.length) return null;
  const both = missing.length > 1;
  return (
    <div className="mt-2 text-[12px] text-muted">
      <p>
        The template uses <code className="font-mono">{missing.join(" and ")}</code> as {both ? "lists" : "a list"}, but no {missing.join(" or ")} are passed, so it
        gets None: transformers passes {missing.map((field) => `${field}=None`).join(" and ")} when you give none. Pass {both ? "them" : "some"} in Inputs → Tools, or
        pass a sample.
      </p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {missing.map((field) => (
          <Button
            key={field}
            size="sm"
            onClick={() => {
              useStore.getState().patchWs({ [field]: [SAMPLE_INPUTS[field]] });
              useStore.getState().notify(`Passed ${SAMPLE_NAMES[field]}`);
            }}
          >
            Pass {SAMPLE_NAMES[field]}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Text with the parts in backticks set as code. */
const withCode = (text: string) =>
  text.split("`").map((part, i) =>
    i % 2 ? (
      <code key={i} className="font-mono">
        {part}
      </code>
    ) : (
      part
    ),
  );

/**
 * Why a render failed on tool-call arguments passed as JSON strings, and a way out.
 * Only the Python engine's failure is known to have this cause, and only for the
 * workspace it was rendered from.
 */
function StringArgumentsHelp({ engine }: { engine: EngineId }) {
  const shown = useStore((s) => engine === "jinja2" && s.stringArguments === s.ws);
  const messages = useStore((s) => s.ws.messages);
  const parsed = useMemo(() => (shown ? parseArguments(messages) : null), [shown, messages]);
  if (!parsed) return null;
  return (
    <div className="mt-2 text-[12px] text-muted" data-testid="string-arguments-help">
      <p>{withCode(STRING_ARGUMENTS_HINT)}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        <Button
          size="sm"
          onClick={() => {
            keepCards(messages, parsed);
            useStore.getState().patchWs({ messages: parsed });
            useStore.getState().notify("Parsed the tool-call arguments as JSON");
          }}
        >
          Parse arguments as JSON
        </Button>
      </div>
    </div>
  );
}

/** One line saying where the output under the pointer came from. */
function Provenance({ trace }: { trace: Trace | null }) {
  const focus = useStore((s) => s.hover ?? s.pinned);
  const analysis = useStore((s) => s.analysis);
  const lexed = analysis.lexed;
  const stepping = useStore((s) => s.step !== null);
  const unseen = useMemo(() => (trace ? unseenCaptures(analysis, trace) : null), [analysis, trace]);
  if (!trace) return null;
  if (!focus || stepping) {
    return <span className="text-faint">Point at the output or the template to see how they connect.</span>;
  }
  const seg = lexed.segments[focus.seg];
  if (!seg) return null;
  const code = lexed.source.slice(seg.start, seg.end).replace(/\s+/g, " ").trim();
  const span = focus.span !== undefined ? trace.spans[focus.span] : undefined;
  const hits = trace.segHits.get(seg.index) ?? 0;
  const loops = span?.loops.map((loop) => {
    const tag = lexed.segments[loop.tag] as StmtSeg;
    const head = lexed.source.slice(tag.innerStart, tag.innerEnd).replace(/\s+/g, " ").trim();
    return `iteration ${loop.index + 1} of ${head}`;
  });
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Badge tone={seg.kind === "expr" ? "info" : "neutral"}>
        {seg.kind === "expr" ? "value" : seg.kind === "text" ? "literal text" : "tag"}
      </Badge>
      <code className="truncate font-mono text-[11.5px] text-ink">{code.length > 90 ? `${code.slice(0, 90)}…` : code}</code>
      {loops?.length ? <span className="shrink-0 text-muted">{loops.join(", ")}</span> : null}
      {!span && seg.kind !== "stmt" && (
        <span className="shrink-0 text-muted">
          {hits ? `ran ${hits}×` : unseen?.has(seg.index) ? "captured, never reached the prompt" : "did not run"}
        </span>
      )}
    </span>
  );
}

export function OutputView() {
  const { engine, result, fresh } = useActiveResult();
  const known = useStore((s) => s.ws.tokenizer.addedTokens);
  const vars = useStore((s) => s.ws.vars);
  const showWhitespace = useStore((s) => s.showWhitespace);
  const showTurns = useStore((s) => s.showTurns);
  const setSetting = useStore((s) => s.setSetting);
  const focus = useStore((s) => s.hover ?? s.pinned);
  const pinned = useStore((s) => s.pinned);
  const step = useStore((s) => s.step);
  const notify = useStore((s) => s.notify);
  const status = useStore((s) => s.engineStatus[engine]);
  const box = useRef<HTMLDivElement>(null);

  const knownTokens = useMemo(
    () => [...known, ...Object.entries(vars).filter(([k, v]) => /_token$/.test(k) && typeof v === "string").map(([, v]) => v as string)],
    [known, vars],
  );
  const trace = result?.ok && fresh ? result.trace : null;
  const output = result?.ok ? result.output : "";

  let reveal: number | null = null;
  let current: number | null = null;
  if (trace && step !== null) {
    const event = trace.events[step];
    if (event?.type === "span") {
      current = event.span;
      reveal = trace.spans[event.span].end;
    } else if (event) reveal = event.at;
  }

  // Bring the matching output into view when code is selected in the editor or a step is taken.
  useEffect(() => {
    const selector = current !== null ? `[data-span="${current}"]` : pinned?.from === "editor" ? `[data-seg="${pinned.seg}"]` : null;
    // Inside this pane only: on a narrow screen the page must not jump away from the control that was pressed.
    if (selector) revealIn(box.current, box.current?.querySelector(selector), 4);
  }, [pinned, current]);

  const onPointer = (event: React.MouseEvent, pin: boolean) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-seg]");
    const next = el
      ? { seg: Number(el.dataset.seg), span: el.dataset.span ? Number(el.dataset.span) : undefined, from: "output" as const }
      : null;
    const state = useStore.getState();
    if (pin) useStore.setState({ pinned: next, step: null });
    else if (state.hover?.span !== next?.span || state.hover?.seg !== next?.seg) useStore.setState({ hover: next });
  };

  const highlight =
    focus && step === null
      ? `.out [data-seg="${focus.seg}"]{background:var(--hl)!important}` +
        (focus.span !== undefined ? `.out [data-span="${focus.span}"]{background:var(--hl-strong)!important}` : "")
      : `.out .cur{background:var(--accent-soft)!important;box-shadow:0 0 0 1px var(--accent)}`;

  return (
    <Pane
      title={
        <>
          Output
          {result?.ok && <span className="font-normal tracking-normal normal-case text-faint">{output.length.toLocaleString()} chars</span>}
        </>
      }
      actions={
        <>
          <Toggle checked={showWhitespace} onChange={(v) => setSetting("showWhitespace", v)} label="Whitespace" title="Show newlines, tabs and stray spaces" />
          <Toggle checked={showTurns} onChange={(v) => setSetting("showTurns", v)} label="Turns" title="Tint the output by loop iteration (usually one colour per message)" />
          <EngineSwitch />
          <IconButton
            label="Copy output"
            disabled={!result?.ok}
            onClick={async () => notify((await copyText(output)) ? "Output copied" : "Could not copy")}
          >
            <Copy size={13} />
          </IconButton>
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <style>{highlight}</style>
        <div ref={box} className="min-h-0 flex-1 overflow-auto p-3" data-testid="output">
          {!result ? (
            <p className="text-muted">
              {status.state === "failed" ? `${ENGINE_LABELS[engine]} could not start: ${status.error}` : `Starting ${ENGINE_LABELS[engine]}…`}
            </p>
          ) : result.ok ? (
            <div
              className={cx("out", !showWhitespace && "no-ws", showTurns && "turns", !fresh && "opacity-60")}
              onMouseMove={(event) => onPointer(event, false)}
              onMouseLeave={() => useStore.setState({ hover: null })}
              onClick={(event) => onPointer(event, true)}
            >
              <OutputText output={output} trace={trace} known={knownTokens} reveal={reveal} current={current} />
            </div>
          ) : (
            <div className="rounded-lg border border-accent/40 bg-accent-soft p-3" role="alert">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-accent">
                {result.kind === "TemplateError" ? "The template raised an error" : (result.kind ?? "Error")}
                {result.line ? <Badge tone="accent">line {result.line}</Badge> : null}
              </div>
              <pre className="mt-1.5 font-mono text-[12.5px] whitespace-pre-wrap text-ink">{result.error}</pre>
              {result.kind === "TemplateError" && (
                <p className="mt-2 text-[12px] text-muted">
                  Templates call raise_exception() to refuse inputs they do not support. Change the conversation, or look for this message in the template.
                </p>
              )}
              <NoneInputHelp failure={result} />
              <StringArgumentsHelp engine={engine} />
            </div>
          )}
        </div>
        <footer className="flex h-7 shrink-0 items-center gap-2 border-t border-line px-2.5 text-[11.5px]">
          {result?.ok && !trace && fresh ? (
            <span className="truncate text-warn">{result.traceNote}</span>
          ) : (
            <Provenance trace={trace} />
          )}
          <span className="ml-auto shrink-0 text-faint">{ENGINE_LABELS[engine]}</span>
        </footer>
      </div>
    </Pane>
  );
}

export function EngineBanner() {
  const status = useStore((s) => s.engineStatus.jinja2);
  if (status.state !== "failed") return null;
  return (
    <div className="flex items-center gap-2 border-b border-line bg-warn-soft px-3 py-1.5 text-[12px] text-warn">
      Python Jinja2 could not load ({status.error}). Results come from the JavaScript engine only.
      <Button size="sm" onClick={() => location.reload()}>Reload</Button>
    </div>
  );
}
