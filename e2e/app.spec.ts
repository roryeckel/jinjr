import { expect, test, type Page } from "@playwright/test";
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

test("the capability matrix tries every kind of conversation", async ({ page }) => {
  await pythonReady(page);
  await page.getByRole("tab", { name: /^Matrix/ }).click();
  await expect(page.getByText("Single user turn")).toBeVisible();
  await expect(page.getByText("works").first()).toBeVisible({ timeout: 30_000 });
});

test("a lesson is solved when the output matches its target", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Learn" }).click();
  await page.getByText("The messages loop").click();
  await expect(page.getByText("Your task")).toBeVisible();
  await setTemplate(page, "{% for message in messages %}\n{{ message.role }}: {{ message.content }}\n{% endfor %}");
  await expect(page.getByText("Solved.")).toBeVisible({ timeout: 45_000 });
});

test("a template imported during a lesson replaces the lesson and is kept", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Learn" }).click();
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

  await page.locator("header").getByRole("button", { name: "Library" }).click();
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
  await page.locator("header").getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: /^Header tokens/ }).click();
  await page.getByLabel("Template name").fill("Second");
  await save.click();
  await expect(page.getByRole("status")).toContainText("Saved “Second”");
  await expect(page.getByRole("button", { name: /^Second/ })).toHaveCount(2);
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

test("dragging a divider resizes the panes, and the layout is kept", async ({ page }) => {
  const start = await box(page, "Template");
  const bar = page.getByRole("separator", { name: "Resize the left and right columns" });
  const at = (await bar.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 200, at.y + 40, { steps: 5 });
  await page.mouse.up();
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 200, 0);
  expect((await box(page, "Inputs")).width).toBeCloseTo(start.width + 200, 0);
  expect((await box(page, "Output")).width).toBeCloseTo(start.width - 200, 0);

  // Each column has its own divider between its two panes.
  const rows = page.getByRole("separator", { name: "Resize the template and the inputs" });
  const row = (await rows.boundingBox())!;
  const output = await box(page, "Output");
  await page.mouse.move(row.x + 50, row.y + row.height / 2);
  await page.mouse.down();
  await page.mouse.move(row.x + 50, row.y + row.height / 2 - 100, { steps: 5 });
  await page.mouse.up();
  expect((await box(page, "Template")).height).toBeCloseTo(start.height - 100, 0);
  expect((await box(page, "Output")).height).toBeCloseTo(output.height, 0);

  await page.reload();
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 200, 0);
  expect((await box(page, "Template")).height).toBeCloseTo(start.height - 100, 0);

  // The dividers also answer to the keyboard, and a double click puts one back.
  await bar.focus();
  await page.keyboard.press("ArrowLeft");
  expect((await box(page, "Template")).width).toBeCloseTo(start.width + 184, 0);
  await bar.dblclick();
  expect((await box(page, "Template")).width).toBeCloseTo(start.width, 0);

  // A pane cannot be dragged out of existence.
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(0, at.y, { steps: 5 });
  await page.mouse.up();
  expect((await box(page, "Template")).width).toBe(280);
});

test("opening the side panel keeps the editor, and its width can be dragged", async ({ page }) => {
  // Mark the editor's element: if the layout rebuilt the editor, the mark (and the undo history) would be gone.
  await page.locator(".cm-editor").first().evaluate((editor) => editor.setAttribute("data-same", "yes"));
  await page.locator("header").getByRole("button", { name: "Library" }).click();
  await expect(pane(page, "Library")).toBeVisible();
  await expect(page.locator(".cm-editor[data-same]")).toHaveCount(1);
  const start = await box(page, "Library");
  const bar = page.getByRole("separator", { name: "Resize the side panel" });
  const at = (await bar.boundingBox())!;
  await page.mouse.move(at.x + at.width / 2, at.y + 200);
  await page.mouse.down();
  await page.mouse.move(at.x + at.width / 2 + 120, at.y + 200, { steps: 5 });
  await page.mouse.up();
  expect((await box(page, "Library")).width).toBeCloseTo(start.width + 120, 0);
});

test("on a phone the panes stack in reading order and nothing runs off the side", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("separator")).toHaveCount(0);
  const tops = await Promise.all(["Template", "Output", "Inputs", "Tools"].map(async (title) => (await box(page, title)).y));
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);

  // The page scrolls down, never sideways, and every tab is on screen without scrolling a tab strip.
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
  expect(await fits()).toBe(true);
  for (const tab of await page.getByRole("tab").all()) {
    const at = (await tab.boundingBox())!;
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(390);
  }
  // A pane is as tall as its content: the short starter template does not get most of the screen.
  expect((await box(page, "Template")).height).toBeLessThan(400);

  // Header buttons that show only an icon here still have names.
  await page.locator("header").first().getByRole("button", { name: "Build" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(await fits()).toBe(true);
  const dialog = (await page.getByRole("dialog").boundingBox())!;
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(390);
});

test("the builder writes a template that renders", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Build" }).click();
  await page.getByRole("button", { name: "Header tokens" }).click();
  await page.getByRole("button", { name: "Use this template" }).click();
  await expect(output(page)).toContainText("<|start_header_id|>user<|end_header_id|>");
});
