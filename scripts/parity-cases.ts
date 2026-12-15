/**
 * Prints the corpus as render cases (one JSON object per line) for
 * `scripts/parity_transformers.py`: every template, every scenario, plus one
 * `continue_final_message` case and one case with tool-call arguments as a JSON
 * string per template.
 *
 * The string-arguments cases hold jinjr's hint to account: it says transformers
 * passes such arguments as they are (src/core/examples.ts, STRING_ARGUMENTS_HINT).
 * If transformers starts parsing them, these cases stop matching.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SCENARIOS } from "../src/core/analyze/scenarios";
import type { NamedTemplate } from "../src/core/hub";
import type { Message } from "../src/core/workspace";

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
/** The messages with every tool call's arguments as a JSON string, the way OpenAI clients send them. */
const stringArguments = (messages: Message[]): Message[] =>
  messages.map((message) =>
    Array.isArray(message.tool_calls)
      ? {
          ...message,
          tool_calls: message.tool_calls.map((call: { function: { arguments: unknown } }) => ({
            ...call,
            function: { ...call.function, arguments: JSON.stringify(call.function.arguments) },
          })),
        }
      : message,
  );
const toolCall = SCENARIOS.find((s) => s.id === "tool_call")!;
const toolCallStrings = { ...toolCall.context, messages: stringArguments(toolCall.context.messages as Message[]) };

// A template that iterates the arguments as a dict: transformers 5.27 raises on a string.
const ITERATES_ARGUMENTS =
  "{%- for m in messages %}{%- for c in m.tool_calls or [] %}{%- for k, v in c.function.arguments | items %}{{ k }}={{ v }}{%- endfor %}{%- endfor %}{%- endfor %}";

// Printed only once every corpus file has been read, and only if they hold a template: the fixed
// case alone, or the cases of the files before a broken one, must not let parity pass.
const cases: unknown[] = [];
for (const file of readdirSync(DIR).filter((f) => f.endsWith(".json")).sort()) {
  const entry: Entry = JSON.parse(readFileSync(DIR + file, "utf8"));
  for (const { name, template } of entry.templates) {
    // A template without text would be compared as two identical KeyErrors, testing nothing.
    if (typeof template !== "string" || !template) throw new Error(`${file}: template ${name} has no text; run \`pnpm corpus\` again`);
    for (const scenario of SCENARIOS) {
      const context = { ...entry.specialTokens, ...scenario.context };
      cases.push({ id: `${entry.id}/${name}/${scenario.id}`, template, context });
    }
    const training = SCENARIOS.find((s) => s.id === "training");
    if (training) {
      const context = { ...entry.specialTokens, ...training.context, add_generation_prompt: false };
      cases.push({ id: `${entry.id}/${name}/continue_final`, template, context, continue_final_message: true });
    }
    cases.push({ id: `${entry.id}/${name}/string_arguments`, template, context: { ...entry.specialTokens, ...toolCallStrings } });
  }
}
if (!cases.length) {
  console.error("The corpus holds no templates: run `pnpm corpus` again.");
  process.exit(1);
}
cases.push({ id: "fixed/iterates_arguments/string_arguments", template: ITERATES_ARGUMENTS, context: toolCallStrings });
for (const item of cases) console.log(JSON.stringify(item));
