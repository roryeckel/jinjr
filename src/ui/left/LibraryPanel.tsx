/** Starting points: your saved templates, starter formats, and well-known models. */
import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { BUILDER_PRESETS, buildTemplate, FAMILIES } from "../../core/builder";
import { HubError, importFromHub } from "../../core/hub";
import { deleteSaved, listSaved, saveTemplate, type SavedTemplate } from "../../core/library";
import { fromShared, toShared, workspaceFromBundle } from "../../core/workspace";
import { GALLERY, type GalleryFamily } from "../../gallery/models";
import { useStore } from "../../state/store";
import { Button, IconButton } from "../kit";

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-4 mb-1.5 px-1 text-[11px] font-semibold tracking-wider text-muted uppercase first:mt-0">{children}</h3>;
}

const rowClass = "block w-full rounded-md px-2 py-1.5 text-left hover:bg-sunken disabled:opacity-50";

/** Model families the user has opened; kept for the session so closing the panel does not fold them again. */
const openFamilies = new Set<string>();

function FamilyFolder({ family, children }: { family: GalleryFamily; children: React.ReactNode }) {
  const [open, setOpen] = useState(() => openFamilies.has(family.id));
  const listId = useId();
  const toggle = () => {
    if (open) openFamilies.delete(family.id);
    else openFamilies.add(family.id);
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
        <span className="ml-auto text-[11px] text-faint">{family.models.length}</span>
      </button>
      {open && (
        <div id={listId} className="ml-3 border-l border-line pl-1">
          {children}
        </div>
      )}
    </div>
  );
}

/** Loads a Hub repo's template into the workspace; shared with the import dialog. */
export async function loadRepo(repo: string, revision?: string): Promise<string | null> {
  try {
    const bundle = await importFromHub(repo, { token: useStore.getState().hfToken || undefined, revision });
    // Read the workspace after the download, so edits made while it ran are kept.
    const state = useStore.getState();
    state.replaceWs(workspaceFromBundle(bundle, state.ws));
    state.notify(bundle.templates.length > 1 ? `Loaded ${repo}: ${bundle.templates.length} templates (pick one in the header)` : `Loaded ${repo}`);
    return null;
  } catch (err) {
    return err instanceof HubError ? err.message : `Could not reach Hugging Face: ${(err as Error).message}`;
  }
}

export function useSaveCurrent() {
  return async () => {
    const state = useStore.getState();
    // A lesson's template is saved as a copy; Save keeps pointing at the user's own template.
    const { item, replaced } = await saveTemplate(toShared(state.ws), state.lessonId ? null : state.savedId);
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
  const replaceWs = useStore((s) => s.replaceWs);

  const refresh = () => void listSaved().then(setSaved, () => setSaved([]));
  useEffect(() => {
    refresh();
    window.addEventListener("jinjr:saved", refresh);
    return () => window.removeEventListener("jinjr:saved", refresh);
  }, []);

  return (
    <div className="h-full overflow-auto p-2.5">
      <Heading>Saved in this browser</Heading>
      {saved.map((item) => (
        <div key={item.id} className="group flex items-center">
          <button type="button" className={rowClass} onClick={() => replaceWs(fromShared(item.workspace), { savedId: item.id })}>
            <span className="block truncate text-[12.5px] font-medium">{item.workspace.name}</span>
            <span className="block text-[11px] text-muted">{new Date(item.savedAt).toLocaleString()}</span>
          </button>
          <IconButton label={`Delete ${item.workspace.name}`} onClick={() => void deleteSaved(item.id).then(refresh)}>
            <Trash2 size={12} />
          </IconButton>
        </div>
      ))}
      {!saved.length && <p className="px-2 text-[12px] text-muted">Nothing saved yet.</p>}
      <div className="mt-1.5 px-1">
        <Button size="sm" onClick={() => void save()}>Save current template</Button>
      </div>

      <Heading>Starter formats</Heading>
      {BUILDER_PRESETS.map((preset) => (
        <button
          key={preset.id}
          type="button"
          className={rowClass}
          onClick={() => {
            const family = FAMILIES.find((f) => f.id === preset.options.family)!;
            const ws = useStore.getState().ws;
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
      <div className="mt-1.5 px-1">
        <Button size="sm" onClick={() => useStore.setState({ dialog: "builder" })}>Open the template builder…</Button>
      </div>

      <Heading>From real models</Heading>
      {error && <p className="mb-1 rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>}
      {GALLERY.map((family) => (
        <FamilyFolder key={family.id} family={family}>
          {family.models.map((model) => (
            <button
              key={model.repo}
              type="button"
              disabled={loading !== null}
              className={rowClass}
              onClick={async () => {
                setLoading(model.repo);
                setError(await loadRepo(model.repo));
                setLoading(null);
              }}
            >
              <span className="block text-[12.5px] font-medium">
                {model.title} {loading === model.repo && <span className="font-normal text-muted">loading…</span>}
              </span>
              <span className="block font-mono text-[10.5px] text-faint">{model.repo}</span>
              <span className="block text-[11.5px] text-muted">{model.note}</span>
            </button>
          ))}
        </FamilyFolder>
      ))}
      <p className="mt-2 px-2 text-[11.5px] text-faint">Templates are downloaded from the Hugging Face Hub when you click; each belongs to its model's repo and licence.</p>
    </div>
  );
}
