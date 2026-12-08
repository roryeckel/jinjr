/**
 * Minimal OpenRouter client. The key stays in the browser's local storage and
 * is sent only to openrouter.ai.
 */
import type { Message } from "../core/workspace";

const API = "https://openrouter.ai/api/v1";

export interface OpenRouterModel {
  id: string;
  name: string;
  /** Hugging Face repo of open-weight models, when OpenRouter knows it. */
  hugging_face_id?: string | null;
  context_length?: number;
}

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ChatReply {
  message: Message;
  finishReason?: string;
  usage?: Usage;
  provider?: string;
  model?: string;
}

let models: Promise<OpenRouterModel[]> | null = null;

export function listModels(): Promise<OpenRouterModel[]> {
  models ??= fetch(`${API}/models`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`OpenRouter answered ${r.status}`))))
    .then((json) => (json.data as OpenRouterModel[]).sort((a, b) => a.id.localeCompare(b.id)));
  models.catch(() => (models = null));
  return models;
}

async function post(path: string, key: string, body: unknown): Promise<any> {
  const response = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "jinjr" },
    body: JSON.stringify(body),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || json?.error) {
    throw new Error(json?.error?.message ?? `OpenRouter answered ${response.status}`);
  }
  return json;
}

/** Workspace messages use dict arguments (the transformers convention); the API wants JSON strings. */
export function toApiMessages(messages: Message[]): unknown[] {
  return messages.map((message) => {
    const { reasoning_content: _reasoning, ...rest } = message;
    if (Array.isArray(rest.tool_calls)) {
      rest.tool_calls = rest.tool_calls.map((call: any) => ({
        ...call,
        type: call.type ?? "function",
        function: {
          ...call.function,
          arguments: typeof call.function?.arguments === "string" ? call.function.arguments : JSON.stringify(call.function?.arguments ?? {}),
        },
      }));
    }
    return rest;
  });
}

/** Turns an API reply into a message a chat template can render. */
export function fromApiMessage(message: any): Message {
  const result: Message = { role: "assistant", content: message.content ?? "" };
  const reasoning = message.reasoning ?? message.reasoning_content;
  if (typeof reasoning === "string" && reasoning) result.reasoning_content = reasoning;
  if (Array.isArray(message.tool_calls) && message.tool_calls.length) {
    result.tool_calls = message.tool_calls.map((call: any) => {
      let args = call.function?.arguments;
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          // leave malformed arguments as the model wrote them
        }
      }
      return { id: call.id, type: "function", function: { name: call.function?.name, arguments: args } };
    });
  }
  return result;
}

export async function chat(key: string, model: string, messages: Message[], tools: unknown[] | null): Promise<ChatReply> {
  const json = await post("/chat/completions", key, {
    model,
    messages: toApiMessages(messages),
    ...(tools?.length ? { tools } : {}),
    max_tokens: 1024,
  });
  const choice = json.choices?.[0];
  if (!choice) throw new Error("OpenRouter returned no choices.");
  return {
    message: fromApiMessage(choice.message ?? {}),
    finishReason: choice.finish_reason,
    usage: json.usage,
    provider: json.provider,
    model: json.model,
  };
}

/** Sends an already-rendered prompt. Not every provider accepts raw prompts. */
export async function complete(key: string, model: string, prompt: string): Promise<{ text: string; usage?: Usage; provider?: string }> {
  const json = await post("/completions", key, { model, prompt, max_tokens: 512 });
  return { text: json.choices?.[0]?.text ?? "", usage: json.usage, provider: json.provider };
}
