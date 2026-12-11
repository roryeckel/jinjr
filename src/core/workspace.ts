/** A workspace is everything needed to reproduce a render: the template and its inputs. */
import type { RenderContext } from "../engines/types";
import { pickTemplate, type NamedTemplate, type TemplateBundle } from "./hub";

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
  Partial<Pick<Workspace, "siblings">>;

/** For share links: the model's other templates are left out, so links stay short. */
export function toShared(ws: Workspace): SharedWorkspace {
  const { name, template, messages, tools, documents, vars, continueFinal, source, tokenizer } = ws;
  return { name, template, messages, tools, documents, vars, continueFinal, source, tokenizer };
}

/** For the copy kept across reloads, saved templates and downloaded workspaces: everything, other templates included. */
export function toSaved(ws: Workspace): SharedWorkspace {
  return { ...toShared(ws), siblings: ws.siblings };
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const list = (value: unknown): unknown[] | null => (Array.isArray(value) ? value : null);

/**
 * Builds a workspace from data that came from outside: a share link, a saved
 * file, the browser's storage. Anything that is missing or has the wrong shape
 * falls back to a default, so a damaged or hand-edited link cannot break the page.
 */
export function fromShared(input: unknown): Workspace {
  const base = defaultWorkspace();
  const data = isRecord(input) ? input : {};
  const source = isRecord(data.source) ? data.source : null;
  const tokenizer = isRecord(data.tokenizer) ? data.tokenizer : {};
  const repo = text(tokenizer.repo);
  return {
    name: text(data.name) ?? "Shared template",
    template: text(data.template) ?? base.template,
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
    siblings: Array.isArray(data.siblings)
      ? data.siblings
          .filter((t): t is Record<string, unknown> => isRecord(t) && typeof t.name === "string" && typeof t.template === "string")
          .map((t) => ({ name: t.name as string, template: t.template as string, origin: text(t.origin) ?? "" }))
      : [],
    tokenizer: {
      addBosToken: typeof tokenizer.addBosToken === "boolean" ? tokenizer.addBosToken : null,
      addedTokens: Array.isArray(tokenizer.addedTokens) ? tokenizer.addedTokens.filter((token) => typeof token === "string") : [],
      ...(repo ? { repo } : {}),
      hasTokenizerJson: tokenizer.hasTokenizerJson === true,
    },
  };
}
