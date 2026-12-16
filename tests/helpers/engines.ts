import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { PYTHON_SETUP_HINT, projectPython } from "../../scripts/python";
import { renderHfJinja } from "../../src/engines/hfjinja";
import type { Engine, RenderContext, RenderResult, TemplateDefault } from "../../src/engines/types";

const ORACLE = fileURLToPath(new URL("../../scripts/jinja_oracle.py", import.meta.url));

export interface PythonEngine extends Engine {
  /** With a context, also the defaults a render with it uses, and the output of that render (null if it failed). */
  variables(
    template: string,
    context?: RenderContext,
    continueFinal?: boolean,
  ): Promise<{ ok: boolean; variables?: string[]; defaults?: Record<string, TemplateDefault>; output?: string | null; error?: string }>;
  renderContinue(template: string, context: RenderContext, field?: string | boolean): Promise<RenderResult>;
  close(): void;
}

interface Waiter {
  resolve: (reply: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * Real Jinja2 (CPython) through scripts/jinja_oracle.py, kept alive for the whole test file.
 * If the oracle dies or answers with something that is not JSON, every waiting and later
 * request rejects. A template error is an `ok: false` answer, which tests may skip; a dead
 * oracle must fail the test instead, or a suite could pass having compared nothing.
 */
export function createPythonEngine(): PythonEngine {
  const python = projectPython();
  const child: ChildProcessWithoutNullStreams = spawn(python, [ORACLE], { stdio: ["pipe", "pipe", "pipe"] });
  const waiting: Waiter[] = [];
  let stderr = "";
  let closing = false;
  let failure: Error | null = null;
  const fail = (reason: string) => {
    failure ??= new Error(`Jinja2 oracle (${python}) ${reason}${stderr.trim() ? `:\n${stderr.trim()}` : ""}`);
    for (const waiter of waiting.splice(0)) waiter.reject(failure);
  };
  child.stderr.on("data", (chunk) => (stderr += chunk));
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on("line", (line) => {
    let reply: unknown;
    try {
      reply = JSON.parse(line);
    } catch {
      fail(`answered with something that is not JSON: ${line.slice(0, 200)}`);
      child.kill();
      return;
    }
    waiting.shift()?.resolve(reply);
  });
  // `close` comes after stdout and stderr have ended, so every answer and all of stderr are in.
  child.on("close", (code, signal) => {
    if (!closing || waiting.length) fail(`stopped (${signal ?? `exit code ${code}`})`);
  });
  child.on("error", (err) => fail(`could not start: ${err.message}. ${PYTHON_SETUP_HINT}`));
  child.stdin.on("error", () => {}); // Writing to a dead oracle; `close` reports it.
  const ask = <T>(request: object): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      if (failure) return reject(failure);
      if (closing) return reject(new Error("Jinja2 oracle was asked something after close()"));
      const line = JSON.stringify(request) + "\n"; // Throws before anything is queued.
      waiting.push({ resolve: resolve as (reply: unknown) => void, reject });
      child.stdin.write(line);
    });
  return {
    id: "jinja2",
    render: (template, context) => ask<RenderResult>({ template, context }),
    renderContinue: (template, context, field = true) =>
      ask<RenderResult>({ template, context, continue_final_message: field }),
    variables: (template, context, continueFinal) => ask({ op: "variables", template, context, continue_final_message: continueFinal }),
    close: () => {
      closing = true;
      child.stdin.end();
    },
  };
}

export const hfEngine: Engine = {
  id: "hf",
  render: async (template, context) => renderHfJinja(template, context),
};
