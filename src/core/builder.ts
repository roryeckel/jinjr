/**
 * Template builder: turns a handful of choices (prompt format, system prompt
 * handling, tools, reasoning) into a readable chat template to start from.
 */

export type Family = "chatml" | "headers" | "inst" | "turns";

export interface BuilderOptions {
  family: Family;
  /** Write bos_token at the very start. */
  bos: boolean;
  /** native: its own turn. merge: prepended to the first user turn. reject: raise an error. */
  system: "native" | "merge" | "reject";
  /** System prompt used when the conversation has none; empty for none. */
  defaultSystem: string;
  /** Describe tools to the model and render tool calls and results. */
  tools: boolean;
  /** Where reasoning_content is shown: never, on the final assistant turn only, or on every turn. */
  reasoning: "none" | "last" | "all";
  generationPrompt: boolean;
  /** Raise an error unless user and assistant turns alternate. */
  strictAlternation: boolean;
  /** Accept message content given as a list of parts ({type: 'text', text}) as well as a plain string. */
  contentParts: boolean;
}

export interface FamilyInfo {
  id: Family;
  title: string;
  description: string;
  /** Whether the format has a system turn of its own. */
  nativeSystem: boolean;
  tokens: { bos_token: string; eos_token: string };
  /** Special tokens of the format, for highlighting. */
  special: string[];
}

export const FAMILIES: FamilyInfo[] = [
  {
    id: "chatml",
    title: "ChatML",
    description: "<|im_start|>role … <|im_end|>. Used by Qwen, Hermes, SmolLM and many fine-tunes.",
    nativeSystem: true,
    tokens: { bos_token: "<|endoftext|>", eos_token: "<|im_end|>" },
    special: ["<|im_start|>", "<|im_end|>", "<|endoftext|>"],
  },
  {
    id: "headers",
    title: "Header tokens",
    description: "<|start_header_id|>role<|end_header_id|> … <|eot_id|>, in the style of Llama 3.",
    nativeSystem: true,
    tokens: { bos_token: "<|begin_of_text|>", eos_token: "<|eot_id|>" },
    special: ["<|begin_of_text|>", "<|start_header_id|>", "<|end_header_id|>", "<|eot_id|>"],
  },
  {
    id: "inst",
    title: "[INST] blocks",
    description: "[INST] user [/INST] assistant</s>, in the style of Mistral and Llama 2. No system turn.",
    nativeSystem: false,
    tokens: { bos_token: "<s>", eos_token: "</s>" },
    special: ["<s>", "</s>", "[INST]", "[/INST]"],
  },
  {
    id: "turns",
    title: "Turn markers",
    description: "<start_of_turn>user … <end_of_turn>, in the style of Gemma. The assistant is called model.",
    nativeSystem: false,
    tokens: { bos_token: "<bos>", eos_token: "<eos>" },
    special: ["<bos>", "<eos>", "<start_of_turn>", "<end_of_turn>"],
  },
];

export const DEFAULT_OPTIONS: BuilderOptions = {
  family: "chatml",
  bos: false,
  system: "native",
  defaultSystem: "",
  tools: false,
  reasoning: "none",
  generationPrompt: true,
  strictAlternation: false,
  contentParts: false,
};

/** A Jinja string literal. */
const q = (text: string) => `'${text.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n")}'`;

interface Shape {
  /** Jinja expression that opens a turn of the given role. */
  open(role: "system" | "user" | "assistant" | "tool"): string;
  /** Jinja expression that closes it. */
  close(role: "system" | "user" | "assistant" | "tool"): string;
}

const SHAPES: Record<Family, Shape> = {
  chatml: {
    open: (role) => q(`<|im_start|>${role}\n`),
    close: () => q("<|im_end|>\n"),
  },
  headers: {
    open: (role) => q(`<|start_header_id|>${role === "tool" ? "ipython" : role}<|end_header_id|>\n\n`),
    close: () => q("<|eot_id|>"),
  },
  inst: {
    open: (role) => (role === "assistant" ? q(" ") : role === "tool" ? q("[TOOL_RESULTS] ") : q("[INST] ")),
    close: (role) => (role === "assistant" ? "eos_token" : role === "tool" ? q("[/TOOL_RESULTS]") : q(" [/INST]")),
  },
  turns: {
    open: (role) => q(`<start_of_turn>${role === "assistant" ? "model" : role === "tool" ? "user" : role}\n`),
    close: () => q("<end_of_turn>\n"),
  },
};

const TOOLS_INTRO =
  "You can call functions to help with the request. The available functions are listed as JSON schemas inside <tools></tools>:\n<tools>\n";
const TOOLS_OUTRO =
  "</tools>\n\nTo call a function, reply with a JSON object holding its name and arguments inside <tool_call></tool_call>.";

export function buildTemplate(input: BuilderOptions): string {
  const family = FAMILIES.find((f) => f.id === input.family)!;
  const shape = SHAPES[input.family];
  // Formats without a system turn can only merge the system prompt or refuse it.
  const system = input.system === "native" && !family.nativeSystem ? "merge" : input.system;
  const o = { ...input, system };
  const lines: string[] = [];
  let depth = 0;
  const emit = (line: string) => lines.push("    ".repeat(depth) + line);
  const out = (expr: string) => emit(`{{- ${expr} }}`);
  const open = (tag: string) => {
    emit(`{%- ${tag} %}`);
    depth++;
  };
  const mid = (tag: string) => {
    depth--;
    emit(`{%- ${tag} %}`);
    depth++;
  };
  const close = (tag: string) => {
    depth--;
    emit(`{%- ${tag} %}`);
  };
  const comment = (text: string) => emit(`{#- ${text} -#}`);

  const usesPreamble = system !== "reject" || o.tools;
  const content = o.contentParts ? "text_of(message.content)" : "message.content";

  if (o.contentParts) {
    comment("Content is a string or a list of parts; this macro prints the text either way.");
    open("macro text_of(content)");
    open("if content is string");
    out("content");
    mid("elif content");
    open("for part in content");
    open("if part.type == 'text'");
    out("part.text");
    close("endif");
    close("endfor");
    close("endif");
    close("endmacro");
  }

  if (system === "reject") {
    open("if messages[0].role == 'system'");
    out("raise_exception('This template does not support a system message.')");
    close("endif");
    emit("{%- set loop_messages = messages %}");
    if (o.tools) emit("{%- set system_message = '' %}");
  } else {
    comment("Pull an optional system message off the front of the conversation.");
    open("if messages[0].role == 'system'");
    emit(`{%- set system_message = ${o.contentParts ? "text_of(messages[0].content)" : "messages[0].content"} %}`);
    emit("{%- set loop_messages = messages[1:] %}");
    mid("else");
    emit(`{%- set system_message = ${q(o.defaultSystem)} %}`);
    emit("{%- set loop_messages = messages %}");
    close("endif");
  }

  if (o.bos) out("bos_token");

  const toolsBlock = () => {
    open("if tools");
    open("if system_message");
    out(q("\n\n"));
    close("endif");
    out(q(TOOLS_INTRO));
    open("for tool in tools");
    out("tool | tojson");
    out(q("\n"));
    close("endfor");
    out(q(TOOLS_OUTRO));
    close("endif");
  };

  if (usesPreamble && system === "native") {
    open(o.tools ? "if system_message or tools" : "if system_message");
    out(shape.open("system"));
    out("system_message");
    if (o.tools) toolsBlock();
    out(shape.close("system"));
    close("endif");
  }

  const alternation = "raise_exception('Conversation roles must alternate user/assistant/user/assistant/…')";
  if (o.strictAlternation && o.tools) {
    comment("Tool results, and assistant turns that only call tools, sit outside the user/assistant alternation.");
    emit("{%- set turns = namespace(count=0) %}");
  }
  open("for message in loop_messages");
  if (o.strictAlternation && o.tools) {
    open("if message.role == 'user' or (message.role == 'assistant' and not message.tool_calls)");
    open("if (message.role == 'user') != (turns.count % 2 == 0)");
    out(alternation);
    close("endif");
    emit("{%- set turns.count = turns.count + 1 %}");
    close("endif");
  } else if (o.strictAlternation) {
    open("if (message.role == 'user') != (loop.index0 % 2 == 0)");
    out(alternation);
    close("endif");
  }

  open("if message.role == 'user'");
  out(shape.open("user"));
  if (usesPreamble && system !== "native") {
    comment("No system turn in this format: the system prompt rides along with the first user message.");
    open("if loop.first");
    if (o.tools) {
      out("system_message");
      toolsBlock();
      open("if system_message or tools");
      out(q("\n\n"));
      close("endif");
    } else {
      open("if system_message");
      out(`system_message + ${q("\n\n")}`);
      close("endif");
    }
    close("endif");
  }
  out(content);
  out(shape.close("user"));

  mid("elif message.role == 'assistant'");
  out(shape.open("assistant"));
  if (o.reasoning !== "none") {
    open(o.reasoning === "last" ? "if message.reasoning_content and loop.last" : "if message.reasoning_content");
    out(`${q("<think>\n")} + message.reasoning_content + ${q("\n</think>\n\n")}`);
    close("endif");
  }
  open("if message.content");
  out(content);
  close("endif");
  if (o.tools) {
    open("if message.tool_calls");
    open("for tool_call in message.tool_calls");
    out(
      `${q("\n<tool_call>\n")} + ({'name': tool_call.function.name, 'arguments': tool_call.function.arguments} | tojson) + ${q("\n</tool_call>")}`,
    );
    close("endfor");
    close("endif");
  }
  out(shape.close("assistant"));

  if (o.tools) {
    mid("elif message.role == 'tool'");
    out(shape.open("tool"));
    out(`${q("<tool_response>\n")} + ${content} + ${q("\n</tool_response>")}`);
    out(shape.close("tool"));
  }

  mid("else");
  out("raise_exception('Unsupported role: ' + message.role)");
  close("endif");
  close("endfor");

  if (o.generationPrompt && o.family !== "inst") {
    open("if add_generation_prompt");
    out(shape.open("assistant"));
    close("endif");
  }
  return lines.join("\n") + "\n";
}

export interface BuilderPreset {
  id: string;
  title: string;
  description: string;
  options: BuilderOptions;
}

export const BUILDER_PRESETS: BuilderPreset[] = [
  {
    id: "chatml",
    title: "ChatML",
    description: "The simplest widely used format.",
    options: { ...DEFAULT_OPTIONS },
  },
  {
    id: "chatml-tools",
    title: "ChatML with tools",
    description: "Tool schemas in the system turn; calls and results in tagged JSON.",
    options: { ...DEFAULT_OPTIONS, tools: true },
  },
  {
    id: "chatml-reasoning",
    title: "ChatML with reasoning",
    description: "Shows <think> blocks on the final assistant turn only.",
    options: { ...DEFAULT_OPTIONS, reasoning: "last" },
  },
  {
    id: "headers",
    title: "Header tokens",
    description: "Llama-3-style headers with a BOS token.",
    options: { ...DEFAULT_OPTIONS, family: "headers", bos: true },
  },
  {
    id: "inst",
    title: "[INST] blocks",
    description: "System prompt merged into the first user turn; strict alternation.",
    options: { ...DEFAULT_OPTIONS, family: "inst", bos: true, system: "merge", strictAlternation: true },
  },
  {
    id: "turns",
    title: "Turn markers",
    description: "Gemma-style turns; the assistant role is written as model. Accepts content parts.",
    options: { ...DEFAULT_OPTIONS, family: "turns", bos: true, system: "merge", contentParts: true },
  },
];
