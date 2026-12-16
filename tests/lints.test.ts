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

describe("unset variable lints", () => {
  const titles = (defaults: Record<string, { value?: unknown }>, vars: Record<string, unknown> = {}) => {
    const base = defaultWorkspace();
    const workspace = { ...base, vars: { ...base.vars, ...vars } };
    const lints = runLints({ analysis: analyze(workspace.template), variables: ["enable_thinking", "effort", "other"], defaults, workspace, results: {} });
    return Object.fromEntries(lints.filter((l) => l.id.endsWith("-variables")).map((l) => [l.id, l.title]));
  };

  it("lists a variable the template defaulted apart from the undefined ones", () => {
    expect(titles({ enable_thinking: { value: true }, effort: {} })).toEqual({
      "defaulted-variables": "Defaulted by the template: enable_thinking = true, effort",
      "unset-variables": "Not set: other",
    });
  });

  it("does not take a name every JavaScript object has for a defaulted one", () => {
    const workspace = defaultWorkspace();
    const lints = runLints({ analysis: analyze(workspace.template), variables: ["constructor"], defaults: {}, workspace, results: {} });
    expect(lints.map((l) => l.title)).toContain("Not set: constructor");
  });

  it("leaves out a variable that is set", () => {
    expect(titles({ enable_thinking: { value: true } }, { enable_thinking: false })).toEqual({ "unset-variables": "Not set: effort, other" });
  });
});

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
