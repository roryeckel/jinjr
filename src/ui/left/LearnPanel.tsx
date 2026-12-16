/** Guided lessons: edit a template until its output matches the target. */
import { Check, ChevronLeft } from "lucide-react";
import { marked } from "marked";
import { useEffect, useMemo, useState } from "react";
import type { Message, Workspace } from "../../core/workspace";
import { getEngines } from "../../engines/pool";
import type { RenderContext } from "../../engines/types";
import { LESSONS, type Lesson } from "../../lessons";
import { useStore } from "../../state/store";
import { Badge, Button, cx, Rich } from "../kit";
import { DiffText } from "../side/DiffText";

const DONE_KEY = "jinjr:lessons";

function readDone(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(DONE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

function lessonWorkspace(lesson: Lesson, template = lesson.starter): Workspace {
  const { messages, tools, documents, ...vars } = lesson.context;
  const tokens = Object.entries(vars).filter(([k, v]) => /_token$/.test(k) && typeof v === "string").map(([, v]) => v as string);
  return {
    name: `Lesson: ${lesson.title}`,
    template,
    messages: (messages as Message[]) ?? [],
    tools: (tools as unknown[] | undefined) ?? null,
    documents: (documents as unknown[] | undefined) ?? null,
    vars,
    continueFinal: false,
    source: null,
    siblings: [],
    tokenizer: { addBosToken: null, addedTokens: tokens, hasTokenizerJson: false },
    compare: null,
  };
}

interface CheckState {
  /** Output for the visible inputs; null while it does not render. */
  output: string | null;
  error: string | null;
  /** Label of the first hidden check that fails, when the visible one passes. */
  failedCheck: string | null;
  passed: boolean;
}

async function check(lesson: Lesson, template: string): Promise<CheckState> {
  const engines = getEngines();
  const engine = engines.jinja2.status.state === "ready" ? engines.jinja2 : engines.hf;
  const render = (context: RenderContext) => engine.render(template, context);
  const main = await render(lesson.context);
  if (!main.ok) return { output: null, error: main.error, failedCheck: null, passed: false };
  if (main.output !== lesson.target) return { output: main.output, error: null, failedCheck: null, passed: false };
  for (const extra of lesson.checks) {
    const result = await render(extra.context);
    if (!result.ok || result.output !== extra.target) {
      return { output: main.output, error: null, failedCheck: extra.label, passed: false };
    }
  }
  return { output: main.output, error: null, failedCheck: null, passed: true };
}

function ActiveLesson({ lesson, done, onDone }: { lesson: Lesson; done: boolean; onDone(): void }) {
  const template = useStore((s) => s.ws.template);
  const [state, setState] = useState<CheckState | null>(null);
  const [hints, setHints] = useState(0);
  const html = useMemo(() => marked.parse(lesson.body, { async: false }), [lesson]);
  const index = LESSONS.indexOf(lesson);
  const next = LESSONS[index + 1];

  useEffect(() => setHints(0), [lesson]);
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void check(lesson, template).then((result) => {
        if (cancelled) return;
        setState(result);
        if (result.passed) onDone();
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lesson, template]);

  const start = (target: Lesson) => useStore.getState().replaceWs(lessonWorkspace(target), { lesson: true });
  const leave = () => {
    const { lessonBackup, replaceWs, savedId } = useStore.getState();
    // Replacing the workspace with a non-lesson one also ends the lesson.
    if (lessonBackup) replaceWs(lessonBackup, { savedId });
    else useStore.setState({ lessonId: null, lessonBackup: null });
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-line px-2 py-1.5">
        <Button size="sm" variant="ghost" onClick={leave} title="Leave the lesson and return to your own template">
          <ChevronLeft size={13} /> All lessons
        </Button>
        <span className="ml-auto text-[11.5px] text-muted">{index + 1} of {LESSONS.length}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        <h3 className="mb-2 text-[15px] font-semibold">{lesson.title}</h3>
        <div className="prose text-[12.5px]" dangerouslySetInnerHTML={{ __html: html }} />

        <div className="mt-3 rounded-lg border border-accent/40 bg-accent-soft/50 p-2.5">
          <div className="mb-1 text-[11px] font-semibold tracking-wider text-accent uppercase">Your task</div>
          <p className="text-[12.5px]"><Rich text={lesson.task} /></p>
        </div>

        <div className="mt-3">
          <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold tracking-wider text-muted uppercase">
            Target output
            {state?.passed ? <Badge tone="good">matched</Badge> : state?.output != null && state.output === lesson.target ? <Badge tone="warn">almost</Badge> : null}
          </div>
          <div className="overflow-auto rounded-lg border border-line bg-sunken">
            {state?.output != null && !state.passed && state.output !== lesson.target ? (
              <DiffText before={state.output} after={lesson.target} />
            ) : (
              <pre className="out p-3">{lesson.target}</pre>
            )}
          </div>
          {state?.output != null && state.output !== lesson.target && (
            <p className="mt-1 text-[11.5px] text-muted">
              <span className="diff-del rounded px-1">your output has this</span>{" "}
              <span className="diff-add rounded px-1">the target has this</span> (↵ marks a newline)
            </p>
          )}
          {state?.error && <p className="mt-1 text-[12px] text-accent">Your template does not render yet: {state.error}</p>}
          {state?.failedCheck && (
            <p className="mt-1 text-[12px] text-warn">
              This conversation matches, but the template gives the wrong result {state.failedCheck}. Make it work for any input, not just this one.
            </p>
          )}
        </div>

        {state?.passed && (
          <div className="mt-3 flex items-center gap-2 rounded-lg bg-good-soft p-2.5 text-[12.5px] text-good">
            <Check size={15} /> <span className="font-semibold">Solved.</span>
            {next ? (
              <Button size="sm" variant="primary" className="ml-auto" onClick={() => { useStore.setState({ lessonId: next.id }); start(next); }}>
                Next: {next.title}
              </Button>
            ) : (
              <span className="ml-auto">That was the last lesson.</span>
            )}
          </div>
        )}

        <div className="mt-3 space-y-1.5">
          {lesson.hints.slice(0, hints).map((hint, i) => (
            <p key={i} className="rounded-md border border-line px-2 py-1.5 text-[12px]">
              <span className="font-semibold">Hint {i + 1}.</span> <Rich text={hint} />
            </p>
          ))}
          <div className="flex flex-wrap gap-1.5">
            {hints < lesson.hints.length && <Button size="sm" onClick={() => setHints(hints + 1)}>{hints ? "Another hint" : "Give me a hint"}</Button>}
            <Button size="sm" variant="ghost" onClick={() => start(lesson)}>Start over</Button>
            <Button size="sm" variant="ghost" onClick={() => useStore.getState().patchWs({ template: lesson.solution })}>Show a solution</Button>
          </div>
        </div>
        {done && !state?.passed && <p className="mt-2 text-[11.5px] text-faint">You have solved this lesson before.</p>}
      </div>
    </div>
  );
}

export function LearnPanel() {
  const lessonId = useStore((s) => s.lessonId);
  const [done, setDone] = useState(readDone);
  const lesson = LESSONS.find((l) => l.id === lessonId);

  const open = (target: Lesson) => {
    const state = useStore.getState();
    useStore.setState({ lessonId: target.id, lessonBackup: state.lessonBackup ?? state.ws });
    state.replaceWs(lessonWorkspace(target), { lesson: true });
  };

  if (lesson) {
    return (
      <ActiveLesson
        lesson={lesson}
        done={Boolean(done[lesson.id])}
        onDone={() => {
          if (done[lesson.id]) return;
          const next = { ...done, [lesson.id]: true };
          setDone(next);
          localStorage.setItem(DONE_KEY, JSON.stringify(next));
        }}
      />
    );
  }
  return (
    <div className="h-full overflow-auto p-2.5">
      <p className="mb-2 px-1 text-[12px] text-muted">
        Eight short exercises. Each gives you a template and a target prompt: edit the template until the output matches. Your own template is put back when you leave.
      </p>
      {LESSONS.map((item, i) => (
        <button key={item.id} type="button" onClick={() => open(item)} className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-sunken">
          <span
            className={cx(
              "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
              done[item.id] ? "bg-good-soft text-good" : "bg-sunken text-muted",
            )}
          >
            {done[item.id] ? <Check size={12} /> : i + 1}
          </span>
          <span>
            <span className="block text-[12.5px] font-medium">{item.title}</span>
            <span className="block text-[11.5px] text-muted">{item.summary}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
