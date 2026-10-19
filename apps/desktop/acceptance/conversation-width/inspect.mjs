import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../../../..");
const assets = await mkdtemp(join(tmpdir(), "wanex-conversation-width-")), output = process.argv[2] ?? assets;
await build({ absWorkingDir: join(root, "packages/assistant-ui"), entryPoints: [join(here, "fixture.tsx")], outfile: join(assets, "app.js"), bundle: true, minify: true, jsx: "automatic", platform: "browser", nodePaths: [join(root, "packages/assistant-ui/node_modules")] });
const script = await readFile(join(assets, "app.js"), "utf8"), css = await readFile(join(assets, "app.css"), "utf8");
const server = createServer((request, response) => {
  if (request.url === "/app.css") return sendCss(response, css);
  if (request.url === "/app.js") return sendJavascript(response, script);
  sendHtml(response, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch({ channel: "chrome", headless: true }), evidence = [];
try {
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10000);
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'(?:;|$)/);
    await page.waitForFunction(() => typeof window.selectCase === "function");
    for (const name of ["prose", "code", "indented", "outer", "user", "stream"]) {
      await page.evaluate(name => window.selectCase(name), name);
      const viewport = page.locator('[data-ui-conversation-timeline]');
      await page.waitForFunction(() => document.querySelector('[data-ui-conversation-timeline]').scrollHeight > 0);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const bounds = await viewport.evaluate(v => {
        const column = v.querySelector(':scope > div > div'), r = column.getBoundingClientRect(), outer = v.getBoundingClientRect(), s = getComputedStyle(v);
        const available = v.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
        return { columnLeft: r.left, columnWidth: r.width, expectedWidth: Math.min(760, available), expectedLeft: outer.left + parseFloat(s.paddingLeft) + (available - Math.min(760, available)) / 2,
          viewportWidth: v.clientWidth, scrollWidth: v.scrollWidth, left: v.scrollLeft, rootOverflow: document.documentElement.scrollWidth > innerWidth };
      });
      console.log(JSON.stringify({ theme, width, name, ...bounds }));
      assert.equal(bounds.scrollWidth, bounds.viewportWidth, `${name}: outer width expanded`);
      assert.equal(bounds.left, 0);
      assert.equal(bounds.rootOverflow, false);
      assert.ok(Math.abs(bounds.columnWidth - bounds.expectedWidth) <= 1);
      assert.ok(Math.abs(bounds.columnLeft - bounds.expectedLeft) <= 1, `${name}: column moved`);
      const row = name === "stream" ? page.locator('[data-ui-transient-assistant]') : page.locator(`[data-ui-conversation-row="${name === "user" ? "question" : "answer"}"]`);
      if (name === "prose") { assert.equal(await row.locator('pre').count(), 1); assert.equal(await row.locator('p').count(), 2); }
      const pre = row.locator('pre').first();
      await pre.scrollIntoViewIfNeeded();
      const code = await pre.locator('code').textContent();
      const copy = pre.locator('[data-ui-copy-code]'); await pre.hover(); await copy.click();
      assert.equal(await page.evaluate(() => window.copied.at(-1)), code);
      if (name !== "stream") {
        const message = name === "user" ? row : row.locator('xpath=ancestor::article[@data-ui-assistant-response]');
        const messageCopy = message.locator('[data-ui-copy-message]');
        await messageCopy.scrollIntoViewIfNeeded(); await messageCopy.locator('..').hover(); await messageCopy.click();
        assert.equal(await page.evaluate(() => window.copied.at(-1) === window.currentSource), true);
      }
      if (name !== "prose") {
        assert.equal(await pre.evaluate(p => p.scrollWidth > p.clientWidth), true);
        await pre.hover(); const top = await viewport.evaluate(v => v.scrollTop); await page.mouse.wheel(240, 0);
        await page.waitForFunction(() => [...document.querySelectorAll('pre')].some(p => p.scrollLeft > 0));
        assert.equal(await viewport.evaluate(v => v.scrollLeft), 0);
        assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - top) <= 1);
      }
      if (name === "stream") {
        const box = await viewport.boundingBox(); await page.mouse.move(box.x + 5, box.y + 40);
        const before = await viewport.evaluate(v => v.scrollTop); await page.mouse.wheel(0, -20);
        await page.waitForFunction(before => document.querySelector('[data-ui-conversation-timeline]').scrollTop < before, before);
        await page.locator('[data-ui-action="jump-to-latest"]').waitFor();
        const held = await viewport.evaluate(v => v.scrollTop);
        await page.evaluate(() => { for (let i = 0; i < 10; i++) window.append(); });
        assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - held) <= 1);
        assert.equal(await viewport.evaluate(v => v.scrollWidth === v.clientWidth && v.scrollLeft === 0), true);
        await page.locator('[data-ui-action="jump-to-latest"]').click();
        await page.waitForFunction(() => { const v = document.querySelector('[data-ui-conversation-timeline]'); return Math.abs(v.scrollHeight - v.clientHeight - v.scrollTop) <= 1; });
      }
      if (name === "indented" || name === "stream") await page.screenshot({ path: join(output, `${theme}-${width}-${name}.png`) });
      evidence.push({ theme, width, name, centered: true, viewportBounded: true, sourcePreserved: true, copyExact: true, codeScrollLocal: true, readerOwnership: name === "stream" });
    }
    assert.deepEqual(errors, []); await page.close();
  }
  await writeFile(join(output, "evidence.json"), JSON.stringify(evidence, null, 2));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); await rm(assets, { recursive: true, force: true }); }
