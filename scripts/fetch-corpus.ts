/**
 * Downloads the chat templates of popular models into tests/corpus/.cache, for
 * the corpus tests. Templates stay out of git because each model repo has its
 * own licence. Run with `pnpm corpus`; already-downloaded models are skipped.
 */
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseModelInfo } from "../src/core/hub";

const MODELS = [
  "Qwen/Qwen3-8B",
  "Qwen/Qwen2.5-7B-Instruct",
  "Qwen/QwQ-32B",
  "Qwen/Qwen2.5-VL-7B-Instruct",
  "meta-llama/Llama-3.1-8B-Instruct",
  "meta-llama/Llama-3.2-3B-Instruct",
  "meta-llama/Llama-3.3-70B-Instruct",
  "meta-llama/Llama-4-Scout-17B-16E-Instruct",
  "mistralai/Mistral-7B-Instruct-v0.3",
  "mistralai/Mistral-Nemo-Instruct-2407",
  "mistralai/Mistral-Small-3.1-24B-Instruct-2503",
  "google/gemma-2-9b-it",
  "google/gemma-3-4b-it",
  "google/gemma-3n-E4B-it",
  "microsoft/phi-4",
  "microsoft/Phi-4-mini-instruct",
  "microsoft/Phi-3.5-mini-instruct",
  "deepseek-ai/DeepSeek-R1",
  "deepseek-ai/DeepSeek-V3",
  "deepseek-ai/deepseek-coder-6.7b-instruct",
  "openai/gpt-oss-20b",
  "HuggingFaceTB/SmolLM3-3B",
  "HuggingFaceTB/SmolLM2-1.7B-Instruct",
  "HuggingFaceTB/SmolVLM2-2.2B-Instruct",
  "CohereLabs/c4ai-command-r-plus-08-2024",
  "NousResearch/Hermes-3-Llama-3.1-8B",
  "ibm-granite/granite-3.3-8b-instruct",
  "moonshotai/Kimi-K2-Instruct",
  "zai-org/GLM-4.5",
  "HuggingFaceH4/zephyr-7b-beta",
  "TinyLlama/TinyLlama-1.1B-Chat-v1.0",
  "tiiuae/Falcon3-7B-Instruct",
  "LiquidAI/LFM2-1.2B",
  "01-ai/Yi-1.5-9B-Chat",
  "internlm/internlm3-8b-instruct",
  "allenai/OLMo-2-1124-7B-Instruct",
  "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16",
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16",
  "Qwen/Qwen3.8-27B",
  "mistralai/Mistral-Large-4-1T-A52B",
  "google/gemma-4-31B-it",
  "deepseek-ai/DeepSeek-V4.1-Flash",
  "zai-org/GLM-5.3",
  "zai-org/GLM-5.3-Flash",
  "moonshotai/Kimi-K2.6",
  "MiniMaxAI/MiniMax-M3",
  "CohereLabs/command-a-plus-05-2026-bf16",
  "ibm-granite/granite-4.2-8b",
  "NousResearch/Hermes-4.3-36B",
  "LiquidAI/LFM3-1.7B",
  "allenai/Olmo-3-7B-Think",
];

const DIR = fileURLToPath(new URL("../tests/corpus/.cache/", import.meta.url));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

await mkdir(DIR, { recursive: true });
let fetched = 0;
for (const id of MODELS) {
  const file = `${DIR}${id.replace("/", "__")}.json`;
  if (existsSync(file)) continue;
  for (let attempt = 0; attempt < 6; attempt++) {
    const response = await fetch(`https://huggingface.co/api/models/${id}?expand[]=config&expand[]=gguf&expand[]=siblings`);
    const info = await response.json().catch(() => ({}));
    if (response.status === 429 || info.retryAfter) {
      await sleep((Number(info.retryAfter) || 20) * 1000 + 1000);
      continue;
    }
    if (!response.ok) {
      console.warn(`skip ${id}: HTTP ${response.status}`);
      break;
    }
    const bundle = parseModelInfo(info);
    if (!bundle.templates.length) {
      console.warn(`skip ${id}: no chat template`);
      break;
    }
    await writeFile(file, JSON.stringify({ id, templates: bundle.templates, specialTokens: bundle.specialTokens }, null, 1));
    console.log(`saved ${id} (${bundle.templates.map((t) => t.name).join(", ")})`);
    fetched++;
    break;
  }
  await sleep(1500);
}
console.log(`done: ${fetched} new`);
