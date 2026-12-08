/**
 * Prints the corpus as render cases (one JSON object per line) for
 * `scripts/parity_transformers.py`: every template, every scenario, plus one
 * `continue_final_message` case per template.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SCENARIOS } from "../src/core/analyze/scenarios";
import type { NamedTemplate } from "../src/core/hub";

const DIR = fileURLToPath(new URL("../tests/corpus/.cache/", import.meta.url));
interface Entry {
  id: string;
  templates: NamedTemplate[];
  specialTokens: Record<string, string>;
}
if (!existsSync(DIR)) {
  console.error("No corpus yet: run `pnpm corpus` first.");
  process.exit(1);
}
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
  const entry: Entry = JSON.parse(readFileSync(DIR + file, "utf8"));
  for (const { name, template } of entry.templates) {
    for (const scenario of SCENARIOS) {
      const context = { ...entry.specialTokens, ...scenario.context };
      console.log(JSON.stringify({ id: `${entry.id}/${name}/${scenario.id}`, template, context }));
    }
    const training = SCENARIOS.find((s) => s.id === "training");
    if (training) {
      const context = { ...entry.specialTokens, ...training.context, add_generation_prompt: false };
      console.log(JSON.stringify({ id: `${entry.id}/${name}/continue_final`, template, context, continue_final_message: true }));
    }
  }
}
