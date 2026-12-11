/**
 * Standard conversations for probing what a chat template supports.
 *
 * Every scenario carries "probes": distinctive strings from its inputs. If a
 * template renders without error but a probe is missing from the output, the
 * template silently dropped that input (a system prompt, a tool result, …).
 */
import type { RenderContext } from "../../engines/types";

export interface Probe {
  label: string;
  text: string;
}

export interface Scenario {
  id: string;
  title: string;
  /** What this scenario tests, in one sentence. */
  description: string;
  context: RenderContext;
  probes: Probe[];
  /** Matches the output when the template printed an input as raw data instead of formatting it. */
  raw?: RegExp;
}

const SYSTEM = "You are Sparrow, a terse assistant.";
const USER_1 = "What's the weather in Lisbon?";
const ASSISTANT_1 = "Sunny, around 24 degrees.";
const USER_2 = "And tomorrow?";
const REASONING = "They asked about Lisbon; I should check the forecast.";
/** "cloudless" is in no template's own text, so finding it shows the result was printed. */
const TOOL_RESULT = "{\"temp_c\": 24, \"sky\": \"cloudless\"}";

export const WEATHER_TOOL = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Get the current weather for a city.",
    parameters: {
      type: "object",
      properties: {
        city: { type: "string", description: "City name" },
        unit: { type: "string", enum: ["celsius", "fahrenheit"], description: "Temperature unit" },
      },
      required: ["city"],
    },
  },
};

export const SAMPLE_DOCUMENT = { doc_id: 1, title: "Lisbon forecast", text: "Clear skies all week in Lisbon." };

/** Mistral's templates accept only ids of nine letters and digits, as its API makes them. */
export const SAMPLE_TOOL_CALL_ID = "9Ae3bDc2F";

/**
 * The sample call. Its argument, "Lisboa", is written nowhere else in the
 * sample conversation, so finding it in the output shows the call was printed.
 */
export const SAMPLE_TOOL_CALL = {
  id: SAMPLE_TOOL_CALL_ID,
  type: "function",
  function: { name: "get_weather", arguments: { city: "Lisboa" } },
};

const user = (content: unknown) => ({ role: "user", content });
const assistant = (content: string, extra: object = {}) => ({ role: "assistant", content, ...extra });

export const SCENARIOS: Scenario[] = [
  {
    id: "single",
    title: "Single user turn",
    description: "One user message, then the model is asked to reply.",
    context: { messages: [user(USER_1)], add_generation_prompt: true },
    probes: [{ label: "user message", text: USER_1 }],
  },
  {
    id: "system",
    title: "System prompt",
    description: "A system message before the first user turn.",
    context: { messages: [{ role: "system", content: SYSTEM }, user(USER_1)], add_generation_prompt: true },
    probes: [
      { label: "system prompt", text: SYSTEM },
      { label: "user message", text: USER_1 },
    ],
  },
  {
    id: "multi_turn",
    title: "Multi-turn",
    description: "User, assistant, user: earlier turns must be kept.",
    context: { messages: [user(USER_1), assistant(ASSISTANT_1), user(USER_2)], add_generation_prompt: true },
    probes: [
      { label: "first user message", text: USER_1 },
      { label: "assistant reply", text: ASSISTANT_1 },
      { label: "second user message", text: USER_2 },
    ],
  },
  {
    id: "training",
    title: "Ends with assistant",
    description: "A finished conversation with no generation prompt, as used for fine-tuning.",
    context: { messages: [user(USER_1), assistant(ASSISTANT_1)], add_generation_prompt: false },
    probes: [{ label: "assistant reply", text: ASSISTANT_1 }],
  },
  {
    id: "consecutive_user",
    title: "Two user turns in a row",
    description: "Some templates insist that user and assistant turns alternate.",
    context: { messages: [user(USER_1), user(USER_2)], add_generation_prompt: true },
    probes: [
      { label: "first user message", text: USER_1 },
      { label: "second user message", text: USER_2 },
    ],
  },
  {
    id: "tools",
    title: "Tool definitions",
    description: "A list of tools the model may call is passed alongside the messages.",
    context: { messages: [user(USER_1)], tools: [WEATHER_TOOL], add_generation_prompt: true },
    probes: [
      { label: "tool name", text: "get_weather" },
      { label: "user message", text: USER_1 },
    ],
  },
  {
    id: "tool_call",
    title: "Tool call and result",
    description: "The assistant calls a tool, and a tool message carries the result back.",
    context: {
      messages: [
        user(USER_1),
        assistant("", { tool_calls: [SAMPLE_TOOL_CALL] }),
        { role: "tool", tool_call_id: SAMPLE_TOOL_CALL_ID, name: "get_weather", content: TOOL_RESULT },
      ],
      tools: [WEATHER_TOOL],
      add_generation_prompt: true,
    },
    probes: [
      { label: "tool call arguments", text: "Lisboa" },
      { label: "tool result", text: "cloudless" },
    ],
  },
  {
    id: "reasoning",
    title: "Reasoning in history",
    description: "An earlier assistant turn has reasoning_content; many templates drop it from history.",
    context: {
      messages: [user(USER_1), assistant(ASSISTANT_1, { reasoning_content: REASONING }), user(USER_2)],
      add_generation_prompt: true,
    },
    probes: [
      { label: "earlier reasoning", text: REASONING },
      { label: "assistant reply", text: ASSISTANT_1 },
    ],
  },
  {
    id: "multimodal",
    title: "Content as parts",
    description: "Message content is a list of parts (image + text) instead of a string.",
    context: {
      messages: [user([{ type: "image" }, { type: "text", text: USER_1 }])],
      add_generation_prompt: true,
    },
    probes: [{ label: "text part", text: USER_1 }],
    // The list of parts printed as it is: {"type": "image"} in JSON or {'type': 'image'} from Python.
    raw: /['"]type['"]\s*:\s*['"]image['"]/,
  },
  {
    id: "documents",
    title: "Documents (RAG)",
    description: "Documents are passed for retrieval-augmented generation.",
    context: {
      messages: [user(USER_1)],
      documents: [SAMPLE_DOCUMENT],
      add_generation_prompt: true,
    },
    probes: [{ label: "document text", text: "Clear skies all week" }],
  },
];

export type ScenarioOutcome =
  | { status: "ok"; output: string }
  | { status: "dropped"; output: string; missing: string[] }
  /** Rendered, but the template printed an input as raw data, such as the list of content parts. */
  | { status: "stringified"; output: string }
  | { status: "error"; error: string }
  | { status: "unavailable" };

/** Probes may be re-encoded by the template (JSON-escaped, for instance), so compare loosely. */
function appears(output: string, text: string): boolean {
  if (output.includes(text)) return true;
  const escaped = JSON.stringify(text).slice(1, -1);
  return output.includes(escaped) || output.includes(text.replace(/'/g, "\\'"));
}

export function judge(scenario: Scenario, result: { ok: true; output: string } | { ok: false; error: string }): ScenarioOutcome {
  if (!result.ok) return { status: "error", error: result.error };
  if (scenario.raw?.test(result.output)) return { status: "stringified", output: result.output };
  const missing = scenario.probes.filter((p) => !appears(result.output, p.text)).map((p) => p.label);
  return missing.length ? { status: "dropped", output: result.output, missing } : { status: "ok", output: result.output };
}
