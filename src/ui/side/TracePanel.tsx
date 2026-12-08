/** Step through a render: one template segment at a time, in the order Jinja ran them. */
import { Pause, Play, SkipBack, SkipForward, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { TraceEvent } from "../../core/decode";
import type { LexResult, StmtSeg } from "../../core/lexer";
import type { Trace } from "../../core/trace";
import { useActiveResult, useStore } from "../../state/store";
import { Badge, Button, cx, Empty, IconButton } from "../kit";

const clip = (text: string, n = 70) => (text.length > n ? `${text.slice(0, n)}…` : text);
const show = (text: string) => JSON.stringify(text).slice(1, -1);

function describe(event: TraceEvent, trace: Trace, lexed: LexResult, output: string) {
  const code = (index: number) => {
    const seg = lexed.segments[index];
    return clip(lexed.source.slice(seg.start, seg.end).replace(/\s+/g, " ").trim());
  };
  if (event.type === "span") {
    const span = trace.spans[event.span];
    const text = output.slice(span.start, span.end);
    return {
      tone: span.kind === "expr" ? ("info" as const) : ("neutral" as const),
      label: span.kind === "expr" ? "value" : "text",
      code: code(span.seg),
      result: text ? `→ ${clip(show(text), 60)}` : "→ (nothing)",
    };
  }
  if (event.type === "iteration") {
    const tag = lexed.segments[event.tag] as StmtSeg;
    return { tone: "good" as const, label: `loop ${event.index + 1}`, code: code(tag.index), result: "" };
  }
  return { tone: "accent" as const, label: "branch", code: code(event.tag), result: "" };
}

export function TracePanel() {
  const { result, fresh } = useActiveResult();
  const lexed = useStore((s) => s.analysis.lexed);
  const step = useStore((s) => s.step);
  const [playing, setPlaying] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const trace = result?.ok && fresh ? result.trace : null;
  const output = result?.ok ? result.output : "";
  const total = trace?.events.length ?? 0;
  const setStep = (next: number | null) => useStore.setState({ step: next === null ? null : Math.max(0, Math.min(total - 1, next)) });

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      const current = useStore.getState().step ?? -1;
      if (current >= total - 1) setPlaying(false);
      else useStore.setState({ step: current + 1 });
    }, 220);
    return () => clearInterval(timer);
  }, [playing, total]);

  useEffect(() => {
    list.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest" });
  }, [step]);

  // Leaving the tab or losing the trace ends stepping.
  useEffect(() => () => useStore.setState({ step: null }), []);

  const windowed = useMemo(() => {
    if (!trace) return [];
    const from = Math.max(0, (step ?? 0) - 40);
    return trace.events.slice(from, from + 120).map((event, i) => ({ event, index: from + i }));
  }, [trace, step]);

  if (!result?.ok) return <Empty>Nothing to step through: the template did not render.</Empty>;
  if (!trace) return <Empty>{result.traceNote ?? "Waiting for the trace…"}</Empty>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2.5 py-1.5">
        <IconButton label="First step" onClick={() => setStep(0)}><SkipBack size={13} /></IconButton>
        <Button size="sm" variant="primary" onClick={() => { if (step === null || step >= total - 1) setStep(0); setPlaying(!playing); }}>
          {playing ? <Pause size={12} /> : <Play size={12} />} {playing ? "Pause" : "Play"}
        </Button>
        <Button size="sm" onClick={() => setStep((step ?? -1) + 1)} disabled={step !== null && step >= total - 1}>
          Step <SkipForward size={12} />
        </Button>
        <input
          type="range"
          aria-label="Render progress"
          className="mx-1 min-w-0 flex-1 accent-[var(--accent)]"
          min={0}
          max={Math.max(0, total - 1)}
          value={step ?? 0}
          onChange={(event) => { setPlaying(false); setStep(Number(event.target.value)); }}
        />
        <span className="w-20 shrink-0 text-right text-[11.5px] text-muted tabular-nums">
          {step === null ? `${total} steps` : `${step + 1} / ${total}`}
        </span>
        <IconButton label="Stop stepping" disabled={step === null} onClick={() => { setPlaying(false); setStep(null); }}>
          <Square size={12} />
        </IconButton>
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-auto p-1.5">
        {step === null && (
          <p className="px-1.5 pb-1.5 text-[12px] text-muted">
            Press Play or Step to watch the prompt being written piece by piece. The template shows where Jinja is; the output fills in as it goes.
          </p>
        )}
        {windowed.map(({ event, index }) => {
          const d = describe(event, trace, lexed, output);
          return (
            <button
              key={index}
              type="button"
              aria-current={index === step ? "step" : undefined}
              onClick={() => { setPlaying(false); setStep(index); }}
              className={cx(
                "flex w-full items-center gap-2 rounded px-1.5 py-0.5 text-left hover:bg-sunken",
                index === step && "bg-accent-soft",
                step !== null && index > step && "opacity-50",
              )}
            >
              <span className="w-8 shrink-0 text-right text-[10.5px] text-faint tabular-nums">{index + 1}</span>
              <span className="w-14 shrink-0"><Badge tone={d.tone}>{d.label}</Badge></span>
              <code className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{d.code}</code>
              <code className="max-w-[45%] shrink-0 truncate font-mono text-[11.5px] text-muted">{d.result}</code>
            </button>
          );
        })}
      </div>
    </div>
  );
}
