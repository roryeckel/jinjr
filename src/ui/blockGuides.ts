/** Jinja block guides for the template editor. */
import { countColumn, StateField, type Range, type Text } from "@codemirror/state";
import { Decoration, EditorView, layer, RectangleMarker } from "@codemirror/view";
import { lex } from "../core/lexer";
import { buildStructure, walkBlocks } from "../core/structure";

interface Guide {
  open: number;
  close: number;
  end: number;
  column: number;
  parent?: Guide;
}

function layout(doc: Text, tabSize: number) {
  const lexed = lex(doc.toString());
  const guides: Guide[] = [];
  const ancestors: Guide[] = [];
  const indents: number[] = [];
  const lines: Range<Decoration>[] = [];
  let maxIndent = 0;
  let from = 0;
  for (const line of doc.iterLines()) {
    const spaces = /^[ \t]*/.exec(line)![0];
    // Hang soft wraps under the indentation so text never crosses a guide.
    const indent = Math.min(16, countColumn(spaces, tabSize));
    indents.push(spaces.length === line.length ? Infinity : indent);
    if (indent) {
      maxIndent = Math.max(maxIndent, indent);
      lines.push(Decoration.line({ attributes: { style: `--j-indent:${indent}` } }).range(from));
    }
    from += line.length + 1;
  }

  walkBlocks(buildStructure(lexed).root, (block, depth) => {
    ancestors.length = depth;
    if (block.close < 0) return;
    const open = lexed.segments[block.open].start;
    const close = lexed.segments[block.close];
    const first = doc.lineAt(open).number - 1;
    const last = doc.lineAt(close.start).number - 1;
    let column = indents[first];
    for (let i = first + 1; i <= last; i++) column = Math.min(column, indents[i]);
    const guide = { open, close: close.start, end: close.end, column, parent: ancestors[depth - 1] };
    guides.push(guide);
    ancestors[depth] = guide;
  });

  // In unindented templates nested blocks can start in the same column.
  // Move their parents into the left margin, keeping the code itself intact.
  let extra = 0;
  for (let i = guides.length - 1; i >= 0; i--) {
    const { parent, column } = guides[i];
    if (parent) parent.column = Math.min(parent.column, column - 1);
    extra = Math.max(extra, -column);
  }
  // Compress just the extra margin on deeply nested, flush-left templates.
  const margin = Math.min(extra, 8);
  if (margin < extra) {
    for (const guide of guides) if (guide.column < 0) guide.column *= margin / extra;
  }
  const padding = 1.5 + margin;
  // Use the same column width for the guide layer and hanging indentation.
  // In a very narrow pane, reserve at least 55% of the width for wrapped text.
  const maxColumnWidth = 0.45 / (padding + maxIndent);
  return { lexed, guides, padding, maxColumnWidth, lines: Decoration.set(lines) };
}

/** Share the document's lexer pass with syntax highlighting. */
export const templateStructure = StateField.define<ReturnType<typeof layout>>({
  create: (state) => layout(state.doc, state.tabSize),
  update: (value, tr) => tr.docChanged ? layout(tr.newDoc, tr.state.tabSize) : value,
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.lines),
    EditorView.contentAttributes.from(field, ({ padding, maxColumnWidth }) => ({
      class: "j-guides",
      // CodeMirror parses the computed text-indent as pixels to draw selections.
      // Unlike %, cqi resolves to a length before CodeMirror reads it.
      style: `--j-padding:${padding};--j-column:min(1ch,${maxColumnWidth * 100}cqi)`,
    })),
    layer({
      above: true,
      class: "j-guide-layer",
      update: (update) => update.docChanged || update.selectionSet || update.viewportChanged,
      markers(view) {
        const { guides, padding, maxColumnWidth } = view.state.field(field);
        const { from, to } = view.viewport;
        const cursor = view.state.selection.main.head;
        const scroller = view.scrollDOM.getBoundingClientRect();
        const content = view.contentDOM.getBoundingClientRect();
        const left = content.left - scroller.left + view.scrollDOM.scrollLeft;
        const column = Math.min(view.defaultCharacterWidth, content.width * maxColumnWidth);
        // A single physical line can wrap over many screen rows. Measure the
        // actual tags when drawn, and use line heights for off-screen ends.
        const middle = (pos: number) => {
          // Measure the brace itself. A loop count at the same offset may be on the previous row.
          const box = view.coordsForChar(pos);
          if (box) return (box.top + box.bottom) / 2 - scroller.top + view.scrollDOM.scrollTop;
          const line = view.lineBlockAt(pos);
          return view.documentPadding.top + line.top + line.height / 2;
        };
        const visible = [];
        let active: Guide | undefined;
        for (const guide of guides) {
          if (guide.end < from || guide.open > to) continue;
          const top = middle(guide.open);
          const height = middle(guide.close) - top;
          if (height < view.defaultLineHeight / 2) continue;
          if (guide.open <= cursor && cursor <= guide.end) active = guide;
          visible.push({ guide, top, height });
        }
        return visible.map(({ guide, top, height }) => {
          const x = left + (padding + guide.column - 0.85) * column;
          const cls = guide === active ? "j-guide j-guide-active" : "j-guide";
          return new RectangleMarker(cls, Math.round(x), top, column * 0.55, height);
        });
      },
    }),
  ],
});
