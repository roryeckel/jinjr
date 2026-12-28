import { describe, expect, it } from "vitest";
import { ggufFileUrl } from "../src/core/gguf";
import { decodeShare, encodeShare } from "../src/core/share";
import { defaultWorkspace, fromShared, toSaved, toShared, workspaceFromBundle } from "../src/core/workspace";
import { modelBundle } from "./helpers/bundle";

describe("workspaces from outside", () => {
  it("survive a round trip through a share link", () => {
    const ws = {
      ...defaultWorkspace(),
      name: "Mine",
      tools: [{ type: "function" }],
      vars: { add_generation_prompt: false, bos_token: "<s>" },
      continueFinal: true,
      source: { repo: "org/model", revision: "main", templateName: "default", origin: "chat_template.jinja" },
      tokenizer: { addBosToken: true, addedTokens: ["<s>"], repo: "org/model", hasTokenizerJson: true },
    };
    expect(fromShared(decodeShare(encodeShare(toShared(ws))))).toEqual(ws);
  });

  it("keep the model's other templates when saved, but not in a share link", () => {
    const ws = workspaceFromBundle(modelBundle(), defaultWorkspace());
    expect(ws.siblings).toHaveLength(3);
    expect(fromShared(JSON.parse(JSON.stringify(toSaved(ws))))).toEqual(ws);
    expect(fromShared(decodeShare(encodeShare(toShared(ws)))).siblings).toEqual([]);
  });

  it("keep only the other templates that have a name and a text", () => {
    const siblings = [
      { name: "default", template: "a", origin: "tokenizer_config.json" },
      { name: "tool_use", template: "b" },
      { name: 3, template: "c" },
      { name: "rag" },
      "default",
      null,
    ];
    expect(fromShared({ siblings }).siblings).toEqual([
      { name: "default", template: "a", origin: "tokenizer_config.json" },
      { name: "tool_use", template: "b", origin: "" },
    ]);
  });

  it("normalize template line endings on load without touching the conversation", () => {
    const template = "first\r\nsecond\rlast";
    const siblings = [{ name: "default", template }];
    const ws = fromShared({ template, siblings, compare: { templates: siblings }, messages: [{ content: template }] });
    expect(ws.template).toBe("first\nsecond\nlast");
    expect(ws.siblings[0].template).toBe(ws.template);
    expect(ws.compare?.templates[0].template).toBe(ws.template);
    expect(ws.messages[0].content).toBe(template);
  });

  it("fall back to defaults for anything of the wrong shape", () => {
    const base = defaultWorkspace();
    const ws = fromShared({
      name: 5,
      template: null,
      messages: [null, "hello", { role: "user", content: "kept" }, 7],
      tools: "all of them",
      documents: {},
      vars: ["not", "a", "record"],
      continueFinal: "yes",
      source: { repo: { toLowerCase: 1 }, revision: 3 },
      siblings: "x",
      tokenizer: { addBosToken: "true", addedTokens: ["<s>", null, 4], repo: {}, hasTokenizerJson: 1 },
    });
    expect(ws).toEqual({
      ...base,
      name: "Shared template",
      messages: [{ role: "user", content: "kept" }],
      source: { repo: undefined, revision: undefined, templateName: undefined, origin: undefined },
      tokenizer: { addBosToken: null, addedTokens: ["<s>"], hasTokenizerJson: false },
    });
  });

  it.each([5, "text", [1, 2], true])("accept %j in place of a workspace", (input) => {
    expect(fromShared(input)).toEqual({ ...defaultWorkspace(), name: "Shared template", tokenizer: { addBosToken: null, addedTokens: [], hasTokenizerJson: false } });
  });
});

describe("opening a model", () => {
  it("keeps the generation prompt and the model's special tokens, and no other variable", () => {
    // Flags for the last model break the next one, even under a name it reads.
    const before = { ...defaultWorkspace(), vars: { add_generation_prompt: false, reasoning_effort: "high", thinking_mode: "enabled", bos_token: "<old>" } };
    const bundle = { ...modelBundle(), specialTokens: { bos_token: "<s>", eos_token: "</s>" } };
    expect(workspaceFromBundle(bundle, before).vars).toEqual({ add_generation_prompt: false, bos_token: "<s>", eos_token: "</s>" });
    expect(workspaceFromBundle(bundle, { ...before, vars: {} }).vars).toEqual({ bos_token: "<s>", eos_token: "</s>" });
  });

  it("keeps the conversation", () => {
    const before = { ...defaultWorkspace(), messages: [{ role: "user", content: "mine" }], documents: [{ text: "x" }] };
    const after = workspaceFromBundle(modelBundle(), before);
    expect([after.messages, after.tools, after.documents]).toEqual([before.messages, before.tools, before.documents]);
  });
});

describe("GGUF addresses", () => {
  it("turns a Hub file page into the file itself", () => {
    expect(ggufFileUrl("https://huggingface.co/org/model-GGUF/blob/main/model.Q4_K_M.gguf")).toBe(
      "https://huggingface.co/org/model-GGUF/resolve/main/model.Q4_K_M.gguf",
    );
    expect(ggufFileUrl("https://huggingface.co/org/model/blob/refs%2Fpr%2F1/sub/blob/m.gguf?download=true")).toBe(
      "https://huggingface.co/org/model/resolve/refs%2Fpr%2F1/sub/blob/m.gguf?download=true",
    );
  });

  it("leaves other addresses alone", () => {
    const direct = "https://huggingface.co/org/model/resolve/main/model.gguf";
    expect(ggufFileUrl(direct)).toBe(direct);
    expect(ggufFileUrl("https://example.com/a/b/blob/main/model.gguf")).toBe("https://example.com/a/b/blob/main/model.gguf");
  });
});
