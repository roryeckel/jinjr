/**
 * Puts the licence material the built site needs into dist/, because the site is
 * redistributed (GitHub Pages, release zip):
 *
 * - LICENSE.txt and NOTICE.txt: jinjr's own.
 * - THIRD_PARTY_LICENSES.txt: every npm package that ends up in a bundle, the
 *   app's or a worker's, with its licence and NOTICE files as published; then the
 *   Pyodide runtime that scripts/vendor-pyodide.mjs copies in unmodified, with
 *   the licences of Pyodide, CPython and Emscripten that it downloads.
 *
 * Packages are read from the bundles themselves, so the list follows the
 * dependencies. A bundled package without a licence file fails the build.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const ROOT = new URL("../", import.meta.url);
const read = (file: string | URL) => readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([.-].*)?$/i;
/**
 * Packages in the site that no JavaScript chunk shows: Tailwind generates the CSS
 * (with its banner) inside its own plugin, outside the module graph.
 */
const NOT_IN_CHUNKS = ["tailwindcss"];

/** Directory of the package a bundled module belongs to, or null for the app's own code. */
function packageDir(id: string): string | null {
  const path = id.replace(/^\0/, "").split("?")[0].replace(/\\/g, "/");
  const at = path.lastIndexOf("/node_modules/");
  if (at < 0) return null;
  const parts = path.slice(at + "/node_modules/".length).split("/");
  const name = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  return `${path.slice(0, at)}/node_modules/${name}`;
}

function packageSection(dir: string): string {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const licence = typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? "see below");
  const files = readdirSync(dir).filter((f) => LICENCE_FILE.test(f)).sort();
  if (!files.some((f) => !/^notice/i.test(f))) {
    throw new Error(`${pkg.name} is bundled into the site but has no licence file to ship with it (${dir}).`);
  }
  return [`## ${pkg.name} ${pkg.version} (${licence})`, ...files.map((f) => read(join(dir, f)))].join("\n\n");
}

function pyodideSection(): string {
  const require = createRequire(new URL("package.json", ROOT));
  const pkgDir = dirname(require.resolve("pyodide/package.json"));
  const pkg = JSON.parse(readFileSync(join(pkgDir, "package.json"), "utf8"));
  const lock = JSON.parse(readFileSync(join(pkgDir, "pyodide-lock.json"), "utf8"));
  const python = lock.info.python as string;
  const wheel = (name: string) => `${lock.packages[name].name} ${lock.packages[name].version}`;
  const emscripten = (lock.info.platform as string).replace(/^emscripten_/, "").replaceAll("_", ".");
  // Downloaded by scripts/vendor-pyodide.mjs, which runs before every build.
  const licence = (project: string, version: string) => {
    const file = new URL(`public/pyodide/LICENSE-${project}-${version}.txt`, ROOT);
    if (!existsSync(file)) throw new Error(`Missing ${fileURLToPath(file)}: run \`pnpm vendor:pyodide\`.`);
    return read(file);
  };
  return `## Pyodide ${pkg.version} (${pkg.license}), in pyodide/

The files in pyodide/ are Pyodide ${pkg.version} as published, unmodified: Pyodide itself,
CPython ${python} compiled to WebAssembly with Emscripten, and its standard library.

- Pyodide is licensed under the Mozilla Public License 2.0 (https://www.mozilla.org/MPL/2.0/).
  Its source code is at https://github.com/pyodide/pyodide/tree/${pkg.version}
- CPython ${python} is licensed under the PSF License Agreement
  (https://docs.python.org/3/license.html). Its source code is at
  https://github.com/python/cpython/tree/v${python}
- Emscripten ${emscripten}, whose runtime is part of the compiled files, is licensed under
  the MIT and University of Illinois/NCSA licences. Its source code is at
  https://github.com/emscripten-core/emscripten/tree/${emscripten}

Their licences follow, as published at those versions.

The Python packages in pyodide/ are the wheels Pyodide publishes, unmodified. Each wheel
contains its own licence under *.dist-info/licenses/:

- ${wheel("jinja2")} (BSD-3-Clause), https://github.com/pallets/jinja
- ${wheel("markupsafe")} (BSD-3-Clause), https://github.com/pallets/markupsafe

### Pyodide ${pkg.version}

${licence("pyodide", pkg.version)}

### CPython ${python}

${licence("cpython", python)}

### Emscripten ${emscripten}

${licence("emscripten", emscripten)}`;
}

/**
 * Returns the plugin for the app's build and a factory for the worker builds; both
 * record the packages they bundle. Workers are bundled while the app is, before the
 * app's generateBundle, so by then the list is complete.
 */
export function licences(): { app: Plugin; worker: () => Plugin } {
  const bundled = new Set<string>();
  const collect = (name: string): Plugin => ({
    name,
    apply: "build",
    generateBundle(_, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of chunk.moduleIds) {
          const dir = packageDir(id);
          if (dir) bundled.add(dir);
        }
      }
    },
  });
  const app = collect("jinjr-licences");
  const gather = app.generateBundle as (this: unknown, ...args: unknown[]) => void;
  app.generateBundle = function (...args: unknown[]) {
    gather.apply(this, args);
    for (const file of ["LICENSE", "NOTICE"]) {
      this.emitFile({ type: "asset", fileName: `${file}.txt`, source: read(new URL(file, ROOT)) + "\n" });
    }
    const require = createRequire(new URL("package.json", ROOT));
    for (const name of NOT_IN_CHUNKS) bundled.add(dirname(require.resolve(`${name}/package.json`)).replace(/\\/g, "/"));
    const packages = [...bundled].map(packageSection).sort((a, b) => a.localeCompare(b));
    const text = [
      "# Third-party licences",
      "The site includes the following third-party software. jinjr's own licence is in LICENSE.txt and NOTICE.txt; LICENSE.txt is also the full text of the Apache License 2.0 that the Apache-2.0 packages below refer to.",
      ...packages,
      pyodideSection(),
    ].join("\n\n");
    this.emitFile({ type: "asset", fileName: "THIRD_PARTY_LICENSES.txt", source: text + "\n" });
  };
  return { app, worker: () => collect("jinjr-licences-worker") };
}
