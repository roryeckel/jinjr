import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { renderHfJinja } from "../../src/engines/hfjinja";
import type { Engine, RenderContext, RenderResult } from "../../src/engines/types";

const ORACLE = fileURLToPath(new URL("../../scripts/jinja_oracle.py", import.meta.url));

export interface PythonEngine extends Engine {
  variables(template: string): Promise<{ ok: boolean; variables?: string[]; error?: string }>;
  renderContinue(template: string, context: RenderContext, field?: string | boolean): Promise<RenderResult>;
  close(): void;
}

/** Real Jinja2 (CPython) through scripts/jinja_oracle.py, kept alive for the whole test file. */
export function createPythonEngine(): PythonEngine {
  const child: ChildProcessWithoutNullStreams = spawn("python3", [ORACLE], { stdio: ["pipe", "pipe", "pipe"] });
  const waiting: ((line: string) => void)[] = [];
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => waiting.shift()?.(line));
  child.on("exit", (code) => {
    if (code) for (const resolve of waiting.splice(0)) resolve(JSON.stringify({ ok: false, error: `oracle died: ${stderr}` }));
  });
  const ask = <T>(request: object): Promise<T> =>
    new Promise((resolve) => {
      waiting.push((line) => resolve(JSON.parse(line) as T));
      child.stdin.write(JSON.stringify(request) + "\n");
    });
  return {
    id: "jinja2",
    render: (template, context) => ask<RenderResult>({ template, context }),
    renderContinue: (template, context, field = true) =>
      ask<RenderResult>({ template, context, continue_final_message: field }),
    variables: (template) => ask({ op: "variables", template }),
    close: () => child.stdin.end(),
  };
}

export const hfEngine: Engine = {
  id: "hf",
  render: async (template, context) => renderHfJinja(template, context),
};
