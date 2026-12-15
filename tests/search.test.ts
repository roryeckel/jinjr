import { describe, expect, it } from "vitest";
import { matchesTerms, searchTerms } from "../src/core/search";

describe("search", () => {
  it("splits a query into lowercase words", () => {
    expect(searchTerms("  Qwen   Thinking ")).toEqual(["qwen", "thinking"]);
    expect(searchTerms("   ")).toEqual([]);
  });

  it("matches everything when there are no terms", () => {
    expect(matchesTerms([], "anything")).toBe(true);
    expect(matchesTerms([])).toBe(true);
  });

  it("needs every term, in any field and any order, ignoring case", () => {
    expect(matchesTerms(searchTerms("thinking qwen"), "Qwen", "Qwen3", "An enable_thinking switch")).toBe(true);
    expect(matchesTerms(searchTerms("qwen llama"), "Qwen", "Qwen3")).toBe(false);
    expect(matchesTerms(searchTerms("qwen"), undefined, null, "QWEN/Qwen3-8B")).toBe(true);
  });

  it("matches accented letters however they are encoded", () => {
    const composed = "Caf\u00e9";
    const decomposed = "Cafe\u0301";
    expect(matchesTerms(searchTerms(decomposed), composed)).toBe(true);
    expect(matchesTerms(searchTerms(composed), decomposed)).toBe(true);
  });

  it("does not match a term across the boundary between two fields", () => {
    expect(matchesTerms(["ab"], "a", "b")).toBe(false);
  });
});
