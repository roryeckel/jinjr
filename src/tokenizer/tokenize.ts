/** Tokenizing the rendered prompt with the model's own tokenizer, in the browser. */
import type { Tokenizer } from "@huggingface/tokenizers";
import { hubAuthHeaders, refusalMessage } from "../core/hub";

export interface LoadedTokenizer {
  repo: string;
  tokenizer: Tokenizer;
  /** Ids of control tokens such as BOS or <|im_start|>. */
  specialIds: Set<number>;
  bosId?: number;
}

export interface TokenPiece {
  id: number;
  /** The text this token stands for. */
  text: string;
  special: boolean;
}

const cache = new Map<string, Promise<LoadedTokenizer>>();

async function fetchJson(url: string, token?: string): Promise<any> {
  const headers = hubAuthHeaders(token);
  const response = await fetch(url, headers ? { headers } : undefined);
  if (response.status === 401 || response.status === 403) throw new Error(refusalMessage(response, token));
  if (!response.ok) throw new Error(`Could not load ${url.split("/").pop()} (HTTP ${response.status}).`);
  return response.json();
}

export function loadTokenizer(repo: string, revision = "main", token?: string): Promise<LoadedTokenizer> {
  const key = `${repo}@${revision}`;
  let loading = cache.get(key);
  if (!loading) {
    loading = (async () => {
      const base = `https://huggingface.co/${repo}/resolve/${encodeURIComponent(revision)}/`;
      const [{ Tokenizer }, tokenizerJson, config] = await Promise.all([
        import("@huggingface/tokenizers"),
        fetchJson(`${base}tokenizer.json`, token),
        fetchJson(`${base}tokenizer_config.json`, token).catch(() => ({})),
      ]);
      const tokenizer = new Tokenizer(tokenizerJson, config);
      const specialIds = new Set<number>();
      for (const added of tokenizerJson.added_tokens ?? []) if (added.special) specialIds.add(added.id);
      const bos = typeof config.bos_token === "string" ? config.bos_token : config.bos_token?.content;
      return { repo, tokenizer, specialIds, bosId: bos ? tokenizer.token_to_id(bos) : undefined };
    })();
    cache.set(key, loading);
    loading.catch(() => cache.delete(key));
  }
  return loading;
}

/** How many tokens a rendered prompt is, as apply_chat_template(tokenize=True) counts them. */
export function countTokens(loaded: LoadedTokenizer, text: string): number {
  return loaded.tokenizer.encode(text, { add_special_tokens: false }).ids.length;
}

export function encode(loaded: LoadedTokenizer, text: string, addSpecialTokens: boolean): TokenPiece[] {
  const { ids } = loaded.tokenizer.encode(text, { add_special_tokens: addSpecialTokens });
  return ids.map((id) => {
    const special = loaded.specialIds.has(id);
    let piece = loaded.tokenizer.decode([id], { skip_special_tokens: false, clean_up_tokenization_spaces: false });
    // Part of a multi-byte character cannot be shown alone; fall back to the vocabulary entry.
    if (piece.includes("�") || piece === "") piece = loaded.tokenizer.id_to_token(id) ?? piece;
    return { id, text: piece, special };
  });
}
