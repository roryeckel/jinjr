/**
 * Works out what each word inside a tag is (a filter, a test, a loop attribute,
 * a variable, …) so the editor can colour it and show the right documentation.
 */
import { tokenizeTag, type Segment, type Token } from "../lexer";
import { DOCS, type DocCategory, type DocEntry } from "./docs";

export type TokenRole =
  | "statement"
  | "keyword"
  | "filter"
  | "test"
  | "attribute"
  | "name"
  | "string"
  | "number"
  | "operator";

export interface ClassifiedToken extends Token {
  role: TokenRole;
  /** For attributes: the name before the dot. */
  parent?: string;
}

const EXPRESSION_KEYWORDS = new Set([
  "in", "not", "and", "or", "is", "if", "else", "recursive", "true", "false", "none", "True", "False", "None",
  "as", "import", "ignore", "missing", "with", "without", "context",
]);

export function classifyTag(source: string, seg: Segment): ClassifiedToken[] {
  if (seg.kind !== "expr" && seg.kind !== "stmt") return [];
  const tokens = tokenizeTag(source, seg.innerStart, seg.innerEnd).filter((t) => t.type !== "ws");
  return tokens.map((token, i): ClassifiedToken => {
    if (token.type === "string") return { ...token, role: "string" };
    if (token.type === "number") return { ...token, role: "number" };
    if (token.type === "op") return { ...token, role: "operator" };
    const prev = tokens[i - 1]?.text;
    if (seg.kind === "stmt" && i === 0) return { ...token, role: "statement" };
    if (prev === ".") return { ...token, role: "attribute", parent: tokens[i - 2]?.text };
    if (prev === "|") return { ...token, role: "filter" };
    if (prev === "is" || (prev === "not" && tokens[i - 2]?.text === "is")) return { ...token, role: "test" };
    if (seg.kind === "stmt" && seg.name === "filter" && i === 1) return { ...token, role: "filter" };
    if (EXPRESSION_KEYWORDS.has(token.text)) return { ...token, role: "keyword" };
    return { ...token, role: "name" };
  });
}

const index = new Map<string, DocEntry>();
for (const entry of DOCS) index.set(`${entry.category}:${entry.name}`, entry);

const find = (name: string, ...categories: DocCategory[]): DocEntry | undefined => {
  for (const category of categories) {
    const entry = index.get(`${category}:${name}`);
    if (entry) return entry;
  }
  return undefined;
};

/** The lexer emits brackets one at a time; the reference documents them as pairs. */
const OPERATOR_ALIAS: Record<string, string> = { "[": "[]", "]": "[]", "(": "()", ")": "()", ":": "[:]" };

export function docForToken(token: ClassifiedToken): DocEntry | undefined {
  switch (token.role) {
    case "statement":
      return find(token.text, "statement");
    case "keyword":
      return find(token.text, "keyword", "test") ?? find(token.text.toLowerCase(), "keyword");
    case "filter":
      return find(token.text, "filter");
    case "test":
      return find(token.text, "test");
    case "attribute":
      return token.parent === "loop" ? find(token.text, "loop") : find(token.text, "method", "message", "loop");
    case "name":
      return find(token.text, "variable", "global", "keyword", "loop");
    case "operator":
      return find(OPERATOR_ALIAS[token.text] ?? token.text, "operator");
    default:
      return undefined;
  }
}

/** Documentation for the delimiters of a tag, e.g. `{%-` or `-}}`. */
export function docForDelimiter(text: string): DocEntry | undefined {
  return find(text, "delimiter");
}
