/**
 * Copies the Pyodide runtime into public/pyodide so the app is self-contained:
 * the core files come from the `pyodide` npm package, and the two wheels it
 * needs (jinja2, markupsafe) are downloaded once from the matching jsDelivr
 * release and checked against the hashes in pyodide-lock.json.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const pkgDir = dirname(require.resolve("pyodide/package.json"));
const { version } = JSON.parse(await readFile(join(pkgDir, "package.json"), "utf8"));
const lock = JSON.parse(await readFile(join(pkgDir, "pyodide-lock.json"), "utf8"));
const outDir = fileURLToPath(new URL("../public/pyodide/", import.meta.url));
await mkdir(outDir, { recursive: true });

for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) {
  await copyFile(join(pkgDir, file), join(outDir, file));
}

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
for (const name of ["jinja2", "markupsafe"]) {
  const { file_name: fileName, sha256: expected } = lock.packages[name];
  const target = join(outDir, fileName);
  if (existsSync(target) && sha256(await readFile(target)) === expected) continue;
  const url = `https://cdn.jsdelivr.net/pyodide/v${version}/full/${fileName}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download ${url}: HTTP ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (sha256(data) !== expected) throw new Error(`Hash mismatch for ${fileName}`);
  await writeFile(target, data);
  console.log(`downloaded ${fileName}`);
}
console.log(`Pyodide ${version} ready in public/pyodide`);
