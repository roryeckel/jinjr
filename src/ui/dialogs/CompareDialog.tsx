/** Choose the template the Diff tab compares the current one with. The workspace's own template and inputs stay. */
import { useEffect, useMemo, useRef, useState } from "react";
import { comparedFromBundle, comparedFromSaved } from "../../core/compare";
import { listSaved, type SavedTemplate } from "../../core/library";
import { searchTerms } from "../../core/search";
import { fromShared, type ComparedModel } from "../../core/workspace";
import { useStore } from "../../state/store";
import { Dialog, inputClass, Tabs } from "../kit";
import { fetchRepo, findModels, ModelRow, rowClass } from "../left/LibraryPanel";
import { FileTab, HubTab, PasteTab } from "./ImportDialog";

type Source = "library" | "saved" | "hub" | "file" | "paste";

/** Compares the workspace's template with this one from now on. */
export function compareWith(compare: ComparedModel) {
  const { patchWs, setDiff } = useStore.getState();
  patchWs({ compare });
  setDiff({ mode: "template", sibling: null });
}

function LibraryTab({ accept }: { accept: Parameters<typeof HubTab>[0]["accept"] }) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const families = useMemo(() => findModels(searchTerms(query)), [query]);
  return (
    <div className="space-y-2">
      <input
        autoFocus
        type="search"
        aria-label="Search the models"
        className={inputClass}
        placeholder="Search: qwen, tools, thinking…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && <p className="rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>}
      <div className="max-h-[50vh] overflow-auto rounded-lg border border-line p-1.5">
        {families.map(({ family, models }) => (
          <section key={family.id} aria-label={family.title}>
            <h3 className="px-2 pt-1.5 text-[11px] font-semibold tracking-wider text-muted uppercase">{family.title}</h3>
            {models.map((model) => (
              <ModelRow
                key={model.repo}
                model={model}
                loading={loading}
                onClick={async () => {
                  setLoading(model.repo);
                  setError(null);
                  const found = await fetchRepo(model.repo);
                  setLoading(null);
                  if (typeof found === "string") setError(found);
                  else accept(found);
                }}
              />
            ))}
          </section>
        ))}
        {!families.length && <p className="px-2 py-1 text-[12px] text-muted">Nothing matches “{query.trim()}”.</p>}
      </div>
      <p className="text-[11.5px] text-muted">The template is downloaded from the Hugging Face Hub when you click a model.</p>
    </div>
  );
}

function SavedTab({ accept }: { accept(compare: ComparedModel): void }) {
  const [saved, setSaved] = useState<SavedTemplate[] | null>(null);
  useEffect(() => void listSaved().then(setSaved, () => setSaved([])), []);
  if (saved && !saved.length) return <p className="text-[12px] text-muted">Nothing is saved in this browser yet.</p>;
  return (
    <div className="max-h-[50vh] overflow-auto">
      {saved?.map((item) => (
        <button key={item.id} type="button" className={rowClass} onClick={() => accept(comparedFromSaved(fromShared(item.workspace)))}>
          <span className="block truncate text-[12.5px] font-medium">{item.workspace.name}</span>
          <span className="block text-[11px] text-muted">{new Date(item.savedAt).toLocaleString()}</span>
        </button>
      ))}
    </div>
  );
}

export function CompareDialog({ onClose }: { onClose(): void }) {
  const [source, setSource] = useState<Source>("library");
  // A download goes on when the dialog is closed; its answer is then not wanted any more.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  const choose = (compare: ComparedModel) => {
    if (!open.current) return;
    compareWith(compare);
    onClose();
  };
  const accept: Parameters<typeof HubTab>[0]["accept"] = (bundle) =>
    choose(comparedFromBundle(bundle, useStore.getState().ws.tools !== null));
  return (
    <Dialog title="Compare with another template" onClose={onClose}>
      <Tabs<Source>
        className="mb-3"
        value={source}
        onChange={setSource}
        items={[
          { id: "library", label: "Library" },
          { id: "saved", label: "Saved" },
          { id: "hub", label: "Hugging Face" },
          { id: "file", label: "File" },
          { id: "paste", label: "Paste" },
        ]}
      />
      {source === "library" && <LibraryTab accept={accept} />}
      {source === "saved" && <SavedTab accept={choose} />}
      {source === "hub" && <HubTab accept={accept} action="Compare" />}
      {source === "file" && <FileTab accept={accept} />}
      {source === "paste" && <PasteTab accept={accept} action="Compare" />}
      <p className="mt-3 border-t border-line pt-2 text-[11.5px] text-faint">Your template and inputs stay as they are. Both templates are rendered with the same inputs, each with its own model's special tokens.</p>
    </Dialog>
  );
}
