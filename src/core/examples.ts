/**
 * Loading the example conversations into a workspace, and fitting the inputs to
 * a model's named template (`rag`, `tool_use`) when the user switches to one,
 * and explaining renders that failed on how an input was passed.
 */
import { SAMPLE_DOCUMENT, SAMPLE_TOOL_CALL, SCENARIOS, WEATHER_TOOL, type Scenario } from "./analyze/scenarios";
import { TRANSFORMERS_PARITY_VERSION, type RenderContext, type RenderResult } from "../engines/types";
import { defaultWorkspace, isRecord, type Message, type Workspace } from "./workspace";

/**
 * The tool message "Add tool" appends: the answer to the first call of the last
 * assistant message that no tool message after it answers yet. An answer whose
 * tool_call_id names a call answers that call; the others answer the remaining
 * calls in order.
 * With no call to answer it falls back to the sample call's id and name.
 */
export function nextToolMessage(messages: Message[]): Message {
  const at = messages.findLastIndex((message) => message.role === "assistant");
  const calls = at === -1 || !Array.isArray(messages[at].tool_calls) ? [] : (messages[at].tool_calls as unknown[]).filter(isRecord);
  const answers = messages.slice(at + 1).filter((message) => message.role === "tool");
  const ids = new Set(calls.map((call) => call.id).filter((id) => typeof id === "string"));
  const answeredById = new Set(answers.map((message) => message.tool_call_id).filter((id) => typeof id === "string" && ids.has(id)));
  // Answers that name no call answer the calls not answered by id, in order.
  let byPosition = answers.filter((message) => !answeredById.has(message.tool_call_id)).length;
  const open = calls.find((call) => {
    if (answeredById.has(call.id)) return false;
    return byPosition-- <= 0;
  });
  if (!open) return { role: "tool", tool_call_id: SAMPLE_TOOL_CALL.id, name: SAMPLE_TOOL_CALL.function.name, content: "" };
  // {function: {name}} as in OpenAI's format, or a flat {name} that some templates also accept.
  const name = isRecord(open.function) && typeof open.function.name === "string" ? open.function.name : typeof open.name === "string" ? open.name : undefined;
  return {
    role: "tool",
    ...(typeof open.id === "string" ? { tool_call_id: open.id } : {}),
    ...(name !== undefined ? { name } : {}),
    content: "",
  };
}

type Inputs = Pick<Workspace, "messages" | "tools" | "documents" | "vars">;

/** The inputs a scenario sets. Other variables the user set are kept; add_generation_prompt is the scenario's. */
export function scenarioPatch(scenario: Scenario, vars: Record<string, unknown>): Inputs {
  const { messages, tools, documents, ...scenarioVars } = scenario.context;
  const kept = Object.fromEntries(Object.entries(vars).filter(([variable]) => variable !== "add_generation_prompt"));
  return {
    // Copies, so that a message from an example is a new message to the form, not the last one loaded.
    messages: (messages as Message[]).map((message) => ({ ...message })),
    tools: (tools as unknown[] | undefined) ?? null,
    documents: (documents as unknown[] | undefined) ?? null,
    vars: { ...kept, ...scenarioVars },
  };
}

/** The part of a workspace a switch between named templates may change; variables are left alone. */
type Conversation = Pick<Workspace, "messages" | "tools" | "documents">;

const conversationOf = (scenario: Scenario): Conversation => {
  const { messages, tools, documents } = scenarioPatch(scenario, {});
  return { messages, tools, documents };
};

const key = (inputs: Conversation) => JSON.stringify([inputs.messages, inputs.tools, inputs.documents]);

/** Whether two conversations hold the same messages, tools and documents. */
export const sameConversation = (a: Conversation, b: Conversation) => key(a) === key(b);

/** True while the conversation is still the starting sample or one of the examples, unedited. */
export function isExampleInputs(ws: Conversation): boolean {
  const current = key(ws);
  return current === key(defaultWorkspace()) || SCENARIOS.some((scenario) => current === key(conversationOf(scenario)));
}

const scenario = (id: string) => SCENARIOS.find((s) => s.id === id)!;

/**
 * What a named template reads that templates without it do not, by the names
 * models give them: tool_use (which transformers picks when tools are passed)
 * and rag (Command R+'s).
 */
const NEEDS: Record<string, { field: "documents" | "tools"; example: Scenario; sample: unknown; what: string }> = {
  rag: { field: "documents", example: scenario("documents"), sample: SAMPLE_DOCUMENT, what: "a sample document" },
  tool_use: { field: "tools", example: scenario("tools"), sample: WEATHER_TOOL, what: "a sample tool" },
};

/**
 * A switch in the header: the template switched to, the inputs it set (none
 * when the template needed nothing) and what they replaced, so switching away
 * can put them back.
 */
export interface InputsChange {
  to: string;
  applied: Partial<Conversation>;
  previous: Partial<Conversation>;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Fields of a conversation with the right shapes, and nothing else. */
function isConversationPart(value: unknown): value is Partial<Conversation> {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([field, part]) =>
    field === "messages"
      ? Array.isArray(part) && part.every(isRecord)
      : (field === "tools" || field === "documents") && (part === null || Array.isArray(part)),
  );
}

/** A switch record read back from storage, or null when it is not one this version wrote. */
export function parseInputsChange(value: unknown): InputsChange | null {
  if (!isRecord(value) || typeof value.to !== "string") return null;
  const { applied, previous } = value;
  if (!isConversationPart(applied) || !isConversationPart(previous)) return null;
  const fields = (part: object) => Object.keys(part).sort().join();
  return fields(applied) === fields(previous) ? { to: value.to, applied, previous } : null;
}

/**
 * The sample input the named template reads and the conversation lacks, to add
 * to the conversation as it is, or null when it lacks nothing. `what` names
 * the sample ("a sample tool") and `field` the input it goes in.
 */
export function sampleFor(name: string, ws: Conversation): { patch: Partial<Conversation>; what: string; field: "tools" | "documents" } | null {
  const need = NEEDS[name];
  if (!need || ws[need.field] !== null) return null;
  return { patch: { [need.field]: [need.sample] }, what: need.what, field: need.field };
}

/**
 * The samples that templates rendered side by side need added, each with the
 * name of the first template that reads it. Every template then gets them all,
 * so none fails, or differs, only for want of an input.
 */
export function samplesFor(names: readonly (string | undefined)[], ws: Conversation): (NonNullable<ReturnType<typeof sampleFor>> & { name: string })[] {
  const samples = names.flatMap((name) => {
    const sample = name === undefined ? null : sampleFor(name, ws);
    return sample ? [{ ...sample, name: name! }] : [];
  });
  return samples.filter((sample, i) => samples.findIndex((other) => other.field === sample.field) === i);
}

/** A conversation with those samples added. */
export const withSamples = <T extends Conversation>(names: readonly (string | undefined)[], ws: T): T =>
  Object.assign({ ...ws }, ...samplesFor(names, ws).map((sample) => sample.patch));

/** What the named template needs added to this conversation, or null when it needs nothing. */
function fitFor(name: string, ws: Conversation): { patch: Partial<Conversation>; note: string } | null {
  const sample = sampleFor(name, ws);
  if (!sample) return null;
  if (isExampleInputs(ws)) {
    const example = NEEDS[name].example;
    return { patch: conversationOf(example), note: `Loaded the ${example.title} example for the ${name} template` };
  }
  return { patch: sample.patch, note: `Added ${sample.what}, which the ${name} template reads` };
}

/** Whether the conversation still holds what the switch set, so undoing it takes back nothing the user did. */
export const switchUntouched = (last: InputsChange, ws: Conversation) =>
  (Object.keys(last.applied) as (keyof Conversation)[]).every((field) => same(ws[field], last.applied[field]));

/** The samples "Pass a sample" can add: the same ones a switch to tool_use or rag adds. */
export const SAMPLE_INPUTS = { tools: WEATHER_TOOL, documents: SAMPLE_DOCUMENT } as const;

/**
 * The code in a piece of template: what is inside {{ }} and {% %}, with string
 * literals emptied, so that text such as "You can use tools." is not taken for code.
 */
const codeOf = (template: string) =>
  [...template.matchAll(/\{[{%]([\s\S]*?)[}%]\}/g)].map((m) => m[1].replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1/g, "''")).join("\n");

/** Whether the template uses the input as a list or a value: looped over, filtered, indexed, read or passed on, not only tested. */
const usesInput = (field: string, template: string) =>
  new RegExp(`\\bin\\s+${field}\\b|\\b${field}\\s*[|[.]|[(,]\\s*${field}\\s*[),]`).test(codeOf(template));

/**
 * The inputs a failed render was missing: tools or documents the template uses
 * as a list while none are passed, so it got None. Both engines name the None
 * in their message ("'NoneType' object is not iterable", "got NullValue").
 * When the error has a line, the input must be used on that line; otherwise a
 * None from elsewhere (a message's content, a variable) would be blamed on it.
 */
export function noneInputs(failure: { error: string; line?: number }, template: string, ws: Conversation): ("tools" | "documents")[] {
  if (!/NoneType|NullValue/.test(failure.error)) return [];
  const line = failure.line ? template.split("\n")[failure.line - 1] : undefined;
  return (["tools", "documents"] as const).filter((field) => ws[field] === null && usesInput(field, line ?? template));
}

/**
 * Whether a number in valid JSON text would reach Python as another value once
 * parsed here: Python's json reads an integer literal exactly and any other as
 * a float, while the parsed object reaches Python's engine through
 * JSON.stringify. So an integer beyond 2^53 is rounded, a float out of range
 * becomes null, and a whole float below 1e21 (`1.0`, `-0.0`, `2e3`) becomes an
 * integer, which a template's `is float` tells apart.
 */
const changesNumber = (json: string): boolean =>
  [...json.matchAll(/"(?:\\.|[^"\\])*"|-?\d+(\.\d+)?([eE][+-]?\d+)?/g)].some(([token, fraction, exponent]) => {
    if (token[0] === '"') return false;
    const value = Number(token);
    if (fraction === undefined && exponent === undefined) return !Number.isSafeInteger(value);
    return !Number.isFinite(value) || (Number.isInteger(value) && Math.abs(value) < 1e21);
  });

/**
 * The object a string holds when it is a JSON object, as OpenAI clients send a
 * tool call's arguments. Not when a number in it would change on the way to
 * Python, so the parsed arguments would no longer be the ones sent.
 */
function jsonObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) && !changesNumber(value) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** A tool call with its arguments parsed, or the same call when they are not a JSON string. */
function parseCall(call: unknown): unknown {
  if (!isRecord(call)) return call;
  let next = call;
  // {function: {arguments}} as in OpenAI's format, or a flat {arguments} that some templates also accept.
  const nested = isRecord(call.function) ? jsonObject(call.function.arguments) : undefined;
  if (nested) next = { ...next, function: { ...(call.function as Record<string, unknown>), arguments: nested } };
  const flat = jsonObject(call.arguments);
  if (flat) next = { ...next, arguments: flat };
  return next;
}

/**
 * The messages with every assistant tool call's arguments that is a JSON string
 * replaced by the object it holds, or null when there are none. Serving engines
 * do this before rendering (vLLM's `_postprocess_messages`); transformers does
 * not. Unchanged messages, and entries that are not messages, are returned as they are.
 */
export function parseArguments(messages: Message[]): Message[] | null {
  let changed = false;
  const next = messages.map((message) => {
    if (!isRecord(message) || message.role !== "assistant" || !Array.isArray(message.tool_calls)) return message;
    const calls = message.tool_calls.map(parseCall);
    if (calls.every((call, i) => call === (message.tool_calls as unknown[])[i])) return message;
    changed = true;
    return { ...message, tool_calls: calls };
  });
  return changed ? next : null;
}

/**
 * For a render that failed: whether it failed because tool-call arguments are
 * JSON strings where the template expects a dict, that is, whether the same
 * render succeeds with them parsed.
 *
 * Pass the Python engine, which mirrors transformers. transformers passes
 * arguments as they are, which is what the hint says; if it ever parses them
 * itself and transformers_env.py follows, the render no longer fails and the
 * hint is not shown.
 */
export async function fixedByParsingArguments(
  render: (context: RenderContext) => Promise<RenderResult>,
  context: RenderContext,
): Promise<boolean> {
  // Every entry is kept, messages or not, so the render differs from the failed one only in the arguments.
  const messages = Array.isArray(context.messages) ? parseArguments(context.messages as Message[]) : null;
  if (messages === null) return false;
  try {
    return (await render({ ...context, messages })).ok;
  } catch {
    // Parsed arguments the engine could not even take (too deeply nested to serialize) explain nothing.
    return false;
  }
}

/** Why a render failed when fixedByParsingArguments says so. Text in backticks is code. */
export const STRING_ARGUMENTS_HINT =
  "A tool call's `arguments` is a JSON string, as OpenAI clients send it, and this template expects a dict. " +
  `transformers passes it as is (checked against transformers ${TRANSFORMERS_PARITY_VERSION}); vLLM parses it before rendering.`;

/**
 * The input change for switching from the template named `from` to the one
 * named `name`. `note` is null when the conversation stays as it is.
 *
 * 1. If the user came to `from` through the header (`last`), what that switch set
 *    is put back as it was, unless the user has changed it since:
 *    default → tool_use → default ends where it started. Inputs that did not come
 *    from a switch are the user's, and stay.
 * 2. If `name` reads documents or tools and none are passed, an unedited example
 *    is swapped for the matching one, and a conversation the user wrote gets
 *    only the missing input.
 *
 * `change` is what to pass as `last` on the next switch. Only the last switch is
 * remembered. Switching back to the template an untouched switch was for keeps
 * that switch, so it can still be undone. (Opening a model undoes and forgets it
 * first: see the store's `openBundle`.)
 */
export function inputsForTemplate(
  name: string,
  ws: Conversation,
  last: InputsChange | null = null,
  from?: string,
): { patch: Partial<Conversation>; note: string | null; change: InputsChange } {
  const untouched = last !== null && switchUntouched(last, ws);
  const undone = untouched && last.to === from ? last : null;
  const restore = undone?.previous ?? {};
  const base = { ...ws, ...restore };
  const fit = fitFor(name, base);
  const applied = fit?.patch ?? {};
  // Say what was put back, unless what this template needs replaces all of it.
  const restored =
    undone && Object.keys(restore).some((field) => !(field in applied)) ? `Restored the inputs from before you switched to ${undone.to}` : null;
  return {
    patch: { ...restore, ...applied },
    note: restored && fit ? `${restored} and ${fit.note[0].toLowerCase()}${fit.note.slice(1)}` : (fit?.note ?? restored),
    change:
      !fit && untouched && last.to === name
        ? last
        : {
            to: name,
            applied,
            previous: Object.fromEntries((Object.keys(applied) as (keyof Conversation)[]).map((field) => [field, base[field]])),
          },
  };
}
