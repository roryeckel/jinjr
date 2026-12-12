// Render design/social-preview/social-preview.html to the PNG uploaded as the
// repository's social preview (GitHub: Settings → General → Social preview).
// Uses the Chromium that Playwright installs for `pnpm e2e`.
import { chromium } from "@playwright/test";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = fileURLToPath(new URL("../design/social-preview/", import.meta.url));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(`${dir}social-preview.html`).href);
  await page.waitForSelector("body[data-ready]");
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${dir}social-preview.png` });
  console.log(`Wrote ${dir}social-preview.png`);
} finally {
  await browser.close();
}
