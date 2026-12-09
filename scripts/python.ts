/**
 * The Python that the test oracle and `pnpm parity` run on: JINJR_PYTHON if set,
 * otherwise the project's .venv. Never whatever `python3` is on PATH, whose
 * packages nobody controls.
 *
 * Run directly, it runs that Python with the given arguments:
 * `tsx scripts/python.ts scripts/parity_transformers.py`.
 */
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

export function projectPython(): string {
  if (process.env.JINJR_PYTHON) return process.env.JINJR_PYTHON;
  const venv = fileURLToPath(new URL("../.venv/", import.meta.url));
  return process.platform === "win32" ? `${venv}Scripts\\python.exe` : `${venv}bin/python`;
}

export const PYTHON_SETUP_HINT = "Create the venv as the README's Development section says, or set JINJR_PYTHON";

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const python = projectPython();
  const child = spawn(python, process.argv.slice(2), { stdio: "inherit" });
  child.on("error", (err) => {
    console.error(`Could not run ${python}: ${err.message}. ${PYTHON_SETUP_HINT}.`);
    process.exit(1);
  });
  child.on("close", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
