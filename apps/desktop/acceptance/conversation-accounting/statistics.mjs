import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] ?? "target/statistics-presentation/browser");
const assets = await mkdtemp(join(tmpdir(), "wanex-statistics-"));
await mkdir(output, { recursive: true });
let browser, server, active;
const evidence = [];
try {
  await buildBrowser({ root: resolve(here, "../../../../packages/assistant-ui"), entry: join(here, "fixture.tsx"), outDir: assets });
  const script = await readFile(join(assets, "app.js"), "utf8"), css = await readFile(join(assets, "app.css"), "utf8");
  server = createServer((request, response) => {
    if (request.url === "/app.js") return sendJavascript(response, script);
    if (request.url === "/app.css") return sendCss(response, css);
    sendHtml(response, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    const locale = theme === "light" ? "en" : "zh-CN";
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, reducedMotion: "reduce" });
    const page = await context.newPage(); active = page; page.setDefaultTimeout(10000);
    const errors = [], external = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (!request.url().startsWith("http://127.0.0.1:")) external.push(request.url()); });
    await page.addInitScript(() => {
      window.violations = [];
      document.addEventListener("securitypolicyviolation", event => window.violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI, styles: [...document.querySelectorAll("style")].map(style => style.textContent) }));
    });
    for (const partialUsage of [0, 1]) {
      const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}&partialUsage=${partialUsage}`);
      assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
      await expect(page.locator('[data-ui-assistant-shell]')).toHaveCSS("color-scheme", theme);
      for (const kind of ["performance", "usage"]) {
        const trigger = page.locator(`[data-ui-statistics-trigger="${kind}"]`);
        await trigger.focus(); await page.keyboard.press("Enter");
        const popup = page.locator('[data-ui-statistics-details]');
        await expect(popup).toBeVisible();
        await expect(popup).not.toContainText(/calls reported usage|次调用已报告用量|10 \/ 11/);
        if (kind === "usage") {
          await expect(popup).toContainText(locale === "en" ? "Total" : "累计用量");
          for (const value of ["143,177 tok", "134,381 tok", "8,796 tok", "117,376 tok", "2,128 tok", "87.3%"])
            await expect(popup).toContainText(value);
          await expect(trigger).toContainText(locale === "en" ? "Total" : "累计");
          await expect(popup).not.toContainText(/~|约/);
        } else {
          await expect(popup).toContainText(locale === "en" ? "Cumulative model request time" : "模型请求累计用时");
          await expect(popup).toContainText(locale === "en" ? "1.5 s" : "1.5 秒");
          await expect(popup).toContainText("100 tok/s");
        }
        const heading = await popup.getByRole("heading").boundingBox(), rows = await popup.locator("dl").boundingBox();
        assert(Math.abs(rows.y - heading.y - heading.height - 12) < 1, "12px title-to-metrics spacing");
        const bounds = await popup.boundingBox();
        assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width);
        assert(await popup.evaluate(node => node.scrollWidth <= node.clientWidth));
        if (partialUsage) await page.screenshot({ path: join(output, `${width}-${theme}-${kind}.png`) });
        await page.keyboard.press("Escape");
        await expect(popup).toHaveCount(0);
        await expect(trigger).toBeFocused();
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(await page.evaluate(() => window.ledger), []);
    }
    // Radix's native scrollbar style is blocked by Host CSP; external CSS already owns it.
    const radixStyle = '[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}';
    for (const violation of await page.evaluate(() => window.violations))
      assert.deepEqual(violation, { directive: "style-src-elem", blocked: "inline", styles: [radixStyle] });
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    evidence.push({ width, theme, locale, partialAndComplete: true, cumulativeLabel: true, exactValues: true, titleGap: 12, keyboard: true, externalRequests: 0 });
    await context.close();
  }
  await writeFile(join(output, "result.json"), JSON.stringify({ passed: true, evidence }, null, 2));
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length, screenshots: 12 }));
} catch (error) {
  if (active && !active.isClosed()) await active.screenshot({ path: join(output, "failure.png") });
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
