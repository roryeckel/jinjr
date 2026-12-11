import { describe, expect, it } from "vitest";
import { ggufFileUrl } from "../src/core/gguf";
import { decodeShare, encodeShare } from "../src/core/share";
import type { TemplateBundle } from "../src/core/hub";
import { defaultWorkspace, fromShared, toShared, workspaceFromBundle } from "../src/core/workspace";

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

describe("opening a model", () => {
  const bundle: TemplateBundle = {
    repo: "acme/model",
    templates: [
      { name: "default", template: "a", origin: "tokenizer_config.json" },
      { name: "tool_use", template: "b", origin: "tokenizer_config.json" },
      { name: "rag", template: "c", origin: "tokenizer_config.json" },
    ],
    specialTokens: {},
    addBosToken: null,
    addedTokens: [],
    hasTokenizerJson: false,
    notes: [],
  };

  it("picks tool_use when tools are passed, as transformers does", () => {
    expect(workspaceFromBundle(bundle, defaultWorkspace()).source?.templateName).toBe("default");
    expect(workspaceFromBundle(bundle, { ...defaultWorkspace(), tools: [] }).source?.templateName).toBe("tool_use");
  });

  it("keeps the named template picked when the same model is opened again", () => {
    const onRag = { ...defaultWorkspace(), source: { repo: "acme/model", templateName: "rag" } };
    expect(workspaceFromBundle(bundle, onRag).source?.templateName).toBe("rag");
    const otherModel = { ...onRag, source: { repo: "acme/other", templateName: "rag" } };
    expect(workspaceFromBundle(bundle, otherModel).source?.templateName).toBe("default");
  });
});
