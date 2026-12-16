/** Starting points: your saved templates, starter formats, and well-known models. */
import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { BUILDER_PRESETS, buildTemplate, FAMILIES } from "../../core/builder";
import { HubError, importFromHub, type TemplateBundle } from "../../core/hub";
import { deleteSaved, listSaved, saveTemplate, type SavedTemplate } from "../../core/library";
import { matchesTerms, searchTerms } from "../../core/search";
import { fromShared, toSaved } from "../../core/workspace";
import { GALLERY, type GalleryFamily, type GalleryModel } from "../../gallery/models";
import { useStore } from "../../state/store";
import { Button, IconButton, inputClass } from "../kit";

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-4 mb-1.5 px-1 text-[11px] font-semibold tracking-wider text-muted uppercase first:mt-0">{children}</h3>;
}

export const rowClass = "block w-full rounded-md px-2 py-1.5 text-left hover:bg-sunken disabled:opacity-50";

/** Model families the user has opened; kept for the session so closing the panel does not fold them again. */
const openFamilies = new Set<string>();

/**
 * A family's folder. While searching it starts open and showing only the
 * matches (`count` of them); opening or closing it then is not remembered.
 */
function FamilyFolder({ family, count, searching, children }: { family: GalleryFamily; count: number; searching: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => searching || openFamilies.has(family.id));
  const listId = useId();
  const toggle = () => {
    if (!searching) {
      if (open) openFamilies.delete(family.id);
      else openFamilies.add(family.id);
    }
    setOpen(!open);
  };
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        className="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left hover:bg-sunken"
        onClick={toggle}
      >
        {open ? <ChevronDown size={13} className="text-muted" /> : <ChevronRight size={13} className="text-muted" />}
        <span className="text-[12.5px] font-medium">{family.title}</span>
        <span className="ml-auto text-[11px] text-faint">{count}</span>
      </button>
      {open && (
        <div id={listId} className="ml-3 border-l border-line pl-1">
          {children}
        </div>
      )}
    </div>
  );
}

/** Downloads a Hub repo's templates; the answer is the error to show when that fails. */
export async function fetchRepo(repo: string, revision?: string): Promise<TemplateBundle | string> {
  try {
    return await importFromHub(repo, { token: useStore.getState().hfToken || undefined, revision });
  } catch (err) {
    return err instanceof HubError ? err.message : `Could not reach Hugging Face: ${(err as Error).message}`;
  }
}

/** Opens imported templates in the workspace and says so. */
export function openImported(bundle: TemplateBundle) {
  // Read the workspace after the download, so edits made while it ran are kept.
  const state = useStore.getState();
  state.openBundle(bundle);
  const more = bundle.templates.length > 1 ? `: ${bundle.templates.length} templates (pick one in the header)` : "";
  state.notify(`${bundle.repo ? `Loaded ${bundle.repo}` : "Template loaded"}${more}`);
}

/** The library's models that match a search, by family. */
export function findModels(terms: readonly string[]): { family: GalleryFamily; models: GalleryModel[] }[] {
  return GALLERY.map((family) => ({
    family,
    models: family.models.filter((model) => matchesTerms(terms, family.title, model.title, model.repo, model.note)),
  })).filter(({ models }) => models.length);
}

/** A model to download with a click. `loading` is the repo being downloaded, if any. */
export function ModelRow({ model, loading, onClick }: { model: GalleryModel; loading: string | null; onClick(): void }) {
  return (
    <button type="button" disabled={loading !== null} className={rowClass} onClick={onClick}>
      <span className="block text-[12.5px] font-medium">
        {model.title} {loading === model.repo && <span className="font-normal text-muted">loading…</span>}
      </span>
      <span className="block font-mono text-[10.5px] text-faint">{model.repo}</span>
      <span className="block text-[11.5px] text-muted">{model.note}</span>
    </button>
  );
}

export function useSaveCurrent() {
  return async () => {
    const state = useStore.getState();
    // A lesson's template is saved as a copy; Save keeps pointing at the user's own template.
    const { item, replaced } = await saveTemplate(toSaved(state.ws), state.lessonId ? null : state.savedId);
    const now = useStore.getState();
    // Unless another template was loaded while this one was being written.
    if (now.ws === state.ws && !now.lessonId) useStore.setState({ savedId: item.id });
    window.dispatchEvent(new Event("jinjr:saved"));
    state.notify(replaced ? `Updated “${state.ws.name}” in this browser` : `Saved “${state.ws.name}” in this browser`);
  };
}

export function LibraryPanel() {
  const [saved, setSaved] = useState<SavedTemplate[]>([]);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const save = useSaveCurrent();
  const openSaved = (item: SavedTemplate) => {
    const { ws, replaceWs } = useStore.getState();
    const next = fromShared(item.workspace);
    // As with a model, what the Diff tab compares with stays, unless one was saved with it.
    replaceWs({ ...next, compare: next.compare ?? ws.compare }, { savedId: item.id });
  };

  const [query, setQuery] = useState("");
  const terms = useMemo(() => searchTerms(query), [query]);
  const searching = terms.length > 0;

  const refresh = () => void listSaved().then(setSaved, () => setSaved([]));
  useEffect(() => {
    refresh();
    window.addEventListener("jinjr:saved", refresh);
    return () => window.removeEventListener("jinjr:saved", refresh);
  }, []);

  const shownSaved = saved.filter((item) => matchesTerms(terms, item.workspace.name, item.workspace.source?.repo));
  const presets = BUILDER_PRESETS.filter((preset) => matchesTerms(terms, preset.title, preset.description));
  const families = useMemo(() => findModels(terms), [terms]);
  const nothing = searching && !shownSaved.length && !presets.length && !families.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line p-2">
        <input
          type="search"
          aria-label="Search the library"
          className={inputClass}
          placeholder="Search: qwen, tools, thinking…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && query) {
              event.stopPropagation();
              setQuery("");
            }
          }}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-2.5">
        {/* Always present, so screen readers announce when a search finds nothing. */}
        <p aria-live="polite" className="px-2 text-[12px] text-muted empty:hidden">
          {nothing ? `Nothing matches “${query.trim()}”.` : ""}
        </p>
        {(!searching || shownSaved.length > 0) && <Heading>Saved in this browser</Heading>}
        {shownSaved.map((item) => (
          <div key={item.id} className="group flex items-center">
            <button type="button" className={rowClass} onClick={() => openSaved(item)}>
              <span className="block truncate text-[12.5px] font-medium">{item.workspace.name}</span>
              <span className="block text-[11px] text-muted">{new Date(item.savedAt).toLocaleString()}</span>
            </button>
            <IconButton label={`Delete ${item.workspace.name}`} onClick={() => void deleteSaved(item.id).then(refresh)}>
              <Trash2 size={12} />
            </IconButton>
          </div>
        ))}
        {!searching && !saved.length && <p className="px-2 text-[12px] text-muted">Nothing saved yet.</p>}
        {!searching && (
          <div className="mt-1.5 px-1">
            <Button size="sm" onClick={() => void save()}>Save current template</Button>
          </div>
        )}

        {presets.length > 0 && <Heading>Starter formats</Heading>}
        {presets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={rowClass}
            onClick={() => {
              const family = FAMILIES.find((f) => f.id === preset.options.family)!;
              const { ws, replaceWs } = useStore.getState();
              replaceWs({
                ...ws,
                name: preset.title,
                template: buildTemplate(preset.options),
                vars: { ...Object.fromEntries(Object.entries(ws.vars).filter(([k]) => !/_token$/.test(k))), ...family.tokens },
                source: null,
                siblings: [],
                tokenizer: { addBosToken: null, addedTokens: family.special, hasTokenizerJson: false },
              });
            }}
          >
            <span className="block text-[12.5px] font-medium">{preset.title}</span>
            <span className="block text-[11.5px] text-muted">{preset.description}</span>
          </button>
        ))}
        {!searching && (
          <div className="mt-1.5 px-1">
            <Button size="sm" onClick={() => useStore.setState({ dialog: "builder" })}>Open the template builder…</Button>
          </div>
        )}

        {(!searching || families.length > 0) && <Heading>From real models</Heading>}
        {/* Shown with the models it came from, not over the results of an unrelated search. */}
        {error && (!searching || families.length > 0) && (
          <p className="mb-1 rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>
        )}
        {families.map(({ family, models }) => (
          // A new key when a search starts or ends, so folders open for the search and fold back after it.
          <FamilyFolder key={`${family.id}${searching ? ":search" : ""}`} family={family} count={models.length} searching={searching}>
            {models.map((model) => (
              <ModelRow
                key={model.repo}
                model={model}
                loading={loading}
                onClick={async () => {
                  setLoading(model.repo);
                  const found = await fetchRepo(model.repo);
                  if (typeof found !== "string") openImported(found);
                  setError(typeof found === "string" ? found : null);
                  setLoading(null);
                }}
              />
            ))}
          </FamilyFolder>
        ))}
        {(!searching || families.length > 0) && (
          <p className="mt-2 px-2 text-[11.5px] text-faint">Templates are downloaded from the Hugging Face Hub when you click; each belongs to its model's repo and licence.</p>
        )}
      </div>
    </div>
  );
}
