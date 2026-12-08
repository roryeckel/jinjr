/** Bring a template in: from the Hugging Face Hub, from a file, or by pasting. */
import { useEffect, useRef, useState } from "react";
import { importGgufFile, importGgufUrl } from "../../core/gguf";
import { HubError, maybeUnescape, parseRepoId, parseTemplateFile, searchModels, type ModelHit, type TemplateBundle } from "../../core/hub";
import { workspaceFromBundle } from "../../core/workspace";
import { useStore } from "../../state/store";
import { normalizeNewlines } from "../../core/lexer";
import { Badge, Button, cx, Dialog, inputClass, Tabs, textareaClass, Toggle } from "../kit";
import { loadRepo } from "../left/LibraryPanel";

type Source = "hub" | "file" | "paste";

function useBundle(onDone: () => void) {
  return (bundle: TemplateBundle) => {
    const state = useStore.getState();
    state.replaceWs(workspaceFromBundle(bundle, state.ws));
    const extra = bundle.templates.length > 1 ? ` (${bundle.templates.length} templates; pick one in the header)` : "";
    state.notify(`Template loaded${extra}`);
    onDone();
  };
}

function HubTab({ onDone }: { onDone(): void }) {
  const hfToken = useStore((s) => s.hfToken);
  const accept = useBundle(onDone);
  const [text, setText] = useState("");
  const [hits, setHits] = useState<ModelHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isGguf = /^https?:\/\/.+\.gguf(\?.*)?$/i.test(text.trim());
  const parsed = parseRepoId(text);

  useEffect(() => {
    const query = text.trim();
    if (query.length < 3 || /^https?:/i.test(query)) {
      setHits([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      searchModels(query, { token: hfToken || undefined }).then(
        (found) => !cancelled && setHits(found),
        () => !cancelled && setHits([]),
      );
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [text, hfToken]);

  const run = async (repo?: string) => {
    setBusy(true);
    setError(null);
    try {
      if (!repo && isGguf) {
        accept(await importGgufUrl(text.trim(), hfToken || undefined));
        return;
      }
      const target = repo ? { repo, revision: undefined } : parsed;
      if (!target) return;
      const failure = await loadRepo(target.repo, target.revision);
      if (failure) setError(failure);
      else onDone();
    } catch (err) {
      setError(err instanceof HubError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); void run(); }}>
        <input
          autoFocus
          aria-label="Model id or URL"
          className={cx(inputClass, "font-mono")}
          placeholder="Qwen/Qwen3-8B, a huggingface.co URL, or a .gguf URL"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy || (!parsed && !isGguf)}>{busy ? "Loading…" : "Import"}</Button>
      </form>
      <p className="text-[11.5px] text-muted">
        Add <code className="font-mono">@revision</code> for a branch or commit. Reads chat_template.jinja, additional_chat_templates/ and tokenizer_config.json with the same precedence as transformers. For a .gguf URL only the file header is downloaded.
      </p>
      {error && <p className="rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>}
      {hits.length > 0 && (
        <ul className="max-h-64 overflow-auto rounded-lg border border-line">
          {hits.map((hit) => (
            <li key={hit.id}>
              <button type="button" disabled={busy} onClick={() => void run(hit.id)} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-sunken">
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{hit.id}</span>
                {hit.gated && <Badge tone="warn" title="Gated: the template usually still loads, but tokenizer files need a token">gated</Badge>}
                <span className="shrink-0 text-[11px] text-faint">{hit.downloads.toLocaleString()} downloads</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FileTab({ onDone }: { onDone(): void }) {
  const accept = useBundle(onDone);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);

  const read = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      accept(/\.gguf$/i.test(file.name) ? await importGgufFile(file) : parseTemplateFile(file.name, await file.text()));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(event) => { event.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files[0]); }}
        className={cx(
          "flex h-36 w-full flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed text-[12.5px]",
          over ? "border-accent bg-accent-soft" : "border-line hover:bg-sunken",
        )}
      >
        <span className="font-medium">Drop a file here, or click to choose</span>
        <span className="text-muted">.jinja · tokenizer_config.json · chat_template.json · processor_config.json · .gguf</span>
      </button>
      <input ref={input} type="file" className="hidden" accept=".jinja,.jinja2,.j2,.txt,.json,.gguf" onChange={(event) => void read(event.target.files?.[0])} />
      <p className="text-[11.5px] text-muted">Files are read in your browser and never uploaded. For GGUF models only the header is read, so multi-gigabyte files are fine.</p>
      {error && <p className="rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>}
    </div>
  );
}

function PasteTab({ onDone }: { onDone(): void }) {
  const accept = useBundle(onDone);
  const [text, setText] = useState("");
  const [decode, setDecode] = useState(true);
  const asTyped = normalizeNewlines(text);
  const decoded = maybeUnescape(text);
  // Whether the text is JSON-escaped is a guess, so the choice stays with the person pasting.
  const looksEscaped = text.trim() !== "" && decoded !== asTyped;
  const cleaned = decode ? decoded : asTyped;
  return (
    <div className="space-y-2">
      <textarea
        autoFocus
        aria-label="Template text"
        className={textareaClass}
        rows={12}
        spellCheck={false}
        placeholder={'Paste a template, or the JSON string from a config file: "{{ bos_token }}{% for message in messages %}…"'}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex items-center gap-2">
        {looksEscaped && (
          <Toggle
            checked={decode}
            onChange={setDecode}
            label={'Decode JSON escapes (\\n, \\")'}
            title="This looks like a string copied out of a JSON config file. Turn this off if it is the template exactly as it should be."
          />
        )}
        <Button
          variant="primary"
          className="ml-auto"
          disabled={!text.trim()}
          onClick={() =>
            accept({
              templates: [{ name: "default", template: cleaned, origin: "pasted text" }],
              specialTokens: {},
              addBosToken: null,
              addedTokens: [],
              hasTokenizerJson: false,
              notes: [],
            })
          }
        >
          Use this template
        </Button>
      </div>
    </div>
  );
}

export function ImportDialog({ onClose }: { onClose(): void }) {
  const [source, setSource] = useState<Source>("hub");
  return (
    <Dialog title="Import a chat template" onClose={onClose}>
      <Tabs<Source>
        className="mb-3"
        value={source}
        onChange={setSource}
        items={[
          { id: "hub", label: "Hugging Face" },
          { id: "file", label: "File" },
          { id: "paste", label: "Paste" },
        ]}
      />
      {source === "hub" && <HubTab onDone={onClose} />}
      {source === "file" && <FileTab onDone={onClose} />}
      {source === "paste" && <PasteTab onDone={onClose} />}
      <p className="mt-3 border-t border-line pt-2 text-[11.5px] text-faint">Your current messages and variables are kept; only the template and its special tokens change.</p>
    </Dialog>
  );
}
