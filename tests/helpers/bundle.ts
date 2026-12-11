import type { TemplateBundle } from "../../src/core/hub";

/** A model with three named templates, as the Library or the Import dialog loads it. */
export function modelBundle(repo = "acme/model"): TemplateBundle {
  return {
    repo,
    templates: [
      { name: "default", template: "{{ messages }}", origin: "tokenizer_config.json" },
      { name: "tool_use", template: "{{ tools }}{{ messages }}", origin: "tokenizer_config.json" },
      { name: "rag", template: "{{ documents }}{{ messages }}", origin: "tokenizer_config.json" },
    ],
    specialTokens: {},
    addBosToken: null,
    addedTokens: [],
    hasTokenizerJson: false,
    notes: [],
  };
}
