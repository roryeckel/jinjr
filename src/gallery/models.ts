/** Well-known models whose chat templates are worth reading. Templates are fetched from the Hub on demand. */
export interface GalleryModel {
  repo: string;
  title: string;
  note: string;
}

export const GALLERY: GalleryModel[] = [
  { repo: "Qwen/Qwen3-8B", title: "Qwen3", note: "ChatML with tools and an enable_thinking switch; drops reasoning from earlier turns." },
  { repo: "meta-llama/Llama-3.1-8B-Instruct", title: "Llama 3.1", note: "Header tokens, a date line, built-in tools and tools_in_user_message." },
  { repo: "mistralai/Mistral-7B-Instruct-v0.3", title: "Mistral 7B v0.3", note: "[INST] blocks, strict user/assistant alternation, tool calls." },
  { repo: "google/gemma-3-4b-it", title: "Gemma 3", note: "Turn markers; the system prompt is folded into the first user turn." },
  { repo: "microsoft/Phi-4-mini-instruct", title: "Phi-4 mini", note: "Compact <|role|> … <|end|> format with tools in the system turn." },
  { repo: "deepseek-ai/DeepSeek-R1", title: "DeepSeek R1", note: "Full-width token delimiters; strips <think> blocks from history." },
  { repo: "openai/gpt-oss-20b", title: "gpt-oss", note: "The Harmony format: channels, a developer role, reasoning_effort." },
  { repo: "HuggingFaceTB/SmolLM3-3B", title: "SmolLM3", note: "Thinking modes plus XML-style and Python-style tool calling." },
  { repo: "CohereLabs/c4ai-command-r-plus-08-2024", title: "Command R+", note: "Three named templates: default, tool_use and rag." },
  { repo: "NousResearch/Hermes-3-Llama-3.1-8B", title: "Hermes 3", note: "ChatML with a separate tool_use template." },
  { repo: "ibm-granite/granite-3.3-8b-instruct", title: "Granite 3.3", note: "Documents for RAG, a thinking flag and controls in the system turn." },
  { repo: "HuggingFaceH4/zephyr-7b-beta", title: "Zephyr", note: "A tiny classic: a good first template to read." },
];
