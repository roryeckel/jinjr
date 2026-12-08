/// <reference lib="webworker" />
import type { WorkerRequest, WorkerResponse } from "./protocol";
import envSource from "./transformers_env.py?raw";

interface PyEnv {
  render_json(payload: string): string;
  variables_json(template: string): string;
}

let env: PyEnv | null = null;
const post = (message: WorkerResponse) => self.postMessage(message);

async function boot(base: string): Promise<string> {
  const { loadPyodide } = await import(/* @vite-ignore */ `${base}pyodide.mjs`);
  const pyodide = await loadPyodide({ indexURL: base });
  await pyodide.loadPackage("jinja2", { messageCallback: () => {} });
  pyodide.FS.writeFile("/home/pyodide/transformers_env.py", envSource);
  env = pyodide.pyimport("transformers_env") as PyEnv;
  const versions = pyodide.runPython("import jinja2, platform; f'Jinja2 {jinja2.__version__} on Python {platform.python_version()}'");
  return String(versions);
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const request = event.data;
  if (request.type === "init") {
    try {
      post({ type: "ready", info: await boot(request.base) });
    } catch (err) {
      post({ type: "failed", error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  if (!env) return;
  if (request.type === "render") {
    const payload = JSON.stringify({
      template: request.template,
      context: request.context,
      continue_final_message: request.continueFinal ?? false,
    });
    let result;
    try {
      result = JSON.parse(env.render_json(payload));
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err), kind: "InternalError" };
    }
    if (result.line == null) delete result.line;
    post({ type: "result", id: request.id, result });
  } else {
    let variables: string[] | null = null;
    try {
      const answer = JSON.parse(env.variables_json(request.template));
      if (answer.ok) variables = answer.variables;
    } catch {
      variables = null;
    }
    post({ type: "variables", id: request.id, variables });
  }
};
