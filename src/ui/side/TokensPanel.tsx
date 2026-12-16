/** The rendered prompt as the model's tokenizer sees it. */
import { useEffect, useMemo, useState } from "react";
import { encode, loadTokenizer, type TokenPiece } from "../../tokenizer/tokenize";
import { tokenizerKey, tokenizerRepoOf, useActiveResult, useStore } from "../../state/store";
import { Badge, Button, cx, Empty, inputClass, Toggle } from "../kit";

const MAX_SHOWN = 4000;

export function TokensPanel() {
  const { result } = useActiveResult();
  const source = useStore((s) => s.ws.source);
  const tokenizerRepo = useStore((s) => tokenizerRepoOf(s.ws));
  const hfToken = useStore((s) => s.hfToken);
  const [repo, setRepo] = useState(tokenizerRepo ?? "");
  // In the store, so it stays loaded in other tabs and the Diff tab can count with it.
  const loaded = useStore((s) => s.tokenizer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addSpecial, setAddSpecial] = useState(false);
  const [showIds, setShowIds] = useState(false);

  useEffect(() => {
    setRepo(tokenizerRepo ?? "");
    setError(null);
  }, [tokenizerRepo]);

  const load = async () => {
    setBusy(true);
    setError(null);
    const wanted = tokenizerKey(useStore.getState().ws);
    try {
      const tokenizer = await loadTokenizer(repo.trim(), source?.repo === repo.trim() ? (source.revision ?? "main") : "main", hfToken || undefined);
      // Unless another model was opened while it downloaded.
      if (tokenizerKey(useStore.getState().ws) === wanted) useStore.setState({ tokenizer });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const output = result?.ok ? result.output : null;
  const pieces: TokenPiece[] | null = useMemo(() => {
    if (!loaded || output === null) return null;
    try {
      return encode(loaded, output, addSpecial);
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  }, [loaded, output, addSpecial]);

  useEffect(() => {
    useStore.setState({
      tokenCount: pieces && loaded && !addSpecial && output !== null ? { repo: loaded.repo, count: pieces.length, output } : null,
    });
  }, [pieces, loaded, addSpecial, output]);

  const bosCount = pieces && loaded?.bosId !== undefined ? pieces.filter((p) => p.id === loaded.bosId).length : 0;

  if (!loaded) {
    return (
      <div className="space-y-2 p-3">
        <p className="text-[12px] text-muted">
          Load a model's tokenizer to see the prompt as token ids. The tokenizer file is downloaded from Hugging Face (often 5–15 MB) and runs in your browser.
        </p>
        <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); void load(); }}>
          <input aria-label="Tokenizer repo" className={cx(inputClass, "font-mono")} placeholder="org/model" value={repo} onChange={(event) => setRepo(event.target.value)} />
          <Button type="submit" variant="primary" disabled={busy || !/^[\w.-]+\/[\w.-]+$/.test(repo.trim())}>
            {busy ? "Loading…" : "Load tokenizer"}
          </Button>
        </form>
        {error && <p className="text-[12px] text-accent">{error}</p>}
      </div>
    );
  }
  if (output === null) return <Empty>The template did not render, so there is nothing to tokenize.</Empty>;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-line px-2.5 py-1.5">
        <Badge tone="info">{pieces?.length.toLocaleString() ?? "…"} tokens</Badge>
        <span className="font-mono text-[11.5px] text-muted">{loaded.repo}</span>
        <Toggle
          checked={addSpecial}
          onChange={setAddSpecial}
          label="add_special_tokens"
          title="Off is what apply_chat_template(tokenize=True) does. Turn it on to see what happens when you tokenize the rendered string yourself."
        />
        <Toggle checked={showIds} onChange={setShowIds} label="Show ids" />
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => useStore.setState({ tokenizer: null })}>Change</Button>
      </div>
      {bosCount > 1 && (
        <p className="shrink-0 border-b border-line bg-warn-soft px-3 py-1.5 text-[12px] text-warn">
          {addSpecial
            ? `Double BOS: the prompt has ${bosCount} BOS tokens. The template already writes BOS, and add_special_tokens made the tokenizer add another.`
            : `The prompt has ${bosCount} BOS tokens, and the template wrote all of them. BOS belongs once, at the very start; check that it is not written inside the message loop.`}
        </p>
      )}
      {error && <p className="px-3 py-1.5 text-[12px] text-accent">{error}</p>}
      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-[12px] leading-[2.1]">
        {pieces?.slice(0, MAX_SHOWN).map((piece, i) => (
          <span
            key={i}
            title={`#${i} · id ${piece.id}`}
            className={cx(
              "mr-px rounded px-0.5 whitespace-pre-wrap",
              piece.special ? "bg-[var(--token)] text-[var(--token-ink)]" : i % 2 ? "bg-[var(--turn-0)]" : "bg-[var(--turn-2)]",
              piece.id === loaded.bosId && bosCount > 1 && "outline outline-2 outline-[var(--warn)]",
            )}
          >
            {piece.text.replace(/\n/g, "↵\n").replace(/ /g, "·")}
            {showIds && <sub className="ml-0.5 text-[9px] text-muted">{piece.id}</sub>}
          </span>
        ))}
        {pieces && pieces.length > MAX_SHOWN && <p className="mt-2 font-sans text-muted">Showing the first {MAX_SHOWN.toLocaleString()} tokens.</p>}
      </div>
    </div>
  );
}
