/** A workspace is everything needed to reproduce a render: the template and its inputs. */
import type { RenderContext } from "../engines/types";
import { parseRepoId, pickTemplate, TOKEN_KEYS, type NamedTemplate, type TemplateBundle } from "./hub";
import { normalizeNewlines } from "./lexer";

export interface Message {
  role: string;
  content?: unknown;
  [key: string]: unknown;
}

export interface TokenizerInfo {
  /** `add_bos_token` from tokenizer_config.json; null when unknown. */
  addBosToken: boolean | null;
  /** Known special tokens, for highlighting. */
  addedTokens: string[];
  /** Hub repo whose tokenizer.json the token view can load. */
  repo?: string;
  hasTokenizerJson: boolean;
}

export interface WorkspaceSource {
  repo?: string;
  revision?: string;
  /** Name of the template inside the source: default, tool_use, … */
  templateName?: string;
  /** File or field the template came from. */
  origin?: string;
}

/** The template the Diff tab compares the workspace's own with: another model's, a saved one, a file. */
export interface ComparedModel {
  /** The repo, or the name of the saved template or file. */
  title: string;
  /** Set when the templates came from the Hub: a share link then names them instead of carrying them. */
  repo?: string;
  /** The commit they were read at, when known, so a link compares with the same text. */
  revision?: string;
  /** The one compared with, by name. */
  templateName: string;
  /** Its named templates. Empty when a share link named a repo that has not been downloaded yet. */
  templates: NamedTemplate[];
  /** Its own special tokens; empty when the source has none (a .jinja file). */
  specialTokens: Record<string, string>;
}

export interface Workspace {
  name: string;
  template: string;
  messages: Message[];
  /** null means "not passed", which templates see as None. */
  tools: unknown[] | null;
  documents: unknown[] | null;
  /** Keyword arguments and special tokens: add_generation_prompt, bos_token, enable_thinking, … */
  vars: Record<string, unknown>;
  /** Render with continue_final_message=True (Python engine only). */
  continueFinal: boolean;
  source: WorkspaceSource | null;
  /** Other templates from the same import. */
  siblings: NamedTemplate[];
  tokenizer: TokenizerInfo;
  /** What the Diff tab compares the template with, or null. Opening another model keeps it. */
  compare: ComparedModel | null;
}

export function buildContext(ws: Pick<Workspace, "messages" | "tools" | "documents" | "vars">): RenderContext {
  const context: RenderContext = { ...ws.vars, messages: ws.messages };
  if (ws.tools) context.tools = ws.tools;
  if (ws.documents) context.documents = ws.documents;
  return context;
}

export const SAMPLE_MESSAGES: Message[] = [
  { role: "system", content: "You are a helpful assistant." },
  { role: "user", content: "Why is the sky blue?" },
  { role: "assistant", content: "Sunlight scatters off air molecules, and blue light scatters the most." },
  { role: "user", content: "And at sunset?" },
];

export const STARTER_TEMPLATE = `{#- ChatML: every turn is <|im_start|>role, a newline, the text, then <|im_end|>. -#}
{%- for message in messages %}
    {{- '<|im_start|>' + message.role + '\\n' }}
    {{- message.content }}
    {{- '<|im_end|>\\n' }}
{%- endfor %}
{%- if add_generation_prompt %}
    {{- '<|im_start|>assistant\\n' }}
{%- endif %}
`;

export function defaultWorkspace(): Workspace {
  return {
    name: "ChatML starter",
    template: STARTER_TEMPLATE,
    messages: SAMPLE_MESSAGES,
    tools: null,
    documents: null,
    vars: { add_generation_prompt: true },
    continueFinal: false,
    source: null,
    siblings: [],
    tokenizer: { addBosToken: null, addedTokens: ["<|im_start|>", "<|im_end|>"], hasTokenizerJson: false },
    compare: null,
  };
}

/** The name a model's template gets: the repo (or the file it came from), and the template's name unless it is default. */
export const templateTitle = (label: string, templateName: string) =>
  templateName === "default" ? label : `${label} (${templateName})`;

/**
 * Loads an imported template into a workspace, keeping the current conversation.
 *
 * Variables are not kept: flags set for one model often break the next, even
 * when it reads the same name (reasoning_effort "high" is wrong for Qwen3.8,
 * thinking_mode "enabled" for DeepSeek-V4.1). Only add_generation_prompt stays,
 * with the new model's special tokens.
 */
export function workspaceFromBundle(bundle: TemplateBundle, current: Workspace, templateName?: string): Workspace {
  const chosen =
    bundle.templates.find((t) => t.name === templateName) ?? pickTemplate(bundle.templates, Boolean(current.tools))!;
  const kept = "add_generation_prompt" in current.vars ? { add_generation_prompt: current.vars.add_generation_prompt } : {};
  return {
    ...current,
    name: templateTitle(bundle.repo ?? chosen.origin, chosen.name),
    template: chosen.template,
    vars: { ...kept, ...bundle.specialTokens },
    source: { repo: bundle.repo, revision: bundle.revision, templateName: chosen.name, origin: chosen.origin },
    siblings: bundle.templates,
    tokenizer: {
      addBosToken: bundle.addBosToken,
      addedTokens: [...new Set([...bundle.addedTokens, ...Object.values(bundle.specialTokens)])],
      repo: bundle.hasTokenizerJson ? bundle.repo : undefined,
      hasTokenizerJson: bundle.hasTokenizerJson,
    },
  };
}

/** The part of a workspace that goes into share links and saved files. */
export type SharedWorkspace = Pick<
  Workspace,
  "name" | "template" | "messages" | "tools" | "documents" | "vars" | "continueFinal" | "source" | "tokenizer"
> &
  Partial<Pick<Workspace, "siblings">> & { compare?: Partial<ComparedModel> | null };

/** The compared template in a share link: which one it is when the Hub has it, otherwise its text, without its siblings. */
function sharedCompare({ title, repo, revision, templateName, templates, specialTokens }: ComparedModel): Partial<ComparedModel> {
  if (repo) return { repo, revision, templateName };
  return { title, templateName, templates: templates.filter((t) => t.name === templateName), specialTokens };
}

/** For share links: the model's other templates are left out, so links stay short. */
export function toShared(ws: Workspace): SharedWorkspace {
  const { name, template, messages, tools, documents, vars, continueFinal, source, tokenizer, compare } = ws;
  const shared = { name, template, messages, tools, documents, vars, continueFinal, source, tokenizer };
  return compare ? { ...shared, compare: sharedCompare(compare) } : shared;
}

/** For the copy kept across reloads, saved templates and downloaded workspaces: everything, other templates included. */
export function toSaved(ws: Workspace): SharedWorkspace {
  return { ...toShared(ws), siblings: ws.siblings, ...(ws.compare ? { compare: ws.compare } : {}) };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const list = (value: unknown): unknown[] | null => (Array.isArray(value) ? value : null);

const namedTemplates = (value: unknown): NamedTemplate[] =>
  Array.isArray(value)
    ? value
        .filter((t): t is Record<string, unknown> => isRecord(t) && typeof t.name === "string" && typeof t.template === "string")
        .map((t) => ({ name: t.name as string, template: normalizeNewlines(t.template as string), origin: text(t.origin) ?? "" }))
    : [];

/** Put before the title a link gives its text, which could otherwise pass for a model's. First, so it is not what gets cut off. */
const FROM_LINK = "From a link: ";
const linkTitle = (title: string) => (title.startsWith(FROM_LINK) ? title : FROM_LINK + title);

/**
 * The compared template from outside, or null when it neither names a Hub repo
 * nor holds a template. A link that names a repo is taken at that only: text it
 * also carries may not be the repo's, so it is left out and has to be downloaded.
 * Text without a repo is labelled as the link's, whatever the link calls it.
 */
function parseCompared(value: unknown, fromLink: boolean): ComparedModel | null {
  if (!isRecord(value)) return null;
  const given = text(value.repo);
  const repo = given !== undefined && parseRepoId(given)?.repo === given ? given : undefined;
  const trusted = !(fromLink && repo);
  const templates = trusted ? namedTemplates(value.templates) : [];
  if (!repo && !templates.length) return null;
  const name = text(value.templateName);
  const tokens = trusted && isRecord(value.specialTokens) ? value.specialTokens : {};
  const revision = text(value.revision);
  const title = text(value.title) ?? "Shared template";
  return {
    // A repo is always shown as itself, whatever title was given.
    title: repo ?? (fromLink ? linkTitle(title) : title),
    ...(repo ? { repo, ...(revision ? { revision } : {}) } : {}),
    templateName: name !== undefined && (!templates.length || templates.some((t) => t.name === name)) ? name : (templates[0]?.name ?? "default"),
    templates,
    specialTokens: Object.fromEntries(TOKEN_KEYS.flatMap((key) => (typeof tokens[key] === "string" ? [[key, tokens[key] as string]] : []))),
  };
}

/**
 * Builds a workspace from data that came from outside: a share link, a saved
 * file, the browser's storage. Anything that is missing or has the wrong shape
 * falls back to a default, so a damaged or hand-edited link cannot break the page.
 * `fromLink`: it came in a link, which anyone can write, not from this browser's storage.
 */
export function fromShared(input: unknown, { fromLink = false } = {}): Workspace {
  const base = defaultWorkspace();
  const data = isRecord(input) ? input : {};
  const source = isRecord(data.source) ? data.source : null;
  const tokenizer = isRecord(data.tokenizer) ? data.tokenizer : {};
  const repo = text(tokenizer.repo);
  return {
    name: text(data.name) ?? "Shared template",
    // CodeMirror, the lexer and both engines must start from the same source.
    template: normalizeNewlines(text(data.template) ?? base.template),
    messages: Array.isArray(data.messages) ? (data.messages.filter(isRecord) as Message[]) : base.messages,
    tools: list(data.tools),
    documents: list(data.documents),
    vars: isRecord(data.vars) ? data.vars : base.vars,
    continueFinal: data.continueFinal === true,
    source: source && {
      repo: text(source.repo),
      revision: text(source.revision),
      templateName: text(source.templateName),
      origin: text(source.origin),
    },
    siblings: namedTemplates(data.siblings),
    tokenizer: {
      addBosToken: typeof tokenizer.addBosToken === "boolean" ? tokenizer.addBosToken : null,
      addedTokens: Array.isArray(tokenizer.addedTokens) ? tokenizer.addedTokens.filter((token) => typeof token === "string") : [],
      ...(repo ? { repo } : {}),
      hasTokenizerJson: tokenizer.hasTokenizerJson === true,
    },
    compare: parseCompared(data.compare, fromLink),
  };
}
