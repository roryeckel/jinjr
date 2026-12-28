import { expect, test, type Locator, type Page } from "@playwright/test";
import { encodeShare } from "../src/core/share";

const output = (page: Page) => page.getByTestId("output");

/** Replaces the whole template, the way a paste would. */
async function setTemplate(page: Page, text: string) {
  await page.locator(".cm-content").first().focus();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(text);
}

/** Python Jinja2 (Pyodide) has loaded and rendered the current template. */
async function pythonReady(page: Page) {
  await expect(page.getByText("Python Jinja2", { exact: true }).last()).toBeVisible({ timeout: 45_000 });
}

test.beforeEach(async ({ page }) => {
  await page.goto("./");
});

test("renders the starter template with both engines", async ({ page }) => {
  await expect(output(page)).toContainText("<|im_start|>system");
  await pythonReady(page);
  await expect(output(page)).toContainText("<|im_start|>assistant");
  await page.getByRole("tab", { name: /^Lints/ }).click();
  await expect(page.getByText("Both engines produce the same output")).toBeVisible();
});

test("pointing at output highlights the template code that wrote it", async ({ page }) => {
  await pythonReady(page);
  await output(page).getByText("Why is the sky blue?").hover();
  await expect(page.locator(".cm-content .j-focus").first()).toContainText("message.content");
  await expect(page.getByText(/iteration 2 of/)).toBeVisible();
});

test("hovering a test whose behaviour changed names the version and what older ones do", async ({ page }) => {
  await setTemplate(page, "{{ messages[0].content is none }}");
  const word = page.locator(".cm-content").first().getByText("none", { exact: true });
  await word.hover();
  // The first move highlights the tag, which redraws the word; the tooltip opens on the next one, as with a real pointer.
  await expect(page.locator(".cm-content .j-focus").first()).toBeVisible();
  await word.hover({ position: { x: 3, y: 5 } });
  const tip = page.locator(".j-tip");
  await expect(tip).toContainText("transformers 5.23+");
  await expect(tip).toContainText("Older versions: The key is kept");
});

test("a long hover doc scrolls when it does not fit above or below the word", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 520 });
  await setTemplate(page, `${"\n".repeat(6)}{{ messages[0].content is none }}`);
  // The doc ends with what the tag did in this render, so the render has to be there first.
  await expect(output(page)).toContainText(/false/i);
  const word = page.locator(".cm-content").first().getByText("none", { exact: true });
  await word.hover();
  await expect(page.locator(".cm-content .j-focus").first()).toBeVisible();
  await word.hover({ position: { x: 3, y: 5 } });
  const box = page.locator(".cm-tooltip-hover");
  await expect(box).toBeVisible();
  // The window is short enough that the doc is cut; its end must be reachable.
  await expect.poll(() => box.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  await box.hover();
  await page.mouse.wheel(0, 400);
  await expect(page.locator(".j-tip-run")).toBeInViewport({ ratio: 1 });
});

test("the reference says which version changed an entry and what older ones do", async ({ page }) => {
  await page.getByRole("button", { name: "Reference", exact: true }).click();
  await page.getByLabel("Search the reference").fill("namespace");
  const entry = page.getByRole("button", { name: /^namespace\(/ });
  await expect(entry).not.toContainText("transformers 5.22.2+");
  await entry.click();
  await expect(entry).toContainText("transformers 5.22.2+");
  await expect(entry).toContainText("raises a SecurityError");
  await expect(entry).toContainText("Older versions: Setting ns._x raises no error");
});

test("the header links to the source code", async ({ page }) => {
  const link = page.locator("header").getByRole("link", { name: "Source code on GitHub" });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "https://github.com/roryeckel/jinjr");
  await expect(link).toHaveAttribute("target", "_blank");
});

test("shows where a template fails", async ({ page }) => {
  await setTemplate(page, "{% for m in messages %}\n{{ m.role }\n{% endfor %}");
  await expect(page.getByRole("alert")).toContainText(/unexpected|expected/i, { timeout: 45_000 });
  // @huggingface/jinja answers first and has no line numbers; the line is marked once Python Jinja2 has loaded.
  await expect(page.locator(".cm-content .j-error-line")).toHaveCount(1, { timeout: 45_000 });
});

test("stops a template that never finishes", async ({ page }) => {
  await pythonReady(page);
  await setTemplate(page, "{% for a in range(100000) %}{% for b in range(100000) %}{% set x = a * b %}{% endfor %}{% endfor %}");
  await expect(page.getByRole("alert")).toContainText("Stopped after", { timeout: 30_000 });

  // Each engine is restarted once. The restarted engines must not be handed the same render again.
  await page.waitForTimeout(1_000);
  let restarts = 0;
  page.on("worker", () => restarts++);
  await page.waitForTimeout(10_000);
  expect(restarts).toBe(0);
  await expect(page.getByRole("alert")).toContainText("Stopped after");

  await setTemplate(page, "{{ messages | length }} messages");
  await expect(output(page)).toContainText("4 messages", { timeout: 45_000 });
});

test("imports a template from the Hugging Face Hub", async ({ page }) => {
  await page.route("https://huggingface.co/api/models/acme/tiny-chat**", (route) =>
    route.fulfill({
      json: {
        id: "acme/tiny-chat",
        sha: "abc123",
        config: {
          tokenizer_config: {
            bos_token: "<s>",
            eos_token: "</s>",
            chat_template: "{{ bos_token }}{% for m in messages %}<{{ m.role }}>{{ m.content }}{{ eos_token }}{% endfor %}",
          },
        },
        siblings: [{ rfilename: "tokenizer_config.json" }],
      },
    }),
  );
  await page.route("https://huggingface.co/acme/tiny-chat/resolve/**", (route) => route.fulfill({ status: 404, body: "Not Found" }));
  await page.locator("header").getByRole("button", { name: "Import" }).click();
  await page.getByLabel("Model id or URL").fill("acme/tiny-chat");
  await page.getByLabel("Model id or URL").press("Enter");
  await expect(output(page)).toContainText("<s><system>You are a helpful assistant.</s>");
  await expect(page.getByLabel("Template name")).toHaveValue("acme/tiny-chat");
});

test("switching to a model's rag template brings documents to read, switching back takes them away, and a picked example stays", async ({ page }) => {
  const loop = "{% for m in messages %}<{{ m.role }}>{{ m.content }}{% endfor %}";
  await page.route("https://huggingface.co/api/models/acme/rag-chat**", (route) =>
    route.fulfill({
      json: {
        id: "acme/rag-chat",
        sha: "abc123",
        config: {
          tokenizer_config: {
            chat_template: [
              { name: "default", template: loop },
              { name: "rag", template: `{% for d in documents %}[doc: {{ d.text }}]{% endfor %}${loop}` },
            ],
          },
        },
        siblings: [{ rfilename: "tokenizer_config.json" }],
      },
    }),
  );
  await page.route("https://huggingface.co/acme/rag-chat/resolve/**", (route) => route.fulfill({ status: 404, body: "Not Found" }));
  await page.locator("header").getByRole("button", { name: "Import" }).click();
  await page.getByLabel("Model id or URL").fill("acme/rag-chat");
  await page.getByLabel("Model id or URL").press("Enter");
  await expect(output(page)).toContainText("<user>Why is the sky blue?");

  // The conversation is still the starting sample, so the matching example replaces it.
  await page.getByLabel("Template variant").selectOption("rag");
  await expect(page.getByText("Loaded the Documents (RAG) example for the rag template")).toBeVisible();
  await expect(output(page)).toContainText("[doc: Clear skies all week in Lisbon.]<user>What's the weather in Lisbon?");
  await pythonReady(page);
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Untouched since, so switching back puts the starting sample back.
  await page.getByLabel("Template variant").selectOption("default");
  await expect(page.getByText("Restored the inputs from before you switched to rag")).toBeVisible();
  await expect(output(page)).toContainText("<user>Why is the sky blue?");
  await expect(output(page)).not.toContainText("Lisbon");

  // An example the user picks after a switch is theirs: switching away leaves it. Picking
  // another example first matters: re-picking the one the switch loaded changes nothing.
  await page.getByLabel("Template variant").selectOption("rag");
  await expect(output(page)).toContainText("[doc: Clear skies all week in Lisbon.]");
  for (const title of [/^System prompt/, /^Documents \(RAG\)/]) {
    await page.getByRole("button", { name: "Examples" }).click();
    await page.getByRole("menuitem", { name: title }).click();
  }
  await page.getByLabel("Template variant").selectOption("default");
  // Wait for the default template's render: the rag one would pass the checks below too.
  await expect(output(page)).not.toContainText("[doc:");
  await expect(output(page)).toContainText("<user>What's the weather in Lisbon?");
  await expect(output(page)).not.toContainText("Why is the sky blue?");
});

const LOOP = "{% for m in messages %}<{{ m.role }}>{{ m.content }}{% endfor %}";
/** A model with a default and a tool_use template, as Hermes 3 ships them. */
const TOOL_CHAT = [
  { name: "default", template: LOOP },
  { name: "tool_use", template: `{% for t in tools %}[tool: {{ t.function.name }}]{% endfor %}${LOOP}` },
];

/** Answers the Hub's requests for this model with these templates in its tokenizer_config.json. */
async function mockModel(page: Page, id: string, chatTemplate: unknown) {
  await page.route(`https://huggingface.co/api/models/${id}**`, (route) =>
    route.fulfill({
      json: { id, sha: "abc123", config: { tokenizer_config: { chat_template: chatTemplate } }, siblings: [{ rfilename: "tokenizer_config.json" }] },
    }),
  );
  await page.route(`https://huggingface.co/${id}/resolve/**`, (route) => route.fulfill({ status: 404, body: "Not Found" }));
}

async function importModel(page: Page, id: string) {
  await page.locator("header").getByRole("button", { name: "Import" }).click();
  await page.getByLabel("Model id or URL").fill(id);
  await page.getByLabel("Model id or URL").press("Enter");
  await expect(page.getByLabel("Template name")).toHaveValue(id);
}

test("a model's named templates keep their edits, survive a reload, and explain a missing input", async ({ page }) => {
  await mockModel(page, "acme/tool-chat", TOOL_CHAT);
  await importModel(page, "acme/tool-chat");
  await expect(output(page)).toContainText("<user>Why is the sky blue?");
  await expect(page.getByLabel("Template name")).toHaveValue("acme/tool-chat");

  // An edit stays with its template; the generated name follows the switch.
  await setTemplate(page, "EDITED {{ messages | length }}");
  await expect(output(page)).toHaveText("EDITED 4");
  await page.getByLabel("Template variant").selectOption("tool_use");
  await expect(page.getByRole("status")).toContainText("Kept your edits to default");
  await expect(output(page)).toContainText("[tool: get_weather]");
  await expect(page.getByLabel("Template name")).toHaveValue("acme/tool-chat (tool_use)");

  // After a reload the variants are still there, edits included.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel("Template variant")).toHaveValue("tool_use");
  await page.getByLabel("Template variant").selectOption("default");
  await expect(output(page)).toHaveText("EDITED 4");
  await expect(page.getByLabel("Template name")).toHaveValue("acme/tool-chat");

  // Diff against tool_use, which reads tools while none are passed: a sample is added for the comparison.
  await pythonReady(page);
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  await expect(page.getByTestId("diff-sample-note")).toContainText("No tools are passed");
  const tools = pane(page, "Tools");
  // A word diff: the tool line is marked as the other template's own.
  await expect(tools.locator(".diff-add", { hasText: "get_weather" })).not.toHaveCount(0);
  await expect(tools).not.toContainText("NoneType");

  // On tool_use with tools turned off, the error says why and offers a sample.
  await page.getByLabel("Template variant").selectOption("tool_use");
  await pane(page, "Inputs").getByRole("tab", { name: /^Tools/ }).click();
  await pane(page, "Inputs").getByText("Pass tools").click();
  await expect(page.getByRole("alert")).toContainText("no tools are passed");
  // Compared with default, which reads none, both still get the sample this one needs.
  await expect(page.getByTestId("diff-sample-note")).toContainText("“tool_use” template reads them");
  await expect(tools.getByTestId("output-diff").locator(".diff-del", { hasText: "get_weather" })).not.toHaveCount(0);
  await page.getByRole("tab", { name: "Explain" }).click();
  await expect(page.locator("section", { hasText: /^Reads/ }).getByTitle(/^Passed as None/)).toHaveText("tools");
  await page.getByRole("alert").getByRole("button", { name: "Pass a sample tool" }).click();
  await expect(output(page)).toContainText("[tool: get_weather]");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("tool-call arguments sent as a JSON string are explained and can be parsed", async ({ page }) => {
  const template =
    "{%- for m in messages %}{%- for c in m.tool_calls or [] %}{%- for k, v in c.function.arguments | items %}{{ k }}={{ v }}{%- endfor %}{%- endfor %}{%- endfor %}";
  const call = { id: "c1", type: "function", function: { name: "get_weather", arguments: '{"city": "Lisboa"}' } };
  const messages = [
    { role: "user", content: "Weather in Lisboa?" },
    { role: "assistant", content: "", tool_calls: [call] },
  ];
  await page.goto("./" + encodeShare({ name: "OpenAI arguments", template, messages, tools: null, documents: null, vars: {} }));
  await page.reload();
  await pythonReady(page);
  const help = page.getByRole("alert").getByTestId("string-arguments-help");
  await expect(help).toContainText("is a JSON string, as OpenAI clients send it");
  await expect(help).toContainText(/checked against transformers \d/);
  // The cause is known from the Python render, so the JavaScript engine's error does not claim it.
  await page.getByRole("button", { name: "JS", exact: true }).click();
  await expect(page.getByTestId("string-arguments-help")).toHaveCount(0);
  await page.getByRole("button", { name: "Auto", exact: true }).click();
  // A row opened on the assistant's card stays open: the fix keeps the card with its message.
  const assistant = pane(page, "Inputs").locator("[data-message-card]").nth(1);
  await assistant.getByRole("button", { name: "Add fields" }).click();
  await expect(assistant.getByRole("button", { name: "Hide the fields to add" })).toBeVisible();
  await help.getByRole("button", { name: "Parse arguments as JSON" }).click();
  await expect(output(page)).toHaveText("city=Lisboa");
  await expect(assistant.getByRole("button", { name: "Hide the fields to add" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.getByRole("tab", { name: "JSON" }).click();
  await expect(page.getByLabel("Template inputs as JSON")).toHaveValue(/"arguments": \{\s*"city": "Lisboa"/);
});

test("an edited template can be compared with itself before the edits", async ({ page }) => {
  await mockModel(page, "acme/one-chat", LOOP);
  await importModel(page, "acme/one-chat");
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  const tools = pane(page, "Tools");
  await expect(tools).toContainText("Compare this template with another model's");
  await setTemplate(page, `${LOOP}!`);
  await expect(tools).toContainText("“default (before your edits)” template");
  await expect(tools.locator(".diff-del", { hasText: "!" })).toHaveCount(1);
});

/** Opens the Diff tab's dialog for choosing a template to compare with. */
async function openCompare(page: Page) {
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  await page.getByRole("button", { name: "Compare with…" }).click();
  return page.getByRole("dialog", { name: "Compare with another template" });
}

test("the inputs are compared under another model's template, which a share link names and loads on a click", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const ultra = "nvidia/NVIDIA-Nemotron-3-Ultra-550B-A55B-BF16";
  const nano = "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B-BF16";
  const body = "{% for m in messages %}<{{ m.role }}>{{ m.content }}{% endfor %}";
  await mockModel(page, ultra, `{# Ultra #}\n${body}\n{% if medium_effort %}[effort]{% endif %}\nend`);
  await mockModel(page, nano, `${body}\n{# Nano #}\nend`);
  await importModel(page, ultra);
  await page.getByRole("tab", { name: "Variables" }).click();
  const effort = pane(page, "Inputs").locator("div.rounded-lg", { has: page.locator("code", { hasText: /^medium_effort$/ }) });
  await effort.getByRole("button", { name: "true", exact: true }).click();
  await expect(output(page)).toContainText("[effort]");
  await pythonReady(page);

  // One click on a library model downloads it and shows the difference; the workspace stays on its own.
  const dialog = await openCompare(page);
  await dialog.getByLabel("Search the models").fill("nemotron nano");
  await dialog.getByRole("button", { name: /Nemotron 3 Nano/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Template name")).toHaveValue(ultra);
  const tools = pane(page, "Tools");
  await expect(tools.locator(".diff-del", { hasText: "effort" })).not.toHaveCount(0);
  await expect(tools.getByTestId("diff-status")).toContainText("Only this template reads: medium_effort");
  await expect(tools.getByTestId("diff-status")).toContainText(`You pass medium_effort, which ${nano} ignores`);

  // The sources are there without asking; the comments can be left out.
  const source = tools.getByTestId("source-diff");
  await expect(source).toContainText("{# Ultra #}");
  await tools.getByText("Ignore comments and blank lines", { exact: true }).click();
  await expect(source).not.toContainText("{# Ultra #}");
  await expect(tools).toContainText("1 without comments and blank lines");

  // Without the flag the prompts match, which is said of these inputs only, with the templates' difference still shown.
  await effort.getByRole("button", { name: "false", exact: true }).click();
  await expect(tools.getByText("same for these inputs", { exact: true })).toBeVisible();
  await expect(tools).toContainText("other inputs can still give different prompts");
  await expect(source).toContainText("{% if medium_effort %}");
  await effort.getByRole("button", { name: "true", exact: true }).click();
  await expect(tools.getByTestId("output-diff").locator(".diff-del", { hasText: "effort" })).not.toHaveCount(0);

  // Each part folds, and stays so.
  await tools.getByRole("button", { name: "Output for these inputs" }).click();
  await expect(tools.getByTestId("output-diff")).toHaveCount(0);

  // Another tab and a reload keep the comparison.
  await page.getByRole("tab", { name: "Explain" }).click();
  await page.getByRole("tab", { name: "Diff" }).click();
  await expect(source).toBeVisible();
  await expect(tools.getByTestId("output-diff")).toHaveCount(0);
  await page.waitForTimeout(800);
  await page.reload();
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  await expect(tools.getByTestId("output-diff").locator(".diff-del", { hasText: "effort" })).not.toHaveCount(0);

  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("status")).toContainText(`names ${nano} to compare with`);
  const url = await page.evaluate(() => navigator.clipboard.readText());

  // Opening the link shows the comparison is there, and asks the Hub for nothing until the button is pressed.
  const fresh = await context.newPage();
  const asked: string[] = [];
  fresh.on("request", (request) => request.url().includes("huggingface.co") && asked.push(request.url()));
  await mockModel(fresh, nano, `${body}\n{# Nano #}\nend`);
  await fresh.goto(url);
  await expect(output(fresh)).toContainText("[effort]");
  const load = fresh.getByRole("button", { name: `Load ${nano} to compare` });
  await expect(load).toBeVisible();
  await fresh.waitForTimeout(500);
  expect(asked).toEqual([]);
  await load.click();
  await expect(pane(fresh, "Tools").locator(".diff-del", { hasText: "effort" })).not.toHaveCount(0);
  // The same commit as the one that was compared.
  expect(asked[0]).toContain("/revision/abc123");
});

test("the template diff stays in reach below a long output, and a press on its title goes there", async ({ page }) => {
  const turns = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `Message ${i}` }));
  const compare = { title: "other.jinja", templateName: "default", templates: [{ name: "default", template: "{% for m in messages %}({{ m.role }}) {{ m.content }}\n{% endfor %}" }] };
  await page.goto("./" + encodeShare({ template: "{% for m in messages %}[{{ m.role }}] {{ m.content }}\n{% endfor %}", messages: turns, vars: {}, compare }));
  await page.reload();
  const tools = pane(page, "Tools");
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  await expect(tools.getByTestId("output-diff")).toContainText("Message 29");
  // The examples add to the page when they are done, which would push the sources down between the presses.
  await expect(tools.getByTestId("example-diff")).toContainText("Rendered with");
  const title = tools.getByRole("button", { name: "Template source" });
  await expect(title).toBeInViewport({ ratio: 1 });
  await expect(tools.getByTestId("source-diff")).not.toBeInViewport();
  await title.click();
  await expect(tools.getByTestId("source-diff")).toBeInViewport();
  // Now that it is in view, its title folds it.
  await title.click();
  await expect(tools.getByTestId("source-diff")).toHaveCount(0);
});

test("the comparison says which example conversations tell the templates apart, and loads one", async ({ page }) => {
  const turn = (reasoning: string) => `{% for m in messages %}{% if m.reasoning_content %}<think></think>${reasoning}{% endif %}{{ m.content }}|{% endfor %}`;
  const picky = "{% if documents %}{{ raise_exception('No documents') }}{% endif %}";
  const compare = { title: "other.jinja", templateName: "default", templates: [{ name: "default", template: picky + turn("{{ '\\n' }}") }] };
  await page.goto("./" + encodeShare({ template: turn(""), messages: [{ role: "user", content: "Mine" }], vars: {}, compare }));
  await page.reload();
  const tools = pane(page, "Tools");
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  const examples = tools.getByTestId("example-diff");
  await expect(tools).toContainText("2 of 10 differ");
  await expect(tools.getByTestId("output-diff")).toContainText("as 2 of the examples do below");
  await expect(examples.getByRole("listitem")).toHaveCount(2);
  await expect(examples.getByRole("listitem").nth(1)).toContainText("other.jinja fails");
  await expect(examples).toContainText("Same prompt: Single user turn");
  await expect(examples).toContainText("except add_generation_prompt");

  // Looking at one leaves the conversation alone; loading it makes it the inputs.
  await examples.getByRole("button", { name: "Reasoning in history" }).click();
  await expect(examples.locator(".diff-add")).not.toHaveCount(0);
  await expect(output(page)).toHaveText("Mine|");
  await examples.getByRole("listitem").first().getByRole("button", { name: "Load" }).click();
  await expect(output(page)).toContainText("Sunny, around 24 degrees.");
  await expect(tools.getByTestId("output-diff").locator(".diff-add")).not.toHaveCount(0);
});

test("a comparison with a template that never finishes says how far the examples got", async ({ page }) => {
  const loop = "{% for a in range(100000) %}{% for b in range(100000) %}{% set x = a * b %}{% endfor %}{% endfor %}";
  const compare = { title: "loop.jinja", templateName: "default", templates: [{ name: "default", template: loop }] };
  await page.goto("./" + encodeShare({ template: "{{ messages | length }}", messages: [{ role: "user", content: "Hi" }], vars: {}, compare }));
  await page.reload();
  await page.getByRole("tab", { name: "Diff" }).click();
  await page.getByRole("button", { name: "Other template" }).click();
  await expect(pane(page, "Tools")).toContainText("stopped after 0 of 10", { timeout: 50_000 });
  await expect(output(page)).toHaveText("1");
});

test("a comparison by the JS engine is marked as out of date once Python is ready", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(/pyodide\.asm\.wasm/, async (route) => {
    await held;
    await route.continue();
  });
  const compare = { title: "other.jinja", templateName: "default", templates: [{ name: "default", template: "{{ messages | length }}" }] };
  await page.goto("about:blank");
  await page.goto("./" + encodeShare({ template: "{{ messages | length }}!", messages: [{ role: "user", content: "Hi" }], vars: {}, compare }));
  const tools = pane(page, "Tools");
  // A link's own text is called that, whatever title it was given.
  await expect(tools).toContainText("+ From a link: other.jinja");
  await expect(tools).toContainText("10 of 10 differ");
  await expect(tools.getByText("updating…")).toHaveCount(0);
  await page.evaluate(() => {
    const seen = ((window as unknown as { seen: number[] }).seen = []) as number[];
    new MutationObserver(() => seen.push(document.body.innerText.split("updating…").length - 1)).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  release();
  await pythonReady(page);
  await expect(tools.getByText("updating…")).toHaveCount(0);
  await expect(tools).toContainText("10 of 10 differ");
  // Both verdicts: for the inputs and for the examples.
  expect(await page.evaluate(() => Math.max(...(window as unknown as { seen: number[] }).seen))).toBe(2);
});

test("a template from a file or a save is compared, with an error on one side shown as its own", async ({ page }) => {
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await setTemplate(page, "{{ bos_token }}{{ messages | length }} messages");
  await expect(output(page)).toContainText("4 messages");
  let dialog = await openCompare(page);
  await dialog.getByRole("tab", { name: "Saved" }).click();
  await dialog.getByRole("button", { name: /ChatML starter/ }).click();
  const tools = pane(page, "Tools");
  await expect(tools.locator(".diff-add", { hasText: "im_start" })).not.toHaveCount(0);

  dialog = await openCompare(page);
  await dialog.getByRole("tab", { name: "Paste" }).click();
  await dialog.getByLabel("Template text").fill("{{ raise_exception('Only for paying roles') }}");
  await dialog.getByRole("button", { name: "Compare", exact: true }).click();
  await expect(tools).toContainText("this template: renders");
  await expect(tools).toContainText("Only for paying roles");
  await expect(tools).toContainText("comes without special tokens");
  await expect(page.getByRole("alert")).toHaveCount(0);

  // Opening a template that was saved without a comparison keeps this one.
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: /^ChatML starter/ }).click();
  await expect(output(page)).toContainText("<|im_start|>");
  await expect(tools).toContainText("Only for paying roles");

  await tools.getByRole("button", { name: "Stop comparing with pasted text" }).click();
  await expect(tools).toContainText("Compare this template with another model's");
});

test("opening another model takes back an untouched switch and the last model's flags", async ({ page }) => {
  await mockModel(page, "acme/tool-chat", TOOL_CHAT);
  await mockModel(page, "acme/next-chat", TOOL_CHAT);
  await importModel(page, "acme/tool-chat");
  // A flag for this model, then a switch that loads the Tools example.
  await page.getByRole("tab", { name: "Variables" }).click();
  await page.getByLabel("New variable name").fill("reasoning_effort");
  await page.getByLabel("New variable name").press("Enter");
  await expect(page.getByRole("textbox", { name: "reasoning_effort", exact: true })).toBeVisible();
  await page.getByLabel("Template variant").selectOption("tool_use");
  await expect(output(page)).toContainText("[tool: get_weather]");

  // The next model opens on default with the starting conversation, as if the switch had not happened.
  await importModel(page, "acme/next-chat");
  await expect(page.getByLabel("Template variant")).toHaveValue("default");
  await expect(output(page)).toContainText("<user>Why is the sky blue?");
  await page.getByRole("tab", { name: "JSON" }).click();
  const json = page.getByLabel("Template inputs as JSON");
  await expect(json).not.toHaveValue(/reasoning_effort|get_weather/);
  await expect(json).toHaveValue(/"add_generation_prompt": true/);
});

test("a share link restores the template and inputs", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await setTemplate(page, "{% for m in messages %}{{ m.role | upper }}: {{ m.content }}\n{% endfor %}");
  await expect(output(page)).toContainText("USER: And at sunset?");
  await page.getByRole("button", { name: "Share" }).click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toContain("#w=");

  const fresh = await context.newPage();
  await fresh.goto(url);
  await expect(output(fresh)).toContainText("USER: And at sunset?");
});

test("the template and the output each have a copy button", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const template = "{% for m in messages %}{{ m.role | upper }}: {{ m.content }}\n{% endfor %}";
  await setTemplate(page, template);
  await expect(output(page)).toContainText("USER: And at sunset?");
  await page.getByRole("button", { name: "Copy template" }).click();
  await expect(page.getByRole("status")).toHaveText("Template copied");
  // The Windows clipboard gives line ends back as CRLF.
  const clipboard = async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n");
  expect(await clipboard()).toBe(template);
  await page.getByRole("button", { name: "Copy output" }).click();
  await expect(page.getByRole("status")).toHaveText("Output copied");
  expect(await clipboard()).toContain("USER: And at sunset?");
});

test("formats a compact template from its header or keyboard in a single undo step", async ({ page }) => {
  const compact = "{%if messages%}Hello {{messages[1].content|trim}}!{%endif%}";
  const formatted = "{% if messages -%}\n    Hello {{ messages[1].content | trim }}!\n{%- endif %}";
  const editor = page.getByLabel("Chat template", { exact: true });
  await setTemplate(page, compact);
  await expect(output(page)).toContainText("Hello Why is the sky blue?!");
  await page.getByRole("button", { name: "Format template" }).click();
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-line")).toHaveText(formatted.split("\n"), { useInnerText: true });
  expect(await editor.innerText()).toBe(formatted);
  await expect(output(page)).toContainText("Hello Why is the sky blue?!");
  await page.keyboard.press("Shift+Alt+f");
  await expect(page.getByRole("status")).toHaveText("Template already formatted");
  await page.keyboard.press("ControlOrMeta+z");
  expect(await editor.innerText()).toBe(compact);
  await page.keyboard.press("Shift+Alt+f");
  expect(await editor.innerText()).toBe(formatted);
  await output(page).getByText("Why is the sky blue?", { exact: true }).hover();
  await expect(editor.locator(".j-focus").first()).toContainText("messages[1].content");
});

test("Shift+Option+F formats on a Mac even when the keyboard produces Ï", async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setUserAgentOverride", { userAgent: await page.evaluate(() => navigator.userAgent), platform: "MacIntel" });
  await page.goto("./" + encodeShare({ template: "{{messages}}" }));
  await page.reload();
  const editor = page.getByLabel("Chat template", { exact: true });
  await editor.press("ArrowRight");
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown", modifiers: 9, key: "Ï", code: "KeyF", windowsVirtualKeyCode: 70, text: "Ï",
  });
  await expect(editor).toHaveText("{{ messages }}");
});

test("a CRLF share link has the same JS prompt before Format, after it and after Undo", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const template = "{%if messages%}\r\n{{messages[0].content}}{%endif%}";
  await page.goto("./" + encodeShare({ template, messages: [{ role: "user", content: "Hi" }] }));
  await page.reload();
  await page.getByRole("button", { name: "JS", exact: true }).click();
  const check = async (source: string) => {
    await expect(output(page).locator(".out:not(.opacity-60)")).toHaveText("Hi");
    for (const [name, expected] of [["Copy template", source], ["Copy output", "Hi"]]) {
      await page.getByRole("button", { name }).click();
      await expect.poll(async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, "\n")).toBe(expected);
    }
  };
  const normalized = template.replace("\r\n", "\n");
  await check(normalized);
  await page.getByRole("button", { name: "Format template" }).click();
  await check("{% if messages %}\n    {{- messages[0].content }}\n{%- endif %}");
  await page.getByLabel("Chat template", { exact: true }).press("ControlOrMeta+z");
  await check(normalized);
});

test("an incomplete template stays untouched on Format", async ({ page }) => {
  const template = "{%if messages%}{{messages[0].role}}";
  await setTemplate(page, template);
  await page.getByRole("button", { name: "Format template" }).click();
  await expect(page.getByRole("status")).toContainText("Unclosed 'if' block");
  expect(await page.getByLabel("Chat template", { exact: true }).innerText()).toBe(template);
});

test("block guides follow nested Jinja blocks and the cursor, even before formatting and on wrapped lines", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 850 });
  await setTemplate(page, [
    "{% for m in messages %}",
    "{% if m.role == 'user' %}",
    `{{- m.content | trim + '${"long text ".repeat(12)}' }}`,
    "{%- else %}",
    "{{- m.content }}",
    "{%- endif %}",
    "{% endfor %}",
  ].join("\n"));
  const editor = page.getByTestId("template-editor");
  const guides = editor.locator(".j-guide");
  const lines = editor.locator(".cm-line");
  await expect(guides).toHaveCount(2);
  await expect(guides.first()).toHaveClass(/j-guide-active/);
  await lines.nth(3).click();
  await expect(guides.last()).toHaveClass(/j-guide-active/);
  await expect(guides.first()).not.toHaveClass(/j-guide-active/);
  const outer = (await guides.first().boundingBox())!;
  const inner = (await guides.last().boundingBox())!;
  const body = (await lines.nth(2).boundingBox())!;
  expect(outer.x).toBeLessThan(inner.x);
  expect(inner.y).toBeLessThan(body.y);
  expect(inner.y + inner.height).toBeGreaterThan(body.y + body.height);
  await page.getByRole("button", { name: "Format template" }).click();
  await expect.poll(async () => (await guides.last().boundingBox())!.x).toBeGreaterThan(inner.x);
  await setTemplate(page, "{% if true %}\n".repeat(11) + "nested\n" + "{% endif %}\n".repeat(11));
  await expect(guides).toHaveCount(11);
  const positions = await guides.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left));
  expect(new Set(positions).size).toBe(11);
  await setTemplate(page, "{{ 'no blocks here' }}");
  await expect(guides).toHaveCount(0);
});

test("Select All highlights the middle rows of a formatted template at wide and narrow widths", async ({ page }) => {
  await setTemplate(page, "{%if messages%}{%for m in messages%}{{m.content}}{%endfor%}{%endif%}");
  await page.getByRole("button", { name: "Format template" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  const editor = page.getByTestId("template-editor");
  const middle = editor.locator(".cm-selectionBackground").nth(1);
  for (const width of [600, 136]) {
    await editor.evaluate((node, px) => (node.style.width = `${px}px`), width);
    await expect.poll(async () => {
      const highlighted = (await middle.boundingBox())?.width ?? 0;
      return highlighted > width / 2 && highlighted < width;
    }).toBe(true);
  }
});

test("a wrapped loop count cannot move the next block's guide onto the preceding row", async ({ page }) => {
  const editor = page.getByTestId("template-editor");
  // Allow the for tag to fit but force the following if onto the next row.
  await page.addStyleTag({ content: ".cm-editor .cm-content.j-guides { flex: 0 0 49ch; }" });
  await setTemplate(page, "{{ bos_token }}{% for message in messages %}{% if true %}x{% endif %}{% endfor %}");
  await expect(editor.locator(".j-count")).toHaveText("×4");
  const row = async (name: string) => (await editor.getByText(name, { exact: true }).boundingBox())!.y;
  expect(await row("for")).toBeLessThan(await row("if"));
  expect(await row("if")).toBe(await row("endif"));
  await expect(editor.locator(".j-guide")).toHaveCount(1);
});

test("deeply indented code stays visible when the editor is narrowed", async ({ page }) => {
  await setTemplate(page, "{%if true%}".repeat(4) + "{{messages[0].content|trim}}" + "{%endif%}".repeat(4));
  await page.getByRole("button", { name: "Format template" }).click();
  const editor = page.getByTestId("template-editor");
  await expect(editor.locator(".j-guide")).toHaveCount(4);
  await editor.evaluate((node) => (node.style.width = "136px"));
  await expect(editor.locator(".j-filter")).toBeInViewport({ ratio: 1 });
  await expect.poll(() => editor.locator(".cm-scroller").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
});

test("the capability matrix tries every kind of conversation", async ({ page }) => {
  await pythonReady(page);
  await page.getByRole("tab", { name: /^Matrix/ }).click();
  await expect(page.getByText("Single user turn")).toBeVisible();
  await expect(page.getByText("works").first()).toBeVisible({ timeout: 30_000 });
});

test("a lesson is solved when the output matches its target", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Learn", exact: true }).click();
  await page.getByText("The messages loop").click();
  await expect(page.getByText("Your task")).toBeVisible();
  await setTemplate(page, "{% for message in messages %}\n{{ message.role }}: {{ message.content }}\n{% endfor %}");
  await expect(page.getByText("Solved.")).toBeVisible({ timeout: 45_000 });
});

test("a template imported during a lesson replaces the lesson and is kept", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Learn", exact: true }).click();
  await page.getByText("The messages loop").click();
  await expect(page.getByText("Your task")).toBeVisible();
  await expect(page.locator("header").getByText("lesson", { exact: true })).toBeVisible();

  await page.locator("header").getByRole("button", { name: "Import" }).click();
  await page.getByRole("tab", { name: "Paste" }).click();
  await page.getByLabel("Template text").fill("{% for m in messages %}[{{ m.role }}]{% endfor %} imported");
  await page.getByRole("button", { name: "Use this template" }).click();
  await expect(output(page)).toContainText("imported");
  await expect(page.locator("header").getByText("lesson", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Your task")).toHaveCount(0);

  // It is saved like any other work, so it is still there after a reload.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(output(page)).toContainText("imported");
});

test("saving again updates the saved template instead of adding another", async ({ page }) => {
  const save = page.locator("header").getByRole("button", { name: "Save" });
  await save.click();
  await expect(page.getByRole("status")).toContainText("Saved “ChatML starter”");
  await setTemplate(page, "{{ messages | length }} messages, second version");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Updated “ChatML starter”");

  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  await expect(page.getByRole("button", { name: /^ChatML starter/ })).toHaveCount(1);

  // Saving under a new name keeps the earlier entry.
  await page.getByLabel("Template name").fill("Second");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Saved “Second”");
  await expect(page.getByRole("button", { name: /^Second/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^ChatML starter/ })).toHaveCount(1);

  // The link to the saved entry survives a reload.
  await page.waitForTimeout(600);
  await page.reload();
  await setTemplate(page, "third version");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Updated “Second”");

  // A different template that happens to carry a saved name does not replace that entry.
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: /^Header tokens/ }).click();
  await page.getByLabel("Template name").fill("Second");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Saved “Second”");
  await expect(page.getByRole("button", { name: /^Second/ })).toHaveCount(2);
});

test("real-model templates sit in family folders that open and close", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  const folder = page.getByRole("button", { name: /^NVIDIA Nemotron/ });
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("button", { name: /^Nemotron 3 Ultra/ })).toHaveCount(0);

  await folder.click();
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /^Nemotron 3 Ultra/ })).toBeVisible();

  await folder.click();
  await expect(page.getByRole("button", { name: /^Nemotron 3 Ultra/ })).toHaveCount(0);
});

test("the library search filters every section and opens matching folders", async ({ page }) => {
  await page.getByLabel("Template name").fill("Café notes");
  await page.locator("header").getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toContainText("Saved “Café notes”");

  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search the library" });
  const folder = page.getByRole("button", { name: /^NVIDIA Nemotron/ });
  const qwen = page.getByRole("button", { name: /^Qwen/ }).first();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  // A folder opened by hand before searching.
  await qwen.click();
  await expect(qwen).toHaveAttribute("aria-expanded", "true");

  await search.fill("café");
  await expect(page.getByRole("heading", { name: "Saved in this browser" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Café notes/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "From real models" })).toHaveCount(0);

  // Words match anywhere in a model's family, title, repo or note.
  await search.fill("nemotron 550b");
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("button", { name: /^Nemotron 3 Ultra/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Nemotron 3 Nano/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Qwen/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Starter formats" })).toHaveCount(0);

  await search.fill("header tokens");
  await expect(page.getByRole("button", { name: /^Header tokens/ })).toBeVisible();

  await search.fill("no such template anywhere");
  await expect(page.getByText("Nothing matches “no such template anywhere”.")).toBeVisible();

  // Escape clears the search and keeps focus in the box; the folder the search opened folds back,
  // and the one opened by hand is still open.
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(qwen).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Starter formats" })).toBeVisible();
});

test("an unset variable shows the default the template gives it", async ({ page }) => {
  await setTemplate(page, "{% set enable_thinking = enable_thinking if enable_thinking is defined else True %}{{ 'ON' if enable_thinking else 'OFF' }}{{ other }}");
  await pythonReady(page);
  await page.getByRole("tab", { name: "Variables" }).click();
  await expect(page.getByText("not set · template default: true")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTitle("In effect: the template's default")).toHaveText("true");
  await expect(page.locator("section", { hasText: /^Reads/ })).toContainText("enable_thinking = true");

  await page.getByRole("button", { name: "false", exact: true }).last().click();
  await expect(output(page)).toContainText("OFF");
  await expect(page.getByText("template default")).toHaveCount(0);
  await page.getByRole("button", { name: "Unset enable_thinking" }).click();
  await expect(page.getByText("not set · template default: true")).toBeVisible();

  await page.getByRole("tab", { name: /^Lints/ }).click();
  await expect(page.getByText("Defaulted by the template: enable_thinking = true")).toBeVisible();
  await expect(page.getByText("Not set: other")).toBeVisible();
});

test("a default that is not a boolean is not shown as one", async ({ page }) => {
  // Only `is defined` is asked of them, which on its own suggests a boolean.
  await setTemplate(page, "{% set a = a if a is defined else {'toString': 1} %}{% set b = b if b is defined else 'false' %}{{ a }}{{ b }}");
  await pythonReady(page);
  await page.getByRole("tab", { name: "Variables" }).click();
  await expect(page.getByText('not set · template default: {"toString":1}')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('not set · template default: "false"')).toBeVisible();
  // "false" is text, and true in an `if`: the false button is not the one in effect.
  await expect(page.getByTitle("In effect: the template's default")).toHaveCount(0);
  await page.getByRole("button", { name: "Set", exact: true }).last().click();
  await expect(page.getByRole("textbox", { name: "b", exact: true })).toHaveValue("false");
});

test("editing a default of several lines keeps its line breaks", async ({ page }) => {
  await setTemplate(page, "{% set note = note | default('first\\nsecond') %}[{{ note }}]");
  await pythonReady(page);
  await page.getByRole("tab", { name: "Variables" }).click();
  await expect(page.getByText('template default: "first\\nsecond"')).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Set", exact: true }).first().click();
  const field = page.getByRole("textbox", { name: "note", exact: true });
  await expect(field).toHaveValue("first\nsecond");
  await field.press("ControlOrMeta+End");
  await field.pressSequentially("!");
  await expect(field).toHaveValue("first\nsecond!");
  await expect(output(page)).toContainText("second!]");
});

test("a template that does not parse lists its own variables, not the last valid ones", async ({ page }) => {
  await setTemplate(page, "{{ first_name }}");
  await pythonReady(page);
  const reads = page.locator("section", { hasText: /^Reads/ });
  await expect(reads).toContainText("first_name");
  // Unclosed block: Python Jinja2 cannot parse it, so the list is estimated from the text.
  await setTemplate(page, "{% if second_name %}x");
  await expect(reads).toContainText("second_name", { timeout: 15_000 });
  await expect(reads).not.toContainText("first_name");
});

test("code captured into a variable that is never printed is not called dead", async ({ page }) => {
  // The branch runs, but `note` never reaches the prompt, so the trace has nothing on it.
  await setTemplate(page, "{% set note %}{% if messages %}some{% else %}none{% endif %}{% endset %}{% if tools %}T{% endif %}done");
  await pythonReady(page);
  await expect(output(page)).toHaveText("done");
  const outline = page.locator("section", { hasText: /^Structure/ });
  // Only `if tools` is known not to have run.
  await expect(outline.getByText("not taken")).toHaveCount(1);
  await expect(page.locator(".cm-content .j-dead")).toHaveText(["T"]);
});

test("a share link with the wrong shape opens with defaults instead of a blank page", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // Valid compression of JSON whose fields have the wrong types.
  const hash = encodeShare({ name: 7, template: "Hello {{ messages | length }}", messages: "none", tools: {}, vars: [] });
  await page.goto("./" + hash);
  await page.reload();
  await expect(output(page)).toContainText("Hello 4");
  await expect(page.getByLabel("Template name")).toHaveValue("Shared template");
  expect(errors).toEqual([]);
});

/** The pane with this title. */
const pane = (page: Page, title: string) => page.locator("main section", { has: page.getByRole("heading", { name: title }) });
const box = async (page: Page, title: string) => (await pane(page, title).boundingBox())!;

/** Presses the mouse on the middle of a divider, moves it by (dx, dy), and lets go. */
async function dragBar(page: Page, name: string, dx: number, dy: number) {
  const at = (await page.getByRole("separator", { name }).boundingBox())!;
  const x = at.x + at.width / 2;
  const y = at.y + at.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  // Let go without waiting for the page to draw the last move, as a quick hand does:
  // the move and the release are sent to the browser back to back.
  const browser = await page.context().newCDPSession(page);
  const event = { x: x + dx, y: y + dy, button: "left" as const };
  const moved = browser.send("Input.dispatchMouseEvent", { ...event, type: "mouseMoved", buttons: 1 });
  await browser.send("Input.dispatchMouseEvent", { ...event, type: "mouseReleased", clickCount: 1 });
  await moved;
  await browser.detach();
  // Playwright did not see that release; tell it the button is up.
  await page.mouse.up();
}
const savedLayout = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("jinjr:layout") ?? "{}") as Record<string, number>);

test("dragging a divider resizes the panes, and the layout is kept", async ({ page }) => {
  const start = await box(page, "Template");
  const columns = page.getByRole("separator", { name: "Resize the template and the output" });
  await expect(columns).toHaveAttribute("aria-valuenow", "50");
  // The limits a screen reader hears are the real ones: neither pane can go below 280 pixels.
  expect(Number(await columns.getAttribute("aria-valuemin"))).toBe(Math.round((280 / (start.width * 2)) * 100));

  // Dragging does not take the keyboard away from the editor.
  await page.locator(".cm-content").first().click();
  await dragBar(page, "Resize the template and the output", 200, 40);
  await expect(page.locator(".cm-editor.cm-focused")).toHaveCount(1);
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 200, 0);
  expect((await box(page, "Output")).width).toBeCloseTo(start.width - 200, 0);
  // Each row has its own divider: the row below is not touched.
  expect((await box(page, "Inputs")).width).toBeCloseTo(start.width, 0);
  expect(Number(await columns.getAttribute("aria-valuenow"))).toBeGreaterThan(55);
  // What is saved is where the divider ended up, not where it was a moment before.
  const room = start.width * 2;
  expect((await savedLayout(page))["columns-top"] * room).toBeCloseTo(start.width + 200, 0);

  await dragBar(page, "Resize the top and bottom rows", 30, -100);
  expect((await box(page, "Template")).height).toBeCloseTo(start.height - 100, 0);
  expect((await box(page, "Output")).height).toBeCloseTo(start.height - 100, 0);

  await page.reload();
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 200, 0);
  expect((await box(page, "Template")).height).toBeCloseTo(start.height - 100, 0);

  // The dividers also answer to the keyboard, and a double click puts one back for good.
  await columns.focus();
  await page.keyboard.press("ArrowLeft");
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 184, 0);
  await columns.dblclick();
  expect((await box(page, "Template")).width).toBeCloseTo(start.width, 0);
  expect(await savedLayout(page)).not.toHaveProperty("columns-top");

  // A pane cannot be dragged out of existence, and a click that moves nothing saves nothing.
  await dragBar(page, "Resize the template and the output", -5000, 0);
  expect((await box(page, "Template")).width).toBe(280);
  await dragBar(page, "Resize the inputs and the tools", 0, 0);
  expect(await savedLayout(page)).not.toHaveProperty("columns-bottom");
});

test("a divider announces its real limits from the moment it appears", async ({ page }) => {
  // Record the limits as the divider is first put in the page, before any frame passes.
  await page.addInitScript(() => {
    const first: string[] = [];
    Object.assign(window, { firstLimits: first });
    new MutationObserver(() => {
      const bar = document.querySelector('[aria-label="Resize the template and the output"]');
      if (bar && !first.length) first.push(`${bar.getAttribute("aria-valuemin")}-${bar.getAttribute("aria-valuemax")}`);
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.reload();
  const columns = page.getByRole("separator", { name: "Resize the template and the output" });
  await expect(columns).toBeVisible();
  const settled = `${await columns.getAttribute("aria-valuemin")}-${await columns.getAttribute("aria-valuemax")}`;
  expect(settled).not.toBe("0-100");
  expect(await page.evaluate(() => (window as unknown as { firstLimits: string[] }).firstLimits[0])).toBe(settled);
});

test("the side panel opens beside the editor without rebuilding it, and its width can be dragged", async ({ page }) => {
  // Mark the editor's element: if the layout rebuilt the editor, the mark (and the undo history) would be gone.
  await page.locator(".cm-editor").first().evaluate((editor) => editor.setAttribute("data-same", "yes"));
  const library = page.locator("header").getByRole("button", { name: "Library", exact: true });
  await library.click();
  await expect(pane(page, "Library")).toBeVisible();
  const start = await box(page, "Library");
  await dragBar(page, "Resize the side panel", 120, 0);
  expect((await box(page, "Library")).width).toBeCloseTo(start.width + 120, 0);

  // Closing the panel while its divider is held must not leave the page in resize mode.
  const at = (await page.getByRole("separator", { name: "Resize the side panel" }).boundingBox())!;
  await page.mouse.move(at.x + 4, at.y + 100);
  await page.mouse.down();
  await library.focus();
  await page.keyboard.press("Enter");
  await expect(pane(page, "Library")).toHaveCount(0);
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.body.style.cursor)).toBe("");
  await expect(page.locator(".cm-editor[data-same]")).toHaveCount(1);

  await library.click();
  expect((await box(page, "Library")).width).toBeCloseTo(start.width + 120, 0);

  // In a window too small for the saved width the panel is drawn narrower, but pressing a key
  // that cannot move the divider does not replace the saved width with the narrower one.
  const saved = (await savedLayout(page)).side;
  await page.setViewportSize({ width: 1024, height: 768 });
  expect((await box(page, "Library")).width).toBeLessThan(saved);
  await page.getByRole("separator", { name: "Resize the side panel" }).focus();
  await page.keyboard.press("ArrowRight");
  expect((await savedLayout(page)).side).toBe(saved);
});

test("pane headers stay on one row while their controls fit", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  await expect(pane(page, "Library")).toBeVisible();
  expect((await pane(page, "Tools").locator("header").boundingBox())!.height).toBeLessThan(40);
  // Side by side, the two headers of a row are the same height.
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  const heights = await Promise.all(["Inputs", "Tools"].map(async (title) => (await pane(page, title).locator("header").boundingBox())!.height));
  expect(heights[0]).toBe(heights[1]);
  // The handle for moving a pane is the size of the handle on a message (24 pixels), and takes exactly that
  // room: it is pulled 10 pixels into the header's padding, so the title starts 24 + 8 - 10 pixels further in
  // than it does in a pane that has no handle. No more than that, so the controls still fit on one row.
  const indent = async (title: string) => {
    const header = (await pane(page, title).locator("> header").boundingBox())!;
    return (await pane(page, title).locator("> header > h2").boundingBox())!.x - header.x;
  };
  await page.locator("header").getByRole("button", { name: "Library", exact: true }).click();
  const plain = await indent("Library");
  const handle = (await page.getByRole("button", { name: "Move the Tools pane" }).boundingBox())!;
  expect(handle.width).toBe(24);
  for (const title of ["Template", "Output", "Inputs", "Tools"]) expect(await indent(title)).toBe(plain + handle.width + 8 - 10);
});

/** Presses the mouse on a pane's title and moves it to a point across another pane (or the same one), each from 0 to 1. */
async function dragPane(page: Page, title: string, onto: string, x: number, y: number) {
  const from = (await pane(page, title).locator("> header > h2").boundingBox())!;
  const to = await box(page, onto);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width * x, to.y + to.height * y, { steps: 6 });
}
const savedPanes = (page: Page) => page.evaluate(() => localStorage.getItem("jinjr:panes"));

test("a pane dragged onto the middle of another swaps with it, without rebuilding either", async ({ page }) => {
  // Give the editor something to undo and the output somewhere to scroll.
  await setTemplate(page, "{% for i in range(300) %}line {{ i }}\n{% endfor %}");
  await expect(output(page)).toContainText("line 299");
  await page.locator(".cm-editor").first().evaluate((editor) => editor.setAttribute("data-same", "yes"));
  await output(page).evaluate((element) => (element.scrollTop = 1500));
  const [template, out] = [await box(page, "Template"), await box(page, "Output")];

  await page.locator(".cm-content").first().click();
  await dragPane(page, "Template", "Output", 0.5, 0.5);
  // While it is held, the place it will take is shown and the pane itself is faded.
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toBeVisible();
  await expect(drop).toHaveText("Template");
  await expect.poll(async () => (await drop.boundingBox())?.x).toBeCloseTo(out.x, 0);
  const held = page.locator("[data-moving]");
  await expect(held).toHaveCount(1);
  await expect(held.getByRole("heading", { name: "Template" })).toBeVisible();
  await expect(held).toHaveCSS("opacity", "0.4");
  await page.mouse.up();
  await expect(drop).toBeHidden();
  await expect(held).toHaveCount(0);

  expect(await box(page, "Template")).toEqual(out);
  expect(await box(page, "Output")).toEqual(template);
  // The same editor, with its history and the keyboard; the same output, scrolled where it was.
  await expect(page.locator(".cm-editor[data-same]")).toHaveCount(1);
  await expect(page.locator(".cm-editor.cm-focused")).toHaveCount(1);
  expect(await output(page).evaluate((element) => element.scrollTop)).toBe(1500);
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(output(page)).toContainText("<|im_start|>system");
  // The divider is named after the panes that are beside it now.
  await expect(page.getByRole("separator", { name: "Resize the output and the template" })).toBeVisible();
  await expect(page.getByRole("separator", { name: "Resize the template and the output" })).toHaveCount(0);

  await page.reload();
  expect(await box(page, "Template")).toEqual(out);
  expect(await box(page, "Output")).toEqual(template);
});

/**
 * Real touches, as a touchscreen sends them, each finger as [x, y, finger]. A start or a move
 * names every finger then on the screen; an end names the fingers that lift, or none for all of them.
 */
async function fingers(page: Page) {
  const browser = await page.context().newCDPSession(page);
  await browser.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  return (type: "touchStart" | "touchMove" | "touchEnd", points: [x: number, y: number, id: number][]) =>
    browser.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y, id]) => ({ x: Math.round(x), y: Math.round(y), id })) });
}

type Place = { x: number; y: number; width: number; height: number };
const PLACE = ["x", "y", "width", "height"] as const;
/** Waits until the place shown for a held pane is `place`: it slides there from the last one shown. */
async function shows(page: Page, place: Place) {
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toBeVisible();
  await expect
    .poll(async () => {
      const now = await drop.boundingBox();
      return now ? PLACE.filter((key) => Math.abs(now[key] - place[key]) >= 0.5) : null;
    })
    .toEqual([]);
}
const near = (a: Place, b: Place) => {
  for (const key of PLACE) expect(Math.abs(a[key] - b[key]), `${key}: ${a[key]} for ${b[key]}`).toBeLessThan(1);
};

test("a pane dropped on an edge goes where it was shown to go: half of that pane's place, or a whole side", async ({ page }) => {
  const start = { template: await box(page, "Template"), output: await box(page, "Output"), tools: await box(page, "Tools") };
  const left = start.template.x;
  const top = start.template.y;
  const width = start.output.x + start.output.width - left;
  const height = start.tools.y + start.tools.height - top;
  // Half of a length once the divider, 8 wide, is taken off it.
  const half = (length: number) => (length - 8) / 2;

  // The right of the tools: the template takes half of their place, and the output is left the top row to itself.
  let place: Place = { ...start.tools, x: start.tools.x + half(start.tools.width) + 8, width: half(start.tools.width) };
  await dragPane(page, "Template", "Tools", 0.9, 0.5);
  await shows(page, place);
  await page.mouse.up();
  near(await box(page, "Template"), place);
  near(await box(page, "Output"), { ...start.output, x: left, width });
  near(await box(page, "Tools"), { ...start.tools, width: half(start.tools.width) });
  // The divider made for it gets a size of its own.
  await dragBar(page, "Resize the tools and the template", 40, 0);
  const made = Object.keys(await savedLayout(page));
  expect(made).toHaveLength(1);
  expect(made[0]).toMatch(/^split-/);

  // The bottom edge of the workspace: the template as wide as the workspace, under everything else.
  place = { x: left, y: top + half(height) + 8, width, height: half(height) };
  await dragPane(page, "Template", "Inputs", 0.4, 0.99);
  await shows(page, place);
  await page.mouse.up();
  near(await box(page, "Template"), place);
  // The divider it left behind is gone, and its size with it.
  expect(Object.keys(await savedLayout(page))).toEqual([]);

  // The left edge of the workspace: the template as tall as the workspace, everything else to its right.
  place = { x: left, y: top, width: half(width), height };
  await dragPane(page, "Template", "Output", 0.002, 0.5);
  await shows(page, place);
  await page.mouse.up();
  near(await box(page, "Template"), place);
  for (const title of ["Output", "Inputs", "Tools"]) expect((await box(page, title)).x).toBeGreaterThan(place.x + place.width);
  // Three panes now share the bottom row's width, so each may be made narrower than two could.
  const least = Number(await page.getByRole("separator", { name: "Resize the inputs and the tools" }).getAttribute("aria-valuemin"));
  expect(least).toBe(Math.round((184 / ((await box(page, "Inputs")).width + (await box(page, "Tools")).width)) * 100));

  // The arrangement and the sizes of its dividers are kept.
  expect(JSON.parse((await savedPanes(page))!)).toMatchObject({ axis: "x", first: "template" });
  await dragBar(page, "Resize the template and the panes to its right", -150, 0);
  near(await box(page, "Template"), { ...place, width: place.width - 150 });
  await page.reload();
  near(await box(page, "Template"), { ...place, width: place.width - 150 });
  const tree = JSON.parse((await savedPanes(page))!) as { id: string };
  expect(Object.keys(await savedLayout(page))).toEqual([tree.id]);
});

test("a pane made as small as it goes still shows its content", async ({ page }) => {
  // The template down the left, so that the inputs and the tools share half the width.
  await page.getByRole("button", { name: "Move the Template pane" }).click();
  await page.getByRole("menuitem", { name: "Move to the left, full height" }).click();
  await dragBar(page, "Resize the inputs and the tools", 2000, 0);
  await dragBar(page, "Resize the output and the panes below it", 0, 2000);
  const tools = await box(page, "Tools");
  expect(tools.width).toBe(184);
  expect(tools.height).toBe(110);
  // Its seven tabs wrap onto more rows than the pane is tall: they scroll, and leave half the pane to the content.
  const header = pane(page, "Tools").locator("> header");
  expect(await header.evaluate((element) => element.scrollHeight)).toBeGreaterThan(110);
  const shown = (await header.boundingBox())!;
  expect(shown.height).toBeLessThanOrEqual(55);
  expect((await pane(page, "Tools").locator("> div").boundingBox())!.height).toBeGreaterThanOrEqual(50);

  // The last tab starts out of sight. The keyboard brings it into view,
  const run = page.getByRole("tab", { name: "Run" });
  const inView = async () => {
    const at = (await run.boundingBox())!;
    return at.y >= shown.y && at.y + at.height <= shown.y + shown.height;
  };
  expect(await inView()).toBe(false);
  await run.focus();
  expect(await inView()).toBe(true);
  await header.evaluate((element) => (element.scrollTop = 0));
  expect(await inView()).toBe(false);
  // and so does a finger, which scrolls the tabs and can then press it.
  const touch = await fingers(page);
  const tab = (await page.getByRole("tab", { name: "Explain" }).boundingBox())!;
  const x = tab.x + tab.width / 2;
  await touch("touchStart", [[x, tab.y + tab.height / 2, 1]]);
  // At a finger's pace, and at rest before it lifts: tabs flicked away keep gliding, and a touch on them then only stops them.
  for (let moved = 15; moved <= 90; moved += 15) {
    await touch("touchMove", [[x, tab.y + tab.height / 2 - moved, 1]]);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(200);
  await touch("touchEnd", []);
  await expect.poll(inView).toBe(true);
  const at = (await run.boundingBox())!;
  await touch("touchStart", [[at.x + at.width / 2, at.y + at.height / 2, 1]]);
  // A finger rests a moment: one that comes up at once after a scroll is not taken for a tap.
  await page.waitForTimeout(80);
  await touch("touchEnd", []);
  await expect(run).toHaveAttribute("aria-selected", "true");
});

test("a drag can be given up, and a press on a header's controls is not a drag", async ({ page }) => {
  const start = await box(page, "Template");
  const drop = page.getByTestId("pane-drop");
  const cursor = () => page.evaluate(() => document.body.style.cursor);
  await dragPane(page, "Template", "Tools", 0.5, 0.5);
  await expect(drop).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drop).toBeHidden();
  await expect.poll(cursor).toBe("");
  // Given up, it stays given up while the button is still down.
  await page.mouse.move(start.x + start.width + 300, start.y + 200, { steps: 3 });
  await expect(drop).toBeHidden();
  await page.mouse.up();
  expect(await box(page, "Template")).toEqual(start);

  // Over the pane's own middle there is nowhere to go.
  await dragPane(page, "Template", "Template", 0.5, 0.6);
  await expect(drop).toBeHidden();
  await page.mouse.up();
  expect(await box(page, "Template")).toEqual(start);

  // A drag from the handle that is given up and let go back on the handle does not open its menu,
  const handle = page.getByRole("button", { name: "Move the Template pane" });
  const grip = (await handle.boundingBox())!;
  const on = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await page.mouse.move(on.x, on.y);
  await page.mouse.down();
  const tools = await box(page, "Tools");
  await page.mouse.move(tools.x + tools.width / 2, tools.y + tools.height / 2, { steps: 4 });
  await expect(drop).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.move(on.x, on.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  // and the next press on it is an ordinary one.
  await handle.click();
  await expect(page.getByRole("menuitem")).toHaveCount(7);
  await page.keyboard.press("Escape");

  // A tab in a header is pressed, not dragged, even when the hand slips.
  const tab = (await page.getByRole("tab", { name: "Matrix" }).boundingBox())!;
  await page.mouse.move(tab.x + 5, tab.y + 5);
  await page.mouse.down();
  await page.mouse.move(tab.x - 300, tab.y - 300, { steps: 4 });
  await expect(drop).toBeHidden();
  await page.mouse.up();
  expect(await savedPanes(page)).toBeNull();
});

test("a second finger on another header neither starts a drag nor upsets the one in hand", async ({ page }) => {
  await dragPane(page, "Template", "Output", 0.5, 0.5);
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toHaveText("Template");
  // A second pointer goes down on the tools' title, moves across the workspace and comes up.
  await pane(page, "Tools").locator("> header > h2").evaluate((title) => {
    const at = title.getBoundingClientRect();
    const event = (type: string, x: number, y: number) =>
      new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: false, button: 0, clientX: x, clientY: y });
    title.dispatchEvent(event("pointerdown", at.left + 5, at.top + 5));
    window.dispatchEvent(event("pointermove", at.left - 400, at.top - 300));
    window.dispatchEvent(event("pointerup", at.left - 400, at.top - 300));
  });
  await expect(drop).toHaveText("Template");
  await expect(page.locator("[data-moving]")).toHaveCount(1);
  await page.mouse.up();
  // The first drag ends as it would have, and leaves nothing behind.
  expect((await box(page, "Template")).x).toBeGreaterThan((await box(page, "Output")).x);
  await expect(page.locator("[data-moving]")).toHaveCount(0);
  expect(await page.evaluate(() => [document.body.style.cursor, document.body.style.userSelect])).toEqual(["", ""]);
});

test("with two fingers down, a pane and a divider are not dragged at once", async ({ page }) => {
  const touch = await fingers(page);
  const start = { inputs: await box(page, "Inputs"), output: await box(page, "Output") };
  const title = (await pane(page, "Template").locator("> header > h2").boundingBox())!;
  const bar = (await page.getByRole("separator", { name: "Resize the inputs and the tools" }).boundingBox())!;
  const first = { x: title.x + 10, y: title.y + 10 };
  const to = { x: start.output.x + start.output.width / 2, y: start.output.y + start.output.height / 2 };
  const second = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
  const styles = () => page.evaluate(() => [document.body.style.cursor, document.body.style.userSelect]);

  // One finger takes the template over the output,
  await touch("touchStart", [[first.x, first.y, 1]]);
  for (let step = 1; step <= 5; step++) {
    await touch("touchMove", [[first.x + ((to.x - first.x) * step) / 5, first.y + ((to.y - first.y) * step) / 5, 1]]);
  }
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toHaveText("Template");
  // then a second one lands on a divider and pulls at it: the divider stays put, and the pane stays in hand.
  await touch("touchStart", [[to.x, to.y, 1], [second.x, second.y, 2]]);
  for (let step = 1; step <= 4; step++) await touch("touchMove", [[to.x, to.y, 1], [second.x + step * 30, second.y, 2]]);
  await expect(drop).toHaveText("Template");
  expect((await box(page, "Inputs")).width).toBe(start.inputs.width);
  expect(await styles()).toEqual(["grabbing", "none"]);
  // The second finger lifts first: the pane is still held by the first.
  await touch("touchEnd", [[second.x + 120, second.y, 2]]);
  await expect(drop).toHaveText("Template");
  await expect(page.locator("[data-moving]")).toHaveCount(1);
  expect(await styles()).toEqual(["grabbing", "none"]);
  await touch("touchEnd", []);

  // The template went where it was shown, and the page is as it was before either finger came down.
  await expect.poll(async () => (await box(page, "Template")).x).toBeGreaterThan(start.output.x - 1);
  expect((await box(page, "Inputs")).width).toBe(start.inputs.width);
  await expect(page.locator("[data-moving]")).toHaveCount(0);
  expect(await styles()).toEqual(["", ""]);
});

test("a second finger on a divider that is being dragged neither moves it nor lets it go", async ({ page }) => {
  const touch = await fingers(page);
  const divider = page.getByRole("separator", { name: "Resize the inputs and the tools" });
  const bar = (await divider.boundingBox())!;
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height / 2;
  const width = (await box(page, "Inputs")).width;
  const inputs = async () => (await box(page, "Inputs")).width;

  await touch("touchStart", [[x, y, 1]]);
  for (let moved = 20; moved <= 60; moved += 20) await touch("touchMove", [[x - moved, y, 1]]);
  await expect.poll(inputs).toBeCloseTo(width - 60, 0);
  // A second finger lands on the divider where it now is and pulls the other way.
  await touch("touchStart", [[x - 60, y, 1], [x - 60, y + 30, 2]]);
  for (let moved = 40; moved <= 160; moved += 40) await touch("touchMove", [[x - 60, y, 1], [x - 60 + moved, y + 30, 2]]);
  expect(await inputs()).toBeCloseTo(width - 60, 0);
  // It lifts: the first still holds the divider, and goes on moving it.
  await touch("touchEnd", [[x + 100, y + 30, 2]]);
  await expect(divider).toHaveAttribute("data-dragging", "true");
  expect(await page.evaluate(() => document.body.style.cursor)).toBe("col-resize");
  await touch("touchMove", [[x - 90, y, 1]]);
  await expect.poll(inputs).toBeCloseTo(width - 90, 0);
  await touch("touchEnd", []);
  await expect(divider).not.toHaveAttribute("data-dragging");
  expect(await page.evaluate(() => [document.body.style.cursor, document.body.style.userSelect])).toEqual(["", ""]);
  expect(await inputs()).toBeCloseTo(width - 90, 0);
});

test("a pane taken up by a finger while the mouse holds a divider takes the drag over", async ({ page }) => {
  const touch = await fingers(page);
  const styles = () => page.evaluate(() => [document.body.style.cursor, document.body.style.userSelect]);
  const bar = (await page.getByRole("separator", { name: "Resize the inputs and the tools" }).boundingBox())!;
  const at = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 50, at.y, { steps: 3 });
  expect(await styles()).toEqual(["col-resize", "none"]);
  const width = (await box(page, "Inputs")).width;

  const title = (await pane(page, "Template").locator("> header > h2").boundingBox())!;
  const out = await box(page, "Output");
  const from = { x: title.x + 10, y: title.y + 10 };
  const to = { x: out.x + out.width / 2, y: out.y + out.height / 2 };
  await touch("touchStart", [[from.x, from.y, 1]]);
  for (let step = 1; step <= 5; step++) await touch("touchMove", [[from.x + ((to.x - from.x) * step) / 5, from.y + ((to.y - from.y) * step) / 5, 1]]);
  await expect(page.getByTestId("pane-drop")).toHaveText("Template");
  // The page is the pane's now, and stays so: the divider was let go of, and the mouse no longer moves it.
  await expect(page.getByRole("separator", { name: "Resize the inputs and the tools" })).not.toHaveAttribute("data-dragging");
  expect(await styles()).toEqual(["grabbing", "none"]);
  await page.mouse.move(at.x - 200, at.y, { steps: 3 });
  expect((await box(page, "Inputs")).width).toBe(width);
  expect(await styles()).toEqual(["grabbing", "none"]);
  await touch("touchEnd", []);
  await expect.poll(async () => (await box(page, "Template")).x).toBeGreaterThan(out.x - 1);
  expect(await styles()).toEqual(["", ""]);
  await page.mouse.up();
  expect(await styles()).toEqual(["", ""]);
});

test("in a window too short for the panes, a held pane is still shown where it will go", async ({ page }) => {
  await page.addStyleTag({ content: '[data-testid="pane-drop"] { transition: none !important; }' });
  await page.setViewportSize({ width: 1024, height: 330 });
  await expect.poll(async () => (await box(page, "Tools")).height).toBeLessThan(150);
  // Under the tools: three panes high, which the window has no room for. Each keeps its least height and the page grows.
  await dragPane(page, "Template", "Tools", 0.5, 0.75);
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toBeVisible();
  const place = (await drop.boundingBox())!;
  expect(place.height).toBe(110);
  await page.mouse.up();
  near(await box(page, "Template"), place);
  expect((await box(page, "Template")).y + 110).toBeGreaterThan(330);
});

test("a drag whose release never arrives does not swallow the next click", async ({ page }) => {
  await dragPane(page, "Template", "Tools", 0.5, 0.5);
  await expect(page.getByTestId("pane-drop")).toBeVisible();
  await page.keyboard.press("Escape");
  // The release goes missing, as when the button comes up outside the window.
  await page.evaluate(() => document.addEventListener("pointerup", (event) => event.stopImmediatePropagation(), { capture: true, once: true }));
  await page.mouse.up();
  await page.locator("header").getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("the place shown for a held pane allows for the least size of each pane", async ({ page }) => {
  // The place is read as soon as it is shown, without waiting for it to slide there.
  await page.addStyleTag({ content: '[data-testid="pane-drop"] { transition: none !important; }' });
  await page.setViewportSize({ width: 1024, height: 768 });
  // The tools as narrow as two panes in a row let them be: half of that is less than a pane can have.
  await dragBar(page, "Resize the inputs and the tools", 2000, 0);
  await expect.poll(async () => (await box(page, "Tools")).width).toBe(280);
  await dragPane(page, "Template", "Tools", 0.9, 0.5);
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toBeVisible();
  const place = (await drop.boundingBox())!;
  expect(place.width).toBe(184);
  await page.mouse.up();
  near(await box(page, "Template"), place);
  expect((await box(page, "Tools")).width).toBe(184);
});

test("panes are moved from the keyboard through the handle's menu", async ({ page }) => {
  const start = { template: await box(page, "Template"), tools: await box(page, "Tools") };
  const handle = page.getByRole("button", { name: "Move the Template pane" });
  await handle.focus();
  await page.keyboard.press("Enter");
  // Every place it can go, and no way back to the start while it is there.
  await expect(page.getByRole("menuitem")).toHaveText([
    "Swap with Output",
    "Swap with Inputs",
    "Swap with Tools",
    "Move to the left, full height",
    "Move to the right, full height",
    "Move to the top, full width",
    "Move to the bottom, full width",
  ]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  expect(await box(page, "Template")).toEqual(start.tools);
  expect(await box(page, "Tools")).toEqual(start.template);
  // The keyboard is still on the handle, which moved with its pane.
  await expect(handle).toBeFocused();

  // A click on the handle opens the same menu.
  await handle.click();
  await page.getByRole("menuitem", { name: "Reset the layout" }).click();
  expect(await box(page, "Template")).toEqual(start.template);
  expect(await savedPanes(page)).toBeNull();
});

test("Settings puts the panes back where they started, and leaves the dividers alone", async ({ page }) => {
  const start = { template: await box(page, "Template"), tools: await box(page, "Tools") };
  const openSettings = () => page.locator("header").getByRole("button", { name: "Settings" }).click();
  const reset = page.getByRole("dialog").getByRole("button", { name: "Reset the layout" });
  // With nothing moved there is nothing to reset.
  await openSettings();
  await expect(reset).toBeDisabled();
  await expect(page.getByRole("dialog")).toContainText("The panes are where they started.");
  await page.keyboard.press("Escape");

  await dragBar(page, "Resize the top and bottom rows", 0, -100);
  await dragBar(page, "Resize the template and the output", 100, 0);
  expect(Object.keys(await savedLayout(page)).sort()).toEqual(["columns-top", "rows"]);
  // Onto the right of the tools: the top row's divider goes, and the size it was given with it.
  await dragPane(page, "Template", "Tools", 0.9, 0.5);
  await page.mouse.up();
  expect((await box(page, "Template")).y).toBeGreaterThan(start.template.y + 200);
  expect(await savedPanes(page)).not.toBeNull();
  expect(Object.keys(await savedLayout(page))).toEqual(["rows"]);

  await openSettings();
  await expect(reset).toBeEnabled();
  await reset.click();
  // Said and done at once, behind the dialog.
  await expect(reset).toBeDisabled();
  await page.keyboard.press("Escape");
  near(await box(page, "Template"), { ...start.template, height: start.template.height - 100 });
  near(await box(page, "Tools"), { ...start.tools, y: start.tools.y - 100, height: start.tools.height + 100 });
  expect(await savedPanes(page)).toBeNull();
  // The divider that was there all along is where it was left; the one that went away starts again at half.
  expect(Object.keys(await savedLayout(page))).toEqual(["rows"]);
});

test("on a narrow screen the panes stack in their usual order, however they are arranged", async ({ page }) => {
  await dragPane(page, "Tools", "Template", 0.5, 0.5);
  await page.mouse.up();
  const arranged = () => expect.poll(async () => (await box(page, "Tools")).y < (await box(page, "Inputs")).y).toBe(true);
  await arranged();
  const saved = await savedPanes(page);
  expect(saved).not.toBeNull();

  // The keyboard stays in the editor while the panes are put in their stacking order.
  await page.locator(".cm-content").first().click();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect
    .poll(async () => {
      const tops = await Promise.all(["Template", "Output", "Inputs", "Tools"].map(async (title) => (await box(page, title)).y));
      return tops.every((y, i) => i === 0 || y > tops[i - 1]);
    })
    .toBe(true);
  await expect(page.locator(".cm-editor.cm-focused")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Move the Template pane" })).toBeHidden();
  // Stacked panes are not dragged: a press on a title that moves well across the screen shows nothing and changes nothing.
  const title = (await pane(page, "Template").locator("> header > h2").boundingBox())!;
  await page.mouse.move(title.x + 10, title.y + 10);
  await page.mouse.down();
  await page.mouse.move(title.x + 300, title.y + 250, { steps: 6 });
  await expect(page.getByTestId("pane-drop")).toBeHidden();
  await page.mouse.up();
  expect(await savedPanes(page)).toBe(saved);

  // Wide again, the arrangement is back.
  await page.setViewportSize({ width: 1440, height: 900 });
  await arranged();
});

test("a pane held while the window is made narrow is let go of where it was", async ({ page }) => {
  await dragPane(page, "Template", "Tools", 0.5, 0.5);
  const drop = page.getByTestId("pane-drop");
  await expect(drop).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(drop).toBeHidden();
  await expect(page.locator("[data-moving]")).toHaveCount(0);
  await page.mouse.move(400, 500, { steps: 4 });
  await expect(drop).toBeHidden();
  await page.mouse.up();
  expect(await savedPanes(page)).toBeNull();
  expect(await page.evaluate(() => document.body.style.cursor)).toBe("");
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect.poll(async () => (await box(page, "Template")).y < (await box(page, "Tools")).y).toBe(true);
  expect((await box(page, "Template")).x).toBeLessThan((await box(page, "Output")).x);
});

test("a menu opened in a small pane is shown whole", async ({ page }) => {
  // Make the inputs pane as short as it goes; the menu has ten entries.
  await dragBar(page, "Resize the top and bottom rows", 0, 2000);
  expect((await box(page, "Inputs")).height).toBeLessThan(120);
  await page.getByRole("button", { name: "Examples" }).click();
  const items = page.getByRole("menuitem");
  await expect(items).toHaveCount(10);
  for (const item of await items.all()) await expect(item).toBeInViewport({ ratio: 1 });
  await items.last().click({ trial: true });
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
});

test("menus work from the keyboard and stay open while something else scrolls", async ({ page }) => {
  const exportButton = page.getByRole("button", { name: "Export" });
  await exportButton.focus();
  await page.keyboard.press("Enter");
  const items = page.getByRole("menuitem");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(items).toHaveCount(0);
  await expect(exportButton).toBeFocused();

  // Tab leaves the menu and carries on from the button.
  await page.keyboard.press("Enter");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(items).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Share" })).toBeFocused();

  // Choosing an entry with the keyboard applies it and returns to the button.
  const examples = page.getByRole("button", { name: "Examples" });
  await examples.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  const chosen = await items.last().innerText();
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(items).toHaveCount(0);
  await expect(examples).toBeFocused();
  expect(chosen.length).toBeGreaterThan(0);

  // A pane scrolling on its own (as when a trace plays) is no reason to close a menu elsewhere.
  await setTemplate(page, "{% for i in range(300) %}line {{ i }}\n{% endfor %}");
  await expect(output(page)).toContainText("line 299");
  await exportButton.click();
  await expect(items.first()).toBeVisible();
  await output(page).evaluate((element) => element.scrollTo(0, 400));
  await page.waitForTimeout(200);
  await expect(items.first()).toBeVisible();
});

test("on a phone the panes stack in reading order and nothing runs off the side", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("separator")).toHaveCount(0);
  const titles = ["Template", "Output", "Inputs", "Tools"];
  const tops = await Promise.all(titles.map(async (title) => (await box(page, title)).y));
  for (let i = 1; i < tops.length; i++) expect(tops[i]).toBeGreaterThan(tops[i - 1]);
  // The order on screen is also the order a keyboard or a screen reader goes through.
  const headings = await page.locator("main section h2").allInnerTexts();
  expect(headings.map((text) => titles.find((title) => text.toLowerCase().startsWith(title.toLowerCase())))).toEqual(titles);

  // The page scrolls down, never sideways, and every tab is on screen without scrolling a tab strip.
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(await fits()).toBe(true);
  for (const title of ["Inputs", "Tools"]) {
    const header = (await pane(page, title).locator("header").boundingBox())!;
    for (const tab of await pane(page, title).getByRole("tab").all()) {
      const at = (await tab.boundingBox())!;
      expect(at.x).toBeGreaterThanOrEqual(header.x);
      expect(at.x + at.width).toBeLessThanOrEqual(header.x + header.width);
      // Wrapped onto a row inside the header, not cut off below it.
      expect(at.y).toBeGreaterThanOrEqual(header.y);
      expect(at.y + at.height).toBeLessThanOrEqual(header.y + header.height);
    }
  }
  // It is the page that scrolls, so the browser's own bars can hide.
  await page.evaluate(() => window.scrollTo(0, 600));
  expect(await page.evaluate(() => window.scrollY)).toBe(600);
  await page.evaluate(() => window.scrollTo(0, 0));
  // A pane is as tall as its content: the short starter template does not get most of the screen.
  expect((await box(page, "Template")).height).toBeLessThan(400);

  // Header buttons that show only an icon here still have names.
  await page.locator("header").first().getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Import a chat template" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("header").first().getByRole("button", { name: "Library", exact: true }).click();
  await expect(pane(page, "Library")).toBeVisible();
  await page.locator("header").first().getByRole("button", { name: "Library", exact: true }).click();

  // A dialog fits the screen, and so does everything in it.
  await page.locator("header").first().getByRole("button", { name: "Build" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  for (const part of [dialog, dialog.locator("pre"), dialog.getByRole("button", { name: "Turn markers" })]) {
    const at = (await part.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(390);
  }
  await page.keyboard.press("Escape");

  // Still nothing off the side on the narrowest phones.
  await page.setViewportSize({ width: 320, height: 568 });
  expect(await fits()).toBe(true);
});

test("on a phone stepping through a trace keeps the Step button on screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await pythonReady(page);
  await page.getByRole("tab", { name: "Trace" }).click();
  const step = page.getByRole("button", { name: /^Step/ });
  await step.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  for (let i = 0; i < 4; i++) await step.click();
  await expect(step).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
});

test("on a phone a long pane scrolls inside and keeps its footer and table header in view", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setTemplate(page, "{% for i in range(300) %}line {{ i }}\n{% endfor %}");
  await expect(output(page)).toContainText("line 299");
  const out = pane(page, "Output");
  await out.scrollIntoViewIfNeeded();
  const outer = (await out.boundingBox())!;
  expect(outer.height).toBeLessThanOrEqual(844 * 0.8 + 1);
  const footer = (await out.locator("footer").boundingBox())!;
  expect(footer.y + footer.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
  // The long template scrolls inside its pane too, with the caret reachable.
  await setTemplate(page, Array.from({ length: 200 }, (_, i) => `{# line ${i} #}`).join("\n"));
  expect((await box(page, "Template")).height).toBeLessThanOrEqual(844 * 0.8 + 1);
  await expect(page.locator(".cm-content").getByText("line 199")).toBeInViewport();

  await page.getByRole("tab", { name: "Matrix" }).click();
  const tools = pane(page, "Tools");
  const head = tools.locator("thead");
  await expect(head).toBeVisible();
  await tools.locator("tbody tr").last().scrollIntoViewIfNeeded();
  const toolsBox = (await tools.boundingBox())!;
  const headBox = (await head.boundingBox())!;
  expect(headBox.y).toBeGreaterThanOrEqual(toolsBox.y);
  expect(headBox.y + headBox.height).toBeLessThanOrEqual(toolsBox.y + toolsBox.height);
});

/** Whether the highlighted template code is inside the visible part of the editor. */
async function highlightShown(page: Page) {
  const editor = (await page.getByTestId("template-editor").boundingBox())!;
  const mark = (await page.locator(".cm-content .j-focus, .cm-content .j-step").first().boundingBox())!;
  return mark.y >= editor.y && mark.y + mark.height <= editor.y + editor.height;
}
// Many templates in the wild are one very long line; the editor wraps it over dozens of rows.
const ONE_LINE = Array.from({ length: 400 }, (_, i) => `{{ "seg${i}" }} `).join("");

test("pinning output scrolls a one-line template to the code that wrote it", async ({ page }) => {
  await setTemplate(page, ONE_LINE);
  await pythonReady(page);
  const piece = (text: string) => output(page).locator("[data-span]", { hasText: new RegExp(`^${text}$`) });
  await page.getByTestId("template-editor").locator(".cm-scroller").evaluate((scroller) => scroller.scrollTo(0, 0));
  await piece("seg399").click();
  await expect.poll(() => highlightShown(page)).toBe(true);
  await piece("seg0").click();
  await expect.poll(() => highlightShown(page)).toBe(true);
  await piece("seg200").click();
  await expect.poll(() => highlightShown(page)).toBe(true);
});

test("on a phone, stepping through a one-line template shows the code without moving the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setTemplate(page, ONE_LINE);
  await pythonReady(page);
  await page.getByRole("tab", { name: "Trace" }).click();
  const step = page.getByRole("button", { name: /^Step/ });
  await step.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => window.scrollY);
  // Go most of the way through, then check where the editor is, without leaving the step controls.
  await page.getByRole("slider").fill("700");
  await step.click();
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await expect(page.locator(".cm-content .j-step")).toHaveCount(1);
  await expect
    .poll(async () => {
      const scroller = (await page.getByTestId("template-editor").locator(".cm-scroller").boundingBox())!;
      const mark = (await page.locator(".cm-content .j-step").first().boundingBox())!;
      return mark.y >= scroller.y && mark.y + mark.height <= scroller.y + scroller.height;
    })
    .toBe(true);
});

test("on a phone, code stepped to while the editor was off screen is in view on coming back to it", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Long words wrap early, which makes the height of lines the editor has not drawn hard for it to estimate.
  const lines = Array.from({ length: 600 }, (_, i) => `{{ "row${i}" }}${" a_word_of_twenty_five_chars".repeat((i * 7) % 12)}`);
  await setTemplate(page, lines.join("\n"));
  await pythonReady(page);
  await page.getByRole("tab", { name: "Trace" }).click();
  const step = page.getByRole("button", { name: /^Step/ });
  await step.scrollIntoViewIfNeeded();
  await expect(page.getByTestId("template-editor")).not.toBeInViewport();
  await page.getByRole("slider").fill("900");
  await step.click();
  await page.getByTestId("template-editor").scrollIntoViewIfNeeded();
  await expect.poll(() => highlightShown(page)).toBe(true);
});

test("the builder writes a template that renders", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Build" }).click();
  await page.getByRole("button", { name: "Header tokens" }).click();
  await page.getByRole("button", { name: "Use this template" }).click();
  await expect(output(page)).toContainText("<|start_header_id|>user<|end_header_id|>");
});

const messageTexts = (inputs: Locator) => inputs.locator('textarea[aria-label^="Content of message"]').evaluateAll((all) => all.map((el) => (el as HTMLTextAreaElement).value.slice(0, 8)));

/** Presses a message's grip and moves to the top or bottom edge of another card; the caller lets go. */
async function dragMessage(page: Page, inputs: Locator, from: number, over: number, edge: "above" | "below") {
  const grip = (await inputs.getByRole("button", { name: "Drag to reorder" }).nth(from).boundingBox())!;
  const card = (await inputs.locator("[data-message-card]").nth(over).boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x, edge === "below" ? card.y + card.height - 2 : card.y + 2, { steps: 4 });
}

test("messages are reordered by dragging, down, up and into the middle", async ({ page }) => {
  await setTemplate(page, LOOP);
  const inputs = pane(page, "Inputs");
  await expect(inputs.getByLabel("Content of message 3")).toBeVisible();
  const start = ["You are ", "Why is t", "Sunlight", "And at s"];
  expect(await messageTexts(inputs)).toEqual(start);

  // The first card past the third lands in the middle of the list.
  await dragMessage(page, inputs, 0, 2, "below");
  await expect(inputs.getByTestId("drop-line")).toHaveCount(1);
  await page.mouse.up();
  await expect(inputs.getByTestId("drop-line")).toHaveCount(0);
  expect(await messageTexts(inputs)).toEqual(["Why is t", "Sunlight", "You are ", "And at s"]);
  await expect(output(page)).toContainText("<user>Why is the sky blue?<assistant>Sunlight scatters off air molecules, and blue light scatters the most.<system>You are a helpful assistant.<user>And at sunset?");

  // The last card above the second goes up.
  await dragMessage(page, inputs, 3, 1, "above");
  await page.mouse.up();
  expect(await messageTexts(inputs)).toEqual(["Why is t", "And at s", "Sunlight", "You are "]);
});

test("a drop where the card already is, or after Escape, changes nothing", async ({ page }) => {
  const inputs = pane(page, "Inputs");
  await expect(inputs.getByLabel("Content of message 3")).toBeVisible();
  const start = await messageTexts(inputs);

  // Both gaps beside the card leave it in place, and show no line.
  // The card being dragged is dimmed, which shows that the gesture did start.
  const dragged = inputs.locator("[data-message-card]").nth(1);
  await dragMessage(page, inputs, 1, 1, "above");
  await expect(dragged).toHaveClass(/opacity-50/);
  await expect(inputs.getByTestId("drop-line")).toHaveCount(0);
  await page.mouse.up();
  await expect(dragged).not.toHaveClass(/opacity-50/);
  expect(await messageTexts(inputs)).toEqual(start);
  await dragMessage(page, inputs, 1, 1, "below");
  await expect(dragged).toHaveClass(/opacity-50/);
  await expect(inputs.getByTestId("drop-line")).toHaveCount(0);
  await page.mouse.up();
  expect(await messageTexts(inputs)).toEqual(start);

  await dragMessage(page, inputs, 0, 3, "below");
  await expect(inputs.getByTestId("drop-line")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(inputs.getByTestId("drop-line")).toHaveCount(0);
  await page.mouse.up();
  expect(await messageTexts(inputs)).toEqual(start);
});

test("a grip held near the edge of a short pane scrolls only once it is dragged", async ({ page }) => {
  await dragBar(page, "Resize the top and bottom rows", 0, 2000);
  const inputs = pane(page, "Inputs");
  const scroller = inputs.getByTestId("inputs");
  const start = await messageTexts(inputs);
  // Scroll until the second grip sits just above the bottom edge of the pane.
  await scroller.evaluate((el) => {
    const grip = el.querySelectorAll('[aria-label="Drag to reorder"]')[1].getBoundingClientRect();
    el.scrollTop += grip.bottom - (el.getBoundingClientRect().bottom - 10);
  });
  const grip = (await inputs.getByRole("button", { name: "Drag to reorder" }).nth(1).boundingBox())!;
  const edge = (await scroller.boundingBox())!;
  expect(edge.y + edge.height - (grip.y + grip.height)).toBeLessThan(28);
  const resting = await scroller.evaluate((el) => el.scrollTop);

  // Pressing and holding without moving neither scrolls nor moves the message.
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(400);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(resting);
  await page.mouse.up();
  expect(await messageTexts(inputs)).toEqual(start);

  // Moved a little, the same hold scrolls on, and Escape puts everything back.
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 + 6, { steps: 3 });
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(resting);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await messageTexts(inputs)).toEqual(start);
});

test("an unfinished edit and an open row stay with their message when it moves", async ({ page }) => {
  const inputs = pane(page, "Inputs");
  await expect(inputs.getByLabel("Content of message 3")).toBeVisible();
  // Message 0 gets content as parts, and a JSON edit that does not parse yet.
  await inputs.getByRole("button", { name: "Add fields" }).first().click();
  await inputs.getByRole("button", { name: "Content as parts" }).click();
  await inputs.getByLabel("Content parts of message 0").fill("[{");

  await dragMessage(page, inputs, 0, 2, "below");
  await page.mouse.up();
  await expect(inputs.getByLabel("Content parts of message 2")).toHaveValue("[{");
  await expect(inputs.getByLabel("Content of message 0")).toHaveValue("Why is the sky blue?");
  // The row that was opened moved with it.
  await expect(inputs.getByRole("button", { name: "Hide the fields to add" })).toHaveCount(1);
  await expect(inputs.locator("[data-message-card]").nth(2).getByRole("button", { name: "Hide the fields to add" })).toBeVisible();
});

test("a field that is set on a message is shown without opening anything", async ({ page }) => {
  const inputs = pane(page, "Inputs");
  await inputs.getByRole("button", { name: /^Examples/ }).click();
  await page.getByText("Reasoning in history").click();
  await expect(inputs.getByRole("textbox", { name: "reasoning_content" })).toBeVisible();
});

test("loading an example again drops an unfinished edit left in its content", async ({ page }) => {
  const inputs = pane(page, "Inputs");
  const load = async () => {
    await inputs.getByRole("button", { name: /^Examples/ }).click();
    await page.getByText("Content as parts").click();
  };
  await load();
  const parts = inputs.locator('textarea[aria-label^="Content parts of message"]').first();
  await expect(parts).toHaveValue(/"type": "image"/);
  await parts.fill("[{");
  await load();
  await expect(parts).toHaveValue(/"type": "image"/);
});
