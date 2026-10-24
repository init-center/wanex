import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, expect } from "@playwright/test";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../../../..");
const assets = await mkdtemp(join(tmpdir(), "wanex-live-process-"));
const output = process.argv[2] ?? await mkdtemp(join(tmpdir(), "wanex-live-process-proof-"));
await mkdir(output, { recursive: true });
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
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce", hasTouch: width < 500 });
    page.setDefaultTimeout(10000);
    const errors = []; page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      window.cspViolations = [];
      document.addEventListener("securitypolicyviolation", event => window.cspViolations.push({
        directive: event.violatedDirective, blocked: event.blockedURI,
        styles: [...document.querySelectorAll('style')].map(node => node.textContent),
      }));
    });
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'(?:;|$)/);
    await page.waitForFunction(() => typeof window.reset === "function");
    const toggle = page.locator('[data-ui-process-summary] > button');
    const reasoning = page.locator('[data-ui-reasoning]');
    const viewport = page.locator('[data-ui-conversation-timeline]');
    const phase = value => page.evaluate(value => window.setPhase(value), value);
    const reset = options => page.evaluate(options => window.reset(options), options);
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const bounded = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(await viewport.evaluate(v => v.scrollWidth > v.clientWidth || v.scrollLeft !== 0), false);
    };
    try {
      await expect(toggle).toHaveCount(0);
      await expect(reasoning).toHaveCount(0);
      await phase("reasoning");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(reasoning).toBeVisible();
      await page.evaluate(() => window.append());
      await expect(reasoning).toContainText("检查 3");
      await page.screenshot({ path: join(output, `${theme}-${width}-reasoning.png`) });
      await page.evaluate(() => {
        window.savedReasoning = document.querySelector('[data-ui-reasoning]');
        window.savedToggle = document.querySelector('[data-ui-process-summary] > button');
        window.setLocale('en');
      });
      await expect(toggle).toContainText("Thinking");
      assert.equal(await page.evaluate(() => window.savedReasoning === document.querySelector('[data-ui-reasoning]') && window.savedToggle === document.querySelector('[data-ui-process-summary] > button')), true);
      await phase("tools");
      await expect(page.locator('[data-ui-tool-key="read"]')).toBeVisible();
      await expect(page.locator('[data-ui-tool-key="command"]')).toBeVisible();
      await expect(page.locator('[data-ui-tool-group-toggle]')).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator('[data-ui-tool-details][open]')).toHaveCount(0);
      assert.deepEqual(await page.evaluate(() => window.ledger.detailReads), []);
      await bounded();
      await page.screenshot({ path: join(output, `${theme}-${width}-tools.png`) });
      await phase("responding");
      await expect(page.locator('[data-ui-transient-assistant]')).toBeVisible();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator('[data-ui-tool-group-toggle]')).toHaveAttribute("aria-expanded", "true");
      await phase("succeeded");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(reasoning).toHaveCount(0);
      await expect(page.locator('[data-ui-conversation-row="work"]')).toContainText("README.md 共 42 行");
      await expect(page.locator('[data-ui-process-summary]')).toHaveCount(1);
      await page.screenshot({ path: join(output, `${theme}-${width}-completed.png`) });

      for (const outcome of ["empty", "failed", "cancelled", "approval"]) {
        await reset({ phase: "tools" });
        await phase(outcome);
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
        await expect(reasoning).toBeVisible();
        await expect(page.locator('[data-ui-tool-key="command"]')).toBeVisible();
      }
      await reset({ phase: "reasoning" });
      await toggle.click();
      await page.evaluate(() => window.append());
      await phase("tools");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await phase("succeeded");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await toggle.click();
      await expect(reasoning).toBeVisible();

      await reset({ phase: "tools" });
      const detail = page.locator('[data-ui-tool-key="command"] [data-ui-tool-details]');
      await detail.locator('summary').focus();
      await page.keyboard.press("Enter");
      await expect(detail.locator('[data-ui-operation-detail="ready"]')).toBeVisible();
      assert.deepEqual(await page.evaluate(() => window.ledger.detailReads), ["command-evidence"]);
      await phase("succeeded");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(detail).toHaveAttribute("open", "");
      await page.evaluate(() => window.setLocale('zh-CN'));
      await expect(toggle).toContainText("已完成");
      await expect(detail.locator('[data-ui-operation-detail="ready"]')).toBeVisible();
      // The tool's authoritative transition admits fresh evidence once; locale does not.
      assert.deepEqual(await page.evaluate(() => window.ledger.detailReads), ["command-evidence", "command-evidence"]);

      await reset({ phase: "reasoning", long: true });
      await expect(reasoning).toBeVisible(); await frame();
      assert.equal(await reasoning.evaluate(v => v.clientHeight <= 240 && v.scrollHeight > v.clientHeight), true);
      await page.waitForFunction(() => { const v = document.querySelector('[data-ui-reasoning]'); return v.scrollHeight - v.clientHeight - v.scrollTop <= 4; });
      await reasoning.hover();
      const before = await reasoning.evaluate(v => v.scrollTop);
      await page.mouse.wheel(0, -100);
      await page.waitForFunction(before => document.querySelector('[data-ui-reasoning]').scrollTop < before, before);
      await page.waitForTimeout(150);
      const held = await reasoning.evaluate(v => v.scrollTop);
      await page.evaluate(() => { for (let i = 0; i < 8; i++) window.append(); }); await frame();
      assert.ok(Math.abs(await reasoning.evaluate(v => v.scrollTop) - held) <= 1, "reasoning stole the reader position");
      await phase("succeeded");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      assert.ok(Math.abs(await reasoning.evaluate(v => v.scrollTop) - held) <= 1);
      await bounded();

      await reset({ phase: "reasoning", long: true });
      await reasoning.focus();
      await page.keyboard.press("Home");
      await page.waitForFunction(() => document.querySelector('[data-ui-reasoning]').scrollTop === 0);
      await page.evaluate(() => window.append()); await frame();
      assert.equal(await reasoning.evaluate(v => v.scrollTop), 0);
      await reasoning.evaluate(node => {
        const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, 4);
        const selection = document.getSelection(); selection.removeAllRanges(); selection.addRange(range);
        document.dispatchEvent(new Event('selectionchange'));
      });
      const selected = await page.evaluate(() => document.getSelection().toString());
      await phase("succeeded");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      assert.equal(await page.evaluate(() => document.getSelection().toString()), selected);
      await page.evaluate(() => document.getSelection().removeAllRanges());

      await reset({ phase: "reasoning", long: true, history: true }); await frame();
      const box = await viewport.boundingBox();
      const top = await viewport.evaluate(v => v.scrollTop);
      await page.mouse.move(box.x + 5, box.y + 50); await page.mouse.wheel(0, -120);
      await page.waitForFunction(top => document.querySelector('[data-ui-conversation-timeline]').scrollTop < top, top);
      await page.locator('[data-ui-action="jump-to-latest"]').waitFor();
      await page.waitForTimeout(150);
      const readerTop = await viewport.evaluate(v => v.scrollTop);
      await page.evaluate(() => { for (let i = 0; i < 4; i++) window.append(); });
      await phase("succeeded"); await frame();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - readerTop) <= 1, "settlement moved the timeline reader");
      await page.locator('[data-ui-action="jump-to-latest"]').click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await bounded();
      assert.deepEqual(errors, []);
      // Radix still attempts its native-scrollbar style. Production deliberately
      // blocks it and ships the replacement in external CSS (1827); admit no others.
      const blockedStyles = await page.evaluate(() => window.cspViolations);
      const radixStyle = '[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}';
      for (const violation of blockedStyles) assert.deepEqual(violation, { directive: "style-src-elem", blocked: "inline", styles: [radixStyle] });
      assert.equal(await viewport.evaluate(v => getComputedStyle(v).scrollbarWidth), "none");
      evidence.push({ theme, width, autoExpanded: true, terminalPolicy: true, manualChoice: true, readerProtected: true, lazyDetails: true, bilingual: true, csp: true, blockedRadixStyles: blockedStyles.length });
      console.log(JSON.stringify(evidence.at(-1)));
    } catch (error) {
      await page.screenshot({ path: join(output, `${theme}-${width}-failure.png`) });
      console.error({ theme, width, errors });
      throw error;
    } finally { await page.close(); }
  }
  await writeFile(join(output, "evidence.json"), JSON.stringify(evidence, null, 2));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); await rm(assets, { recursive: true, force: true }); }
