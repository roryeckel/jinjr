/**
 * Segment lexer for Jinja2 templates.
 *
 * It splits a template into text, `{{ expression }}`, `{% statement %}` and
 * `{# comment #}` segments with exact source offsets, following the rules of
 * `jinja2/lexer.py` (default delimiters, no line statements):
 *
 * - a `-` or `+` directly after an opening delimiter is a whitespace-control sign;
 * - end delimiters only count when brackets are balanced and outside strings;
 * - `{% raw %}…{% endraw %}` content is plain text;
 * - a single trailing newline of the template is dropped (keep_trailing_newline=False).
 *
 * The template must already use "\n" line endings (see `normalizeNewlines`).
 */

export type Sign = "" | "-" | "+";

interface Base {
  /** Position in `LexResult.segments`. */
  index: number;
  /** Source offset of the first character. */
  start: number;
  /** Source offset just past the last character. */
  end: number;
}

export interface TextSeg extends Base {
  kind: "text";
  /** True for the content of a `{% raw %}` block. */
  raw: boolean;
}

export interface ExprSeg extends Base {
  kind: "expr";
  innerStart: number;
  innerEnd: number;
  signL: Sign;
  signR: Sign;
}

export interface StmtSeg extends Base {
  kind: "stmt";
  innerStart: number;
  innerEnd: number;
  signL: Sign;
  signR: Sign;
  /** First word of the tag: `if`, `for`, `set`, `endif`, … */
  name: string;
  /** Set on the two tags of a raw block. */
  rawTag?: "begin" | "end";
}

export interface CommentSeg extends Base {
  kind: "comment";
  signL: Sign;
  signR: Sign;
}

export type Segment = TextSeg | ExprSeg | StmtSeg | CommentSeg;
export type TagSeg = ExprSeg | StmtSeg | CommentSeg;

export interface LexError {
  message: string;
  offset: number;
}

export interface LexResult {
  source: string;
  segments: Segment[];
  error?: LexError;
}

/** Jinja2 normalizes every line ending to "\n" before lexing. */
export function normalizeNewlines(source: string): string {
  return source.replace(/\r\n|\r/g, "\n");
}

/** Characters Python's `str.isspace()` / `\s` accept, which is what Jinja2 strips. */
const PY_WS_CLASS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const PY_WS_ONLY = new RegExp(`^[${PY_WS_CLASS}]+$`);
const PY_WS_CHAR = new RegExp(`[${PY_WS_CLASS}]`);

export function isPyWhitespace(ch: string): boolean {
  return PY_WS_CHAR.test(ch);
}

export function isAllPyWhitespace(text: string): boolean {
  return PY_WS_ONLY.test(text);
}

const RAW_BEGIN = new RegExp(`[${PY_WS_CLASS}]*raw[${PY_WS_CLASS}]*(-%\\}|%\\})`, "y");
const RAW_END = new RegExp(`\\{%([-+]?)[${PY_WS_CLASS}]*endraw[${PY_WS_CLASS}]*(\\+%\\}|-%\\}|%\\})`, "g");
const COMMENT_END = /\+#\}|-#\}|#\}/g;
const STMT_NAME = /^\s*([A-Za-z_][A-Za-z0-9_]*)/;

function signOf(ch: string | undefined): Sign {
  return ch === "-" || ch === "+" ? ch : "";
}

interface TagEnd {
  innerEnd: number;
  end: number;
  sign: Sign;
}

/**
 * Finds the end delimiter of a `{{ }}` or `{% %}` tag starting to scan at `pos`.
 * Strings are skipped and the delimiter only counts when brackets are balanced,
 * exactly as Jinja2's lexer does.
 */
function scanTagEnd(src: string, pos: number, limit: number, block: boolean): TagEnd | LexError {
  let depth = 0;
  let p = pos;
  while (p < limit) {
    const ch = src[p];
    if (ch === "'" || ch === '"') {
      let q = p + 1;
      while (q < limit && src[q] !== ch) q += src[q] === "\\" ? 2 : 1;
      if (q >= limit) return { message: "Unterminated string in tag", offset: p };
      p = q + 1;
      continue;
    }
    if (depth === 0) {
      if (block) {
        if (ch === "%" && src[p + 1] === "}") return { innerEnd: p, end: p + 2, sign: "" };
        if ((ch === "-" || ch === "+") && src[p + 1] === "%" && src[p + 2] === "}") {
          return { innerEnd: p, end: p + 3, sign: ch };
        }
      } else {
        if (ch === "}" && src[p + 1] === "}") return { innerEnd: p, end: p + 2, sign: "" };
        if (ch === "-" && src[p + 1] === "}" && src[p + 2] === "}") return { innerEnd: p, end: p + 3, sign: "-" };
      }
    }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") {
      if (depth === 0) return { message: `Unexpected '${ch}'`, offset: p };
      depth--;
    }
    p++;
  }
  return { message: block ? "Missing end of block tag '%}'" : "Missing end of expression '}}'", offset: pos };
}

export function lex(source: string): LexResult {
  const src = source;
  // keep_trailing_newline=False: one trailing newline is removed before lexing.
  const limit = src.endsWith("\n") ? src.length - 1 : src.length;
  const segments: Segment[] = [];
  const push = (seg: Omit<TextSeg, "index"> | Omit<ExprSeg, "index"> | Omit<StmtSeg, "index"> | Omit<CommentSeg, "index">) => {
    segments.push({ ...seg, index: segments.length } as Segment);
  };
  const fail = (error: LexError): LexResult => ({ source: src, segments, error });

  let pos = 0;
  while (pos < limit) {
    // Earliest tag start at or after pos.
    let i = pos;
    while (i < limit - 1) {
      if (src[i] === "{") {
        const n = src[i + 1];
        if (n === "%" || n === "{" || n === "#") break;
      }
      i++;
    }
    if (i >= limit - 1) {
      push({ kind: "text", start: pos, end: limit, raw: false });
      break;
    }
    if (i > pos) push({ kind: "text", start: pos, end: i, raw: false });

    const type = src[i + 1];
    const signL = signOf(i + 2 < limit ? src[i + 2] : undefined);
    const afterBegin = i + 2 + signL.length;

    if (type === "#") {
      COMMENT_END.lastIndex = afterBegin;
      const m = COMMENT_END.exec(src);
      if (!m || m.index + m[0].length > limit) return fail({ message: "Missing end of comment tag", offset: i });
      const end = m.index + m[0].length;
      push({ kind: "comment", start: i, end, signL, signR: m[0].length === 3 ? (m[0][0] as Sign) : "" });
      pos = end;
      continue;
    }

    if (type === "%") {
      RAW_BEGIN.lastIndex = afterBegin;
      const rb = RAW_BEGIN.exec(src);
      if (rb && rb.index + rb[0].length <= limit) {
        const beginEnd = rb.index + rb[0].length;
        const beginSignR: Sign = rb[1].length === 3 ? "-" : "";
        push({
          kind: "stmt",
          start: i,
          end: beginEnd,
          innerStart: afterBegin,
          innerEnd: beginEnd - rb[1].length,
          signL,
          signR: beginSignR,
          name: "raw",
          rawTag: "begin",
        });
        RAW_END.lastIndex = beginEnd;
        const re = RAW_END.exec(src);
        if (!re || re.index + re[0].length > limit) {
          return fail({ message: "Missing end of raw directive", offset: i });
        }
        if (re.index > beginEnd) push({ kind: "text", start: beginEnd, end: re.index, raw: true });
        const endEnd = re.index + re[0].length;
        const endSignL = signOf(re[1]);
        push({
          kind: "stmt",
          start: re.index,
          end: endEnd,
          innerStart: re.index + 2 + endSignL.length,
          innerEnd: endEnd - re[2].length,
          signL: endSignL,
          signR: re[2].length === 3 ? (re[2][0] as Sign) : "",
          name: "endraw",
          rawTag: "end",
        });
        pos = endEnd;
        continue;
      }
    }

    const block = type === "%";
    const found = scanTagEnd(src, afterBegin, limit, block);
    if ("message" in found) return fail(found);
    if (block) {
      const inner = src.slice(afterBegin, found.innerEnd);
      push({
        kind: "stmt",
        start: i,
        end: found.end,
        innerStart: afterBegin,
        innerEnd: found.innerEnd,
        signL,
        signR: found.sign,
        name: STMT_NAME.exec(inner)?.[1] ?? "",
      });
    } else {
      push({
        kind: "expr",
        start: i,
        end: found.end,
        innerStart: afterBegin,
        innerEnd: found.innerEnd,
        signL,
        signR: found.sign,
      });
    }
    pos = found.end;
  }
  return { source: src, segments };
}

// ---------------------------------------------------------------------------
// Tokens inside a tag (used for highlighting, hover docs and variable hints).

export type TokenType = "name" | "string" | "number" | "op" | "ws";

export interface Token {
  type: TokenType;
  start: number;
  end: number;
  text: string;
}

const TOKEN_RE =
  /(\s+)|([A-Za-z_][A-Za-z0-9_]*)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(==|!=|<=|>=|\/\/|\*\*|.)/gsy;

/** Tokenizes the inside of a tag, i.e. `source.slice(from, to)`. */
export function tokenizeTag(source: string, from: number, to: number): Token[] {
  const tokens: Token[] = [];
  const text = source.slice(from, to);
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while (TOKEN_RE.lastIndex < text.length && (m = TOKEN_RE.exec(text))) {
    const type: TokenType = m[1] ? "ws" : m[2] ? "name" : m[3] ? "string" : m[4] ? "number" : "op";
    tokens.push({ type, start: from + m.index, end: from + m.index + m[0].length, text: m[0] });
  }
  return tokens;
}
