/**
 * Comparing the workspace's template with another one (another model's, a saved
 * one, a file): what each is rendered with, which inputs only one of them
 * reads, and how their sources differ.
 */
import { diffLines, diffWordsWithSpace } from "diff";
import type { RenderContext, RenderResult } from "../engines/types";
import type { Scenario } from "./analyze/scenarios";
import { scenarioPatch, withSamples } from "./examples";
import { pickTemplate, TOKEN_KEYS, type TemplateBundle } from "./hub";
import { lex } from "./lexer";
import { buildContext, type ComparedModel, type SharedWorkspace, type Workspace } from "./workspace";

/** A downloaded or opened model to compare with. Without `templateName` it is the one transformers would pick. */
export function comparedFromBundle(bundle: TemplateBundle, hasTools: boolean, templateName?: string): ComparedModel {
  const chosen = bundle.templates.find((t) => t.name === templateName) ?? pickTemplate(bundle.templates, hasTools)!;
  const revision = bundle.commit ?? bundle.revision;
  return {
    title: bundle.repo ?? chosen.origin,
    ...(bundle.repo ? { repo: bundle.repo, ...(revision ? { revision } : {}) } : {}),
    templateName: chosen.name,
    templates: bundle.templates,
    specialTokens: bundle.specialTokens,
  };
}

/**
 * A saved template to compare with, as it was saved: edits included. It is not
 * tied to the repo it came from, whose text may differ, so a share link
 * carries its text.
 */
export function comparedFromSaved(saved: SharedWorkspace): ComparedModel {
  const name = saved.source?.templateName ?? "default";
  const current = { name, template: saved.template, origin: saved.source?.origin ?? "" };
  const others = saved.siblings ?? [];
  return {
    title: saved.name,
    templateName: name,
    templates: others.some((t) => t.name === name) ? others.map((t) => (t.name === name ? current : t)) : [current, ...others],
    specialTokens: Object.fromEntries(
      TOKEN_KEYS.flatMap((key) => (typeof saved.vars[key] === "string" ? [[key, saved.vars[key] as string]] : [])),
    ),
  };
}

/** The workspace's inputs for the compared template: the same, except for its model's own special tokens when it has any. */
export function comparedInputs<T extends Pick<Workspace, "vars">>(ws: T, compared: Pick<ComparedModel, "specialTokens">): T {
  if (!Object.keys(compared.specialTokens).length) return ws;
  const others = Object.entries(ws.vars).filter(([name]) => !TOKEN_KEYS.includes(name));
  return { ...ws, vars: { ...Object.fromEntries(others), ...compared.specialTokens } };
}

/** What two templates did with the same inputs. */
export type RenderComparison = "same" | "differ" | "first fails" | "second fails" | "both fail";

export function compareRenders(first: RenderResult, second: RenderResult): RenderComparison {
  if (first.ok && second.ok) return first.output === second.output ? "same" : "differ";
  if (!first.ok && !second.ok) return "both fail";
  return first.ok ? "second fails" : "first fails";
}

/**
 * What an example conversation passes to the current template and to the
 * other one: what loading it as the inputs would, so the variables that are set
 * stay, with the samples added that either template, going by their `names`,
 * reads and the example lacks. `compared` is undefined for a template of the same model.
 */
export function exampleContexts(
  scenario: Scenario,
  vars: Record<string, unknown>,
  names: readonly (string | undefined)[],
  compared?: Pick<ComparedModel, "specialTokens">,
): [RenderContext, RenderContext] {
  const inputs = withSamples(names, scenarioPatch(scenario, vars));
  return [buildContext(inputs), buildContext(compared ? comparedInputs(inputs, compared) : inputs)];
}

/** An input only one of two templates reads. `set`: the user passes it, so the other template ignores it. */
export interface UnsharedInput {
  name: string;
  set: boolean;
}

/** The inputs that only the first and only the second template reads, the ones that are passed first. */
export function readDifference(
  first: readonly string[],
  second: readonly string[],
  ws: Pick<Workspace, "messages" | "tools" | "documents" | "vars">,
): [UnsharedInput[], UnsharedInput[]] {
  const passed = buildContext(ws);
  const only = (names: readonly string[], others: readonly string[]) =>
    names
      .filter((name) => !others.includes(name))
      // Special tokens are passed by transformers, not set by the user.
      .map((name) => ({ name, set: Object.hasOwn(passed, name) && !TOKEN_KEYS.includes(name) }))
      .sort((a, b) => Number(b.set) - Number(a.set) || a.name.localeCompare(b.name));
  return [only(first, second), only(second, first)];
}

export interface DiffPart {
  value: string;
  added?: boolean;
  removed?: boolean;
}

/** How long a word diff may take. Long texts with little in common take far longer, and a diff of them says little. */
const WORD_DIFF_MS = 500;

/** A word-by-word diff, or all of one text and then all of the other when finding one takes too long. */
export function wordDiff(before: string, after: string, timeout = WORD_DIFF_MS): DiffPart[] {
  if (before === after) return before ? [{ value: before }] : [];
  const parts = timeout > 0 ? diffWordsWithSpace(before, after, { timeout }) : undefined;
  return parts ?? [{ value: before, removed: true }, { value: after, added: true }].filter((part) => part.value !== "");
}

/** Stands for a removed comment, to tell its line from the others. Private use, so no template has it. */
const COMMENT = "\uE0FF";

/** Whether the comments can be told apart in both sources, which takes templates the lexer can read to the end. */
export const commentsKnown = (before: string, after: string): boolean => !lex(before).error && !lex(after).error;

/** A template without its blank lines and, unless `keepComments`, its comments. A template that does not parse keeps its comments. */
export function withoutComments(template: string, keepComments = false): string {
  const { segments, error } = lex(template);
  const text = error || keepComments ? template : segments.map((seg) => (seg.kind === "comment" ? COMMENT : template.slice(seg.start, seg.end))).join("");
  // Every line ends in a line break, the last one too: without it that line would differ from the same one further up.
  return text
    .split("\n")
    .map((line) => (line.includes(COMMENT) ? line.replaceAll(COMMENT, "").trimEnd() : line))
    .filter((line) => line.trim() !== "")
    .map((line) => `${line}\n`)
    .join("");
}

/** Lines that are the same in both sources, or a place where they differ. */
export type SourceHunk =
  | { kind: "same"; lines: string[] }
  | {
      kind: "change";
      /** The text only the first source has here; parts marked `removed` are the words that differ. */
      removed: DiffPart[];
      /** The text only the second source has here; parts marked `added` are the words that differ. */
      added: DiffPart[];
    };

/** Lines that are in both sources, and those that are in one. */
function lineParts(before: string, after: string, ignoreComments: boolean): DiffPart[] {
  // Both sides keep their comments when one has to: left out of the other only, each would look like a change.
  const keep = ignoreComments && !commentsKnown(before, after);
  const [a, b] = ignoreComments ? [withoutComments(before, keep), withoutComments(after, keep)] : [before, after];
  return diffLines(a, b, { timeout: WORD_DIFF_MS }) ?? wordDiff(a, b, 0);
}

/** In how many places two sources differ: the changes `sourceDiff` finds, without looking for the words, which takes most of its time. */
export function countChanges(before: string, after: string, { ignoreComments = false } = {}): number {
  // What is removed and added in one place are neighbours, and one change.
  return lineParts(before, after, ignoreComments).filter((part, i, parts) => {
    const last = parts[i - 1];
    return (part.added || part.removed) && !(last?.added || last?.removed);
  }).length;
}

/** A line diff of two template sources, with the words that differ inside each changed place. */
export function sourceDiff(before: string, after: string, { ignoreComments = false } = {}): SourceHunk[] {
  const deadline = Date.now() + WORD_DIFF_MS;
  const parts = lineParts(before, after, ignoreComments);
  const hunks: SourceHunk[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.added && !part.removed) {
      hunks.push({ kind: "same", lines: part.value.replace(/\n$/, "").split("\n") });
      continue;
    }
    const next = parts[i + 1];
    if (next && (next.added || next.removed) && Boolean(next.added) !== Boolean(part.added)) {
      i++;
      const [removed, added] = part.removed ? [part, next] : [next, part];
      const words = wordDiff(removed.value, added.value, deadline - Date.now());
      hunks.push({ kind: "change", removed: words.filter((w) => !w.added), added: words.filter((w) => !w.removed) });
    } else {
      // Only one side has these lines, so no word in them stands out.
      const whole = [{ value: part.value }];
      hunks.push({ kind: "change", removed: part.removed ? whole : [], added: part.added ? whole : [] });
    }
  }
  return hunks;
}
