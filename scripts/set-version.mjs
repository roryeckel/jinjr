/**
 * Sets or checks the release version in package.json (semver).
 *
 *   node scripts/set-version.mjs patch|minor|major   bump from the current version
 *   node scripts/set-version.mjs 1.2.0-rc.1          set an explicit version (must sort above the current one)
 *   node scripts/set-version.mjs --check 1.2.0       fail unless package.json already says 1.2.0
 *
 * Prints the resulting version. Used by the release workflows; see README, "Releasing".
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?$/;

/** Splits "1.2.3-rc.1" into numbers and prerelease identifiers; null if it is not a release version. */
export function parse(version) {
  const match = SEMVER.exec(version);
  if (!match) return null;
  return { major: +match[1], minor: +match[2], patch: +match[3], pre: match[4] ? match[4].split(".") : [] };
}

/** Semver precedence: negative when a sorts before b. */
export function compare(a, b) {
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) throw new Error(`not a semver: ${x ? b : a}`);
  for (const key of ["major", "minor", "patch"]) if (x[key] !== y[key]) return x[key] - y[key];
  // A version without a prerelease part sorts above the same version with one.
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const [p, q] = [x.pre[i], y.pre[i]];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const [pn, qn] = [/^\d+$/.test(p), /^\d+$/.test(q)];
    if (pn && qn && +p !== +q) return +p - +q;
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

/** The version a release request leads to: a bump keyword or an explicit version above the current one. */
export function next(current, request) {
  const now = parse(current);
  if (!now) throw new Error(`package.json version is not a semver: ${current}`);
  if (request === "major") return `${now.major + 1}.0.0`;
  if (request === "minor") return `${now.major}.${now.minor + 1}.0`;
  // Releasing 1.2.0 after 1.2.0-rc.1 is the patch-level step from a prerelease.
  if (request === "patch") return now.pre.length ? `${now.major}.${now.minor}.${now.patch}` : `${now.major}.${now.minor}.${now.patch + 1}`;
  if (request.startsWith("v")) throw new Error("no leading v: pass 1.2.0, the tag becomes v1.2.0");
  if (!parse(request)) throw new Error(`expected patch, minor, major or a version such as 1.2.0, got: ${request}`);
  if (compare(request, current) <= 0) throw new Error(`${request} does not sort above the current version ${current}`);
  return request;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = new URL("../package.json", import.meta.url);
  const text = readFileSync(file, "utf8");
  const current = JSON.parse(text).version;
  const args = process.argv.slice(2);
  try {
    if (args[0] === "--check") {
      if (current !== args[1]) throw new Error(`package.json is at ${current}, expected ${args[1]}`);
    } else if (args.length === 1) {
      const version = next(current, args[0]);
      // Replace in place so the rest of the file keeps its formatting.
      const updated = text.replace(/^(\s*"version":\s*")[^"]*(")/m, `$1${version}$2`);
      if (JSON.parse(updated).version !== version) throw new Error("could not rewrite the version field in package.json");
      writeFileSync(file, updated);
      console.log(version);
    } else {
      throw new Error("usage: set-version.mjs patch|minor|major|X.Y.Z | --check X.Y.Z");
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
