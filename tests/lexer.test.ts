import { describe, expect, it } from "vitest";
import { lex, tokenizeTag } from "../src/core/lexer";
import { buildStructure, isBlockSet } from "../src/core/structure";
import type { StmtSeg } from "../src/core/lexer";

const kinds = (src: string) => lex(src).segments.map((s) => `${s.kind}:${src.slice(s.start, s.end)}`);

describe("lexer", () => {
  it("splits text, expressions, statements and comments", () => {
    expect(kinds("a{{ b }}c{% if d %}e{# f #}g")).toEqual([
      "text:a",
      "expr:{{ b }}",
      "text:c",
      "stmt:{% if d %}",
      "text:e",
      "comment:{# f #}",
      "text:g",
    ]);
  });

  it("reads whitespace-control signs", () => {
    const [a, b, c] = lex("{%- if x +%}{{- y -}}{#+ z -#}").segments;
    expect(a).toMatchObject({ kind: "stmt", signL: "-", signR: "+", name: "if" });
    expect(b).toMatchObject({ kind: "expr", signL: "-", signR: "-" });
    expect(c).toMatchObject({ kind: "comment", signL: "+", signR: "-" });
  });

  it("ignores delimiters inside strings and balanced brackets", () => {
    expect(kinds(`{{ "}}" }}{% set a = '%}' %}{{ {'a': {'b': 1}} }}`)).toEqual([
      `expr:{{ "}}" }}`,
      `stmt:{% set a = '%}' %}`,
      `expr:{{ {'a': {'b': 1}} }}`,
    ]);
  });

  it("treats raw blocks as text", () => {
    const { segments } = lex("{% raw %}{{ not a tag }}{% endraw %}!");
    expect(segments.map((s) => s.kind)).toEqual(["stmt", "text", "stmt", "text"]);
    expect(segments[1]).toMatchObject({ kind: "text", raw: true });
  });

  it("drops one trailing newline", () => {
    expect(kinds("a\n")).toEqual(["text:a"]);
    expect(kinds("a\n\n")).toEqual(["text:a\n"]);
  });

  it("reports unterminated tags", () => {
    expect(lex("{{ a").error?.message).toMatch(/Missing end/);
    expect(lex("{# a").error?.message).toMatch(/comment/);
    expect(lex("{% raw %} a").error?.message).toMatch(/raw/);
  });

  it("tokenizes tag contents", () => {
    const src = "{{ message['content'] | trim }}";
    const tokens = tokenizeTag(src, 2, src.length - 2).filter((t) => t.type !== "ws");
    expect(tokens.map((t) => `${t.type}:${t.text}`)).toEqual([
      "name:message",
      "op:[",
      "string:'content'",
      "op:]",
      "op:|",
      "name:trim",
    ]);
  });
});

describe("structure", () => {
  it("tells block set from inline set", () => {
    const check = (src: string) => isBlockSet(src, lex(src).segments[0] as StmtSeg);
    expect(check("{% set x %}")).toBe(true);
    expect(check("{% set x | trim(chars='=') %}")).toBe(true);
    expect(check("{% set x = 1 %}")).toBe(false);
    expect(check("{% set ns.x = a == b %}")).toBe(false);
  });

  it("nests blocks and records loops", () => {
    const lexed = lex("{% for m in ms %}{% if m %}a{% else %}b{% endif %}{% endfor %}c");
    const structure = buildStructure(lexed);
    expect(structure.error).toBeUndefined();
    expect(structure.root.map((n) => n.kind)).toEqual(["block", "leaf"]);
    const a = lexed.segments.findIndex((s) => s.kind === "text");
    expect(structure.info[a]).toEqual({ branch: 1, loops: [0], blocks: ["for", "if"] });
  });

  it("reports mismatched blocks", () => {
    expect(buildStructure(lex("{% if a %}{% endfor %}")).error?.message).toMatch(/endfor/);
    expect(buildStructure(lex("{% if a %}")).error?.message).toMatch(/Unclosed/);
  });
});
