/** Plain-text filtering for the app's lists. */

/**
 * Text in one Unicode form, lowercased, so an "é" typed as one character
 * matches one stored as "e" and a combining accent.
 */
function fold(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

/** The words of a search box, folded; empty when the box holds only spaces. */
export function searchTerms(query: string): string[] {
  return fold(query).split(/\s+/).filter(Boolean);
}

/**
 * Whether every term appears somewhere in the given fields, in any order and
 * across fields, so "qwen thinking" finds a Qwen model whose note mentions
 * thinking. No terms matches everything.
 */
export function matchesTerms(terms: readonly string[], ...fields: (string | null | undefined)[]): boolean {
  if (!terms.length) return true;
  const haystack = fold(fields.filter(Boolean).join("\n"));
  return terms.every((term) => haystack.includes(fold(term)));
}
