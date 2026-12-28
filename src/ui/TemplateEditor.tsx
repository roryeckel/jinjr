/**
 * The template editor: CodeMirror with Jinja highlighting, hover documentation,
 * and overlays driven by the latest trace (unreached code, loop counts, the
 * segment that produced the output under the pointer).
 */
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import { EditorState, StateEffect, StateField, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  hoverTooltip,
  keymap,
  lineNumbers,
  WidgetType,
} from "@codemirror/view";
import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import { deadSegments, segmentAt, unseenCaptures } from "../core/coverage";
import { versionLabel, type DocEntry } from "../core/explain/docs";
import { classifyTag, docForDelimiter, docForToken, type TokenRole } from "../core/explain/explain";
import { formatTemplate, INDENT } from "../core/format";
import { normalizeNewlines, type LexResult, type Segment } from "../core/lexer";
import type { Analysis, Trace } from "../core/trace";
import { currentTrace, useStore } from "../state/store";
import { templateStructure } from "./blockGuides";

const ROLE_CLASS: Partial<Record<TokenRole, string>> = {
  statement: "j-stmt",
  keyword: "j-kw",
  filter: "j-filter",
  test: "j-test",
  attribute: "j-attr",
  string: "j-str",
  number: "j-num",
  operator: "j-op",
};

const mark = (cls: string) => Decoration.mark({ class: cls });
const MARKS = {
  tag: mark("j-tag"),
  delim: mark("j-delim"),
  comment: mark("j-comment"),
  dead: mark("j-dead"),
  focus: mark("j-focus"),
  step: mark("j-step"),
  lint: mark("j-lint"),
  errorLine: Decoration.line({ class: "j-error-line" }),
};
const roleMarks = Object.fromEntries(Object.entries(ROLE_CLASS).map(([role, cls]) => [role, mark(cls!)]));

function buildSyntax({ source, segments }: LexResult): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const seg of segments) {
    if (seg.kind === "text") continue;
    if (seg.kind === "comment") {
      ranges.push(MARKS.comment.range(seg.start, seg.end));
      continue;
    }
    ranges.push(MARKS.tag.range(seg.start, seg.end));
    if (seg.innerStart > seg.start) ranges.push(MARKS.delim.range(seg.start, seg.innerStart));
    if (seg.end > seg.innerEnd) ranges.push(MARKS.delim.range(seg.innerEnd, seg.end));
    for (const token of classifyTag(source, seg)) {
      const deco = roleMarks[token.role];
      if (deco && token.end > token.start) ranges.push(deco.range(token.start, token.end));
    }
  }
  return Decoration.set(ranges, true);
}

const syntax = EditorView.decorations.from(templateStructure, ({ lexed }) => buildSyntax(lexed));

class CountWidget extends WidgetType {
  constructor(private label: string) {
    super();
  }
  eq(other: CountWidget) {
    return other.label === this.label;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "j-count";
    el.textContent = this.label;
    el.title = "Number of loop iterations in this render";
    return el;
  }
}

interface Overlay {
  dead: [number, number][];
  focus: [number, number] | null;
  step: [number, number] | null;
  lint: [number, number] | null;
  errorLine: number | null;
  counts: { at: number; label: string }[];
}

const setOverlay = StateEffect.define<Overlay>();

const overlayField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const effect of tr.effects) {
      if (!effect.is(setOverlay)) continue;
      const o = effect.value;
      const max = tr.newDoc.length;
      const ok = ([from, to]: [number, number]) => from < to && to <= max;
      const ranges: Range<Decoration>[] = [];
      for (const r of o.dead) if (ok(r)) ranges.push(MARKS.dead.range(r[0], r[1]));
      if (o.lint && ok(o.lint)) ranges.push(MARKS.lint.range(o.lint[0], o.lint[1]));
      if (o.focus && ok(o.focus)) ranges.push(MARKS.focus.range(o.focus[0], o.focus[1]));
      if (o.step && ok(o.step)) ranges.push(MARKS.step.range(o.step[0], o.step[1]));
      for (const c of o.counts) {
        if (c.at <= max) ranges.push(Decoration.widget({ widget: new CountWidget(c.label), side: 1 }).range(c.at));
      }
      if (o.errorLine && o.errorLine <= tr.newDoc.lines) {
        ranges.push(MARKS.errorLine.range(tr.newDoc.line(o.errorLine).from));
      }
      deco = Decoration.set(ranges, true);
    }
    return deco;
  },
  provide: (field) => EditorView.decorations.from(field),
});

// ---------------------------------------------------------------------------
// Hover documentation

const CATEGORY_LABEL: Record<string, string> = {
  delimiter: "delimiter",
  statement: "statement",
  keyword: "keyword",
  operator: "operator",
  filter: "filter",
  test: "test",
  global: "function",
  variable: "input",
  loop: "loop variable",
  method: "method",
  message: "message field",
};

function el(tag: string, cls: string, text?: string) {
  const node = document.createElement(tag);
  node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Like `el`, but text between backticks becomes inline code. */
function rich(cls: string, text: string) {
  const node = el("div", cls);
  text.split("`").forEach((part, i) => {
    if (part) node.append(i % 2 ? el("code", "j-tip-inline", part) : document.createTextNode(part));
  });
  return node;
}

function runInfo(seg: Segment, trace: Trace | null, analysis: Analysis): string | null {
  if (!trace) return null;
  if (unseenCaptures(analysis, trace).has(seg.index)) {
    return "Captured into a variable that never reached the prompt, so this render does not show whether it ran.";
  }
  if (seg.kind === "stmt" && seg.name === "for") {
    const n = trace.iterations.get(seg.index) ?? 0;
    return n ? `Ran ${n} iteration${n === 1 ? "" : "s"} in this render.` : "The loop body did not run in this render.";
  }
  if (seg.kind === "stmt" && ["if", "elif", "else"].includes(seg.name)) {
    const n = trace.branchHits.get(seg.index) ?? 0;
    return n ? `This branch was taken ${n === 1 ? "once" : `${n} times`}.` : "This branch was not taken in this render.";
  }
  if (seg.kind === "expr" || seg.kind === "text") {
    const n = trace.segHits.get(seg.index) ?? 0;
    if (!n) return null;
    return `Produced output ${n === 1 ? "once" : `${n} times`} in this render.`;
  }
  return null;
}

function tooltipDom(doc: DocEntry | undefined, fallbackName: string, run: string | null): HTMLElement {
  const dom = el("div", "j-tip");
  if (doc) {
    const head = el("div", "j-tip-head");
    head.append(el("span", "j-tip-name", doc.signature ?? doc.name), el("span", "j-tip-cat", CATEGORY_LABEL[doc.category] ?? doc.category));
    dom.append(head, rich("", doc.summary));
    if (doc.detail) dom.append(rich("j-tip-detail", doc.detail));
    for (const note of doc.versions ?? []) {
      const block = el("div", "j-tip-version");
      block.append(el("div", "j-tip-since", versionLabel(note)), rich("", note.now), rich("j-tip-before", `Older versions: ${note.before}`));
      dom.append(block);
    }
    if (doc.example) dom.append(el("div", "j-tip-code", doc.example));
    const notes: string[] = [];
    if (doc.transformers) notes.push("Added by transformers; not part of standard Jinja2.");
    if (doc.hf === false) notes.push("Not supported by @huggingface/jinja (transformers.js).");
    if (notes.length) dom.append(el("div", "j-tip-detail", notes.join(" ")));
  } else {
    dom.append(el("div", "j-tip-name", fallbackName));
  }
  if (run) dom.append(el("div", "j-tip-run", run));
  return dom;
}

const hoverDocs = hoverTooltip(
  (_view, pos) => {
    const state = useStore.getState();
    const { source, segments } = state.analysis.lexed;
    const seg = segmentAt(segments, pos);
    if (!seg) return null;
    const trace = currentTrace(state);
    const run = runInfo(seg, trace, state.analysis);
    if (seg.kind === "text" || seg.kind === "comment") {
      if (seg.kind === "text" && run) {
        return { pos: seg.start, end: seg.end, above: true, create: () => ({ dom: tooltipDom(undefined, "Literal text", run) }) };
      }
      return null;
    }
    if (pos < seg.innerStart || pos >= seg.innerEnd) {
      const left = pos < seg.innerStart;
      const text = left ? source.slice(seg.start, seg.innerStart) : source.slice(seg.innerEnd, seg.end);
      const doc = docForDelimiter(text) ?? docForDelimiter(text.replace(/[-+]/, ""));
      if (!doc && !run) return null;
      const range = left ? [seg.start, seg.innerStart] : [seg.innerEnd, seg.end];
      return { pos: range[0], end: range[1], above: true, create: () => ({ dom: tooltipDom(doc, text, run) }) };
    }
    const token = classifyTag(source, seg).find((t) => pos >= t.start && pos < t.end);
    if (!token) return null;
    const doc = docForToken(token);
    if (!doc && !run) return null;
    return { pos: token.start, end: token.end, above: true, create: () => ({ dom: tooltipDom(doc, token.text, run) }) };
  },
  { hoverTime: 250 },
);

// ---------------------------------------------------------------------------

function segRange(seg: Segment | undefined): [number, number] | null {
  return seg ? [seg.start, seg.end] : null;
}

function computeOverlay(lintRange: [number, number] | null): Overlay {
  const state = useStore.getState();
  const { segments } = state.analysis.lexed;
  const trace = currentTrace(state);
  const overlay: Overlay = { dead: [], focus: null, step: null, lint: lintRange, errorLine: null, counts: [] };

  if (trace) {
    for (const index of deadSegments(state.analysis, trace)) overlay.dead.push([segments[index].start, segments[index].end]);
    for (const [tag, n] of trace.iterations) {
      if (segments[tag]) overlay.counts.push({ at: segments[tag].end, label: `×${n}` });
    }
    if (state.step !== null) {
      const event = trace.events[state.step];
      if (event) overlay.step = segRange(segments[event.type === "span" ? trace.spans[event.span].seg : event.tag]);
    }
  }
  const focus = state.hover ?? state.pinned;
  if (focus && state.step === null) overlay.focus = segRange(segments[focus.seg]);

  const engine = state.enginePref === "auto" ? (state.results.jinja2 ? "jinja2" : "hf") : state.enginePref;
  const result = state.results[engine];
  if (result && !result.ok && result.line && state.resultTemplate[engine] === state.ws.template) {
    overlay.errorLine = result.line;
  }
  return overlay;
}

/**
 * Scrolls the editor, and nothing around it, until the code at `from` is in view: on a narrow
 * screen the page must not jump away from the Step button or the output that was pressed.
 * Works from where the code is drawn rather than from its line, because a whole template is
 * often one line wrapped over many rows. Returns false when the code is not drawn yet, so its
 * place was a guess and is worth another look once the editor has drawn it.
 */
function reveal(view: EditorView, from: number, to: number): boolean {
  if (from > view.state.doc.length) return true;
  const scroller = view.scrollDOM;
  const box = scroller.getBoundingClientRect();
  const margin = Math.min(48, scroller.clientHeight / 4);
  const drawn = (pos: number) => view.visibleRanges.some((range) => range.from <= pos && pos <= range.to);
  const start = drawn(from) ? view.coordsAtPos(from, 1) : null;
  if (!start) {
    const line = view.lineBlockAt(from);
    const within = line.length ? (from - line.from) / line.length : 0;
    scroller.scrollTop = view.documentPadding.top + line.top + within * line.height - scroller.clientHeight / 2;
    return false;
  }
  // Show all of the code when it fits, and its start when it does not.
  const end = drawn(to) ? view.coordsAtPos(Math.min(to, view.state.doc.length), -1) : null;
  const room = scroller.clientHeight - 2 * margin;
  const bottom = end && end.bottom - start.top <= room ? end.bottom : start.bottom;
  if (start.top < box.top + margin) scroller.scrollTop -= box.top + margin - start.top;
  else if (bottom > box.bottom - margin) scroller.scrollTop += bottom - (box.bottom - margin);
  return true;
}

function format(view: EditorView) {
  const result = formatTemplate(view.state.doc.toString());
  if (!result.ok) useStore.getState().notify(`Cannot format: ${result.error}`);
  else if (!result.changes.length) useStore.getState().notify("Template already formatted");
  else {
    view.dispatch({
      changes: result.changes,
      annotations: isolateHistory.of("full"),
      scrollIntoView: true,
    });
  }
  view.focus();
  return true;
}

export interface TemplateEditorHandle {
  format(): void;
}

export function TemplateEditor({ ref, lintRange = null }: { ref?: Ref<TemplateEditorHandle>; lintRange?: [number, number] | null }) {
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const lintRef = useRef(lintRange);
  lintRef.current = lintRange;
  useImperativeHandle(ref, () => ({
    format() {
      if (viewRef.current) format(viewRef.current);
    },
  }), []);

  useEffect(() => {
    let lastHover: number | null = null;
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: useStore.getState().ws.template,
        extensions: [
          lineNumbers(),
          history(),
          drawSelection(),
          highlightActiveLine(),
          highlightActiveLineGutter(),
          EditorView.lineWrapping,
          EditorState.tabSize.of(INDENT.length),
          indentUnit.of(INDENT),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          templateStructure,
          syntax,
          overlayField,
          hoverDocs,
          EditorView.contentAttributes.of({ "aria-label": "Chat template", spellcheck: "false" }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const text = update.state.doc.toString();
              if (text !== useStore.getState().ws.template) useStore.getState().patchWs({ template: text });
            } else if (update.selectionSet && update.view.hasFocus) {
              const seg = segmentAt(useStore.getState().analysis.lexed.segments, update.state.selection.main.head);
              useStore.setState({ pinned: seg ? { seg: seg.index, from: "editor" } : null });
            }
          }),
          EditorView.domEventHandlers({
            keydown(event, v) {
              // On macOS Option+Shift+F can produce "Ï" instead of an F key name.
              if (!event.altKey || !event.shiftKey || event.metaKey || event.ctrlKey || event.isComposing) return false;
              return (event.code === "KeyF" || event.key.toLowerCase() === "f") && format(v);
            },
            mousemove(event, v) {
              const pos = v.posAtCoords({ x: event.clientX, y: event.clientY }, false);
              const seg = segmentAt(useStore.getState().analysis.lexed.segments, pos);
              const index = seg ? seg.index : null;
              if (index === lastHover) return;
              lastHover = index;
              useStore.setState({ hover: index === null ? null : { seg: index, from: "editor" } });
            },
            mouseleave() {
              lastHover = null;
              useStore.setState({ hover: null });
            },
          }),
        ],
      }),
    });
    viewRef.current = view;

    // CodeMirror ignores resizes just after an edit. A pane can change width
    // then too, leaving selection rectangles and guides at their old positions.
    const resize = new ResizeObserver(() => view.requestMeasure());
    resize.observe(host.current!);

    const refresh = () => view.dispatch({ effects: setOverlay.of(computeOverlay(lintRef.current)) });
    // Code still to be brought into view. The editor draws only the part of a long template
    // that is on screen, so the first scroll can be a guess: look again over the next frames.
    let wanted: [number, number] | null = null;
    let frame = 0;
    const bring = (tries = 3) => {
      cancelAnimationFrame(frame);
      if (!wanted) return;
      if (reveal(view, wanted[0], wanted[1])) wanted = null;
      else if (tries > 0) frame = requestAnimationFrame(() => bring(tries - 1));
    };
    const unsubscribe = useStore.subscribe((state, previous) => {
      // Templates loaded from elsewhere (import, lessons, the builder) replace the document.
      if (state.ws.template !== previous.ws.template && state.ws.template !== view.state.doc.toString()) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: normalizeNewlines(state.ws.template) } });
      }
      if (
        state.results !== previous.results ||
        state.hover !== previous.hover ||
        state.pinned !== previous.pinned ||
        state.step !== previous.step ||
        state.enginePref !== previous.enginePref ||
        state.analysis !== previous.analysis
      ) {
        refresh();
        // Bring the code into view when the selection came from somewhere else.
        const target =
          state.step !== previous.step && state.step !== null
            ? computeOverlay(null).step
            : state.pinned !== previous.pinned && state.pinned && state.pinned.from !== "editor"
              ? segRange(state.analysis.lexed.segments[state.pinned.seg])
              : null;
        if (state.step !== previous.step || state.pinned !== previous.pinned) {
          wanted = target;
          bring();
        }
      }
    });
    refresh();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      resize.disconnect();
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    viewRef.current?.dispatch({ effects: setOverlay.of(computeOverlay(lintRange)) });
    if (lintRange && viewRef.current && lintRange[0] <= viewRef.current.state.doc.length) {
      viewRef.current.dispatch({ effects: EditorView.scrollIntoView(lintRange[0], { y: "center" }) });
    }
  }, [lintRange]);

  return <div ref={host} className="h-full min-h-0 overflow-hidden max-lg:flex max-lg:flex-col" data-testid="template-editor" />;
}
