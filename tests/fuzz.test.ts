/**
 * Differential test: random templates full of whitespace-control corner cases
 * are rendered by real Jinja2, plain and instrumented. If jinjr's lexer or
 * whitespace rules disagreed with Jinja2 anywhere, the two outputs would differ.
 */
import { afterAll, describe, expect, it } from "vitest";
import { formatTemplate } from "../src/core/format";
import { analyze, tracedRender } from "../src/core/trace";
import { createPythonEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TEXTS = [
  " ", "  ", "\n", "\n\n", "\t", "a", "b c", " x ", "\n  ", "  \n", " \n \n ", "{", "}", "%", "#", "-", "+",
  "é", " ", " ", "\x1c", "\x0b", "\x85 ", "\n\t", "w\n", "\nw", "", "",
];
const EXPRS = [
  "'X'", '"a}}b"', "{'k': {'n': 'v'}}['k']['n']", "' pad '", "'%}'", "i", "'\\n'", "[1, 2] | length", "'q' if true",
];
const WS = ["", " ", "  ", "\n", " \n "];

function generate(rand: () => number): string {
  const pick = <T,>(items: readonly T[]): T => items[Math.floor(rand() * items.length)];
  const sign = () => pick(["", "", "", "-", "-", "+"]);
  const endSign = () => pick(["", "", "", "-", "-", "+"]);
  const tag = (inner: string) => `{%${sign()}${pick(WS)}${inner}${pick(WS)}${endSign()}%}`;
  const body = (depth: number): string => {
    let out = "";
    const n = 1 + Math.floor(rand() * 4);
    for (let k = 0; k < n; k++) {
      const roll = rand();
      if (roll < 0.34) out += pick(TEXTS);
      else if (roll < 0.52) out += `{{${pick(["", "", "-", "+"])} ${pick(EXPRS)} ${pick(["", "", "-"])}}}`;
      else if (roll < 0.6) out += `{#${sign()} note {{ x }} ${endSign()}#}`;
      else if (roll < 0.66) out += tag("set v = 'q'");
      else if (roll < 0.72) {
        out += `{%${sign()} raw ${pick(["", "-"])}%}${pick(TEXTS)}{{ r }}${pick(TEXTS)}{%${sign()} endraw ${endSign()}%}`;
      } else if (depth < 3 && roll < 0.86) {
        out += tag(pick(["if true", "if false"])) + body(depth + 1);
        if (rand() < 0.5) out += tag("else") + body(depth + 1);
        out += tag("endif");
      } else if (depth < 3) {
        out += tag("for i in range(2)") + body(depth + 1) + tag("endfor");
      } else out += pick(TEXTS);
    }
    return out;
  };
  return body(0) + pick(["", "", "\n", "\n\n"]);
}

describe("whitespace control matches Jinja2", () => {
  it("formatting preserves the output of random whitespace controls", async () => {
    const rand = mulberry32(20261208);
    let checked = 0;
    const failures: string[] = [];
    for (let n = 0; n < 2000; n++) {
      const template = generate(rand);
      const formatted = formatTemplate(template);
      if (!formatted.ok || !formatted.changes.length) continue;
      const original = await python.render(template, { i: "I" });
      if (!original.ok) continue;
      checked++;
      const result = await python.render(formatted.text, { i: "I" });
      const again = formatTemplate(formatted.text);
      if (!result.ok || result.output !== original.output || !again.ok || again.changes.length) {
        failures.push(JSON.stringify([template, formatted.text]));
      }
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(checked).toBeGreaterThan(500);
  });

  it("traces 2000 random templates exactly", async () => {
    const rand = mulberry32(20261208);
    let rendered = 0;
    const failures: string[] = [];
    for (let n = 0; n < 2000; n++) {
      const template = generate(rand);
      const analysis = analyze(template);
      // Jinja2 quietly accepts an unterminated tag at the very end of a template; jinjr reports it instead.
      if (analysis.lexed.error) continue;
      const result = await tracedRender(python, template, { i: "I" }, analysis);
      if (!result.ok) continue; // the random template was not valid Jinja
      rendered++;
      if (!result.trace || result.trace.untraced.length) failures.push(JSON.stringify(template));
    }
    expect(failures.slice(0, 5)).toEqual([]);
    expect(rendered).toBeGreaterThan(1200);
  });
});
