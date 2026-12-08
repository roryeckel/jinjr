/** Send the conversation to a real model through OpenRouter and feed the reply back into the template. */
import { useEffect, useMemo, useState } from "react";
import { importFromHub } from "../../core/hub";
import { workspaceFromBundle } from "../../core/workspace";
import { chat, complete, listModels, type ChatReply, type OpenRouterModel } from "../../openrouter/client";
import { useActiveResult, useStore } from "../../state/store";
import { Badge, Button, cx, inputClass } from "../kit";

export function RunPanel() {
  const key = useStore((s) => s.openRouterKey);
  const setSetting = useStore((s) => s.setSetting);
  const ws = useStore((s) => s.ws);
  const hfToken = useStore((s) => s.hfToken);
  const tokenCount = useStore((s) => s.tokenCount);
  const notify = useStore((s) => s.notify);
  const { result } = useActiveResult();
  const [models, setModels] = useState<OpenRouterModel[]>([]);
  const [model, setModel] = useState(() => localStorage.getItem("jinjr:model") ?? "");
  const [busy, setBusy] = useState<"chat" | "raw" | "import" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The reply, with the local token count of the prompt it answers (when the Tokens tab had counted exactly that prompt). */
  const [reply, setReply] = useState<(ChatReply & { localTokens: number | null }) | null>(null);
  const [raw, setRaw] = useState<{ text: string; provider?: string; prompt_tokens?: number } | null>(null);
  const [draftKey, setDraftKey] = useState("");

  useEffect(() => {
    listModels().then(setModels, () => setModels([]));
  }, []);
  useEffect(() => localStorage.setItem("jinjr:model", model), [model]);

  const info = useMemo(() => models.find((m) => m.id === model), [models, model]);
  // Prefer models whose weights (and so chat template) are on the Hub and match this workspace.
  const suggested = useMemo(() => {
    const repo = ws.source?.repo?.toLowerCase();
    return repo ? models.filter((m) => m.hugging_face_id?.toLowerCase() === repo) : [];
  }, [models, ws.source?.repo]);

  const run = async (kind: "chat" | "raw") => {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "chat") {
        // The count from the Tokens tab is only comparable while it belongs to the prompt being sent.
        const localTokens = tokenCount && result?.ok && tokenCount.output === result.output ? tokenCount.count : null;
        setReply({ ...(await chat(key, model, ws.messages, ws.tools)), localTokens });
      } else if (result?.ok) {
        const answer = await complete(key, model, result.output);
        setRaw({ text: answer.text, provider: answer.provider, prompt_tokens: answer.usage?.prompt_tokens });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const importTemplate = async () => {
    if (!info?.hugging_face_id) return;
    setBusy("import");
    setError(null);
    try {
      const bundle = await importFromHub(info.hugging_face_id, { token: hfToken || undefined });
      useStore.getState().replaceWs(workspaceFromBundle(bundle, useStore.getState().ws));
      notify(`Loaded the chat template of ${info.hugging_face_id}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!key) {
    return (
      <form
        className="space-y-2 p-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (draftKey.trim()) setSetting("openRouterKey", draftKey.trim());
        }}
      >
        <p className="text-[12px] text-muted">
          Send this conversation to a hosted model through OpenRouter, then append its reply to see how the template formats a real answer, tool call or reasoning on the next turn.
        </p>
        <div className="flex gap-1.5">
          <input aria-label="OpenRouter API key" type="password" autoComplete="off" className={cx(inputClass, "font-mono")} placeholder="sk-or-…" value={draftKey} onChange={(event) => setDraftKey(event.target.value)} />
          <Button type="submit" variant="primary" disabled={!draftKey.trim()}>Save key</Button>
        </div>
        <p className="text-[11.5px] text-faint">The key is kept in this browser's local storage and sent only to openrouter.ai. Requests are billed to your OpenRouter account.</p>
      </form>
    );
  }

  const sameModel = info?.hugging_face_id && ws.source?.repo?.toLowerCase() === info.hugging_face_id.toLowerCase();
  return (
    <div className="h-full space-y-2.5 overflow-auto p-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          aria-label="OpenRouter model"
          list="openrouter-models"
          className={cx(inputClass, "min-w-0 flex-1 font-mono")}
          placeholder="provider/model, e.g. qwen/qwen3-8b"
          value={model}
          onChange={(event) => setModel(event.target.value.trim())}
        />
        <datalist id="openrouter-models">
          {models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </datalist>
        <Button variant="primary" disabled={!model || busy !== null} onClick={() => void run("chat")}>
          {busy === "chat" ? "Waiting…" : "Send conversation"}
        </Button>
      </div>
      {suggested.length > 0 && !model && (
        <p className="text-[12px] text-muted">
          Serving this template's model:{" "}
          {suggested.map((m) => (
            <button key={m.id} type="button" className="mr-1.5 font-mono text-accent underline" onClick={() => setModel(m.id)}>{m.id}</button>
          ))}
        </p>
      )}
      {info && (
        <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
          {info.hugging_face_id ? (
            <>
              Weights: <code className="font-mono">{info.hugging_face_id}</code>
              {sameModel ? <Badge tone="good">same model as this template</Badge> : (
                <Button size="sm" disabled={busy !== null} onClick={() => void importTemplate()}>
                  {busy === "import" ? "Loading…" : "Load its chat template"}
                </Button>
              )}
            </>
          ) : (
            "A closed model: its real chat template is not public, so the rendered prompt here is only an illustration."
          )}
        </p>
      )}
      {error && <p className="rounded-md bg-accent-soft px-2 py-1.5 text-[12px] text-accent">{error}</p>}

      {reply && (
        <div className="rounded-lg border border-line">
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line px-2.5 py-1.5 text-[11.5px] text-muted">
            <Badge tone="good">reply</Badge>
            {reply.provider && <span>via {reply.provider}</span>}
            {reply.finishReason && <span>· {reply.finishReason}</span>}
            {reply.usage?.prompt_tokens !== undefined && (
              <span title="Tokens the provider counted for the prompt it built from your messages.">· prompt {reply.usage.prompt_tokens} tokens</span>
            )}
            {reply.usage?.prompt_tokens !== undefined && reply.localTokens !== null && sameModel && (
              <Badge
                tone={reply.usage.prompt_tokens === reply.localTokens ? "good" : "warn"}
                title="Compared with the token count of the prompt rendered here (Tokens tab). A gap suggests the provider uses a different template or adds text of its own."
              >
                rendered here: {reply.localTokens}
              </Badge>
            )}
            <Button
              size="sm"
              className="ml-auto"
              onClick={() => {
                useStore.getState().patchWs({ messages: [...useStore.getState().ws.messages, reply.message] });
                setReply(null);
                notify("Reply appended to the conversation");
              }}
            >
              Append to conversation
            </Button>
          </div>
          <div className="space-y-1.5 p-2.5 text-[12.5px]">
            {typeof reply.message.reasoning_content === "string" && (
              <p className="border-l-2 border-line pl-2 whitespace-pre-wrap text-muted italic">{reply.message.reasoning_content}</p>
            )}
            {reply.message.content ? <p className="whitespace-pre-wrap">{String(reply.message.content)}</p> : null}
            {Array.isArray(reply.message.tool_calls) && (
              <pre className="rounded-md bg-sunken p-2 font-mono text-[11.5px] whitespace-pre-wrap">{JSON.stringify(reply.message.tool_calls, null, 2)}</pre>
            )}
          </div>
        </div>
      )}

      <details className="rounded-lg border border-line">
        <summary className="cursor-pointer px-2.5 py-1.5 text-[12px] font-medium">Experimental: send the rendered prompt as raw text</summary>
        <div className="space-y-1.5 border-t border-line p-2.5">
          <p className="text-[11.5px] text-muted">
            Uses the text-completion endpoint with the prompt exactly as rendered above, bypassing the provider's own template. Many providers do not support raw prompts for chat models, and special tokens may be treated as plain text.
          </p>
          <Button size="sm" disabled={!model || !result?.ok || busy !== null} onClick={() => void run("raw")}>
            {busy === "raw" ? "Waiting…" : "Send raw prompt"}
          </Button>
          {raw && (
            <>
              <p className="text-[11.5px] text-muted">
                {raw.provider ? `via ${raw.provider}` : ""}{raw.prompt_tokens !== undefined ? ` · prompt ${raw.prompt_tokens} tokens` : ""}
              </p>
              <pre className="rounded-md bg-sunken p-2 font-mono text-[12px] whitespace-pre-wrap">{raw.text || "(empty completion)"}</pre>
            </>
          )}
        </div>
      </details>
      <p className="text-[11.5px] text-faint">
        Your key is stored in this browser only.{" "}
        <button type="button" className="underline" onClick={() => setSetting("openRouterKey", "")}>Remove key</button>
      </p>
    </div>
  );
}
