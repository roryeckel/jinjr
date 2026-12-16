/**
 * Finding chat templates: in Hugging Face Hub repos, and in the files people
 * have on disk (tokenizer_config.json, chat_template.jinja, …).
 *
 * Precedence follows transformers: `chat_template.jinja` and
 * `additional_chat_templates/*.jinja` win over the `chat_template` key of
 * tokenizer_config.json; that key is a string or a list of {name, template}.
 */
import { normalizeNewlines } from "./lexer";

export interface NamedTemplate {
  /** `default`, `tool_use`, `rag`, … */
  name: string;
  template: string;
  /** File or field the template was read from. */
  origin: string;
}

export interface TemplateBundle {
  repo?: string;
  revision?: string;
  /** The commit the Hub answered for, when it says. */
  commit?: string;
  templates: NamedTemplate[];
  /** bos_token, eos_token, pad_token, unk_token, … as plain strings. */
  specialTokens: Record<string, string>;
  /** `add_bos_token` from tokenizer_config.json; null when unknown. */
  addBosToken: boolean | null;
  /** Special/added token strings, for highlighting the output. */
  addedTokens: string[];
  /** True when the repo has a tokenizer.json the token view can load. */
  hasTokenizerJson: boolean;
  notes: string[];
}

export class HubError extends Error {
  constructor(
    message: string,
    public status?: number,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

const HUB = "https://huggingface.co";
/** The special tokens transformers passes to every template by these names. */
export const TOKEN_KEYS = ["bos_token", "eos_token", "pad_token", "unk_token", "sep_token", "cls_token", "mask_token"];

function emptyBundle(): TemplateBundle {
  return { templates: [], specialTokens: {}, addBosToken: null, addedTokens: [], hasTokenizerJson: false, notes: [] };
}

/** Special tokens are stored as "<s>" or as {"content": "<s>", …}. */
export function tokenString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && typeof (value as { content?: unknown }).content === "string") {
    return (value as { content: string }).content;
  }
  return undefined;
}

function templatesFromField(field: unknown, origin: string): NamedTemplate[] {
  if (typeof field === "string") return [{ name: "default", template: normalizeNewlines(field), origin }];
  if (Array.isArray(field)) {
    return field
      .filter((t) => t && typeof t.name === "string" && typeof t.template === "string")
      .map((t) => ({ name: t.name as string, template: normalizeNewlines(t.template as string), origin }));
  }
  if (field && typeof field === "object") {
    return Object.entries(field)
      .filter(([, t]) => typeof t === "string")
      .map(([name, t]) => ({ name, template: normalizeNewlines(t as string), origin }));
  }
  return [];
}

/** Reads templates and token settings out of a tokenizer_config.json object. */
export function parseTokenizerConfig(config: Record<string, unknown>, origin = "tokenizer_config.json"): TemplateBundle {
  const bundle = emptyBundle();
  bundle.templates = templatesFromField(config.chat_template, origin);
  for (const key of TOKEN_KEYS) {
    const token = tokenString(config[key]);
    if (token !== undefined) bundle.specialTokens[key] = token;
  }
  if (typeof config.add_bos_token === "boolean") bundle.addBosToken = config.add_bos_token;
  const decoder = config.added_tokens_decoder;
  if (decoder && typeof decoder === "object") {
    for (const entry of Object.values(decoder)) {
      const token = tokenString(entry);
      if (token) bundle.addedTokens.push(token);
    }
  }
  const extra = config.additional_special_tokens;
  if (Array.isArray(extra)) {
    for (const entry of extra) {
      const token = tokenString(entry);
      if (token && !bundle.addedTokens.includes(token)) bundle.addedTokens.push(token);
    }
  }
  return bundle;
}

/** Later bundles fill gaps; templates with the same name keep the first (higher-precedence) one. */
function merge(into: TemplateBundle, from: TemplateBundle, override = false): void {
  for (const t of from.templates) {
    const existing = into.templates.findIndex((x) => x.name === t.name);
    if (existing === -1) into.templates.push(t);
    else if (override) {
      if (into.templates[existing].template !== t.template) {
        into.notes.push(`${t.origin} overrides the "${t.name}" template from ${into.templates[existing].origin}.`);
      }
      into.templates[existing] = t;
    }
  }
  into.specialTokens = { ...from.specialTokens, ...into.specialTokens };
  into.addBosToken ??= from.addBosToken;
  for (const token of from.addedTokens) if (!into.addedTokens.includes(token)) into.addedTokens.push(token);
}

function sortTemplates(bundle: TemplateBundle): void {
  bundle.templates.sort((a, b) => Number(b.name === "default") - Number(a.name === "default"));
}

/** Parses the answer of `/api/models/{id}?expand[]=config&expand[]=gguf&expand[]=siblings&expand[]=sha`. */
export function parseModelInfo(info: Record<string, any>): TemplateBundle {
  const bundle = emptyBundle();
  bundle.repo = typeof info.id === "string" ? info.id : undefined;
  if (typeof info.sha === "string") bundle.commit = info.sha;
  const config = info.config ?? {};
  if (config.tokenizer_config) merge(bundle, parseTokenizerConfig(config.tokenizer_config));
  if (config.processor_config?.chat_template) {
    merge(bundle, { ...emptyBundle(), templates: templatesFromField(config.processor_config.chat_template, "processor_config.json") });
  }
  const jinjaFiles = emptyBundle();
  if (typeof config.chat_template_jinja === "string") {
    jinjaFiles.templates.push({
      name: "default",
      template: normalizeNewlines(config.chat_template_jinja),
      origin: "chat_template.jinja",
    });
  }
  jinjaFiles.templates.push(...templatesFromField(config.additional_chat_templates, "additional_chat_templates/"));
  merge(bundle, jinjaFiles, true);
  if (!bundle.templates.length && typeof info.gguf?.chat_template === "string") {
    bundle.templates.push({ name: "default", template: normalizeNewlines(info.gguf.chat_template), origin: "GGUF metadata" });
    for (const key of ["bos_token", "eos_token"]) {
      if (typeof info.gguf[key] === "string") bundle.specialTokens[key] ??= info.gguf[key];
    }
  }
  const files: string[] = Array.isArray(info.siblings) ? info.siblings.map((s: { rfilename: string }) => s.rfilename) : [];
  bundle.hasTokenizerJson = files.includes("tokenizer.json");
  sortTemplates(bundle);
  return bundle;
}

/** Accepts `org/model`, `org/model@revision`, or any huggingface.co model URL. */
export function parseRepoId(input: string): { repo: string; revision?: string } | null {
  let text = input.trim();
  const url = /^https?:\/\/(?:www\.)?(?:huggingface\.co|hf\.co)\/(.+)$/i.exec(text);
  if (url) {
    const parts = url[1].split(/[?#]/)[0].split("/").filter(Boolean);
    if (parts[0] === "models") parts.shift();
    if (parts.length < 2 || ["spaces", "datasets"].includes(parts[0])) return null;
    const revision = ["tree", "blob", "resolve"].includes(parts[2]) && parts[3] ? decodeURIComponent(parts[3]) : undefined;
    return { repo: `${parts[0]}/${parts[1]}`, revision };
  }
  let revision: string | undefined;
  const at = text.indexOf("@");
  if (at > 0) {
    revision = text.slice(at + 1) || undefined;
    text = text.slice(0, at);
  }
  return /^[\w.-]+\/[\w.-]+$/.test(text) ? { repo: text, revision } : null;
}

export interface HubOptions {
  /** Hugging Face access token, for gated or private repos. */
  token?: string;
  revision?: string;
  fetch?: typeof fetch;
}

/** The headers that carry a Hub token; none without one. A pasted token often brings stray spaces. */
export function hubAuthHeaders(token?: string): Record<string, string> | undefined {
  const value = token?.trim();
  return value ? { Authorization: `Bearer ${value}` } : undefined;
}

/**
 * What to say when the Hub refuses a request (401 or 403). It answers 401 when
 * it does not take the request as signed in, and 403 when the token is good
 * but cannot read the repo: terms not accepted, access not yet granted, or a
 * fine-grained token without access to gated repos. Its own reason, in the
 * X-Error-Message header, names which, so it is passed on.
 */
export function refusalMessage(response: Response, token?: string): string {
  if (!token?.trim()) return "This repo is gated or private. Add a Hugging Face token in Settings to read it.";
  const advice =
    response.status === 401
      ? "Hugging Face did not accept your token. Check it in Settings: it may be mistyped, expired or revoked."
      : "Your token cannot read this repo. Open the repo on Hugging Face, signed in as the token's owner, and accept its terms.";
  const reason = response.headers.get("x-error-message")?.trim();
  return reason ? `${advice} Hugging Face says: ${reason}` : advice;
}

async function hubFetch(url: string, opts: HubOptions): Promise<Response> {
  const doFetch = opts.fetch ?? fetch;
  const headers = hubAuthHeaders(opts.token);
  const response = await doFetch(url, headers ? { headers } : undefined);
  if (response.ok) return response;
  if (response.status === 401 || response.status === 403) throw new HubError(refusalMessage(response, opts.token), response.status);
  if (response.status === 404) throw new HubError("Not found on the Hugging Face Hub.", 404);
  if (response.status === 429) {
    const body = await response.json().catch(() => ({}));
    const wait = Number(body.retryAfter ?? response.headers.get("retry-after")) || undefined;
    throw new HubError(`Hugging Face is rate-limiting requests${wait ? `; try again in ${wait}s` : ""}.`, 429, wait);
  }
  throw new HubError(`Hugging Face answered ${response.status}.`, response.status);
}

const resolveUrl = (repo: string, revision: string, file: string) =>
  `${HUB}/${repo}/resolve/${encodeURIComponent(revision)}/${file}`;

/**
 * Fetches a repo file as text; null when it does not exist or cannot be read.
 * Refusals (gated or private repo) are also collected in `denied`, so the
 * caller can tell "no such file" from "not allowed to look".
 */
async function fetchRepoFile(repo: string, file: string, opts: HubOptions, denied?: HubError[]): Promise<string | null> {
  try {
    return await (await hubFetch(resolveUrl(repo, opts.revision ?? "main", file), opts)).text();
  } catch (err) {
    if (!(err instanceof HubError) || err.status === 429) throw err;
    if (err.status === 401 || err.status === 403) denied?.push(err);
    return null;
  }
}

/**
 * Loads every chat template of a Hub repo. The model API answers anonymously
 * even for gated repos, so most imports need no token; repo files are then
 * read for details the API leaves out.
 */
export async function importFromHub(repo: string, opts: HubOptions = {}): Promise<TemplateBundle> {
  // The same endpoint answers for a branch, tag or commit under /revision/.
  const at = opts.revision ? `/revision/${encodeURIComponent(opts.revision)}` : "";
  const url = `${HUB}/api/models/${repo}${at}?expand[]=config&expand[]=gguf&expand[]=siblings&expand[]=sha`;
  const info = await (await hubFetch(url, opts)).json();
  // The API can also answer rate-limit errors with a 200.
  if (info.error) throw new HubError(String(info.error), 429, Number(info.retryAfter) || undefined);
  const bundle = parseModelInfo(info);
  const files: string[] = Array.isArray(info.siblings) ? info.siblings.map((s: { rfilename: string }) => s.rfilename) : [];
  const denied: HubError[] = [];
  bundle.repo = repo;
  bundle.revision = opts.revision;

  // tokenizer_config.json has add_bos_token and the full list of special tokens.
  const knowsFiles = files.length > 0;
  if (!knowsFiles || files.includes("tokenizer_config.json")) {
    const text = await fetchRepoFile(repo, "tokenizer_config.json", opts, denied);
    if (text) {
      try {
        merge(bundle, parseTokenizerConfig(JSON.parse(text)));
      } catch {
        bundle.notes.push("tokenizer_config.json is not valid JSON.");
      }
    } else if (knowsFiles) {
      bundle.notes.push("Could not read tokenizer_config.json (gated repo?), so special-token details are partial.");
    }
  }

  const jinjaFiles = emptyBundle();
  if (!knowsFiles || (files.includes("chat_template.jinja") && !bundle.templates.some((t) => t.origin === "chat_template.jinja"))) {
    const text = await fetchRepoFile(repo, "chat_template.jinja", opts, denied);
    if (text !== null) jinjaFiles.templates.push({ name: "default", template: normalizeNewlines(text), origin: "chat_template.jinja" });
  }
  for (const file of files.filter((f) => /^additional_chat_templates\/[^/]+\.jinja$/.test(f))) {
    const name = file.slice("additional_chat_templates/".length, -".jinja".length);
    if (bundle.templates.some((t) => t.name === name && t.origin.startsWith("additional_chat_templates"))) continue;
    const text = await fetchRepoFile(repo, file, opts, denied);
    if (text !== null) jinjaFiles.templates.push({ name, template: normalizeNewlines(text), origin: file });
  }
  merge(bundle, jinjaFiles, true);

  if (!bundle.templates.length && (!knowsFiles || files.includes("chat_template.json"))) {
    const text = await fetchRepoFile(repo, "chat_template.json", opts, denied);
    if (text) merge(bundle, parseTemplateFile("chat_template.json", text));
  }
  if (!knowsFiles) bundle.hasTokenizerJson = (await fetchRepoFile(repo, "tokenizer.json", { ...opts, fetch: headOnly(opts.fetch) })) !== null;

  sortTemplates(bundle);
  if (!bundle.templates.length) {
    // "No template" is only a fair conclusion when every file could be read.
    if (denied.length) throw denied[0];
    throw new HubError(`${repo} has no chat template. Base (non-chat) models often don't ship one.`);
  }
  return bundle;
}

/** A fetch that asks for headers only, to check that a file exists without downloading it. */
function headOnly(base: typeof fetch = fetch): typeof fetch {
  return (input, init) => base(input, { ...init, method: "HEAD" });
}

export interface ModelHit {
  id: string;
  downloads: number;
  likes: number;
  gated: boolean;
}

export async function searchModels(query: string, opts: HubOptions = {}): Promise<ModelHit[]> {
  const params = new URLSearchParams({ search: query, limit: "12", sort: "downloads", direction: "-1" });
  const hits = await (await hubFetch(`${HUB}/api/models?${params}&filter=conversational`, opts)).json();
  if (!Array.isArray(hits)) return [];
  return hits.map((m) => ({ id: m.id, downloads: m.downloads ?? 0, likes: m.likes ?? 0, gated: Boolean(m.gated) }));
}

/** Decodes a whole JSON string literal (`"{{ bos_token }}{% for …\n"`); null when the text is not one. */
function unquote(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length < 2 || !trimmed.startsWith('"') || !trimmed.endsWith('"')) return null;
  try {
    const value = JSON.parse(trimmed);
    return typeof value === "string" ? normalizeNewlines(value) : null;
  } catch {
    return null;
  }
}

/**
 * A pasted template is often still JSON-escaped: either the whole string
 * literal with its quotes, or the inside of one copied out of a config file.
 *
 * The second case is a guess, so it is only made when the text cannot be a
 * template as it stands: in escaped JSON every double quote has a backslash,
 * while a real template that writes `\"` inside a string needs plain quotes
 * around that string.
 */
export function maybeUnescape(text: string): string {
  const unquoted = unquote(text);
  if (unquoted !== null) return unquoted;
  const trimmed = text.trim();
  const escapedOnly = !/(?<!\\)"/.test(trimmed);
  if (escapedOnly && !trimmed.includes("\n") && /\\n|\\"/.test(trimmed) && /\{[{%]/.test(trimmed)) {
    try {
      const value = JSON.parse(`"${trimmed}"`);
      if (typeof value === "string") return normalizeNewlines(value);
    } catch {
      // keep as typed
    }
  }
  return normalizeNewlines(text);
}

/** Reads templates from an uploaded file: .jinja text or one of the known JSON configs. */
export function parseTemplateFile(fileName: string, text: string): TemplateBundle {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  if (!/\.json$/i.test(base)) {
    const bundle = emptyBundle();
    const name = /^chat_template\./i.test(base) ? "default" : base.replace(/\.(jinja2?|j2|txt)$/i, "") || "default";
    // A template file is the template itself; only a file that is one JSON string literal is decoded.
    bundle.templates.push({ name, template: unquote(text) ?? normalizeNewlines(text), origin: base });
    return bundle;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HubError(`${base} is not valid JSON.`);
  }
  if (typeof json === "string") {
    const bundle = emptyBundle();
    bundle.templates.push({ name: "default", template: normalizeNewlines(json), origin: base });
    return bundle;
  }
  if (!json || typeof json !== "object") throw new HubError(`${base} does not contain a chat template.`);
  const bundle = parseTokenizerConfig(json as Record<string, unknown>, base);
  sortTemplates(bundle);
  if (!bundle.templates.length) throw new HubError(`${base} has no "chat_template" entry.`);
  return bundle;
}

/** transformers' choice when no template name is given: `tool_use` if tools are passed, else `default`. */
export function pickTemplate(templates: NamedTemplate[], hasTools: boolean): NamedTemplate | undefined {
  return (
    (hasTools ? templates.find((t) => t.name === "tool_use") : undefined) ??
    templates.find((t) => t.name === "default") ??
    templates[0]
  );
}
