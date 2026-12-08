import { expect, test, type Page } from "@playwright/test";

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

test("the builder writes a template that renders", async ({ page }) => {
  await page.locator("header").getByRole("button", { name: "Build" }).click();
  await page.getByRole("button", { name: "Header tokens" }).click();
  await page.getByRole("button", { name: "Use this template" }).click();
  await expect(output(page)).toContainText("<|start_header_id|>user<|end_header_id|>");
});
