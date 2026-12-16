import { describe, expect, it } from "vitest";
import { isHubUrl } from "../src/core/gguf";
import { HubError, importFromHub, maybeUnescape, parseTemplateFile, refusalMessage } from "../src/core/hub";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const status = (code: number) => new Response("", { status: code });

/** A stand-in for the Hub: answers by URL, and records what was asked. */
function fakeHub(routes: Record<string, () => Response>) {
  const asked: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    asked.push(url);
    const match = Object.keys(routes).find((part) => url.includes(part));
    return match ? routes[match]() : status(404);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

describe("pasted and uploaded templates", () => {
  const escaped = String.raw`{% for m in messages %}{{ \"<\" + m.role + \">\\n\" }}{% endfor %}`;
  const real = String.raw`{% for m in messages %}{{ "{\"role\": \"" ~ m.role ~ "\"}\n" }}{% endfor %}`;

  it("decodes a JSON string literal", () => {
    expect(maybeUnescape(JSON.stringify("{{ bos_token }}\n{% if x %}y{% endif %}"))).toBe("{{ bos_token }}\n{% if x %}y{% endif %}");
  });

  it("decodes the inside of a JSON string, where every quote is escaped", () => {
    expect(maybeUnescape(escaped)).toBe(String.raw`{% for m in messages %}{{ "<" + m.role + ">\n" }}{% endfor %}`);
  });

  it("leaves a real one-line template alone, escapes and all", () => {
    expect(maybeUnescape(real)).toBe(real);
  });

  it("never rewrites an uploaded template file", () => {
    expect(parseTemplateFile("chat_template.jinja", real).templates[0].template).toBe(real);
    expect(parseTemplateFile("chat_template.jinja", escaped).templates[0].template).toBe(escaped);
    expect(parseTemplateFile("template.txt", JSON.stringify("{{ a }}\n")).templates[0].template).toBe("{{ a }}\n");
  });
});

describe("importing from the Hub", () => {
  const info = {
    id: "acme/chat",
    config: { tokenizer_config: { bos_token: "<s>", chat_template: "default {{ messages }}" } },
    siblings: ["tokenizer_config.json", "additional_chat_templates/tool_use.jinja"].map((rfilename) => ({ rfilename })),
  };

  it("reads the extra templates of a specific revision", async () => {
    const hub = fakeHub({
      "/api/models/acme/chat/revision/refs%2Fpr%2F1?": () => json(info),
      "/resolve/refs%2Fpr%2F1/additional_chat_templates/tool_use.jinja": () => new Response("tools {{ tools }}"),
    });
    const bundle = await importFromHub("acme/chat", { revision: "refs/pr/1", fetch: hub.fetch });
    expect(bundle.templates.map((t) => t.name)).toEqual(["default", "tool_use"]);
    expect(bundle.revision).toBe("refs/pr/1");
    expect(hub.asked.every((url) => url.includes("refs%2Fpr%2F1"))).toBe(true);
  });

  it("asks the plain model endpoint when no revision is given", async () => {
    const hub = fakeHub({ "/api/models/acme/chat?": () => json(info) });
    await importFromHub("acme/chat", { fetch: hub.fetch });
    expect(hub.asked[0]).toBe("https://huggingface.co/api/models/acme/chat?expand[]=config&expand[]=gguf&expand[]=siblings&expand[]=sha");
  });

  it("says a repo is gated instead of claiming it has no template", async () => {
    const hub = fakeHub({
      "/api/models/acme/gated": () => json({ id: "acme/gated", config: {}, siblings: [{ rfilename: "tokenizer_config.json" }] }),
      "/resolve/": () => status(401),
    });
    const failure = await importFromHub("acme/gated", { fetch: hub.fetch }).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(HubError);
    expect((failure as HubError).status).toBe(401);
    expect((failure as HubError).message).toMatch(/gated or private/);
  });

  it("tells a token the Hub turned away from no token at all, and passes on the Hub's reason", async () => {
    const reason = "Access to model acme/gated is restricted and you are not in the authorized list.";
    const sent: (string | null)[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(new Headers(init?.headers).get("authorization"));
      return String(input).includes("/api/models/")
        ? json({ id: "acme/gated", config: {}, siblings: [{ rfilename: "tokenizer_config.json" }] })
        : new Response("", { status: 403, headers: { "X-Error-Message": reason } });
    }) as typeof globalThis.fetch;
    const failure = (await importFromHub("acme/gated", { token: " hf_abc\n", fetch }).catch((err: unknown) => err)) as HubError;
    expect(failure.status).toBe(403);
    expect(failure.message).not.toMatch(/Add a Hugging Face token/);
    expect(failure.message).toMatch(/accept its terms/);
    expect(failure.message).toContain(reason);
    expect(sent.every((value) => value === "Bearer hf_abc")).toBe(true);
  });

  it("says when the Hub did not accept the token", () => {
    expect(refusalMessage(status(401), "hf_old")).toMatch(/did not accept your token/);
    expect(refusalMessage(status(401), "  ")).toMatch(/Add a Hugging Face token/);
  });

  it("still reports a repo without a template as such", async () => {
    const hub = fakeHub({ "/api/models/acme/base": () => json({ id: "acme/base", config: {}, siblings: [{ rfilename: "config.json" }] }) });
    await expect(importFromHub("acme/base", { fetch: hub.fetch })).rejects.toThrow(/has no chat template/);
  });
});

describe("where the Hub token may go", () => {
  it("only to the Hugging Face Hub over https", () => {
    expect(isHubUrl("https://huggingface.co/org/model/resolve/main/model.gguf")).toBe(true);
    expect(isHubUrl("https://hf.co/org/model/resolve/main/model.gguf")).toBe(true);
    expect(isHubUrl("https://example.com/model.gguf")).toBe(false);
    expect(isHubUrl("https://huggingface.co.example.com/model.gguf")).toBe(false);
    expect(isHubUrl("https://example.com/huggingface.co/model.gguf")).toBe(false);
    expect(isHubUrl("http://huggingface.co/org/model/resolve/main/model.gguf")).toBe(false);
    expect(isHubUrl("not a url")).toBe(false);
  });
});
