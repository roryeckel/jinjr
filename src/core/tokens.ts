/** Finding special tokens in rendered output, so they can be shown as chips. */

export interface TokenMatch {
  start: number;
  end: number;
  /** `special` for control tokens, `tag` for plain-text markup such as <think>. */
  kind: "special" | "tag";
}

const HEURISTIC =
  /<\|[^|<>\s][^|<>\n]{0,48}\|>|<｜[^｜<>\n]{1,48}｜>|<\/?s>|<(?:start|end)_of_turn>|<(?:bos|eos|pad|unk)>|\[\/?[A-Z][A-Z_]{2,24}\]|<\/?(?:think|tool_call|tool_response|tools|tool_calls|function_calls?|documents?|context)>/g;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function findTokens(text: string, known: readonly string[]): TokenMatch[] {
  const matches: TokenMatch[] = [];
  const knownList = [...new Set(known.filter((t) => t.length > 0))].sort((a, b) => b.length - a.length);
  if (knownList.length) {
    const re = new RegExp(knownList.map(escapeRegExp).join("|"), "g");
    for (const m of text.matchAll(re)) matches.push({ start: m.index, end: m.index + m[0].length, kind: "special" });
  }
  for (const m of text.matchAll(HEURISTIC)) {
    const start = m.index;
    const end = start + m[0].length;
    if (matches.some((k) => start < k.end && end > k.start)) continue;
    const tag = /^<\/?[a-z_]+>$/.test(m[0]) && !/^<\/?s>$|_of_turn>$|^<(bos|eos|pad|unk)>$/.test(m[0]);
    matches.push({ start, end, kind: tag ? "tag" : "special" });
  }
  return matches.sort((a, b) => a.start - b.start);
}
