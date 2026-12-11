/**
 * Well-known models whose chat templates are worth reading, grouped by family
 * (newest first within a family). Templates are fetched from the Hub on demand.
 */
export interface GalleryModel {
  repo: string;
  title: string;
  note: string;
}

export interface GalleryFamily {
  id: string;
  title: string;
  models: GalleryModel[];
}

export const GALLERY: GalleryFamily[] = [
  {
    id: "nemotron",
    title: "NVIDIA Nemotron",
    models: [
      { repo: "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16", title: "Nemotron 3 Ultra", note: "ChatML with <think> and tool calls; truncate_history_thinking, and medium_effort appends a reasoning-effort hint to the last user turn." },
      { repo: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16", title: "Nemotron 3 Nano", note: "Ultra's template without the effort switch and with different whitespace around </think>: worth diffing against it." },
    ],
  },
  {
    id: "qwen",
    title: "Qwen",
    models: [
      { repo: "Qwen/Qwen3.8-Flash-Next", title: "Qwen3.8 Flash Next", note: "The same template as Qwen3.8 27B, character for character." },
      { repo: "Qwen/Qwen3.8-27B", title: "Qwen3.8", note: "Adds reasoning_effort (xhigh, medium, low), preserve_thinking, and image and video placeholders." },
      { repo: "Qwen/Qwen3-8B", title: "Qwen3", note: "ChatML with tools and an enable_thinking switch; drops reasoning from earlier turns." },
    ],
  },
  {
    id: "llama",
    title: "Llama",
    models: [
      { repo: "meta-llama/Llama-3.1-8B-Instruct", title: "Llama 3.1", note: "Header tokens, a date line, built-in tools and tools_in_user_message." },
    ],
  },
  {
    id: "mistral",
    title: "Mistral",
    models: [
      { repo: "mistralai/Mistral-Large-4-1T-A52B", title: "Mistral Large 4", note: "[SYSTEM_PROMPT], [MODEL_SETTINGS] carrying reasoning_effort, [THINK] blocks; developer is treated as system." },
      { repo: "mistralai/Mistral-7B-Instruct-v0.3", title: "Mistral 7B v0.3", note: "[INST] blocks, strict user/assistant alternation, tool calls." },
    ],
  },
  {
    id: "gemma",
    title: "Gemma",
    models: [
      { repo: "google/gemma-4-31B-it", title: "Gemma 4", note: "A new <|turn> format with a real system/developer turn, <|channel>thought reasoning and dedicated tool tokens." },
      { repo: "google/gemma-3-4b-it", title: "Gemma 3", note: "Turn markers; the system prompt is folded into the first user turn." },
    ],
  },
  {
    id: "deepseek",
    title: "DeepSeek",
    models: [
      { repo: "deepseek-ai/DeepSeek-V4.1-Flash", title: "DeepSeek V4.1 Flash", note: "thinking_mode (thinking or chat) and a reasoning_effort that takes a word or a number from 1 to 100." },
      { repo: "deepseek-ai/DeepSeek-R1", title: "DeepSeek R1", note: "Full-width token delimiters; strips <think> blocks from history." },
    ],
  },
  {
    id: "openai",
    title: "OpenAI",
    models: [
      { repo: "openai/gpt-oss-20b", title: "gpt-oss", note: "The Harmony format: channels, a developer role, reasoning_effort." },
    ],
  },
  {
    id: "phi",
    title: "Phi",
    models: [
      { repo: "microsoft/Phi-4-mini-instruct", title: "Phi-4 mini", note: "Compact <|role|> … <|end|> format with tools in the system turn." },
    ],
  },
  {
    id: "glm",
    title: "Z.ai GLM",
    models: [
      { repo: "zai-org/GLM-5.3", title: "GLM-5.3", note: "<arg_key>/<arg_value> tool calls, clear_thinking and reasoning_effort; text-only, so images and audio become a <reminder>." },
      { repo: "zai-org/GLM-5.3-Flash", title: "GLM-5.3 Flash", note: "GLM-5.3's template made multimodal: macros write image, video and audio tokens. Diff it against 5.3." },
    ],
  },
  {
    id: "kimi",
    title: "Moonshot Kimi",
    models: [
      { repo: "moonshotai/Kimi-K2.6", title: "Kimi K2.6", note: "<|im_user|>name<|im_middle|> role headers, a tool-call section with its own tokens, and preserve_thinking." },
    ],
  },
  {
    id: "minimax",
    title: "MiniMax",
    models: [
      { repo: "MiniMaxAI/MiniMax-M3", title: "MiniMax-M3", note: "Its own special tokens set in the template, tool arguments rendered as XML, and a three-way thinking_mode." },
    ],
  },
  {
    id: "cohere",
    title: "Cohere",
    models: [
      { repo: "CohereLabs/command-a-plus-05-2026-bf16", title: "Command A+", note: "Documents, a developer instruction, reasoning_effort and START/END_THINKING spans." },
      { repo: "CohereLabs/c4ai-command-r-plus-08-2024", title: "Command R+", note: "Three named templates: default, tool_use and rag." },
    ],
  },
  {
    id: "granite",
    title: "IBM Granite",
    models: [
      { repo: "ibm-granite/granite-4.2-8b", title: "Granite 4.2", note: "ChatML with enable_thinking, reasoning_effort, truncate_history_thinking and deferred tools." },
      { repo: "ibm-granite/granite-3.3-8b-instruct", title: "Granite 3.3", note: "Documents for RAG, a thinking flag and controls in the system turn." },
    ],
  },
  {
    id: "hermes",
    title: "Nous Hermes",
    models: [
      { repo: "NousResearch/Hermes-4.3-36B", title: "Hermes 4.3", note: "Llama 3 headers with <tool_call> tools, a thinking switch and keep_cots." },
      { repo: "NousResearch/Hermes-3-Llama-3.1-8B", title: "Hermes 3", note: "ChatML with a separate tool_use template." },
    ],
  },
  {
    id: "lfm",
    title: "Liquid LFM",
    models: [
      { repo: "LiquidAI/LFM3-1.7B", title: "LFM3", note: "Thinking on by default, vision placeholders, and deferred tools announced in <additional_tools>." },
    ],
  },
  {
    id: "huggingface",
    title: "Hugging Face",
    models: [
      { repo: "HuggingFaceTB/SmolLM3-3B", title: "SmolLM3", note: "Thinking modes plus XML-style and Python-style tool calling." },
      { repo: "HuggingFaceH4/zephyr-7b-beta", title: "Zephyr", note: "A tiny classic: a good first template to read." },
    ],
  },
  {
    id: "olmo",
    title: "Ai2 OLMo",
    models: [
      { repo: "allenai/Olmo-3-7B-Think", title: "Olmo 3 Think", note: "A short one-line template: a default system prompt, functions, and a generation prompt that opens <think>." },
    ],
  },
];
