/** Searchable cheat sheet of Jinja syntax and chat-template conventions. */
import { useMemo, useState } from "react";
import { DOCS, DOC_SECTIONS, versionLabel, type DocEntry } from "../../core/explain/docs";
import { Badge, cx, inputClass, Rich } from "../kit";

function Entry({ entry }: { entry: DocEntry }) {
  const [open, setOpen] = useState(false);
  const more = Boolean(entry.detail || entry.versions || entry.example);
  return (
    <button
      type="button"
      onClick={() => setOpen(!open)}
      className="block w-full rounded-md px-2 py-1 text-left hover:bg-sunken"
      aria-expanded={more ? open : undefined}
    >
      <span className="flex flex-wrap items-baseline gap-x-2">
        <code className="font-mono text-[12px] font-semibold">{entry.signature ?? entry.name}</code>
        {entry.transformers && <Badge tone="info" title="Added by transformers; not standard Jinja2">transformers</Badge>}
        {entry.hf === false && <Badge tone="warn" title="Not supported by @huggingface/jinja (transformers.js)">Python only</Badge>}
      </span>
      <span className="block text-[12px] text-muted"><Rich text={entry.summary} /></span>
      {open && entry.detail && <span className="mt-1 block text-[12px]"><Rich text={entry.detail} /></span>}
      {open && entry.versions?.map((note) => (
        <span key={versionLabel(note)} className="mt-1 block text-[12px]">
          <Badge>{versionLabel(note)}</Badge> <Rich text={note.now} />
          <span className="block text-muted"><Rich text={`Older versions: ${note.before}`} /></span>
        </span>
      ))}
      {open && entry.example && (
        <code className="mt-1 block rounded-md bg-sunken px-2 py-1 font-mono text-[11.5px] whitespace-pre-wrap">{entry.example}</code>
      )}
    </button>
  );
}

export function ReferencePanel() {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const sections = useMemo(
    () =>
      DOC_SECTIONS.map((section) => ({
        ...section,
        entries: DOCS.filter(
          (entry) =>
            entry.category === section.category &&
            (!needle || entry.name.toLowerCase().includes(needle) || entry.summary.toLowerCase().includes(needle)),
        ),
      })).filter((section) => section.entries.length),
    [needle],
  );
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line p-2">
        <input
          aria-label="Search the reference"
          className={inputClass}
          placeholder="Search: tojson, loop.last, namespace…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-1.5">
        {sections.map((section) => (
          <section key={section.category} className="mb-3">
            <h3 className={cx("px-2 text-[11px] font-semibold tracking-wider text-muted uppercase")}>{section.title}</h3>
            {!needle && <p className="mb-1 px-2 text-[11.5px] text-faint"><Rich text={section.intro} /></p>}
            {section.entries.map((entry) => <Entry key={entry.id} entry={entry} />)}
          </section>
        ))}
        {!sections.length && <p className="p-2 text-muted">Nothing matches “{query}”.</p>}
      </div>
    </div>
  );
}
