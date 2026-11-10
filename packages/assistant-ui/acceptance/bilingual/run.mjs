#!/usr/bin/env node
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const repository = resolve(directory, "../../../..");
const packageRoot = resolve(directory, "../..");
const requireUi = createRequire(resolve(packageRoot, "package.json"));
const requireDesktop = createRequire(resolve(repository, "apps/desktop/package.json"));

const ts = requireUi("typescript");
const { chromium } = requireDesktop("@playwright/test");
const output = resolve(process.env.WANEX_BILINGUAL_PROOF_OUTPUT ?? "/Users/asuna/workspace/tmp/1837-browser");
await mkdir(output, { recursive: true });
const fixtureSourcePath = resolve(packageRoot, "test/client-renderer.test.tsx");
const fixtureSource = await readFile(fixtureSourcePath, "utf8");
const sourceFile = ts.createSourceFile(fixtureSourcePath, fixtureSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = ["baseSnapshot", "runningSnapshot", "reasoningSnapshot", "scheduleSnapshot", "scheduleDefinition", "extensionSnapshot", "teamSnapshot"];
const fixtures = names.map(name => {
  const declaration = sourceFile.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  assert.ok(declaration, `Missing explicit fixture function ${name}`);
  return `export ${declaration.getText(sourceFile)}`;
}).join("\n");
assert.equal(/\b(?:describe|it|test|beforeEach|afterEach|vi)\s*[.(]/.test(fixtures), false, "Only pure fixture declarations may be extracted");
const bundle = await buildBrowser({ root: packageRoot, entry: resolve(directory, "fixture.tsx"), outDir: resolve(output, "build"), write: false,
    plugins: [{ name: "explicit-pure-fixtures", resolveId(id) { if (id.endsWith("/fixture-source.js")) return resolve(packageRoot, "test/fixture-source.tsx"); },
      load(id) { if (id.endsWith("/test/fixture-source.tsx")) return fixtures; } }],
  });
const javascript = bundle.output.find(file => file.fileName.endsWith(".js"))?.text;
const stylesheet = bundle.output.find(file => file.fileName.endsWith(".css"))?.text;
assert.ok(javascript && stylesheet, "Both production App and external CSS must compile");
// Use the actual exported response writer, not a copied or relaxed CSP constant.
const hostPath = resolve(repository, "apps/assistant-host/src/web-host/response.ts");
const hostSource = await readFile(hostPath, "utf8");
const hostJs = ts.transpileModule(hostSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
const host = await import(`data:text/javascript;base64,${Buffer.from(hostJs).toString("base64")}`);
const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wanex bilingual acceptance</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js" defer></script></body></html>';
const server = createServer((request, response) => {
  const path = new URL(request.url, "http://127.0.0.1").pathname;
  if (path === "/") host.sendHtml(response, html);
  else if (path === "/app.js") host.sendJavascript(response, javascript);
  else if (path === "/app.css") host.sendCss(response, stylesheet);
  else { host.setWebSecurityHeaders(response); response.writeHead(404); response.end(); }
});
await new Promise((done, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", done); });
const origin = `http://127.0.0.1:${server.address().port}`;
const receipt = { kind: "wanex.bilingual-browser-proof", startedAt: new Date().toISOString(), status: "running", origin,
  source: { host: hostPath, hostSha256: hash(hostSource), fixtureSource: fixtureSourcePath, fixtureSha256: hash(fixtures), fixtureFunctions: names, bundleSha256: hash(javascript), stylesheetSha256: hash(stylesheet) },
  coverage: ["compiled App mount", "production external CSS", "actual Host CSP", "appearance UI language preference", "five settings sections", "composer menus", "workflow tabs", "team controls", "reader/draft/focus/disclosure/timer continuity", "native wheel/thumb drag", "request ledger and cleanup"],
  limitations: ["Local safe Client fixture; does not prove real Host permissions or native OS menus", "No model invocation, file mutation or paid API", "Expected Radix style-element CSP refusals are recorded; all script or other CSP violations fail", "Captured command content is fixture evidence, not a newly executed command"], cases: [] };
let browser;
let activePage;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.WANEX_BILINGUAL_BROWSER_CHANNEL ?? "chrome" });
  receipt.browser = { version: browser.version(), channel: process.env.WANEX_BILINGUAL_BROWSER_CHANNEL ?? "chrome" };
  for (const theme of ["light", "dark"]) for (const width of [1440, 390, 320]) {
    const result = { theme, width, status: "running", screenshots: [], checkpoints: [], requests: [], csp: [] };
    receipt.cases.push(result);
    const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: theme, locale: "en-US", reducedMotion: "reduce" });
    const page = await context.newPage();
    activePage = page;
    page.setDefaultTimeout(15_000);
    const errors = [];
    const remoteRequests = [];
    await context.route("**/*", route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      remoteRequests.push(route.request().url());
      return route.abort("blockedbyclient");
    });
    await page.addInitScript(() => {
      window.bilingualCsp = [];
      const set = window.setInterval.bind(window), clear = window.clearInterval.bind(window);
      const active = new Map();
      const events = [];
      window.setInterval = (handler, delay, ...args) => {
        const id = set(handler, delay, ...args);
        if (delay === 1000) { active.set(id, delay); events.push({ kind: "created", id }); }
        return id;
      };
      window.clearInterval = id => {
        if (active.delete(id)) events.push({ kind: "cleared", id });
        clear(id);
      };
      window.bilingualIntervals = () => ({ active: [...active.keys()], events: [...events] });
      document.addEventListener("securitypolicyviolation", event => window.bilingualCsp.push({ directive: event.effectiveDirective, blockedURI: event.blockedURI, disposition: event.disposition }));
    });
    page.on("pageerror", error => errors.push(error.message));
    const response = await page.goto(`${origin}/?theme=${theme}`);
    assert.ok(response.ok());
    const headers = response.headers();
    assert.equal(headers["content-security-policy"], "default-src 'none'; base-uri 'none'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'");
    for (const [key, expected] of Object.entries({ "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "cross-origin-resource-policy": "same-origin", "permissions-policy": "camera=(), microphone=(), geolocation=()" })) assert.equal(headers[key], expected);
    result.headers = headers;
    await page.locator('[data-ui-assistant-shell][lang="en"]').waitFor();
    await page.waitForFunction(() => window.bilingualProof?.inspect().subscriptions === 1);
    result.themeColors = await themeProof(page, theme);
    await assertBounds(page, result, "english-conversation");
    const composer = page.locator('[data-ui-composer] textarea[name="text"]');
    await composer.fill("Keep this exact draft / 保留原始草稿 /tmp/raw-file.ts");
    await remember(page, "composer", '[data-ui-composer] textarea[name="text"]');
    const process = page.locator('[data-ui-process-summary] > button').last();
    assert.equal(await process.getAttribute("aria-expanded"), "true", "Active tool activity starts expanded");
    await remember(page, "process", '[data-ui-assistant-response="response:row_user:0"] [data-ui-process-summary] > button');
    const tool = page.locator('[data-ui-tool-key="captured-command"] [data-ui-tool-details]');
    await tool.locator("summary").click();
    await page.locator('[data-ui-operation-detail="ready"]').waitFor();
    assert.match(await page.locator('[data-ui-operation-detail="ready"]').innerText(), /raw command output/);
    await remember(page, "tool", '[data-ui-tool-key="captured-command"] [data-ui-tool-details]');
    await remember(page, "timer", "[data-ui-process-elapsed]");
    await remember(page, "viewport", "[data-ui-conversation-timeline]");
    const timerBefore = await timer(page);
    const intervalsBefore = await page.evaluate(() => window.bilingualIntervals());
    assert.equal(intervalsBefore.active.length, 1, "Exactly one response timer must own its 1Hz interval");
    assert.equal((await inspect(page)).ledger.filter(request => request.input?.type === "read-operation-detail").length, 1);
    await shot(page, result, "en-operation");

    await openSettings(page, width);
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    await remember(page, "language", '[data-ui-select="language"]');
    await chooseLanguage(page, "zh-CN");
    await assertSame(page, "timer", "[data-ui-process-elapsed]");
    await page.waitForFunction(before => {
      const text = document.querySelector('[data-ui-process-elapsed]')?.textContent ?? "";
      const seconds = Number(text.match(/(\d+)\s*(?:s\b|秒)/)?.[1]);
      const minutes = Number(text.match(/(\d+)\s*(?:m\b|分)/)?.[1] ?? 0);
      return minutes * 60 + seconds > before;
    }, timerBefore.seconds);
    const timerBehindSettings = await timer(page);
    await assertTimerAccuracy(page, timerBehindSettings);
    assert.deepEqual(await page.evaluate(() => window.bilingualIntervals()), intervalsBefore, "Language changes must not replace the response clock interval");
    assert.equal(await page.locator('[data-ui-settings-nav="appearance"]').innerText(), "外观");
    await page.waitForFunction(() => document.activeElement === document.querySelector('[data-ui-select="language"]'));
    await assertSame(page, "language", '[data-ui-select="language"]');
    await assertBounds(page, result, "chinese-appearance");
    await shot(page, result, "zh-appearance");
    const switched = await inspect(page);
    assert.equal(switched.subscriptions, 1); assert.equal(switched.unsubscriptions, 0);
    assert.deepEqual(switched.ledger.filter(request => request.method === "dispatchAction").map(request => request.input.type), ["read-operation-detail", "update-preferences"]);
    assert.deepEqual(switched.ledger.at(-1).input, { type: "update-preferences", input: { preferences: { language: "zh-CN" } } });
    await closeSettings(page);
    for (const [name, selector] of [["composer", '[data-ui-composer] textarea[name="text"]'], ["viewport", "[data-ui-conversation-timeline]"], ["process", '[data-ui-assistant-response="response:row_user:0"] [data-ui-process-summary] > button'], ["tool", '[data-ui-tool-key="captured-command"] [data-ui-tool-details]'], ["timer", "[data-ui-process-elapsed]"]]) await assertSame(page, name, selector);
    assert.equal(await composer.inputValue(), "Keep this exact draft / 保留原始草稿 /tmp/raw-file.ts");
    assert.equal(await tool.evaluate(node => node.open), true);
    assert.equal(await process.getAttribute("aria-expanded"), "true");
    const timerAfter = await timer(page);
    assert.equal(await page.locator('[data-ui-process-elapsed]').isVisible(), true, "The same timer must be visible after Settings closes");
    assert.ok(timerAfter.seconds >= timerBefore.seconds, "Elapsed time must not restart on language change");
    await assertTimerAccuracy(page, timerAfter);
    await assertBounds(page, result, "chinese-operation");
    await shot(page, result, "zh-operation");

    const viewport = page.locator("[data-ui-conversation-timeline]");
    await viewport.hover();
    await page.mouse.wheel(0, -620);
    await page.waitForFunction(() => !!document.querySelector('[data-ui-action="jump-to-latest"]'));
    await settledScroll(page);
    const anchor = await readerPosition(page);
    assert.ok(anchor.anchor, "Detached reader must have a real visible content anchor");
    result.reader = { before: anchor };
    await page.evaluate(() => window.bilingualProof.stream("Untranslated streamed answer / 原始流式回答\n\n".repeat(30)));
    await page.locator('[data-ui-transient-assistant]').waitFor({ state: "attached" });
    await page.waitForFunction(height => document.querySelector('[data-ui-conversation-timeline]').scrollHeight > height, anchor.height);
    await settledScroll(page);
    const afterStream = await readerPosition(page, anchor.anchor);
    assertReaderAnchor(anchor, afterStream, "Stream growth");
    result.reader.afterStream = afterStream;
    assert.match(await page.locator('[data-ui-transient-assistant]').textContent(), /Untranslated streamed answer/);
    await openSettings(page, width);
    result.reader.settingsOpened = await readerPosition(page);
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    await chooseLanguage(page, "en");
    result.reader.languageChanged = await readerPosition(page);
    await closeSettings(page);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const readerAfter = await readerPosition(page, anchor.anchor);
    result.reader.after = readerAfter;
    assertReaderAnchor(anchor, readerAfter, "Language switch");
    assert.equal(await tool.evaluate(node => node.open), true);
    assert.equal(await composer.inputValue(), "Keep this exact draft / 保留原始草稿 /tmp/raw-file.ts");
    await assertTimerAccuracy(page, await timer(page));
    result.scrollbar = await scrollbarProof(page);

    for (const language of ["en", "zh-CN"]) {
      await openSettings(page, width);
      await page.locator('[data-ui-settings-nav="appearance"]').click();
      if (language === "zh-CN") await chooseLanguage(page, "zh-CN");
      for (const section of ["appearance", "models", "schedules", "extensions", "tool-servers"]) {
        await page.locator(`[data-ui-settings-nav="${section}"]`).click();
        await page.locator(`[data-ui-settings-panel][data-ui-settings-section="${section}"]`).waitFor();
        const expected = { en: { appearance: "Appearance", models: "Models", schedules: "Schedules", extensions: "Extensions", "tool-servers": "Tool servers" }, "zh-CN": { appearance: "外观", models: "模型", schedules: "定时任务", extensions: "扩展", "tool-servers": "工具服务器" } };
        assert.equal(await page.locator(`[data-ui-settings-nav="${section}"]`).innerText(), expected[language][section]);
        if (section === "tool-servers") await page.getByText("Raw server / 原始服务名称", { exact: true }).waitFor();
        if (section === "models") await page.locator('[data-ui-provider="connection_react"]').waitFor();
        await assertBounds(page, result, `${language}-${section}`);
        await shot(page, result, `${language}-${section}`);
      }
      await closeSettings(page);
      await page.locator('[data-ui-action="open-add-menu"]').click();
      await page.locator('[data-ui-add-menu]').waitFor();
      await assertBounds(page, result, `${language}-composer-menu`);
      await shot(page, result, `${language}-composer-menu`);
      await page.keyboard.press("Escape");
      for (const kind of ["goal", "aside"]) {
        await page.locator('[data-ui-action="open-add-menu"]').click();
        await page.locator(`[data-ui-action="open-${kind}"]`).click();
        await page.locator('[data-ui-conversation-action-panel]').waitFor();
        await assertBounds(page, result, `${language}-conversation-${kind}`);
        await shot(page, result, `${language}-conversation-${kind}`);
        await page.locator('[data-ui-close-action]').click();
      }
    }

    await openNavigation(page, width);
    await assertBounds(page, result, "chinese-sidebar");
    await shot(page, result, "zh-sidebar");
    await page.locator('[data-ui-team-row]').click();
    await page.locator('[data-ui-team-composer]').waitFor();
    await page.locator('[data-ui-action="toggle-group-details"]').click();
    await page.locator('[data-ui-team-context]').waitFor();
    await assertBounds(page, result, "chinese-team");
    await shot(page, result, "zh-team");
    await page.locator('[data-ui-action="toggle-group-details"]').click();
    const teamDraft = page.locator('[data-ui-team-composer] textarea');
    await teamDraft.fill("Raw team draft / 原始群聊草稿");
    await remember(page, "teamDraft", '[data-ui-team-composer] textarea');
    await openSettings(page, width);
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    await chooseLanguage(page, "en");
    await closeSettings(page);
    await assertSame(page, "teamDraft", '[data-ui-team-composer] textarea');
    assert.equal(await teamDraft.inputValue(), "Raw team draft / 原始群聊草稿");
    await page.locator('[data-ui-action="toggle-group-details"]').click();
    await assertBounds(page, result, "english-team");
    await shot(page, result, "en-team");
    const final = await inspect(page);
    assert.equal(final.failure, undefined);
    assert.equal(final.subscriptions, 1); assert.equal(final.unsubscriptions, 0);
    assert.equal(final.ledger.filter(request => request.method === "readSnapshot").length, 0);
    assert.deepEqual(final.ledger.filter(request => request.method === "dispatchAction").map(request => request.input.type), ["read-operation-detail", "update-preferences", "update-preferences", "update-preferences", "select-team-conversation", "update-preferences"]);
    const preferenceRequests = final.ledger.filter(request => request.input?.type === "update-preferences");
    assert.deepEqual(preferenceRequests.map(request => request.input.input.preferences), [{ language: "zh-CN" }, { language: "en" }, { language: "zh-CN" }, { language: "en" }]);
    assert.ok(preferenceRequests.every(request => /^[0-9a-f-]{36}$/.test(request.requestId)), "Preference updates must retain real request IDs");
    assert.equal(new Set(preferenceRequests.map(request => request.requestId)).size, 4);
    assert.equal(final.ledger.filter(request => request.method === "listProviders").length, 7);
    assert.equal(final.ledger.filter(request => request.method === "mcp.listServers").length, 2);
    assert.equal(remoteRequests.length, 0);
    assert.deepEqual(errors, []);
    result.csp = await page.evaluate(() => window.bilingualCsp);
    assert.ok(result.csp.every(violation => violation.directive === "style-src-elem" && violation.blockedURI === "inline" && violation.disposition === "enforce"), "Only known Radix inline style refusals may occur");
    await page.evaluate(() => window.bilingualProof.unmount());
    await page.waitForFunction(() => window.bilingualProof.inspect().unsubscriptions === 1);
    const intervalsAfter = await page.evaluate(() => window.bilingualIntervals());
    assert.deepEqual(intervalsAfter.active, [], "Unmount must clear every tracked response interval");
    result.timer = { before: timerBefore, behindSettings: timerBehindSettings, after: timerAfter, intervalBefore: intervalsBefore, intervalAfter: intervalsAfter };
    assert.equal(await page.locator('[data-ui-assistant-shell]').count(), 0);
    result.requests = final.ledger;
    result.counters = { subscriptions: final.subscriptions, unsubscriptionsAfterUnmount: 1, reads: 0, detailReads: 1, preferenceUpdates: 4 };
    result.status = "passed";
    await context.close();
    await writeReceipt();
    console.log(`PASS ${theme} ${width}: bilingual UI, reader, timer, ledger, scrollbar and cleanup`);
  }
  receipt.status = "passed";
} catch (error) {
  receipt.status = "failed";
  receipt.error = error.stack ?? String(error);
  const current = receipt.cases.at(-1);
  if (current) current.status = "failed";
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(output, "failure.png") }).catch(() => {});
    receipt.failureState = await activePage.evaluate(() => ({ text: document.body.innerText, fixture: window.bilingualProof?.inspect(), csp: window.bilingualCsp })).catch(() => undefined);
  }
  throw error;
} finally {
  receipt.finishedAt = new Date().toISOString();
  try {
    await writeReceipt();
  } finally {
    try {
      if (activePage && !activePage.isClosed()) await activePage.evaluate(() => window.bilingualProof?.unmount()).catch(() => {});
      await browser?.close();
    } finally {
      await new Promise(done => server.close(done));
    }
  }
}

function hash(text) { return createHash("sha256").update(text).digest("hex"); }
function writeReceipt() { return writeFile(resolve(output, "receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`); }
function inspect(page) { return page.evaluate(() => window.bilingualProof.inspect()); }
async function themeProof(page, originalTheme) {
  const colors = [];
  const shell = page.locator('[data-ui-assistant-shell]');
  for (const theme of ["light", "dark", originalTheme]) {
    await shell.evaluate((node, value) => node.setAttribute("data-theme", value), theme);
    const expected = theme === "light"
      ? { color: "rgb(31, 28, 25)", background: "rgb(246, 243, 239)" }
      : { color: "rgb(243, 238, 232)", background: "rgb(24, 22, 20)" };
    await page.waitForFunction(expected => {
      const style = getComputedStyle(document.querySelector('[data-ui-assistant-shell]'));
      return style.color === expected.color && style.backgroundColor === expected.background;
    }, expected);
    const observed = await shell.evaluate(node => ({ color: getComputedStyle(node).color, background: getComputedStyle(node).backgroundColor }));
    assert.deepEqual(observed, expected, "Compiled tokens must resolve in the shell's current theme");
    colors.push({ theme, ...observed });
  }
  return colors;
}
function remember(page, name, selector) { return page.evaluate(({ name, selector }) => window.bilingualProof.remember(name, selector), { name, selector }); }
async function assertSame(page, name, selector) { assert.equal(await page.evaluate(({ name, selector }) => window.bilingualProof.same(name, selector), { name, selector }), true, `${name} must retain its DOM identity`); }
async function shot(page, result, label) {
  const path = resolve(output, `${result.theme}-${result.width}-${label}.png`);
  await page.screenshot({ path });
  result.screenshots.push(path);
  console.log(`CAPTURE ${result.theme} ${result.width} ${label}`);
}
async function openNavigation(page, width) {
  if (width < 768) await page.locator('[data-ui-action="open-conversations"]').click();
}
async function openSettings(page, width) {
  await openNavigation(page, width);
  await page.locator('[data-ui-action="open-settings"]').first().click();
  await page.locator('[data-ui-settings-panel]').waitFor();
}
async function closeSettings(page) {
  await page.locator('[data-ui-action="close-settings"]').click();
  await page.locator('[data-ui-settings-panel]').waitFor({ state: "detached" });
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
}
async function chooseLanguage(page, value) {
  await page.locator('[data-ui-select="language"]').click();
  await page.locator(`[data-ui-select-option="${value}"]`).click();
  await page.locator(`[data-ui-assistant-shell][lang="${value}"]`).waitFor();
}
async function timer(page) {
  // Settings intentionally hides the conversation. Hidden DOM must still keep
  // its clock; visibility is independently checked after returning to the App.
  const text = await page.locator('[data-ui-process-elapsed]').textContent();
  const seconds = Number(text.match(/(\d+)\s*(?:s\b|秒)/)?.[1]);
  const minutes = Number(text.match(/(\d+)\s*(?:m\b|分)/)?.[1] ?? 0);
  assert.ok(Number.isFinite(seconds), `Elapsed label must be readable: ${text}`);
  return { text, seconds: minutes * 60 + seconds, at: await page.evaluate(() => Date.now()) };
}
async function assertTimerAccuracy(page, observed) {
  const { start } = await inspect(page);
  const expected = Math.floor((observed.at - start) / 1000);
  assert.ok(observed.seconds <= expected && observed.seconds >= expected - 2, `Timer ${observed.seconds} must reflect admitted timestamp ${expected}`);
}
function readerPosition(page, anchor) {
  return page.locator('[data-ui-conversation-timeline]').evaluate((node, expected) => {
    const viewport = node.getBoundingClientRect();
    const paragraphs = [...node.querySelectorAll('[data-ui-conversation-row] p')];
    const paragraph = expected === undefined ? paragraphs.find(candidate => {
      const bounds = candidate.getBoundingClientRect();
      return bounds.bottom > viewport.top + 8 && bounds.top < viewport.bottom - 8;
    }) : paragraphs.find(candidate => {
      const row = candidate.closest('[data-ui-conversation-row]');
      return row.getAttribute('data-ui-conversation-row') === expected.rowId && [...row.querySelectorAll('p')].indexOf(candidate) === expected.paragraphIndex;
    });
    const row = paragraph?.closest('[data-ui-conversation-row]');
    return { top: node.scrollTop, height: node.scrollHeight, client: node.clientHeight,
      detached: document.querySelector('[data-ui-action="jump-to-latest"]') !== null,
      anchor: paragraph === undefined ? null : { rowId: row.getAttribute('data-ui-conversation-row'), paragraphIndex: [...row.querySelectorAll('p')].indexOf(paragraph),
        text: paragraph.textContent, y: paragraph.getBoundingClientRect().top - viewport.top, height: paragraph.getBoundingClientRect().height },
    };
  }, anchor);
}
function assertReaderAnchor(before, after, phase) {
  assert.ok(after.anchor, `${phase}: captured content anchor must still exist`);
  assert.equal(after.anchor.rowId, before.anchor.rowId, `${phase}: same message must remain in view`);
  assert.equal(after.anchor.paragraphIndex, before.anchor.paragraphIndex, `${phase}: same paragraph must remain in view`);
  assert.equal(after.anchor.text, before.anchor.text, `${phase}: reader content must remain untranslated`);
  assert.ok(Math.abs(after.anchor.y - before.anchor.y) <= 2, `${phase}: visible anchor moved: ${JSON.stringify({ before, after })}`);
  assert.ok(after.detached && after.height - after.client - after.top > 2, `${phase}: detached reading must not reattach or jump to the bottom`);
}
async function assertBounds(page, result, label) {
  const geometry = await page.evaluate(() => {
    const visible = node => node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
    const regions = [...document.querySelectorAll('[data-ui-assistant-shell], [data-ui-settings-panel], [data-ui-workflows-panel], [data-ui-team-context], [data-ui-add-menu]')].filter(visible).map(node => ({ selector: node.getAttribute("data-ui-settings-section") ?? node.tagName, left: node.getBoundingClientRect().left, right: node.getBoundingClientRect().right }));
    const clipped = [...document.querySelectorAll('[data-ui-settings-panel] button, [data-ui-workflows-panel] button, [data-ui-add-menu] [role="menuitem"]')].filter(visible).filter(node => node.scrollWidth > node.clientWidth + 2).map(node => ({ text: node.textContent, scroll: node.scrollWidth, width: node.clientWidth }));
    return { viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, regions, clipped };
  });
  result.checkpoints.push({ label, geometry });
  assert.ok(geometry.document <= geometry.viewport + 1 && geometry.body <= geometry.viewport + 1, `${label}: document must not overflow horizontally: ${JSON.stringify(geometry)}`);
  assert.ok(geometry.regions.every(region => region.left >= -1 && region.right <= geometry.viewport + 1), `${label}: active regions must fit the viewport: ${JSON.stringify(geometry.regions)}`);
  assert.deepEqual(geometry.clipped, [], `${label}: control labels must fit`);
}
async function scrollbarProof(page) {
  const viewport = page.locator('[data-ui-conversation-timeline]');
  await viewport.hover();
  const before = await readerPosition(page);
  await page.mouse.wheel(0, -120);
  await page.waitForFunction(top => document.querySelector('[data-ui-conversation-timeline]').scrollTop < top, before.top);
  await settledScroll(page);
  const wheel = await readerPosition(page);
  const scrollbar = page.locator('[data-ui-scrollbar]');
  await scrollbar.waitFor({ state: "visible" });
  const styles = await viewport.evaluate(node => ({ scrollbarWidth: getComputedStyle(node).scrollbarWidth, webkitWidth: getComputedStyle(node, "::-webkit-scrollbar").width }));
  assert.ok(styles.scrollbarWidth === "none" || styles.webkitWidth === "0px", "External production CSS must hide native scrollbar under real CSP");
  assert.equal(await page.locator('[data-ui-scrollbar]:visible').count(), 1);
  const bounds = await scrollbar.boundingBox();
  const viewBounds = await viewport.boundingBox();
  assert.ok(Math.abs(bounds.x + bounds.width - viewBounds.x - viewBounds.width) <= 12, "Scrollbar must hug the viewport edge");
  const thumb = scrollbar.locator("div").first();
  const thumbBounds = await thumb.boundingBox();
  assert.ok(thumbBounds?.height > 0, "Radix thumb must be visible");
  await page.mouse.move(thumbBounds.x + thumbBounds.width / 2, thumbBounds.y + thumbBounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumbBounds.x + thumbBounds.width / 2, thumbBounds.y + thumbBounds.height / 2 - 30, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(top => document.querySelector('[data-ui-conversation-timeline]').scrollTop < top, wheel.top);
  await settledScroll(page);
  return { before, wheel, dragged: await readerPosition(page), styles, bounds, thumbBounds };
}

async function settledScroll(page) {
  // Native wheel events can continue after their protocol acknowledgement.
  // Observe consecutive paint frames before taking an anchor, never set scrollTop.
  await page.evaluate(() => new Promise((done, reject) => {
    const viewport = document.querySelector('[data-ui-conversation-timeline]');
    let previous = viewport.scrollTop, stableFrames = 0;
    const deadline = performance.now() + 15_000;
    const sample = () => {
      const current = viewport.scrollTop;
      stableFrames = current === previous ? stableFrames + 1 : 0;
      previous = current;
      if (stableFrames >= 8) done();
      else if (performance.now() >= deadline) reject(new Error("Native scroll did not settle"));
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }));
}
