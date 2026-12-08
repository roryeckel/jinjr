import { describe, expect, it } from "vitest";
import { checkPrefixStability } from "../src/core/analyze/prefix";
import { hfEngine } from "./helpers/engines";

const messages = [
  { role: "user", content: "Hi" },
  { role: "assistant", content: "Hello!", reasoning_content: "A greeting." },
  { role: "user", content: "Bye" },
];
const check = (template: string) =>
  checkPrefixStability((context) => hfEngine.render(template, context), { messages, add_generation_prompt: true });

const TURN = "<|{{ m.role }}|>{{ m.content }}<|end|>";

describe("prefix stability", () => {
  it("passes a template that never changes what it already wrote", async () => {
    const report = await check(`{% for m in messages %}${TURN}{% endfor %}{% if add_generation_prompt %}<|assistant|>{% endif %}`);
    expect(report.checks.map((c) => c.kind)).toEqual(["prompt", "reply"]);
    expect(report.checks.every((c) => c.stable)).toBe(true);
  });

  it("catches a generation prompt that differs from the real assistant header", async () => {
    const report = await check(`{% for m in messages %}${TURN}{% endfor %}{% if add_generation_prompt %}<|bot|>{% endif %}`);
    const prompt = report.checks.find((c) => c.kind === "prompt")!;
    expect(prompt.stable).toBe(false);
    expect(prompt.prompt.slice(prompt.divergesAt)).toBe("bot|>");
  });

  it("catches reasoning that is dropped once a turn is history", async () => {
    const report = await check(
      `{% for m in messages %}<|{{ m.role }}|>{% if m.reasoning_content and loop.last %}<think>{{ m.reasoning_content }}</think>{% endif %}{{ m.content }}<|end|>{% endfor %}{% if add_generation_prompt %}<|assistant|>{% endif %}`,
    );
    expect(report.checks.find((c) => c.kind === "prompt")!.stable).toBe(true);
    const reply = report.checks.find((c) => c.kind === "reply")!;
    expect(reply.stable).toBe(false);
    expect(reply.prompt.slice(reply.divergesAt)).toMatch(/^<think>/);
  });

  it("has nothing to say without an assistant turn", async () => {
    const report = await checkPrefixStability((context) => hfEngine.render(TURN, context), { messages: messages.slice(0, 1) });
    expect(report.checks).toEqual([]);
    expect(report.note).toBeTruthy();
  });
});
