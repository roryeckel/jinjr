import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { DOCS, DOC_SECTIONS, versionLabel, type DocCategory, type DocEntry, type VersionNote } from "../src/core/explain/docs";
import { TRANSFORMERS_PARITY_VERSION, type RenderContext, type RenderResult } from "../src/engines/types";
import { createPythonEngine, hfEngine } from "./helpers/engines";

const python = createPythonEngine();
afterAll(() => python.close());

/** Names the editor and the Reference panel rely on; removing one of these entries is a regression. */
const REQUIRED: Record<DocCategory, string> = {
  delimiter: "{{ }} {% %} {# #} {{- -}} {%- -%} {#- -#} {%+ +%}",
  statement:
    "if elif else endif for endfor set endset macro endmacro call endcall filter endfilter break continue raw endraw " +
    "generation endgeneration include import from with endwith do",
  keyword: "in not and or is if else recursive true True false False none None",
  operator: "~ | . [] [:] () == != < <= > >= + - * / // % **",
  filter:
    "trim tojson length count join list string int float default d first last upper lower title capitalize replace " +
    "selectattr rejectattr select reject map items dictsort unique sort reverse indent safe e escape abs round sum " +
    "min max batch slice groupby attr wordcount striptags truncate center format pprint",
  test:
    "defined undefined none string mapping iterable sequence number integer float boolean true false callable sameas " +
    "in eq equalto ne lt gt le ge odd even divisibleby lower upper",
  global: "range namespace dict raise_exception strftime_now lipsum cycler joiner caller",
  variable:
    "messages tools documents add_generation_prompt bos_token eos_token pad_token unk_token enable_thinking " +
    "reasoning_effort date_string tools_in_user_message builtin_tools custom_tools xml_tools python_tools",
  loop: "index index0 first last length revindex revindex0 previtem nextitem cycle depth depth0 changed",
  method:
    "strip lstrip rstrip split rsplit startswith endswith replace upper lower title capitalize join format " +
    "items keys values get append pop",
  message: "role content tool_calls tool_call_id name reasoning_content type text function arguments id",
};

/** What every example is rendered with. Examples may rely on the shape of this conversation. */
const CONTEXT: RenderContext = {
  messages: [
    { role: "system", content: "Be brief." },
    { role: "user", content: "What is the weather in Paris?" },
    {
      role: "assistant",
      content: "",
      reasoning_content: "I should call the tool.",
      tool_calls: [
        { id: "call_1", type: "function", function: { name: "get_weather", arguments: { city: "Paris" } } },
      ],
    },
    { role: "tool", tool_call_id: "call_1", name: "get_weather", content: '{"temp_c": 18}' },
    { role: "assistant", content: "It is 18 °C in Paris." },
    { role: "user", content: [{ type: "text", text: "Thanks!" }] },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "Get the weather for a city.",
        parameters: {
          type: "object",
          properties: { city: { type: "string", description: "City name" } },
          required: ["city"],
        },
      },
    },
  ],
  documents: [{ title: "Paris", text: "Paris is the capital of France." }],
  bos_token: "<s>",
  eos_token: "</s>",
  pad_token: "<pad>",
  unk_token: "<unk>",
  add_generation_prompt: true,
  enable_thinking: true,
  date_string: "08 Dec 2026",
};

/** Examples that exist to show a sandbox restriction: on Jinja2 they must fail with exactly this error. */
const SANDBOX_DEMOS: Record<string, string> = {
  "method:append": "SecurityError",
  "method:pop": "SecurityError",
  "method:update": "SecurityError",
};

/** `hf: false` entries that have no example, with a template that proves @huggingface/jinja rejects them. */
const HF_PROBES: Record<string, string> = {
  "statement:include": '{% include "header.jinja" %}',
  "statement:import": '{% import "macros.jinja" as macros %}',
  "statement:from": '{% from "macros.jinja" import turn %}',
  "statement:do": "{% do [] %}",
};

const REASONING = "{{ messages[0].reasoning_content }} {{ messages[0].thinking }}";

const LOOP_PROOFS = (tag: string, output: string): VersionProof[] => {
  const now: VersionProof["now"] = [[`{% for n in [1, 2, 3] %}{% if n == 2 %}{% ${tag} %}{% endif %}{{ n }}{% endfor %}`, output]];
  return [
    { since: "transformers 4.45.0", now },
    { since: "@huggingface/jinja 0.4.1", now },
  ];
};

/**
 * A release that a version note names, checked by running releases on both sides of it, and
 * templates that show the `now` side on the engine jinjr ships. Each is [template, output or
 * error kind, fields of the one message]. No engine here can show what a serving engine does.
 */
interface VersionProof {
  since: string;
  now: [string, string, object?][] | "not run here";
}

/** Every entry with version notes, in the order the entry lists them. */
const VERSION_PROOFS: Record<string, VersionProof[]> = {
  "statement:break": LOOP_PROOFS("break", "1"),
  "statement:continue": LOOP_PROOFS("continue", "13"),
  "statement:generation": [
    { since: "transformers 4.43.0", now: [["{% generation %}a{% endgeneration %}b", "ab"]] },
    { since: "@huggingface/jinja 0.5.1", now: [["{% generation %}a{% endgeneration %}b", "ab"]] },
  ],
  "keyword:not": [
    {
      since: "@huggingface/jinja 0.5.11",
      now: [
        ["{% if not [] %}yes{% endif %}", "yes"],
        ["{% if not {} %}yes{% endif %}", "yes"],
      ],
    },
  ],
  "operator://": [{ since: "@huggingface/jinja 0.5.10", now: [["{{ -7 // 2 }}", "-4"]] }],
  "operator:**": [{ since: "@huggingface/jinja 0.5.10", now: [["{{ 2 ** 10 }}", "1024"]] }],
  "filter:int": [{ since: "Jinja2 3.1.5", now: [["{{ '1e999' | int }} {{ '1e999' | int(7) }}", "0 7"]] }],
  "filter:tojson": [
    {
      since: "transformers 4.42.0",
      now: [
        ["{{ {'b': \"<é>&'\", 'a': 1} | tojson }}", `{"b": "<é>&'", "a": 1}`],
        ["{{ 'é' | tojson(true) }}", '"\\u00e9"'],
      ],
    },
    {
      since: "@huggingface/jinja 0.5.4",
      now: [["{{ {'b': 'é', 'a': 1} | tojson(ensure_ascii=true, separators=(',', ':'), sort_keys=true) }}", '{"a":1,"b":"\\u00e9"}']],
    },
  ],
  "filter:map": [
    { since: "@huggingface/jinja 0.5.2", now: [["{{ [{'f': {'n': 'a'}}] | map(attribute='f.n') | join }}", "a"]] },
  ],
  "test:none": [{ since: "transformers 5.23.0", now: [["{{ messages[0].content is none }}", "False", { content: null }]] }],
  "global:namespace": [
    {
      since: "transformers 5.22.2",
      now: [
        ["{{ namespace(_x=1) }}", "SecurityError"],
        ["{% set ns = namespace() %}{% set ns._x = 1 %}", "SecurityError"],
      ],
    },
  ],
  "global:dict": [
    {
      since: "transformers 5.22.2",
      now: [
        ["{{ dict.fromkeys(['a'], 1) }}", "{'a': 1}"],
        ["{{ dict.get({'a': 1}, 'a') }}", "UndefinedError"],
      ],
    },
  ],
  "global:strftime_now": [
    { since: "transformers 4.45.0", now: [["{{ strftime_now('%Y') | length }}", "4"]] },
    { since: "@huggingface/jinja 0.5.0", now: [["{{ strftime_now('%Y') | length }}", "4"]] },
  ],
  "variable:tools": [{ since: "transformers 4.42.0", now: [["{{ tools is defined }} {{ tools is none }}", "True True"]] }],
  "variable:documents": [
    { since: "transformers 4.42.0", now: [["{{ documents is defined }} {{ documents is none }}", "True True"]] },
  ],
  "method:pop": [
    {
      since: "Jinja2 3.1.5",
      now: [
        ["{{ [1].pop() }}", "SecurityError"],
        ["{{ {'a': 1}.pop('a') }}", "SecurityError"],
      ],
    },
  ],
  "message:content": [
    { since: "transformers 5.23.0", now: [["{{ 'content' in messages[0] }}", "False", { content: null }]] },
  ],
  "message:reasoning_content": [
    {
      since: "transformers 5.21.0",
      now: [
        [REASONING, "A A", { reasoning_content: "A" }],
        [REASONING, "A A", { reasoning: "A" }],
        [REASONING, "A B", { reasoning_content: "A", thinking: "B" }],
      ],
    },
    // Read from vLLM's source (entrypoints/chat_utils.py and the chat completion protocol).
    { since: "vLLM 0.22.0", now: "not run here" },
  ],
  "message:thinking": [
    {
      since: "transformers 5.21.0",
      now: [
        [REASONING, "B B", { thinking: "B", reasoning: "C" }],
        [REASONING, "A A", { reasoning_content: "A", reasoning: "C" }],
      ],
    },
  ],
};

/** The `{# → text #}` comment that may end an example and states what it renders to. */
const EXPECTED_OUTPUT = /\{# → ([\s\S]*?) #\}\s*$/;

const withExample = DOCS.filter((entry): entry is DocEntry & { example: string } => entry.example !== undefined);

const describeFailure = (result: RenderResult) => (result.ok ? "ok" : `${result.kind}: ${result.error}`);

/** Whether an example failed the way its entry says it should. */
function failsOnPurpose(entry: DocEntry & { example: string }, result: RenderResult): boolean {
  if (result.ok) return false;
  if (entry.id in SANDBOX_DEMOS) return result.kind === SANDBOX_DEMOS[entry.id];
  return result.kind === "TemplateError" && entry.example.includes("raise_exception(");
}

describe("reference docs", () => {
  it("has unique ids of the form category:name", () => {
    for (const entry of DOCS) expect(entry.id).toBe(`${entry.category}:${entry.name}`);
    const ids = DOCS.map((entry) => entry.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it("has exactly one section for every category in use", () => {
    const sections = DOC_SECTIONS.map((section) => section.category);
    expect(new Set(sections).size).toBe(sections.length);
    expect([...sections].sort()).toEqual([...new Set(DOCS.map((entry) => entry.category))].sort());
    for (const section of DOC_SECTIONS) {
      expect(section.title.trim()).not.toBe("");
      expect(section.intro.trim()).not.toBe("");
      expect(section.intro).not.toContain("\n");
    }
  });

  it("covers every name the editor looks up", () => {
    const ids = new Set(DOCS.map((entry) => entry.id));
    const missing = Object.entries(REQUIRED).flatMap(([category, names]) =>
      names.split(" ").filter((name) => !ids.has(`${category}:${name}`)).map((name) => `${category}:${name}`),
    );
    expect(missing).toEqual([]);
  });

  it("keeps every summary to one short sentence", () => {
    const problems = DOCS.filter(
      ({ summary }) =>
        summary.trim() !== summary ||
        summary.length === 0 ||
        summary.length > 140 ||
        summary.includes("\n") ||
        !summary.endsWith(".") ||
        // A full stop, question mark or exclamation mark followed by a space starts a second sentence.
        /[.!?]\s/.test(summary),
    ).map((entry) => `${entry.id} (${entry.summary.length} chars)`);
    expect(problems).toEqual([]);
  });

  it("keeps details, signatures and examples short", () => {
    const problems = DOCS.flatMap((entry) => {
      const found: string[] = [];
      if (entry.detail !== undefined && (entry.detail.trim() === "" || entry.detail.includes("\n"))) found.push("detail");
      if ((entry.detail?.length ?? 0) > 480) found.push(`detail has ${entry.detail?.length} chars`);
      if (entry.signature !== undefined && (entry.signature.trim() === "" || entry.signature.includes("\n")))
        found.push("signature");
      if (entry.example !== undefined && entry.example.trim() === "") found.push("example");
      if ((entry.example?.split("\n").length ?? 0) > 3) found.push("example has more than three lines");
      return found.map((problem) => `${entry.id}: ${problem}`);
    });
    expect(problems).toEqual([]);
  });
});

describe("version notes", () => {
  const notes = DOCS.flatMap((entry) => (entry.versions ?? []).map((note) => ({ id: entry.id, note })));

  it("name a full release no newer than the one jinjr runs or mirrors", () => {
    const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    const newest: Partial<Record<VersionNote["package"], string>> = {
      transformers: TRANSFORMERS_PARITY_VERSION,
      Jinja2: /^jinja2==(\S+)/m.exec(read("requirements-test.txt"))![1],
      "@huggingface/jinja": JSON.parse(read("node_modules/@huggingface/jinja/package.json")).version,
    };
    const problems = notes
      .filter(
        ({ note }) =>
          !/^\d+\.\d+\.\d+$/.test(note.since) ||
          note.since.localeCompare(newest[note.package] ?? note.since, undefined, { numeric: true }) > 0,
      )
      .map(({ id, note }) => `${id}: ${note.package} ${note.since}`);
    expect(problems).toEqual([]);
    expect(notes.length).toBeGreaterThan(0);
  });

  it("say in short sentences what happens now and what happened before", () => {
    const problems = notes
      .filter(({ note }) => [note.now, note.before].some((text) => !/^\S.*\.$/.test(text) || text.length > 240))
      .map(({ id }) => id);
    expect(problems).toEqual([]);
  });

  it("shorten a version only when it ends in .0", () => {
    const label = (since: string) => versionLabel({ package: "transformers", since, now: "", before: "" });
    expect(label("5.21.0")).toBe("transformers 5.21+");
    expect(label("5.22.2")).toBe("transformers 5.22.2+");
    expect(label("5.20.0")).toBe("transformers 5.20+");
  });

  it("belong to exactly the entries in VERSION_PROOFS, with the releases checked there", () => {
    const found = DOCS.filter((entry) => entry.versions).map((entry) => [
      entry.id,
      entry.versions!.map((note) => `${note.package} ${note.since}`),
    ]);
    expect(Object.fromEntries(found)).toEqual(
      Object.fromEntries(Object.entries(VERSION_PROOFS).map(([id, proofs]) => [id, proofs.map((proof) => proof.since)])),
    );
  });

  const proofs = Object.entries(VERSION_PROOFS).flatMap(([id, list]) =>
    list.flatMap(({ since, now }) => (now === "not run here" ? [] : [{ id, since, now }])),
  );

  it("leave only serving engines unproved", () => {
    const unproved = Object.values(VERSION_PROOFS).flat().filter(({ now }) => now === "not run here" || now.length === 0);
    expect(unproved.map(({ since }) => since.split(" ")[0])).toEqual(["vLLM"]);
  });

  it.each(proofs)("$id: the engine does what `now` says ($since)", async ({ since, now }) => {
    const engine = since.startsWith("@huggingface/jinja ") ? hfEngine : python;
    for (const [template, expected, message] of now) {
      const result = await engine.render(template, { messages: [{ role: "assistant", ...message }] });
      expect([template, message, result.ok ? result.output : result.kind]).toEqual([template, message, expected]);
    }
  });
});

describe("examples on Jinja2, configured like transformers", () => {
  it("render without error, apart from the deliberate sandbox and raise_exception demos", async () => {
    const problems: string[] = [];
    for (const entry of withExample) {
      const result = await python.render(entry.example, CONTEXT);
      const deliberate = failsOnPurpose(entry, result);
      if (entry.id in SANDBOX_DEMOS ? !deliberate : !result.ok && !deliberate) {
        problems.push(`${entry.id}: ${describeFailure(result)}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("render to the text their `{# → ... #}` comment promises", async () => {
    const problems: string[] = [];
    let checked = 0;
    for (const entry of withExample) {
      const expected = EXPECTED_OUTPUT.exec(entry.example)?.[1];
      if (expected === undefined) continue;
      checked += 1;
      const result = await python.render(entry.example, CONTEXT);
      const actual = result.ok ? result.output.trim() : describeFailure(result);
      if (actual !== expected) problems.push(`${entry.id}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(100);
  });

  it("the content example prints nothing for a message without content", async () => {
    const { example } = DOCS.find((entry) => entry.id === "message:content")!;
    for (const content of [null, "", []]) {
      expect(await python.render(example!, { messages: [{ role: "assistant", content }] })).toEqual({ ok: true, output: "" });
    }
  });

  it("rejects what the docs say transformers rejects", async () => {
    expect(await python.render("{% do [] %}", {})).toMatchObject({ ok: false, kind: "TemplateSyntaxError" });
    expect(await python.render('{% include "header.jinja" %}', {})).toMatchObject({ ok: false, kind: "TypeError" });
    expect(await python.render("{% set ns = namespace() %}{% set ns._hidden = 1 %}", {})).toMatchObject({
      ok: false,
      kind: "SecurityError",
    });
    expect(await python.render("{{ unknown_value | nosuchfilter }}", {})).toMatchObject({
      ok: false,
      kind: "TemplateAssertionError",
    });
  });
});

describe("differences the docs state between the engines", () => {
  it.each([
    ["break discards what its iteration printed", "{% for n in [1, 2, 3] %}{{ n }}{% if n == 2 %}{% break %}{% endif %}{% endfor %}", "12", "1"],
    ["continue discards what its iteration printed", "{% for n in [1, 2, 3] %}{{ n }}{% if n == 2 %}{% continue %}{% endif %}{% endfor %}", "123", "13"],
    ["generation leaks a set variable", "{% set x = 1 %}{% generation %}{% set x = 2 %}{{ x }}{% endgeneration %}{{ x }}", "21", "22"],
  ])("@huggingface/jinja: %s", async (_name, template, onPython, onHf) => {
    expect(await python.render(template, {})).toEqual({ ok: true, output: onPython });
    expect(await hfEngine.render(template, {})).toEqual({ ok: true, output: onHf });
  });
});

describe("the hf flag against @huggingface/jinja", () => {
  it("is off only for entries whose example renders there too", async () => {
    const problems: string[] = [];
    for (const entry of withExample.filter((entry) => entry.hf !== false)) {
      const reference = await python.render(entry.example, CONTEXT);
      const result = await hfEngine.render(entry.example, CONTEXT);
      // An example that raises on purpose has to fail in both engines.
      if (result.ok !== reference.ok) problems.push(`${entry.id}: ${describeFailure(result)}`);
    }
    expect(problems).toEqual([]);
  });

  it("is false only for entries that fail or render differently there", async () => {
    const problems: string[] = [];
    for (const entry of DOCS.filter((entry) => entry.hf === false)) {
      const template = entry.example ?? HF_PROBES[entry.id];
      if (template === undefined) {
        problems.push(`${entry.id}: needs an example or an entry in HF_PROBES`);
        continue;
      }
      const reference = await python.render(template, CONTEXT);
      const result = await hfEngine.render(template, CONTEXT);
      if (result.ok && !(reference.ok && reference.output !== result.output)) {
        problems.push(`${entry.id}: @huggingface/jinja renders it like Jinja2`);
      }
    }
    expect(problems).toEqual([]);
  });
});
