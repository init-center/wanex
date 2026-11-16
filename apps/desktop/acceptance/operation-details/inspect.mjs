import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import { chromium } from "@playwright/test";
import { deflateSync } from "node:zlib";
import { sendHtml, sendCss, sendJavascript } from "../../../assistant-host/src/web-host/response.ts";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../../../..");
const assets = await mkdtemp(join(tmpdir(), "wanex-operation-details-")), output = process.argv[2] ?? assets;
await buildBrowser({ root: join(root, "packages/assistant-ui"), entry: join(here, "fixture.tsx"), outDir: assets });
const script = await readFile(join(assets, "app.js"), "utf8"), css = await readFile(join(assets, "app.css"), "utf8");
// A deterministic multicolor bitmap makes loaded pixels and aspect ratio inspectable.
const chunk = (type, data) => {
  const name = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4); length.writeUInt32BE(data.length);
  let value = 0xffffffff;
  for (const byte of Buffer.concat([name, data])) { value ^= byte; for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0); }
  crc.writeUInt32BE((value ^ 0xffffffff) >>> 0); return Buffer.concat([length, name, data, crc]);
};
const header = Buffer.alloc(13); header.writeUInt32BE(160); header.writeUInt32BE(100, 4); header[8] = 8; header[9] = 2;
const pixels = Buffer.alloc(100 * 481);
for (let y = 0; y < 100; y++) for (let x = 0; x < 160; x++) { const i = y * 481 + 1 + x * 3; pixels[i] = x < 80 ? 55 : 220; pixels[i + 1] = y < 50 ? 155 : 80; pixels[i + 2] = 175; }
const bitmap = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
const server = createServer((request, response) => {
  if (request.url === "/app.css") return sendCss(response, css);
  if (request.url === "/app.js") return sendJavascript(response, script);
  if (request.url === "/image.png") { response.writeHead(200, { "content-type": "image/png" }); return response.end(bitmap); }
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
    const group = page.locator('[data-ui-tool-group-toggle]');
    await group.click();
    await page.mouse.move(0, 0);
    assert.deepEqual(await page.evaluate(() => window.evidence.reads), []);
    for (let i = 0; i < 6; i++) {
      const row = page.locator(`[data-ui-tool-key="step-${i}"]`);
      await row.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').focus();
      await page.keyboard.press('Enter');
      if (i === 5) {
        assert.equal(await row.locator('[data-ui-tool-details]').getAttribute('open'), '');
        assert.equal(await row.locator('[data-ui-operation-detail]').count(), 0);
        assert.equal(await row.locator('dl').textContent(), 'OutcomeCompleted');
      } else await row.locator('[data-ui-operation-detail="ready"]').waitFor().catch(async error => {
        console.error({ theme, width, step: i, reads: await page.evaluate(() => window.evidence.reads), html: await row.innerHTML() });
        await page.screenshot({ path: join(output, `${theme}-${width}-step-${i}-failure.png`) });
        throw error;
      });
      if (i === 0) {
        assert.equal(await row.locator("pre code").textContent(), await page.evaluate(() => window.captured));
        assert.equal(await row.locator("script,img").count(), 0);
        const copy = row.locator('[data-ui-copy-code]'); await copy.scrollIntoViewIfNeeded(); await copy.locator('..').hover(); await copy.click();
        assert.equal(await page.evaluate(() => window.evidence.copies[0] === window.captured), true);
      }
      if (i === 2) { assert.match(await row.textContent(), /Exit 0.*3.3s/s); assert.equal(await row.locator("pre code").first().textContent(), "tail -25 output.log"); }
      if (i === 3) { assert.match(await row.locator('[data-ui-diff-file]').textContent(), /old.*new/s); assert.equal(await row.getByRole("button", { name: "Undo", exact: true }).count(), 0); }
      if (i === 4) {
        const img = row.locator('img'); await page.waitForFunction(() => document.querySelector('[data-ui-tool-key="step-4"] img')?.naturalWidth > 0);
        await row.getByRole('button', { name: 'Enlarge Captured image', exact: true }).click();
        await row.locator('dialog[open] img').waitFor();
        assert.equal(await row.locator('dialog').evaluate(d => d.open && d.contains(document.activeElement)), true);
        await page.screenshot({ path: join(output, `${theme}-${width}-image.png`) });
        const beforeLanguage = await page.evaluate(() => ({ reads: [...window.evidence.reads], prepares: window.evidence.prepares, releases: window.evidence.releases }));
        await page.evaluate(() => { window.savedImage = document.querySelector('dialog[open] img'); window.savedFocus = document.activeElement; window.setLocale('zh-CN'); });
        assert.equal(await row.getByRole('button', { name: '关闭图片', exact: true }).count(), 1);
        assert.equal(await page.evaluate(() => document.querySelector('dialog[open] img') === window.savedImage && document.activeElement === window.savedFocus), true);
        assert.deepEqual(await page.evaluate(() => ({ reads: [...window.evidence.reads], prepares: window.evidence.prepares, releases: window.evidence.releases })), beforeLanguage);
        assert.match(await page.locator('[data-ui-tool-key="step-2"]').textContent(), /退出码 0.*3.3秒/s);
        assert.equal(await page.locator('[data-ui-tool-key="step-0"] pre code').textContent(), await page.evaluate(() => window.captured));
        await page.screenshot({ path: join(output, `${theme}-${width}-zh-image.png`) });
        await page.evaluate(() => window.setLocale('en'));
        assert.deepEqual(await page.evaluate(() => ({ reads: [...window.evidence.reads], prepares: window.evidence.prepares, releases: window.evidence.releases })), beforeLanguage);
        await page.keyboard.press('Escape'); await row.locator('dialog[open]').waitFor({ state: 'hidden' });
        assert.equal(await row.getByRole('button', { name: 'Enlarge Captured image', exact: true }).evaluate(button => button === document.activeElement), true);
        assert.equal(await page.evaluate(() => window.evidence.releases), 0);
      }
      await page.mouse.move(0, 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.equal(await page.locator('[data-ui-conversation-timeline]').evaluate(v => v.scrollWidth > v.clientWidth || v.scrollLeft !== 0), false);
    }
    await page.screenshot({ path: join(output, `${theme}-${width}-details.png`) });
    assert.deepEqual(await page.evaluate(() => window.evidence.reads), ["0", "1", "2", "3", "4"]);
    assert.equal(await page.locator('[data-ui-tool-key="step-5"] [data-ui-operation-detail] p').count(), 0);
    const folders = page.locator('[data-ui-tool-key="step-6"]'), invalid = page.locator('[data-ui-tool-key="step-7"]');
    await folders.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
    await folders.locator('[data-ui-operation-detail="ready"]').waitFor();
    assert.equal(await folders.getByRole('region', { name: 'Conversation folders' }).textContent(), 'No folders have been added to this conversation.');
    assert.equal(await folders.getByRole('alert').count(), 0);
    await invalid.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
    await invalid.locator('[data-ui-operation-detail="ready"]').waitFor();
    assert.equal(await invalid.getByRole('alert').textContent(), 'Could not determine which directory to change. No files were changed by this call.');
    assert.equal(await invalid.locator('[data-ui-operation-detail] button').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: join(output, `${theme}-${width}-notices.png`) });
    const noticeReads = await page.evaluate(() => [...window.evidence.reads]);
    await page.evaluate(() => window.setLocale('zh-CN'));
    assert.equal(await folders.getByRole('region', { name: '对话文件夹' }).textContent(), '当前对话未添加文件夹。');
    assert.equal(await invalid.getByRole('alert').textContent(), '未能确定要修改的目录，本次调用未修改文件。');
    assert.equal(await invalid.locator('[data-ui-operation-detail] button').count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.locator('[data-ui-conversation-timeline]').evaluate(v => v.scrollWidth > v.clientWidth || v.scrollLeft !== 0), false);
    await page.screenshot({ path: join(output, `${theme}-${width}-zh-notices.png`) });
    await page.evaluate(() => window.setLocale('en'));
    assert.deepEqual(await page.evaluate(() => window.evidence.reads), noticeReads);
    await folders.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
    await invalid.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
    const rejected = page.locator('[data-ui-tool-key="step-8"]'), commandFailed = page.locator('[data-ui-tool-key="step-9"]'), planned = page.locator('[data-ui-tool-key="step-10"]');
    assert.match(await rejected.locator('summary').textContent(), /sh -c "write description"/);
    for (const row of [rejected, commandFailed, planned]) {
      await row.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
      await row.locator('[data-ui-operation-detail="ready"]').waitFor();
    }
    assert.equal(await rejected.locator('pre').count(), 1);
    assert.match(await rejected.getByRole('alert').textContent(), /command did not start/);
    assert.match(await commandFailed.textContent(), /Standard error.*PermissionError.*Exit 1/s);
    assert.equal(await commandFailed.locator('pre').count(), 2);
    assert.match(await planned.textContent(), /Planned changes.*山间湖泊/s);
    assert.doesNotMatch(await planned.textContent(), /Applied changes/);
    assert.equal(await planned.getByRole('button', { name: 'Undo', exact: true }).count(), 0);
    await page.screenshot({ path: join(output, `${theme}-${width}-failure-details.png`) });
    const failureReads = await page.evaluate(() => [...window.evidence.reads]);
    await page.evaluate(() => window.setLocale('zh-CN'));
    assert.match(await rejected.getByRole('alert').textContent(), /命令未启动/);
    assert.match(await commandFailed.textContent(), /错误输出.*PermissionError.*退出码 1/s);
    assert.match(await planned.textContent(), /计划更改.*山间湖泊/s);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.locator('[data-ui-conversation-timeline]').evaluate(v => v.scrollWidth > v.clientWidth || v.scrollLeft !== 0), false);
    await page.screenshot({ path: join(output, `${theme}-${width}-zh-failure-details.png`) });
    assert.deepEqual(await page.evaluate(() => window.evidence.reads), failureReads);
    await page.evaluate(() => window.setLocale('en'));
    for (const row of [rejected, commandFailed, planned]) await row.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click();
    await group.click(); assert.equal(await page.locator('[data-ui-operation-detail]').count(), 0);
    assert.equal(await page.evaluate(() => window.evidence.releases), 1);
    await group.click();
    await page.waitForFunction(() => document.querySelectorAll('[data-ui-operation-detail="ready"]').length === 5 && document.querySelector('[data-ui-tool-key="step-4"] img')?.naturalWidth > 0);
    const viewport = page.locator('[data-ui-conversation-timeline]');
    await page.locator('[data-jump]').click();
    await page.waitForFunction(() => { const v = document.querySelector('[data-ui-conversation-timeline]'); return Math.abs(v.scrollHeight - v.clientHeight - v.scrollTop) <= 1; }).catch(async error => { console.error({ theme, width, geometry: await viewport.evaluate(v => ({ top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight })), jump: await page.locator('[data-jump]').count() }); throw error; });
    const readingAnchor = page.locator('[data-ui-tool-key="step-2"] pre').last();
    await readingAnchor.scrollIntoViewIfNeeded();
    const viewportBox = await viewport.boundingBox(); await page.mouse.move(viewportBox.x + 8, viewportBox.y + 30);
    const beforeWheel = await viewport.evaluate(v => v.scrollTop); await page.mouse.wheel(0, -20);
    await page.waitForFunction(before => document.querySelector('[data-ui-conversation-timeline]').scrollTop < before, beforeWheel);
    await page.locator('[data-jump][data-detached="true"]').waitFor(); const held = await viewport.evaluate(v => v.scrollTop);
    await page.evaluate(() => window.append()); assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - held) <= 1);
    const heldReads = await page.evaluate(() => [...window.evidence.reads]);
    const englishGeometry = await viewport.evaluate(v => ({ top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight }));
    const anchorBefore = await readingAnchor.boundingBox();
    assert.ok(anchorBefore.y + anchorBefore.height > 0 && anchorBefore.y < 826);
    await page.evaluate(() => window.setLocale('zh-CN'));
    const chineseGeometry = await viewport.evaluate(v => ({ top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight }));
    const anchorAfter = await readingAnchor.boundingBox();
    assert.ok(Math.abs(anchorAfter.y - anchorBefore.y) <= 1, JSON.stringify({ theme, width, englishGeometry, chineseGeometry, anchorBefore, anchorAfter }));
    assert.equal(await page.locator('[data-jump]').getAttribute('data-detached'), 'true');
    await page.evaluate(() => window.append());
    assert.ok(Math.abs(await viewport.evaluate(v => v.scrollTop) - chineseGeometry.top) <= 1);
    assert.ok(Math.abs((await readingAnchor.boundingBox()).y - anchorAfter.y) <= 1);
    assert.deepEqual(await page.evaluate(() => window.evidence.reads), heldReads);
    await page.evaluate(() => window.setLocale('en'));
    await page.evaluate(() => window.revoke()); await page.locator('[data-ui-operation-detail="failed"]').first().waitFor();
    assert.equal(await page.locator('[data-ui-diff-file]').count(), 0); assert.equal(await page.locator('img').count(), 0);
    assert.equal(await page.evaluate(() => window.evidence.releases), 2);
    assert.deepEqual(errors, []);
    evidence.push({ theme, width, productionCsp: true, lazyRead: true, textIsInert: true, copyExact: true, command: true, diffReadOnly: true, imageDialog: true, escapeFocus: true, deliveryCleanup: true, revokedEvidenceRemoved: true, readerOwnership: true, noOverflow: true, folderEmptyState: true, honestInputRejection: true, noSummaryWarning: true, bilingualDetails: true, languageSwitchNoReadOrDelivery: true, languageSwitchReaderAnchor: true, rejectedProgramExplained: true, stderrSeparated: true, failedWritePlan: true, localizedFailures: true });
    await page.close();
  }
  await writeFile(join(output, "evidence.json"), JSON.stringify(evidence, null, 2)); console.log(JSON.stringify(evidence, null, 2));
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); await rm(assets, { recursive: true, force: true }); }
