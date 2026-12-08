/**
 * Prefix stability: is the text the model saw (and wrote) at an earlier turn
 * still an exact prefix of the prompt for a later turn?
 *
 * Two things are compared with the full conversation for every assistant turn:
 * the prompt that produced it ("prompt"), and the conversation as it stood
 * right after the model replied ("reply").
 *
 * Inference servers reuse work (the KV cache, provider prompt caching) only for
 * an unchanged prefix. Templates that rewrite history, for example by dropping
 * the reasoning of earlier assistant turns, lose that reuse from the point
 * where the text first changes.
 */
import type { RenderContext, RenderResult } from "../../engines/types";

export interface PrefixCheck {
  /**
   * prompt: messages before the turn, with a generation prompt.
   * reply: messages up to and including the turn, as the template renders them
   * while that reply is still the newest message.
   */
  kind: "prompt" | "reply";
  /** Index of the assistant message that was generated from `prompt`. */
  turn: number;
  /** The earlier render that should be a prefix of `later`. */
  prompt: string;
  /** The full conversation rendered later. */
  later: string;
  stable: boolean;
  /** First offset where the two differ; equals prompt.length when stable. */
  divergesAt: number;
}

export interface PrefixReport {
  checks: PrefixCheck[];
  /** Set when the conversation cannot be checked. */
  note?: string;
}

function commonPrefix(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

export async function checkPrefixStability(
  render: (context: RenderContext) => Promise<RenderResult>,
  context: RenderContext,
): Promise<PrefixReport> {
  const messages = Array.isArray(context.messages) ? (context.messages as { role?: string }[]) : [];
  const turns = messages.map((m, i) => (m?.role === "assistant" ? i : -1)).filter((i) => i > 0);
  if (!turns.length) {
    return { checks: [], note: "Add an assistant message after a user message to check this." };
  }
  const full = await render(context);
  if (!full.ok) return { checks: [], note: "The conversation does not render, so there is nothing to compare." };

  const checks: PrefixCheck[] = [];
  for (const turn of turns) {
    const earlier = await render({ ...context, messages: messages.slice(0, turn), add_generation_prompt: true });
    if (!earlier.ok) continue;
    const divergesAt = commonPrefix(earlier.output, full.output);
    checks.push({
      kind: "prompt",
      turn,
      prompt: earlier.output,
      later: full.output,
      stable: divergesAt === earlier.output.length,
      divergesAt,
    });
  }
  // Only turns that later became history can have been rewritten.
  for (const turn of turns.filter((t) => t < messages.length - 1)) {
    const replied = await render({ ...context, messages: messages.slice(0, turn + 1), add_generation_prompt: false });
    if (!replied.ok) continue;
    const divergesAt = commonPrefix(replied.output, full.output);
    checks.push({
      kind: "reply",
      turn,
      prompt: replied.output,
      later: full.output,
      stable: divergesAt === replied.output.length,
      divergesAt,
    });
  }
  return { checks };
}
