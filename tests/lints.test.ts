import { describe, expect, it } from "vitest";
import { runLints } from "../src/core/analyze/lints";
import { analyze } from "../src/core/trace";
import { defaultWorkspace } from "../src/core/workspace";

const ids = (continueFinal: boolean, python: string, js: string) => {
  const workspace = { ...defaultWorkspace(), continueFinal };
  return runLints({
    analysis: analyze(workspace.template),
    variables: ["messages", "add_generation_prompt"],
    workspace,
    results: { jinja2: { ok: true, output: python, trace: null }, hf: { ok: true, output: js, trace: null } },
  }).map((lint) => lint.id);
};

describe("engine parity lint", () => {
  it("warns when the engines disagree", () => {
    expect(ids(false, "a", "b")).toContain("engine-mismatch");
    expect(ids(false, "a", "a")).toContain("engines-agree");
  });

  it("does not compare a prompt only one engine has cut off", () => {
    const found = ids(true, "<|im_start|>assistant\nSure", "<|im_start|>assistant\nSure<|im_end|>\n");
    expect(found).not.toContain("engine-mismatch");
    expect(found).not.toContain("engines-agree");
    expect(found).toContain("engines-not-compared");
  });
});
