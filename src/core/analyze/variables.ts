/**
 * Which inputs does a template read? The exact answer comes from Jinja2
 * (`jinja2.meta.find_undeclared_variables`); `guessVariables` is a quick
 * stand-in used until the Python engine has loaded.
 */
import { tokenizeTag, type Token } from "../lexer";
import type { TemplateDefault } from "../../engines/types";
import type { Analysis } from "../trace";

export type VariableKind = "boolean" | "string" | "json";

export interface KnownVariable {
  kind: VariableKind;
  description: string;
  /** Example value offered in the inputs form. */
  example?: unknown;
}

/** Variables transformers passes itself, and kwargs that popular templates read. */
export const KNOWN_VARIABLES: Record<string, KnownVariable> = {
  messages: { kind: "json", description: "The conversation: a list of {role, content} messages." },
  tools: { kind: "json", description: "JSON schemas of the functions the model may call." },
  documents: { kind: "json", description: "Documents for retrieval-augmented generation: {title, text}." },
  add_generation_prompt: {
    kind: "boolean",
    description: "Ask the template to end with the start of an assistant turn, so the model replies.",
  },
  bos_token: { kind: "string", description: "Beginning-of-sequence token from the tokenizer.", example: "<s>" },
  eos_token: { kind: "string", description: "End-of-sequence token from the tokenizer.", example: "</s>" },
  pad_token: { kind: "string", description: "Padding token from the tokenizer." },
  unk_token: { kind: "string", description: "Unknown-token placeholder from the tokenizer." },
  enable_thinking: { kind: "boolean", description: "Turns the model's reasoning mode on or off (Qwen3, SmolLM3, …)." },
  thinking: { kind: "boolean", description: "Turns reasoning on or off in some templates (Granite, …)." },
  reasoning_effort: { kind: "string", description: "How hard the model should think (gpt-oss).", example: "medium" },
  date_string: { kind: "string", description: "Today's date as text, used by Llama 3.x templates.", example: "26 Jul 2024" },
  tools_in_user_message: {
    kind: "boolean",
    description: "Llama 3.x: put tool definitions in the first user message instead of the system prompt.",
  },
  builtin_tools: { kind: "json", description: "Llama 3.1: names of built-in tools.", example: ["brave_search"] },
  custom_tools: { kind: "json", description: "Llama 3.x: an alternative name for tools." },
  xml_tools: { kind: "json", description: "SmolLM3: tools rendered in XML style." },
  python_tools: { kind: "json", description: "SmolLM3: tools rendered as Python calls." },
  system_message: { kind: "string", description: "A system prompt passed as a keyword instead of a message." },
  model_identity: { kind: "string", description: "gpt-oss: overrides the identity line of the system message." },
  citation_mode: { kind: "string", description: "Command R: how citations are produced.", example: "accurate" },
  thinking_mode: {
    kind: "string",
    description: "Reasoning mode by name: thinking or chat for DeepSeek-V4.1; enabled, disabled or adaptive for MiniMax-M3.",
    example: "thinking",
  },
  response_format: {
    kind: "json",
    description: "Asks for structured output: {\"type\": \"json_object\"}, or a JSON schema (Mistral Large 4, Command A+).",
    example: { type: "json_object" },
  },
  tool_definition: {
    kind: "string",
    description: "Llama 4: text written before the JSON list of tools.",
    example: "Call one of these functions when it helps answer the question.\n",
  },
  tools_ts_str: {
    kind: "string",
    description: "Kimi K2: the tools written as TypeScript declarations, shown instead of their JSON.",
    example: "namespace functions {\n// Get the current weather for a city.\ntype get_weather = (_: {\n  // City name\n  city: string,\n}) => any;\n}",
  },
  preserve_thinking: { kind: "boolean", description: "Keep the reasoning of earlier turns in the prompt (Qwen3.8, Gemma 4, Kimi K2.6, LFM3)." },
  clear_thinking: { kind: "boolean", description: "GLM-5: leave the reasoning of earlier turns out of the prompt." },
  truncate_history_thinking: {
    kind: "boolean",
    description: "Nemotron 3, Granite 4.2: leave the reasoning of earlier turns out of the prompt (on unless set to false).",
  },
  keep_cots: { kind: "boolean", description: "Hermes 4: keep the chains of thought of earlier turns in the prompt." },
  drop_thinking: { kind: "boolean", description: "DeepSeek-V4.1: leave the reasoning of earlier turns out (on unless set to false; tools turn it off)." },
  skip_thinking: { kind: "boolean", description: "Command A+: start the reply without a thinking section." },
  reasoning: { kind: "boolean", description: "Command A+: turns reasoning on or off." },
  add_vision_id: { kind: "boolean", description: "Qwen-VL: number the images and videos (Picture 1:, Video 1:)." },
  low_effort: { kind: "boolean", description: "Granite 4.2: ask for brief reasoning on the last user turn." },
  medium_effort: { kind: "boolean", description: "Nemotron 3 Ultra: ask for efficient reasoning on the last user turn." },
};

/** Always passed by transformers, so they are never "missing". */
export const ALWAYS_PASSED = ["messages", "tools", "documents", "add_generation_prompt"];

/** What a variable is when it is not passed and the template gives it no default. */
export const UNDEFINED_NOTE =
  "Undefined: false in a plain if, empty when printed. A template can still treat unset as on by testing `is defined`.";

/** A template's default as short text, as JSON; null when it has no single value. */
export function defaultText({ value }: TemplateDefault): string | null {
  if (value === undefined) return null;
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

const KEYWORDS = new Set([
  "if", "elif", "else", "endif", "for", "endfor", "in", "recursive", "set", "endset", "macro", "endmacro", "call",
  "endcall", "filter", "endfilter", "raw", "endraw", "generation", "endgeneration", "break", "continue", "with",
  "endwith", "include", "import", "from", "as", "do", "block", "endblock", "extends", "autoescape", "endautoescape",
  "and", "or", "not", "is", "true", "false", "none", "True", "False", "None", "ignore", "missing", "context", "without",
]);

const GLOBALS = new Set([
  "loop", "self", "range", "namespace", "dict", "lipsum", "cycler", "joiner", "raise_exception", "strftime_now",
  "caller", "varargs", "kwargs",
]);

const significant = (tokens: Token[]) => tokens.filter((t) => t.type !== "ws");

export function guessVariables(analysis: Analysis): string[] {
  const { source, segments } = analysis.lexed;
  const declared = new Set<string>();
  const used = new Set<string>();

  for (const seg of segments) {
    if (seg.kind !== "expr" && seg.kind !== "stmt") continue;
    if (seg.kind === "stmt" && seg.rawTag) continue;
    const tokens = significant(tokenizeTag(source, seg.innerStart, seg.innerEnd));
    let first = 0;
    if (seg.kind === "stmt") {
      first = 1;
      // Names bound by the tag itself.
      if (seg.name === "set") {
        for (let i = 1; i < tokens.length && tokens[i].text !== "=" && tokens[i].text !== "|"; i++) {
          if (tokens[i].type === "name" && tokens[i - 1].text !== ".") declared.add(tokens[i].text);
          else if (tokens[i].text === ".") break;
        }
      } else if (seg.name === "for") {
        for (let i = 1; i < tokens.length && tokens[i].text !== "in"; i++) {
          if (tokens[i].type === "name") declared.add(tokens[i].text);
        }
      } else if (seg.name === "macro") {
        let depth = 0;
        for (let i = 1; i < tokens.length; i++) {
          const t = tokens[i];
          if (t.text === "(") depth++;
          else if (t.text === ")") depth--;
          else if (t.type === "name" && (i === 1 || (depth === 1 && [",", "("].includes(tokens[i - 1].text)))) {
            declared.add(t.text);
          }
        }
      }
    }
    for (let i = first; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== "name" || KEYWORDS.has(t.text) || GLOBALS.has(t.text)) continue;
      const prev = tokens[i - 1]?.text;
      const next = tokens[i + 1]?.text;
      if (prev === "." || prev === "|" || prev === "is") continue;
      if (prev === "not" && tokens[i - 2]?.text === "is") continue;
      // keyword argument in a call: f(name=value)
      if (next === "=" && tokens[i + 2]?.text !== "=" && seg.kind !== "stmt") continue;
      if (next === "=" && seg.kind === "stmt" && seg.name !== "set" && [",", "("].includes(prev ?? "")) continue;
      used.add(t.text);
    }
  }
  return [...used].filter((name) => !declared.has(name)).sort();
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * String literals the template compares a variable against, in the order they
 * appear: `name == 'x'`, `'x' != name`, `name in ['x', 'y']`, `name not in ('x',)`.
 * Only the first literal of a list is taken.
 */
export function comparedLiterals(name: string, template: string): string[] {
  const n = `(?<![.\\w])${escapeRegExp(name)}(?!\\w)`;
  const patterns = [
    new RegExp(`${n}\\s*(?:==|!=)\\s*(['"])(.*?)\\1`, "g"),
    new RegExp(`(['"])([^'"\\n]*)\\1\\s*(?:==|!=)\\s*${n}`, "g"),
    new RegExp(`${n}\\s+(?:not\\s+)?in\\s*[[(]\\s*(['"])(.*?)\\1`, "g"),
  ];
  const found = patterns.flatMap((pattern) => [...template.matchAll(pattern)].map((m) => ({ at: m.index, text: m[2] })));
  return found.sort((a, b) => a.at - b.at).map((f) => f.text).filter((text) => text !== "");
}

/**
 * The value the Variables tab sets a variable to. A string the template compares
 * the variable against comes first, because valid values differ from model to
 * model (thinking_mode is "chat" for DeepSeek, "enabled" for MiniMax); then the
 * known example; then an empty value of the right kind.
 */
export function variableExample(name: string, template: string): unknown {
  const kind = variableKind(name, template);
  if (kind === "boolean") return KNOWN_VARIABLES[name]?.example ?? true;
  if (kind === "string") {
    const literal = comparedLiterals(name, template)[0];
    if (literal !== undefined) return literal;
  }
  return KNOWN_VARIABLES[name]?.example ?? (kind === "string" ? "" : null);
}

/** The controls the Variables tab shows for a variable that is not set. */
export interface UnsetControls {
  /** true and false buttons. */
  toggle: boolean;
  /** The value a Set button fills in; no such button when absent. */
  set?: { value: unknown };
}

/**
 * The template's text suggests a control, and the default it gave may add another. The default
 * never takes one away: `false` can be a flag, or stand for "no list" or "none of the names".
 */
export function unsetControls(name: string, template: string, fallback?: TemplateDefault): UnsetControls {
  const value = fallback?.value;
  const isFlag = typeof value === "boolean";
  const other = value != null && !isFlag ? { value } : undefined;
  if (variableKind(name, template) === "boolean") return { toggle: true, set: other };
  const example = variableExample(name, template);
  // An empty example says nothing, so the template's own value is the better start.
  return { toggle: isFlag, set: (example === null || example === "") && other ? other : { value: example } };
}

/** A sensible input control for a variable, from the known list or from how the template uses it. */
export function variableKind(name: string, template: string): VariableKind {
  const known = KNOWN_VARIABLES[name];
  if (known) return known.kind;
  if (/_token$/.test(name)) return "string";
  const escaped = escapeRegExp(name);
  if (new RegExp(`\\b${escaped}\\s*(==|!=)\\s*['"]|['"]\\s*(==|!=|~|\\+)\\s*${escaped}\\b`).test(template)) return "string";
  if (new RegExp(`\\b(if|elif|and|or|not)\\s+(not\\s+)?${escaped}\\s*(%\\}|-%\\}|and|or|\\))`).test(template)) return "boolean";
  if (new RegExp(`\\b${escaped}\\s+is\\s+(not\\s+)?(true|false|defined)\\b`).test(template)) return "boolean";
  return "json";
}
