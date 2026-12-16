/**
 * Lints: things about a chat template that are easy to get wrong and hard to
 * see in the output. Static checks read the template; dynamic ones compare
 * renders that the caller supplies.
 */
import type { RenderResult, TemplateDefault } from "../../engines/types";
import { tokenizeTag } from "../lexer";
import type { Analysis, TracedRender } from "../trace";
import type { Workspace } from "../workspace";
import type { PrefixReport } from "./prefix";
import { ALWAYS_PASSED, defaultText } from "./variables";

export interface Lint {
  id: string;
  /** warn: likely a bug. info: worth knowing. good: a check that passed. */
  severity: "warn" | "info" | "good";
  title: string;
  detail: string;
  /** Template range to highlight, as source offsets. */
  range?: [number, number];
}

export interface LintInputs {
  analysis: Analysis;
  /** Variables the template reads. */
  variables: string[];
  /** Values the template gave variables that are not passed. */
  defaults?: Record<string, TemplateDefault>;
  workspace: Workspace;
  results: { jinja2?: TracedRender; hf?: TracedRender };
  /** The same render with add_generation_prompt flipped. */
  flippedGenerationPrompt?: RenderResult;
  prefix?: PrefixReport;
}

const HF_UNSUPPORTED_STATEMENTS = ["raw", "include", "import", "from", "extends", "block", "with", "do", "autoescape"];
const HF_UNSUPPORTED_GLOBALS = ["dict", "cycler", "joiner", "lipsum"];

const excerpt = (text: string, at: number, radius = 36) =>
  JSON.stringify(text.slice(Math.max(0, at - radius), at + radius)).slice(1, -1);

export function runLints(input: LintInputs): Lint[] {
  const lints: Lint[] = [];
  const { analysis, variables, workspace, results } = input;
  const { source, segments } = analysis.lexed;
  const reference = results.jinja2 ?? results.hf;

  // --- BOS --------------------------------------------------------------
  const bos = typeof workspace.vars.bos_token === "string" ? workspace.vars.bos_token : "";
  let bosRange: [number, number] | undefined;
  for (const seg of segments) {
    if (seg.kind === "expr" && /\bbos_token\b/.test(source.slice(seg.innerStart, seg.innerEnd))) {
      bosRange = [seg.start, seg.end];
      break;
    }
  }
  if (!bosRange && bos) {
    const at = source.indexOf(bos);
    if (at !== -1) bosRange = [at, at + bos.length];
  }
  if (bosRange) {
    if (workspace.tokenizer.addBosToken === true) {
      lints.push({
        id: "double-bos",
        severity: "warn",
        title: "Double BOS risk",
        detail:
          "The template writes the BOS token, and this tokenizer also adds one when it encodes text (add_bos_token is true). " +
          "apply_chat_template(tokenize=True) handles this, but if you render to a string and tokenize it yourself, pass add_special_tokens=False or the prompt starts with two BOS tokens.",
        range: bosRange,
      });
    } else {
      lints.push({
        id: "bos-in-template",
        severity: "info",
        title: "The template writes BOS itself",
        detail:
          "If you tokenize the rendered string yourself, use add_special_tokens=False so the tokenizer does not add a second BOS token.",
        range: bosRange,
      });
    }
  }
  if (reference?.ok && bos) {
    const count = reference.output.split(bos).length - 1;
    if (count > 1) {
      lints.push({
        id: "bos-repeated",
        severity: "warn",
        title: `BOS appears ${count} times in the output`,
        detail: `The beginning-of-sequence token ${bos} should appear once, at the very start. Here it is written more than once, often because it sits inside the message loop.`,
        range: bosRange,
      });
    }
  }

  // --- Generation prompt --------------------------------------------------
  if (!variables.includes("add_generation_prompt")) {
    lints.push({
      id: "generation-prompt-ignored",
      severity: "warn",
      title: "add_generation_prompt is ignored",
      detail:
        "The template never reads add_generation_prompt, so asking for a generation prompt changes nothing. " +
        "Inference code expects it to append the start of an assistant turn; without that the model may continue the user's message instead of answering.",
    });
  } else if (reference?.ok && input.flippedGenerationPrompt?.ok && input.flippedGenerationPrompt.output === reference.output) {
    lints.push({
      id: "generation-prompt-no-effect",
      severity: "info",
      title: "add_generation_prompt has no effect on this conversation",
      detail:
        "The output is the same with and without it. That is normal when the conversation ends with an assistant message in some templates, but check it is what you expect.",
    });
  }

  // --- Missing inputs -----------------------------------------------------
  const provided = new Set([...Object.keys(workspace.vars), ...ALWAYS_PASSED]);
  const unset = variables.filter((name) => !provided.has(name));
  const defaults = input.defaults ?? {};
  const defaulted = unset.filter((name) => Object.hasOwn(defaults, name));
  const missing = unset.filter((name) => !Object.hasOwn(defaults, name));
  if (missing.length) {
    lints.push({
      id: "unset-variables",
      severity: "info",
      title: `Not set: ${missing.join(", ")}`,
      detail:
        "The template reads these but they are not among the inputs, so they are undefined: false in a plain if, empty when printed. A template can still treat unset as on by testing `is defined`. Set them under Inputs → Variables to see the other branches.",
    });
  }

  if (defaulted.length) {
    const list = defaulted.map((name) => {
      const text = defaultText(defaults[name]);
      return text === null ? name : `${name} = ${text}`;
    });
    lints.push({
      id: "defaulted-variables",
      severity: "info",
      title: `Defaulted by the template: ${list.join(", ")}`,
      detail:
        "These are not among the inputs, so the template used its own value for them in this render. A name shown without a value has no single one to show. Set them under Inputs → Variables to override the default.",
    });
  }

  // --- Things that change the output between calls -------------------------
  const strftime = segments.find(
    (seg) => (seg.kind === "expr" || seg.kind === "stmt") && source.slice(seg.start, seg.end).includes("strftime_now"),
  );
  if (strftime) {
    lints.push({
      id: "strftime-now",
      severity: "info",
      title: "The output depends on today's date",
      detail:
        "strftime_now() puts the current date or time in the prompt. The prompt then changes from day to day, which invalidates cached prefixes and makes results harder to reproduce; pass the date in as a variable if you need it fixed.",
      range: [strftime.start, strftime.end],
    });
  }

  // --- transformers.js compatibility ---------------------------------------
  const unsupported: string[] = [];
  let unsupportedRange: [number, number] | undefined;
  for (const seg of segments) {
    if (seg.kind === "stmt" && HF_UNSUPPORTED_STATEMENTS.includes(seg.name)) {
      if (!unsupported.includes(`{% ${seg.name} %}`)) unsupported.push(`{% ${seg.name} %}`);
      unsupportedRange ??= [seg.start, seg.end];
    }
    if (seg.kind === "expr" || (seg.kind === "stmt" && !seg.rawTag)) {
      const tokens = tokenizeTag(source, seg.innerStart, seg.innerEnd).filter((t) => t.type !== "ws");
      tokens.forEach((t, i) => {
        if (t.type === "name" && HF_UNSUPPORTED_GLOBALS.includes(t.text) && tokens[i + 1]?.text === "(" && tokens[i - 1]?.text !== ".") {
          if (!unsupported.includes(`${t.text}()`)) unsupported.push(`${t.text}()`);
          unsupportedRange ??= [t.start, t.end];
        }
      });
    }
  }
  if (unsupported.length) {
    lints.push({
      id: "hf-unsupported",
      severity: "warn",
      title: `Not supported by @huggingface/jinja: ${unsupported.join(", ")}`,
      detail:
        "The template works in Python but will fail in transformers.js and other tools built on the JavaScript engine.",
      range: unsupportedRange,
    });
  }

  // --- Engine parity -----------------------------------------------------
  const { jinja2, hf } = results;
  if (workspace.continueFinal) {
    // Only the Python engine cuts the prompt off, so the two outputs are not comparable.
    lints.push({
      id: "engines-not-compared",
      severity: "info",
      title: "The engines are not compared while continue_final_message is on",
      detail:
        "continue_final_message is applied by transformers (4.45 and later) after the template has rendered, and only the Python engine here does the same. The JavaScript engine shows the prompt without the cut.",
    });
  } else if (jinja2 && hf) {
    if (jinja2.ok && hf.ok) {
      if (jinja2.output === hf.output) {
        lints.push({
          id: "engines-agree",
          severity: "good",
          title: "Both engines produce the same output",
          detail: "Python Jinja2 and @huggingface/jinja agree for these inputs.",
        });
      } else {
        let at = 0;
        while (at < jinja2.output.length && jinja2.output[at] === hf.output[at]) at++;
        lints.push({
          id: "engine-mismatch",
          severity: "warn",
          title: "The two engines produce different output",
          detail: `Python Jinja2 and @huggingface/jinja first differ at character ${at}: Python has "${excerpt(jinja2.output, at, 24)}", JavaScript has "${excerpt(hf.output, at, 24)}". See the Diff tab.`,
        });
      }
    } else if (jinja2.ok !== hf.ok) {
      const failed = jinja2.ok ? hf : jinja2;
      lints.push({
        id: "engine-mismatch",
        severity: "warn",
        title: `Only ${jinja2.ok ? "Python Jinja2" : "@huggingface/jinja"} can render this`,
        detail: `${jinja2.ok ? "@huggingface/jinja" : "Python Jinja2"} fails with: ${failed.ok ? "" : failed.error}`,
      });
    }
  }

  // --- Prefix stability ---------------------------------------------------
  if (input.prefix?.checks.length) {
    const prompts = input.prefix.checks.filter((c) => c.kind === "prompt");
    const brokenPrompt = prompts.find((c) => !c.stable);
    const brokenReply = input.prefix.checks.find((c) => c.kind === "reply" && !c.stable);
    if (brokenPrompt) {
      lints.push({
        id: "prefix-unstable",
        severity: "warn",
        title: "Earlier prompts are not a prefix of later ones",
        detail:
          `The prompt that produced message ${brokenPrompt.turn + 1} is rewritten once the conversation continues; the text first changes at character ${brokenPrompt.divergesAt} ("${excerpt(brokenPrompt.later, brokenPrompt.divergesAt, 24)}"). ` +
          "From that point on, a KV cache or provider prompt cache cannot be reused, so every turn re-processes the rest of the history. Typical causes: a system prompt that depends on later messages, or a generation prompt that differs from the real assistant header.",
      });
    } else if (brokenReply) {
      lints.push({
        id: "history-rewritten",
        severity: "info",
        title: "Assistant turns are rewritten once they are history",
        detail:
          `Message ${brokenReply.turn + 1} renders one way while it is the newest message and another way after the conversation continues; the text first changes at character ${brokenReply.divergesAt} ("${excerpt(brokenReply.prompt, brokenReply.divergesAt, 24)}"). ` +
          "Templates often do this on purpose, most commonly to drop the reasoning of earlier turns. The cost: the cache built while the model wrote that reply cannot be reused, so the turn is processed again from that point. See Diff → Across turns.",
      });
    } else {
      lints.push({
        id: "prefix-stable",
        severity: "good",
        title: "Prompts are prefix-stable",
        detail: `For ${prompts.length === 1 ? "the assistant turn" : `all ${prompts.length} assistant turns`} in this conversation, what the model saw and wrote stays an exact prefix of later prompts, so caches can be reused.`,
      });
    }
  }

  // --- End of turn --------------------------------------------------------
  const last = workspace.messages[workspace.messages.length - 1];
  if (reference?.ok && last?.role === "assistant" && typeof last.content === "string" && last.content.trim()) {
    const flag = workspace.vars.add_generation_prompt;
    if (!flag && !workspace.continueFinal && reference.output.trimEnd().endsWith(last.content.trimEnd())) {
      lints.push({
        id: "no-end-of-turn",
        severity: "info",
        title: "Nothing follows the final assistant message",
        detail:
          "The output ends with the assistant's text and no end-of-turn token. If you fine-tune on prompts like this, the model never sees where an answer should stop.",
      });
    }
  }

  // --- Tracing ------------------------------------------------------------
  if (reference?.ok && !reference.trace && reference.traceNote) {
    lints.push({ id: "untraced", severity: "info", title: "Output could not be traced", detail: reference.traceNote });
  }

  const order = { warn: 0, info: 1, good: 2 };
  return lints.sort((a, b) => order[a.severity] - order[b.severity]);
}

/** Messages a template can raise through raise_exception(), with where they are. */
export function findGuards(analysis: Analysis): { message: string; range: [number, number] }[] {
  const { source, segments } = analysis.lexed;
  const guards: { message: string; range: [number, number] }[] = [];
  for (const seg of segments) {
    if (seg.kind !== "expr" && seg.kind !== "stmt") continue;
    const text = source.slice(seg.start, seg.end);
    for (const m of text.matchAll(/raise_exception\(\s*((?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"))/g)) {
      guards.push({ message: m[1].slice(1, -1).replace(/\\(['"])/g, "$1"), range: [seg.start, seg.end] });
    }
  }
  return guards;
}
