/**
 * Prefix stability: is the prompt the model saw at an earlier turn still an
 * exact prefix of the prompt for a later turn?
 *
 * Inference servers reuse work (the KV cache, provider prompt caching) only for
 * an unchanged prefix. Templates that rewrite history, for example by dropping
 * the reasoning of earlier assistant turns, lose that reuse from the point
 * where the text first changes.
 */
import type { RenderContext, RenderResult } from "../../engines/types";

export interface PrefixCheck {
  /** Index of the assistant message that was generated from `prompt`. */
  turn: number;
  /** Prompt used to generate that turn: messages before it, with a generation prompt. */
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
      turn,
      prompt: earlier.output,
      later: full.output,
      stable: divergesAt === earlier.output.length,
      divergesAt,
    });
  }
  return { checks };
}
