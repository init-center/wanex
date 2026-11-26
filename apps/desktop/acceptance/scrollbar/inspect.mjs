import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { chromium } from "@playwright/test";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const assets = await mkdtemp(join(tmpdir(), "wanex-scrollbar-"));
const output = process.argv[2] ?? assets;
await mkdir(output, { recursive: true });
await buildBrowser({ root: join(root, "packages/assistant-ui"), entry: join(here, "fixture.tsx"), outDir: assets });
const script = await readFile(join(assets, "app.js"), "utf8");
const stylesheet = await readFile(join(assets, "app.css"), "utf8");
const server = createServer((request, response) => {
  if (request.url === "/app.css") return sendCss(response, stylesheet);
  if (request.url === "/app.js") return sendJavascript(response, script);
  sendHtml(response, '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>');
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
// Headless Chromium otherwise hides native thumbs, invalidating appearance and
// pointer acceptance even though computed pseudo-element styles look correct.
const browser = await chromium.launch({ channel: "chrome", headless: true, ignoreDefaultArgs: ["--hide-scrollbars"] });
const evidence = [];
try {
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    console.log(JSON.stringify({ checking: theme, width }));
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}`);
    assert.match(response.headers()["content-security-policy"], /style-src 'self'(?:;|$)/);
    assert.ok(!response.headers()["content-security-policy"].includes("unsafe-inline"));
    const viewport = page.locator("[data-ui-conversation-timeline]");
    const track = page.locator("[data-ui-scrollbar]");
    const thumb = track.locator(":scope > div");
    await viewport.waitFor();
    await page.waitForFunction(() => { const v = document.querySelector("[data-ui-conversation-timeline]"); return v.scrollTop > 0 && Math.abs(v.scrollHeight - v.clientHeight - v.scrollTop) <= 1; });
    const assertSingle = async () => {
      assert.equal(await page.locator("[data-ui-conversation-timeline]").count(), 1);
      assert.equal(await track.count(), 1);
      const geometry = await viewport.evaluate(v => {
        const rect = v.getBoundingClientRect();
        const t = v.parentElement.querySelector("[data-ui-scrollbar]").getBoundingClientRect();
        return { native: getComputedStyle(v).scrollbarWidth, webkit: getComputedStyle(v, "::-webkit-scrollbar").display, gutter: v.offsetWidth - v.clientWidth, right: rect.right - t.right, bodyOverflow: document.documentElement.scrollWidth > innerWidth };
      });
      assert.equal(geometry.native, "none");
      assert.equal(geometry.webkit, "none");
      assert.equal(geometry.gutter, 0);
      assert.ok(Math.abs(geometry.right) <= 1);
      assert.equal(geometry.bodyOverflow, false);
    };
    await viewport.hover();
    await thumb.waitFor({ state: "visible" });
    await assertSingle();
    const box = await viewport.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const start = await viewport.evaluate(v => v.scrollTop);
    await viewport.evaluate(v => {
      window.__scrollGestureFinished = new Promise(resolve => v.addEventListener("scrollend", resolve, { once: true }));
    });
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(start => document.querySelector("[data-ui-conversation-timeline]").scrollTop < start, start);
    await page.evaluate(() => window.__scrollGestureFinished);
    await assertSingle();
    await page.locator("[data-jump]").waitFor();
    const held = await viewport.evaluate(v => v.scrollTop);
    await page.evaluate(() => { for (let i = 0; i < 10; i++) window.append(); });
    const afterAppend = await viewport.evaluate(v => ({ top: v.scrollTop, anchor: getComputedStyle(v).overflowAnchor }));
    assert.ok(Math.abs(afterAppend.top - held) <= 1, JSON.stringify({ held, afterAppend }));
    await page.screenshot({ path: join(output, `${theme}-${width}-hover.png`) });
    await thumb.hover();
    const t = await thumb.boundingBox();
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2 - 80, { steps: 8 });
    await page.waitForFunction(held => document.querySelector("[data-ui-conversation-timeline]").scrollTop < held, held).catch(async error => {
      console.error(JSON.stringify({ theme, width, held, thumb: t, viewport: await viewport.evaluate(v => ({ top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight })), target: await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML, { x: t.x + t.width / 2, y: t.y + t.height / 2 }) }));
      throw error;
    });
    await assertSingle();
    const dragged = await viewport.evaluate(v => v.scrollTop);
    await page.evaluate(() => window.append());
    assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - dragged) <= 1);
    await page.screenshot({ path: join(output, `${theme}-${width}-drag.png`) });
    await page.mouse.up();
    await page.locator("footer").hover();
    await track.waitFor({ state: "hidden" });
    await viewport.hover();
    await thumb.waitFor({ state: "visible" });
    await assertSingle();
    await page.locator("[data-jump]").click();
    await page.waitForFunction(() => { const v = document.querySelector("[data-ui-conversation-timeline]"); return Math.abs(v.scrollHeight - v.clientHeight - v.scrollTop) <= 1; });
    const nested = page.locator("[data-nested]");
    await nested.evaluate(v => { v.scrollTop = 100; });
    const n = await nested.boundingBox();
    await page.mouse.move(n.x + n.width / 2, n.y + 30);
    await page.mouse.wheel(0, -30);
    await page.waitForFunction(() => document.querySelector("[data-nested]").scrollTop < 100);
    await page.evaluate(() => window.append());
    assert.equal(await page.locator("[data-jump]").count(), 0);
    await page.setViewportSize({ width, height: 750 });
    await viewport.hover();
    await thumb.waitFor({ state: "visible" });
    await assertSingle();
    await page.evaluate(() => window.short());
    await track.waitFor({ state: "hidden" });
    await page.evaluate(() => window.next());
    await viewport.hover();
    await thumb.waitFor({ state: "visible" });
    await assertSingle();
    await page.goto(`http://127.0.0.1:${server.address().port}/?theme=${theme}&native`);
    const list = page.locator("[data-native-list]");
    await list.waitFor();
    for (const surface of [list, page.locator("[data-native-textarea]"), page.locator("[data-native-code]")]) {
      const appearance = await surface.evaluate(node => {
        const style = pseudo => getComputedStyle(node, pseudo);
        return {
          scrolls: node.scrollHeight > node.clientHeight,
          width: style("::-webkit-scrollbar").width,
          height: style("::-webkit-scrollbar").height,
          rail: style("::-webkit-scrollbar").backgroundColor,
          track: style("::-webkit-scrollbar-track").backgroundColor,
          piece: style("::-webkit-scrollbar-track-piece").backgroundColor,
          corner: style("::-webkit-scrollbar-corner").backgroundColor,
          buttons: style("::-webkit-scrollbar-button").display,
          border: style("::-webkit-scrollbar-thumb").borderLeftWidth,
          clip: style("::-webkit-scrollbar-thumb").backgroundClip,
          gutter: getComputedStyle(node).scrollbarGutter,
        };
      });
      assert.deepEqual(appearance, {
        scrolls: true, width: "12px", height: "12px",
        rail: "rgba(0, 0, 0, 0)", track: "rgba(0, 0, 0, 0)",
        piece: "rgba(0, 0, 0, 0)", corner: "rgba(0, 0, 0, 0)",
        buttons: "none", border: "3px", clip: "padding-box", gutter: "stable",
      });
    }
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(output, `${theme}-${width}-native.png`) });
    await list.hover();
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => document.querySelector("[data-native-list]").scrollTop > 0);
    await list.focus();
    await page.keyboard.press("End");
    await page.waitForFunction(() => {
      const node = document.querySelector("[data-native-list]");
      return node.scrollHeight - node.clientHeight - node.scrollTop <= 1;
    });
    await list.evaluate(node => { node.scrollTop = 0; });
    const nativeBounds = await list.boundingBox();
    await page.mouse.move(nativeBounds.x + nativeBounds.width - 7, nativeBounds.y + 12);
    await page.mouse.down();
    await page.mouse.move(nativeBounds.x + nativeBounds.width - 7, nativeBounds.y + 92, { steps: 8 });
    await page.mouse.up();
    assert(await list.evaluate(node => node.scrollTop > 0), "The narrow native thumb remains draggable");
    const code = page.locator("[data-native-code]");
    await code.focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => document.querySelector("[data-native-code]").scrollLeft > 0);
    await page.screenshot({ path: join(output, `${theme}-${width}-native-scrolled.png`) });
    await page.emulateMedia({ forcedColors: "active" });
    assert.equal(await list.evaluate(node => getComputedStyle(node).scrollbarColor), "auto");
    await page.screenshot({ path: join(output, `${theme}-${width}-forced-colors.png`) });
    assert.deepEqual(errors, []);
    evidence.push({ theme, width, productionCsp: true, nativeHidden: true, soleEdgeTrack: true, wheel: true, drag: true, readerOwnership: true, nestedBoundary: true, hoverLifecycle: true, resize: true, noOverflowTrack: true, sessionChange: true, nativeTransparentSurfaces: 3, nativeDrag: true, nativeKeyboard: true, horizontal: true, forcedColors: true });
    await page.close();
  }
  await writeFile(join(output, "evidence.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
