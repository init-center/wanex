import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import {
  sendHtml,
  sendCss,
  sendJavascript,
  sendBinary,
} from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url));
const assets = await mkdtemp(join(tmpdir(), "wanex-avatar-motion-assets-"));
const output = resolve(process.argv[2] ?? "target/avatar-motion-browser");
await mkdir(output, { recursive: true });
let browser, server, activePage;
const evidence = [];
const artworkEvidence = [];
try {
  const graph = await buildBrowser({
    root: resolve(here, "../../../../packages/assistant-ui"),
    entry: join(here, "fixture.tsx"),
    outDir: assets,
  });
  assert.deepEqual(
    graph.renderedModules.filter((path) =>
      /\/node_modules\/(?:motion|motion-dom|motion-utils|framer-motion)\//.test(path),
    ),
    [],
  );
  const script = await readFile(join(assets, "app.js"), "utf8"),
    css = await readFile(join(assets, "app.css"), "utf8");
  const artworkRoot = resolve(here, "../../../../packages/assistant-ui/src/assets/assistant-avatars");
  const originals = new Map(
    await Promise.all(
      JSON.parse(await readFile(join(artworkRoot, "manifest.json"), "utf8")).map(async (record) => [
        `/original/${record.id}.svg`,
        { body: await readFile(join(artworkRoot, record.file)), sha256: record.drawing.sha256 },
      ]),
    ),
  );
  server = createServer((request, response) => {
    if (request.url === "/app.js") return sendJavascript(response, script);
    if (request.url === "/app.css") return sendCss(response, css);
    const original = originals.get(request.url);
    if (original)
      return sendBinary(response, original.body, {
        contentType: "image/svg+xml",
        sha256: original.sha256,
      });
    sendHtml(
      response,
      '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  browser = await chromium.launch({ channel: "chrome", headless: true });
  for (const width of [1440, 768, 390])
    for (const theme of ["light", "dark"]) {
      const locale = theme === "dark" ? "zh-CN" : "en";
      const context = await browser.newContext({
        viewport: { width, height: 950 },
        reducedMotion: "no-preference",
        recordVideo: { dir: output },
      });
      const page = await context.newPage();
      activePage = page;
      const errors = [],
        externalRequests = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (!request.url().startsWith("http://127.0.0.1:")) externalRequests.push(request.url());
      });
      await page.addInitScript(() => {
        window.avatarViolations = [];
        document.addEventListener("securitypolicyviolation", (event) =>
          window.avatarViolations.push({
            directive: event.effectiveDirective,
            source: event.sourceFile,
          }),
        );
      });
      const response = await page.goto(
        `http://127.0.0.1:${server.address().port}/?theme=${theme}&locale=${locale}`,
      );
      assert.match(response.headers()["content-security-policy"], /style-src 'self'/);
      const characters = page.locator("[data-character]");
      await expect(characters).toHaveCount(8);
      const first = characters.first(),
        firstAvatar = first.locator("[data-ui-avatar]");
      await expect(firstAvatar).not.toHaveAttribute("data-ui-avatar-paused", "");
      // Actual keyboard traversal uses the existing button; the SVG never owns focus.
      await page.keyboard.press("Tab");
      await expect(first).toBeFocused();
      await expect(firstAvatar).toHaveAttribute("data-ui-avatar-greeting", "");
      await expect(firstAvatar).not.toHaveAttribute("data-ui-avatar-greeting", "", {
        timeout: 5000,
      });
      await first.hover();
      await expect(firstAvatar).toHaveAttribute("data-ui-avatar-greeting", "");
      const before = await first.boundingBox();
      await page.mouse.move(1, 1);
      await expect(firstAvatar).toHaveAttribute("data-ui-avatar-greeting", "");
      await first.hover();
      await expect(firstAvatar).not.toHaveAttribute("data-ui-avatar-greeting", "", {
        timeout: 5000,
      });
      assert.deepEqual(await first.boundingBox(), before, "Portrait gestures preserve layout");

      const work = page.locator("[data-work-frame] header [data-ui-avatar]");
      await work.scrollIntoViewIfNeeded();
      await expect(work).not.toHaveAttribute("data-ui-avatar-paused", "");
      assert(
        await work.evaluate((node) =>
          node
            .getAnimations({ subtree: true })
            .some((animation) => animation.playState === "running"),
        ),
      );
      await work.evaluate((node) => {
        window.workNode = node;
        window.workAnimation = node.getAnimations({ subtree: true })[0];
      });
      await page.locator("[data-stream]").click();
      assert(
        await work.evaluate(
          (node) =>
            node === window.workNode &&
            node.getAnimations({ subtree: true })[0] === window.workAnimation,
        ),
        "Stream updates retain the same animation",
      );
      for (const state of [
        "waiting",
        "queued",
        "succeeded",
        "failed",
        "cancel_requested",
        "recovery_required",
      ]) {
        await page.locator("select[data-state]").selectOption(state);
        await expect(work).toHaveAttribute("data-ui-avatar-motion", "static");
        assert.equal(
          await work.evaluate((node) => node.getAnimations({ subtree: true }).length),
          0,
        );
      }
      await page.locator("select[data-state]").selectOption("running");
      await work.scrollIntoViewIfNeeded();
      await expect(work).not.toHaveAttribute("data-ui-avatar-paused", "");
      await page.locator(".avatar-motion-fixture").evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await expect(work).toHaveAttribute("data-ui-avatar-paused", "");
      assert(
        await work.evaluate((node) =>
          node
            .getAnimations({ subtree: true })
            .every((animation) => animation.playState === "paused"),
        ),
      );
      await work.scrollIntoViewIfNeeded();
      await expect(work).not.toHaveAttribute("data-ui-avatar-paused", "");
      await page.emulateMedia({ reducedMotion: "reduce" });
      await expect(work).toHaveAttribute("data-ui-avatar-paused", "");
      assert.equal(await work.evaluate((node) => node.getAnimations({ subtree: true }).length), 0);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await expect(work).not.toHaveAttribute("data-ui-avatar-paused", "");
      // Browser fixture dispatches document visibility; native OS visibility is not inferred.
      await page.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, value: true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(work).toHaveAttribute("data-ui-avatar-paused", "");
      await page.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(work).not.toHaveAttribute("data-ui-avatar-paused", "");
      assert.equal(
        await page
          .locator("[data-history] [data-ui-avatar]")
          .evaluate((node) => node.getAnimations({ subtree: true }).length),
        0,
      );

      const pickerTrigger = page.locator("[data-ui-avatar-edit]");
      await pickerTrigger.click();
      const picker = page.locator("[data-ui-avatar-picker]");
      const preview = picker.locator('[data-ui-avatar-motion="preview"]');
      await expect(preview).toHaveAttribute("data-ui-avatar-greeting", "");
      await expect(picker.locator("[data-ui-avatar-choice] [data-ui-avatar]")).toHaveCount(8);
      await expect(preview).toHaveCount(1);
      await expect(picker.locator("[data-ui-avatar]")).toHaveCount(9);
      await expect(page.locator(".avatar-motion-samples [data-ui-avatar]")).toHaveCount(3);
      const bounds = [];
      if (width === 1440 && theme === "light") {
        // Sample every portrait at the jump/squash/settle key poses using real CSS animations.
        for (const id of [
          "pearl",
          "mona",
          "leonardo",
          "rembrandt",
          "vangogh",
          "ada",
          "beethoven",
          "newton",
        ]) {
          await picker.locator(`[data-ui-avatar-choice="${id}"]`).click();
          await expect(preview).toHaveAttribute("data-ui-avatar", id);
          await expect(preview).toHaveAttribute("data-ui-avatar-greeting", "");
          for (const fraction of [0, 0.08, 0.36, 0.48, 0.6, 0.7, 0.91]) {
            const box = await preview.evaluate((svg, fraction) => {
              for (const animation of svg.getAnimations({ subtree: true })) {
                animation.pause();
                animation.currentTime = 2400 * fraction;
              }
              const inverse = svg.getScreenCTM().inverse();
              const points = [];
              for (const shape of svg.querySelectorAll("path,ellipse,circle")) {
                if (shape.closest("defs")) continue;
                const matrix = inverse.multiply(shape.getScreenCTM());
                const length = shape.getTotalLength();
                const stroke = parseFloat(getComputedStyle(shape).strokeWidth) / 2;
                const margin =
                  getComputedStyle(shape).stroke === "none"
                    ? 0
                    : stroke *
                      Math.max(Math.hypot(matrix.a, matrix.b), Math.hypot(matrix.c, matrix.d));
                for (let index = 0; index <= 512; index++) {
                  const point = shape
                    .getPointAtLength((length * index) / 512)
                    .matrixTransform(matrix);
                  points.push(
                    { x: point.x - margin, y: point.y - margin },
                    { x: point.x + margin, y: point.y + margin },
                  );
                }
              }
              return {
                left: Math.min(...points.map((p) => p.x)),
                right: Math.max(...points.map((p) => p.x)),
                top: Math.min(...points.map((p) => p.y)),
                bottom: Math.max(...points.map((p) => p.y)),
              };
            }, fraction);
            assert(
              box.left >= 0 && box.right <= 256 && box.top >= 0 && box.bottom <= 256,
              `${id} pose ${fraction}: ${JSON.stringify(box)}`,
            );
            bounds.push({ id, fraction, ...box });
          }
        }
      }
      await picker.locator('[data-ui-avatar-choice="mona"]').click();
      await expect(preview).toHaveAttribute("data-ui-avatar", "mona");
      await page.screenshot({ path: join(output, `${width}-${theme}-picker.png`) });
      await page.keyboard.press("Escape");
      await expect(picker).toHaveCount(0);
      await expect(pickerTrigger).toBeFocused();
      await expect(pickerTrigger.locator("[data-ui-avatar]")).toHaveAttribute(
        "data-ui-avatar",
        "pearl",
      );
      await expect(page.locator("[data-draft]")).toHaveValue("Preserve this draft");
      await pickerTrigger.click();
      await picker.locator('[data-ui-avatar-choice="ada"]').click();
      await picker.locator("[data-ui-avatar-apply]").click();
      await expect(picker).toHaveCount(0);
      await expect(pickerTrigger.locator("[data-ui-avatar]")).toHaveAttribute(
        "data-ui-avatar",
        "ada",
      );
      await page.locator("[data-unmount]").click();
      await expect(work).toHaveCount(0);
      await page.locator("[data-unmount]").click();
      await expect(work).toHaveAttribute("data-ui-avatar-motion", "working");
      await page.mouse.move(1, 1);
      await page.locator(".avatar-motion-fixture").evaluate((node) => {
        node.scrollTop = 0;
      });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await page.screenshot({ path: join(output, `${width}-${theme}.png`) });
      const violations = await page.evaluate(() => window.avatarViolations);
      // Existing Radix scroll-lock sheets may be refused. Avatar motion uses external CSS only.
      assert(violations.every((event) => event.directive === "style-src-elem"));
      assert.deepEqual(errors, []);
      assert.deepEqual(externalRequests, []);
      evidence.push({
        width,
        theme,
        locale,
        bounds,
        violations,
        streamStable: true,
        staticStates: true,
        reducedMotion: true,
        offscreenPause: true,
        simulatedDocumentVisibility: true,
      });
      await context.close();
    }
  // Compare actual DOM rendering with the approved original at every product size.
  // Multiple instances of the same drawing must keep their clips inside their own SVG.
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 950 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    activePage = page;
    await page.goto(`http://127.0.0.1:${server.address().port}/?artwork&theme=${theme}`);
    await page.locator(".avatar-artwork-pair img").evaluateAll(async (images) => {
      await Promise.all(images.map((image) => image.decode()));
    });
    const instances = await page.locator("[data-ui-avatar]").evaluateAll((nodes) => {
      const seen = new Set();
      for (const node of nodes) {
        for (const definition of node.querySelectorAll("[id]")) {
          if (seen.has(definition.id)) throw new Error(`Duplicate SVG ID: ${definition.id}`);
          seen.add(definition.id);
        }
        for (const clipped of node.querySelectorAll("[clip-path]")) {
          const value = clipped.getAttribute("clip-path");
          const definition = document.getElementById(value.slice(5, -1));
          if (!definition || !node.contains(definition)) throw new Error(`Nonlocal clip: ${value}`);
        }
      }
      return nodes.length;
    });
    assert.equal(instances, 48);
    for (const pair of await page.locator(".avatar-artwork-pair").all()) {
      const actual = await pair.locator("svg").screenshot();
      const expected = await pair.locator("img").screenshot();
      const id = await pair.evaluate((node) => node.closest("[data-artwork-row]").dataset.artworkRow);
      const size = await pair.getAttribute("data-artwork-size");
      const difference = actual.equals(expected)
        ? { changedPixels: 0, maxChannelDifference: 0 }
        : await page.evaluate(async (sources) => {
            const pixels = [];
            for (const source of sources) {
              const image = new Image();
              image.src = `data:image/png;base64,${source}`;
              await image.decode();
              const canvas = document.createElement("canvas");
              canvas.width = image.width;
              canvas.height = image.height;
              const context = canvas.getContext("2d");
              context.drawImage(image, 0, 0);
              pixels.push(context.getImageData(0, 0, image.width, image.height).data);
            }
            let changedPixels = 0, maxChannelDifference = 0;
            for (let index = 0; index < pixels[0].length; index += 4) {
              let delta = 0;
              for (let channel = 0; channel < 4; channel++)
                delta = Math.max(delta, Math.abs(pixels[0][index + channel] - pixels[1][index + channel]));
              if (delta) changedPixels++;
              maxChannelDifference = Math.max(maxChannelDifference, delta);
            }
            return { changedPixels, maxChannelDifference };
          }, [actual.toString("base64"), expected.toString("base64")]);
      if (difference.maxChannelDifference > 1) {
        await writeFile(join(output, `${id}-${size}-${theme}-actual.png`), actual);
        await writeFile(join(output, `${id}-${size}-${theme}-expected.png`), expected);
      }
      // Chrome's SVG image and inline rasterizers may round an edge channel by 1/255.
      assert(difference.maxChannelDifference <= 1, `${id} ${size}px ${theme}: ${JSON.stringify(difference)}`);
      artworkEvidence.push({ id, size: Number(size), theme, matchesOriginal: true, ...difference });
    }
    await page.locator(".avatar-motion-fixture").evaluate((node) => { node.scrollTop = 0; });
    await page.screenshot({ path: join(output, `artwork-${theme}.png`), fullPage: true });
    await context.close();
  }
  const touchContext = await browser.newContext({
    viewport: { width: 390, height: 850 },
    hasTouch: true,
    isMobile: true,
  });
  const touch = await touchContext.newPage();
  activePage = touch;
  await touch.goto(`http://127.0.0.1:${server.address().port}/`);
  await touch.locator("[data-character=ada]").tap();
  await expect(touch.locator("[data-character=ada] [data-ui-avatar]")).not.toHaveAttribute(
    "data-ui-avatar-greeting",
    "",
  );
  await touch.locator("[data-ui-avatar-edit]").tap();
  await touch.locator('[data-ui-avatar-choice="newton"]').tap();
  await touch.locator("[data-ui-avatar-apply]").tap();
  await expect(touch.locator("[data-ui-avatar-edit] [data-ui-avatar]")).toHaveAttribute(
    "data-ui-avatar",
    "newton",
  );
  await touchContext.close();
  await writeFile(
    join(output, "result.json"),
    JSON.stringify({ passed: true, touch: true, evidence, artworkEvidence }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, output, cases: evidence.length, touch: true }));
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: join(output, "failure.png") });
    await writeFile(join(output, "failure.html"), await activePage.content());
  }
  throw error;
} finally {
  await browser?.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  await rm(assets, { recursive: true, force: true });
}
