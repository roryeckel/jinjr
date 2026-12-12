import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTokenizer } from "../src/tokenizer/tokenize";

afterEach(() => vi.unstubAllGlobals());

describe("loading a gated model's tokenizer", () => {
  it("sends the token, and does not ask for one when the Hub turned it away", async () => {
    const reason = "Access to model acme/gated is restricted and you are not in the authorized list.";
    const sent: (string | null)[] = [];
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get("authorization"));
      return new Response("", { status: 403, headers: { "X-Error-Message": reason } });
    });
    const failure = (await loadTokenizer("acme/gated", "main", "hf_abc").catch((err: unknown) => err)) as Error;
    expect(sent).toContain("Bearer hf_abc");
    expect(failure.message).not.toMatch(/Add a Hugging Face token/);
    expect(failure.message).toContain(reason);
  });

  it("asks for a token when none was sent", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 401 }));
    await expect(loadTokenizer("acme/gated-too")).rejects.toThrow(/Add a Hugging Face token/);
  });
});
