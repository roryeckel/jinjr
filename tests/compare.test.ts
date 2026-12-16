/** Comparing the workspace's template with another model's, a saved one or a file. */
import { describe, expect, it } from "vitest";
import { SAMPLE_DOCUMENT, SCENARIOS, WEATHER_TOOL } from "../src/core/analyze/scenarios";
import { commentsKnown, comparedFromBundle, comparedFromSaved, comparedInputs, compareRenders, countChanges, exampleContexts, readDifference, sourceDiff, withoutComments, wordDiff, type DiffPart } from "../src/core/compare";
import { parseModelInfo } from "../src/core/hub";
import { decodeShare, encodeShare } from "../src/core/share";
import { defaultWorkspace, fromShared, toSaved, toShared, workspaceFromBundle } from "../src/core/workspace";
import { modelBundle } from "./helpers/bundle";

const viaLink = (ws: Parameters<typeof toShared>[0]) => fromShared(decodeShare(encodeShare(toShared(ws))), { fromLink: true });
const hub = { ...modelBundle("acme/other"), commit: "abc123", specialTokens: { bos_token: "<other>" } };
const file = { ...modelBundle(), repo: undefined };
const text = (parts: DiffPart[]) => parts.map((part) => part.value).join("");

describe("the compared template", () => {
  it("is the one transformers would pick, or the one asked for", () => {
    expect(comparedFromBundle(hub, false).templateName).toBe("default");
    expect(comparedFromBundle(hub, true).templateName).toBe("tool_use");
    expect(comparedFromBundle(hub, true, "rag").templateName).toBe("rag");
    expect(comparedFromBundle(hub, false, "gone").templateName).toBe("default");
  });

  it("remembers the commit the Hub answered for", () => {
    const info = { id: "acme/other", sha: "abc123", config: { chat_template_jinja: "x" } };
    expect(comparedFromBundle(parseModelInfo(info), false)).toMatchObject({ title: "acme/other", repo: "acme/other", revision: "abc123" });
    expect(comparedFromBundle({ ...modelBundle(), revision: "v1" }, false).revision).toBe("v1");
  });

  it("is a saved template as it was saved, edits and special tokens included", () => {
    const ws = workspaceFromBundle({ ...modelBundle(), specialTokens: { bos_token: "<s>" } }, defaultWorkspace());
    const saved = toSaved({ ...ws, name: "Mine", template: "EDITED", vars: { ...ws.vars, enable_thinking: true } });
    const compared = comparedFromSaved(saved);
    expect(compared).toMatchObject({ title: "Mine", templateName: "default", specialTokens: { bos_token: "<s>" } });
    expect(compared.templates.map((t) => t.template)).toEqual(["EDITED", "{{ tools }}{{ messages }}", "{{ documents }}{{ messages }}"]);
    // Its text may no longer be the repo's, so a link has to carry it.
    expect(compared.repo).toBeUndefined();
    expect(comparedFromSaved(toSaved(defaultWorkspace())).templates).toHaveLength(1);
  });

  it("survives a reload and opening another model", () => {
    const ws = { ...defaultWorkspace(), compare: comparedFromBundle(hub, false) };
    expect(fromShared(JSON.parse(JSON.stringify(toSaved(ws))))).toEqual(ws);
    expect(workspaceFromBundle(modelBundle(), ws).compare).toBe(ws.compare);
  });

  it("is named, not carried, by a share link when the Hub has it", () => {
    const ws = { ...defaultWorkspace(), compare: comparedFromBundle(hub, false, "rag") };
    expect(toShared(ws).compare).toEqual({ repo: "acme/other", revision: "abc123", templateName: "rag" });
    expect(viaLink(ws).compare).toEqual({ title: "acme/other", repo: "acme/other", revision: "abc123", templateName: "rag", templates: [], specialTokens: {} });
  });

  it("is carried by a share link when it is not from the Hub, without its siblings", () => {
    const compare = comparedFromBundle({ ...file, specialTokens: { eos_token: "</s>" } }, true);
    expect(viaLink({ ...defaultWorkspace(), compare }).compare).toEqual({ ...compare, title: `From a link: ${compare.title}`, templates: [file.templates[1]] });
  });

  it("is not taken from a link that names a repo and also carries text, which may not be the repo's", () => {
    const compare = { repo: "acme/other", templateName: "default", templates: [{ name: "default", template: "FAKE", origin: "" }], specialTokens: { bos_token: "<fake>" } };
    expect(fromShared({ compare }, { fromLink: true }).compare).toMatchObject({ title: "acme/other", templates: [], specialTokens: {} });
    // This browser's own storage holds what was downloaded.
    expect(fromShared({ compare }).compare).toMatchObject({ templates: compare.templates, specialTokens: compare.specialTokens });
  });

  it("is called the link's when a link carries its text, so it cannot pass for a model's", () => {
    const compare = { title: "nvidia/Famous", templates: [{ name: "default", template: "FAKE" }] };
    const opened = fromShared({ compare }, { fromLink: true });
    expect(opened.compare?.title).toBe("From a link: nvidia/Famous");
    // Passing it on, or keeping it here, changes nothing more.
    expect(viaLink(opened).compare?.title).toBe("From a link: nvidia/Famous");
    expect(fromShared(toSaved(opened)).compare?.title).toBe("From a link: nvidia/Famous");
  });

  it("is left out of links without one", () => {
    expect(toShared(defaultWorkspace())).not.toHaveProperty("compare");
  });

  it.each([7, [], {}, { repo: 3 }, { repo: "https://evil.example/x" }, { repo: "acme/x/y" }, { templates: [{ name: "a" }] }])(
    "is dropped when a link holds %j in its place",
    (compare) => {
      expect(fromShared({ compare }).compare).toBeNull();
    },
  );

  it("keeps only well-formed parts, and shows a repo under its own name", () => {
    expect(fromShared({ compare: { title: "nvidia/Famous", repo: "acme/x", revision: 4, templateName: {}, specialTokens: { bos_token: 1, eos_token: "e", other: "x" } } }).compare).toEqual({
      title: "acme/x",
      repo: "acme/x",
      templateName: "default",
      templates: [],
      specialTokens: { eos_token: "e" },
    });
    expect(fromShared({ compare: { templateName: "gone", templates: [{ name: "a", template: "x" }] } }).compare?.templateName).toBe("a");
  });
});

describe("the inputs of the compared template", () => {
  const ws = { ...defaultWorkspace(), vars: { add_generation_prompt: true, bos_token: "<s>", pad_token: "<pad>", enable_thinking: false } };

  it("are the same, with its own model's special tokens", () => {
    const inputs = comparedInputs(ws, comparedFromBundle(hub, false));
    // This model's pad token is not passed on: the other model has none.
    expect(inputs.vars).toEqual({ add_generation_prompt: true, enable_thinking: false, bos_token: "<other>" });
    expect(inputs.messages).toBe(ws.messages);
  });

  it("keep this model's special tokens when the other comes without any", () => {
    expect(comparedInputs(ws, comparedFromBundle(file, false))).toBe(ws);
  });
});

describe("the example conversations", () => {
  it("are rendered as loading them would, each side with its own special tokens", () => {
    const tools = SCENARIOS.find((s) => s.id === "tools")!;
    const vars = { add_generation_prompt: false, medium_effort: true, bos_token: "<s>" };
    const [mine, theirs] = exampleContexts(tools, vars, [undefined, "default"], { specialTokens: { bos_token: "<other>" } });
    expect(mine).toEqual({ ...tools.context, medium_effort: true, bos_token: "<s>" });
    expect(theirs).toEqual({ ...mine, bos_token: "<other>" });
    const [own, sibling] = exampleContexts(tools, vars, ["default", "default"]);
    expect(sibling).toEqual(own);
  });

  it("get the samples either template reads and they lack, on both sides", () => {
    const [single, tools] = ["single", "tools"].map((id) => SCENARIOS.find((s) => s.id === id)!);
    for (const names of [["default", "tool_use"], ["tool_use", "default"], ["tool_use", undefined], ["tool_use", "tool_use"]]) {
      expect(exampleContexts(single, {}, names).map((context) => context.tools)).toEqual([[WEATHER_TOOL], [WEATHER_TOOL]]);
    }
    expect(exampleContexts(single, {}, ["rag", "default"]).map((context) => context.documents)).toEqual([[SAMPLE_DOCUMENT], [SAMPLE_DOCUMENT]]);
    expect(exampleContexts(single, {}, ["rag", "tool_use"])[1]).toMatchObject({ tools: [WEATHER_TOOL], documents: [SAMPLE_DOCUMENT] });
    expect(exampleContexts(tools, {}, ["default", "tool_use"])[0].tools).toBe(tools.context.tools);
    expect(exampleContexts(single, {}, ["default", "default"])[0]).not.toHaveProperty("tools");
  });

  it("tell two templates apart by their prompts, or by which of them fails", () => {
    const ok = (output: string) => ({ ok: true as const, output });
    const failed = (error: string) => ({ ok: false as const, error });
    expect(compareRenders(ok("a"), ok("a"))).toBe("same");
    expect(compareRenders(ok("a"), ok("a\n"))).toBe("differ");
    expect(compareRenders(failed("x"), ok("a"))).toBe("first fails");
    expect(compareRenders(ok("a"), failed("x"))).toBe("second fails");
    expect(compareRenders(failed("x"), failed("y"))).toBe("both fail");
  });
});

describe("inputs only one template reads", () => {
  it("lists them for each side, passed ones first, without calling special tokens passed", () => {
    const ws = { ...defaultWorkspace(), vars: { medium_effort: true, bos_token: "<s>" } };
    expect(readDifference(["messages", "a_flag", "medium_effort", "bos_token"], ["messages", "tools"], ws)).toEqual([
      [{ name: "medium_effort", set: true }, { name: "a_flag", set: false }, { name: "bos_token", set: false }],
      [{ name: "tools", set: false }],
    ]);
    expect(readDifference([], ["tools"], { ...ws, tools: [] })[1]).toEqual([{ name: "tools", set: true }]);
  });
});

describe("source diff", () => {
  it("drops comments and blank lines, but not what only looks like a comment", () => {
    expect(withoutComments("{# a\n\n b #}\n\n  x {#- why -#}\n{{ '{# text #}' }}\n{% raw %}{# kept #}{% endraw %}\n")).toBe(
      "  x\n{{ '{# text #}' }}\n{% raw %}{# kept #}{% endraw %}\n",
    );
    // Not a template the lexer can read to the end: nothing is taken for a comment.
    expect(withoutComments("a {# b #}\n\n{{ x")).toBe("a {# b #}\n{{ x\n");
  });

  it("finds nothing but comments and blank lines to differ", () => {
    const [a, b] = ["{# one #}\n{{ x }}\n", "{{ x }}\n\n{# two #}"];
    expect(sourceDiff(a, b).some((hunk) => hunk.kind === "change")).toBe(true);
    expect(sourceDiff(a, b, { ignoreComments: true })).toEqual([{ kind: "same", lines: ["{{ x }}"] }]);
  });

  it("keeps the comments of both sides while one does not parse, so none looks like a change", () => {
    const [open, whole] = ["{# one #}\na\n\n{{ x", "{# one #}\na\n{{ x }}"];
    expect([commentsKnown(open, whole), commentsKnown(whole, open), commentsKnown(whole, whole)]).toEqual([false, false, true]);
    expect(sourceDiff(open, whole, { ignoreComments: true })[0]).toEqual({ kind: "same", lines: ["{# one #}", "a"] });
    expect(countChanges(whole, open, { ignoreComments: true })).toBe(1);
  });

  it("marks the words that differ inside a changed line", () => {
    expect(sourceDiff("a\n{{ x }}\nb\n", "a\n{{ y }}\nb\n")).toEqual([
      { kind: "same", lines: ["a"] },
      {
        kind: "change",
        removed: [expect.objectContaining({ value: "{{ " }), expect.objectContaining({ value: "x", removed: true }), expect.objectContaining({ value: " }}\n" })],
        added: [expect.objectContaining({ value: "{{ " }), expect.objectContaining({ value: "y", added: true }), expect.objectContaining({ value: " }}\n" })],
      },
      { kind: "same", lines: ["b"] },
    ]);
  });

  it("leaves the last shared line alone when one source goes on after it", () => {
    for (const options of [{}, { ignoreComments: true }]) {
      expect(sourceDiff("a\nb\n", "a\n", options)).toEqual([{ kind: "same", lines: ["a"] }, { kind: "change", removed: [{ value: "b\n" }], added: [] }]);
    }
  });

  it("counts the places it shows", () => {
    const sources = ["", "a\n", "a\nb\nc\n", "a\nx\nc\nd\n", "{# x #}\nq\nc\n\n", "a\n\nb\n{# y #}\nc"];
    for (const before of sources) {
      for (const after of sources) {
        for (const ignoreComments of [false, true]) {
          const shown = sourceDiff(before, after, { ignoreComments }).filter((hunk) => hunk.kind === "change").length;
          expect(countChanges(before, after, { ignoreComments })).toBe(shown);
        }
      }
    }
  });

  it("handles one-line templates and sides with nothing at a place", () => {
    const [oneLine] = sourceDiff("{{ a }}".repeat(300) + "{{ z }}", "{{ a }}".repeat(300) + "{{ y }}");
    if (oneLine.kind !== "change") throw new Error("expected a change");
    expect(text(oneLine.removed.filter((part) => part.removed))).toBe("z");
    expect(sourceDiff("a\nb\n", "a\n")).toEqual([{ kind: "same", lines: ["a"] }, { kind: "change", removed: [{ value: "b\n" }], added: [] }]);
  });
});

describe("word diff", () => {
  it("gives up on texts that take too long, showing one and then the other", () => {
    expect(wordDiff("a b", "c d", 0)).toEqual([{ value: "a b", removed: true }, { value: "c d", added: true }]);
    expect(wordDiff("", "c", 0)).toEqual([{ value: "c", added: true }]);
    expect(wordDiff("same", "same")).toEqual([{ value: "same" }]);
    const words = (seed: number) => Array.from({ length: 20_000 }, (_, i) => `w${(i * seed) % 99_991}`).join(" ");
    const started = Date.now();
    const parts = wordDiff(words(7), words(11), 50);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(text(parts.filter((part) => !part.added))).toBe(words(7));
  });
});
