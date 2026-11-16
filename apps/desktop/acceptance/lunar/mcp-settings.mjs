import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Controlled renderer Client only. No MCP process, network, credentials or user store.
const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, "Usage: mcp-settings.mjs <lunar-fixtures> <output>");
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { comparisons: [], paths: [], screenshots: [], errors: [], externalRequests: [], scope: "controlled renderer only; no MCP process or OS effects" };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
const systemUrl = pathToFileURL(resolve("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-system.html"));
const rows = { kind: "assistant-host.mcp-servers", servers: [
  { serverId: "search", label: "网页搜索", enabled: true, transport: "streamable_http", configurationState: "valid", runtimeState: "ready", toolCount: 12, revision: 1 },
  { serverId: "code", label: "代码托管", enabled: true, transport: "stdio", configurationState: "valid", runtimeState: "failed", runtimeFailure: "connection_timeout", toolCount: 0, revision: 1 },
] };
const detail = { serverId: "search", revision: 1, label: "网页搜索", enabled: true, connectTimeoutMs: 10000, requestTimeoutMs: 30000, transport: { kind: "streamable_http", url: "https://fixture.invalid/mcp", oauth: true, headers: [] } };
const applied = value => ({ kind: "applied", serverId: "search", reloadOutcome: "published", servers: rows, ...value });
const success = result => ({ ok: true, result });
const failed = { ok: false, message: "PRIVATE-UPSTREAM-FAILURE" };
async function respond(page, method, responses) { await page.evaluate(({ method, responses }) => window.__lunarRespondMcp(method, responses), { method, responses }); }
async function release(page, method) { await page.evaluate(method => window.__lunarReleaseMcp(method), method); }
async function navigate(page, section) {
  const toggle = page.locator("[data-ui-settings-navigation-open]"); if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function settled(page) { await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); }); }
async function photo(page, name) {
  await settled(page);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: page overflow`);
  assert.equal(await page.locator("body").innerText().then(text => text.includes("PRIVATE-UPSTREAM-FAILURE")), false, `${name}: private error`);
  for (const modal of await page.locator('[data-ui-editor-dialog], [role="alertdialog"]').all()) {
    if (!await modal.isVisible()) continue;
    const bounds = await modal.evaluate(node => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: innerHeight, width: innerWidth }; });
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.left >= 0 && bounds.right <= bounds.width, `${name}: modal bounds`);
  }
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, border: s.borderWidth, background: s.backgroundColor, color: s.color, padding: s.padding, gap: s.gap, font: s.fontSize, weight: s.fontWeight, lineHeight: s.lineHeight, tracking: s.letterSpacing }; };
const buttonStyle = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, border: s.borderWidth, background: s.backgroundColor, color: s.color, padding: s.padding, gap: s.gap, font: s.fontSize, weight: s.fontWeight, height: Math.round(node.getBoundingClientRect().height * 1000) / 1000, opacity: s.opacity }; };
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 1180, mode: "dark", locale: "en" }, { width: 860, mode: "light", locale: "zh-CN" }, { width: 560, mode: "dark", locale: "en" }, { width: 390, mode: "light", locale: "zh-CN" }, { width: 390, height: 480, mode: "dark", locale: "en", touch: true }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: "reduce" };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode;
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "reduce" });
    await context.route("**/*", route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), system = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`, zh = config.locale === "zh-CN";
    const text = { retry: zh ? "重试" : "Retry", name: zh ? "名称" : "Name", address: zh ? "服务器 URL" : "Server URL", type: zh ? "连接类型" : "Connection type", cancel: zh ? "取消" : "Cancel", close: zh ? "关闭服务器表单" : "Close server form", save: zh ? "保存更改" : "Save changes", saveConnect: zh ? "保存并连接" : "Save and connect", edit: zh ? "编辑连接" : "Edit connection", details: zh ? "连接详情" : "Connection details", remove: zh ? "移除服务器" : "Remove server", discard: zh ? "放弃修改" : "Discard changes", resources: zh ? "资料" : "Resources", prompts: zh ? "提示词" : "Prompts", preview: zh ? "预览" : "Preview", review: zh ? "查看已保存的配置" : "Review saved configuration", accept: zh ? "已核对当前配置" : "Use this revision" };
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill("主聊天草稿不要丢失");
    await respond(page, "listServers", [failed, success(rows)]);
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); await navigate(page, "tool-servers");
    await page.locator('[data-ui-mcp-error]').waitFor(); await photo(page, prefix + "-load-error");
    await page.locator('[data-ui-mcp-error]').getByRole("button", { name: text.retry, exact: true }).click();
    const first = page.locator('[data-ui-mcp-server="search"]'); await first.waitFor();
    referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator(".app").getAttribute("data-sidebar") === "closed") await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="tools"]').click();
    systemUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`; await system.goto(systemUrl.href);
    for (const [name, actual, expected] of [
      ["heading", await page.locator('[data-ui-mcp-settings] > header').evaluate(inspect), await reference.locator('#settings-page .page-head').evaluate(inspect)],
      ["title", await page.locator('[data-ui-mcp-settings] > header h2').evaluate(inspect), await reference.locator('#settings-page .page-head h1').evaluate(inspect)],
      ["subtitle", await page.locator('[data-ui-mcp-settings] > header p').evaluate(inspect), await reference.locator('#settings-page .page-head p').evaluate(inspect)],
      ["tray", await page.locator('[data-ui-mcp-servers]').evaluate(inspect), await reference.locator('#settings-page .tray').evaluate(inspect)],
      ["row", await first.evaluate(inspect), await reference.locator('#settings-page .set-row').first().evaluate(inspect)],
      ["mark", await first.locator('span').first().evaluate(inspect), await reference.locator('#settings-page .mark').first().evaluate(inspect)],
      ["status", await first.locator('[data-state]').evaluate(inspect), await reference.locator('#settings-page .tag-ok').evaluate(inspect)],
      ["primary button", await page.locator('[data-ui-mcp-add]').evaluate(buttonStyle), await reference.locator('#settings-page .btn-primary').evaluate(buttonStyle)],
    ]) {
      // Product controls preserve 44px touch targets even where the static demo uses 36px.
      if (config.touch && name === "primary button") { assert.equal(actual.height, 44); delete actual.height; delete expected.height; }
      // Real rows have switch/menu and a scoped retry; narrow containers use two
      // lines so these capabilities cannot squeeze the name into vertical text.
      if (name === "row" && await first.evaluate(node => getComputedStyle(node).display === "grid")) {
        assert.equal(actual.gap, "4px 8px"); delete actual.gap; delete expected.gap;
      }
      assert.deepEqual(actual, expected, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual, expected });
    }
    for (const row of await page.locator('[data-ui-mcp-server]').all()) {
      const geometry = await row.evaluate(node => {
        const title = node.querySelector('strong'), name = title.parentElement, bounds = node.getBoundingClientRect();
        const controls = [...node.children].flatMap(child => getComputedStyle(child).display === "contents" ? [...child.children] : [child]);
        return { width: name.getBoundingClientRect().width, nowrap: getComputedStyle(title).whiteSpace, grid: getComputedStyle(node).display === "grid", overflow: controls.some(child => { const r = child.getBoundingClientRect(); return r.left < bounds.left || r.right > bounds.right; }) };
      });
      assert.ok(geometry.width >= 70, prefix + " readable server name");
      assert.equal(geometry.overflow, false, prefix + " controls inside row");
      if (geometry.grid) assert.equal(geometry.nowrap, "nowrap");
    }
    await photo(page, prefix + "-list"); await photo(reference, prefix + "-reference");
    await respond(page, "reloadServers", [{ ...success(applied()), hold: true }]);
    const retryServer = page.locator('[data-ui-mcp-reconnect="code"]');
    const peerNode = await first.elementHandle();
    const target = page.locator('[data-ui-mcp-server="code"]');
    const rowControls = node => ['strong', '[role="switch"]', '[data-ui-mcp-more]'].map(selector => {
      const { x, width } = node.querySelector(selector).getBoundingClientRect();
      return { x, width };
    });
    const beforeReconnect = await target.evaluate(rowControls);
    await retryServer.click();
    await expect(retryServer).toBeDisabled();
    await expect(retryServer).toHaveText(text.retry);
    await expect(target.locator('[role="status"]')).toHaveAttribute("data-state", "connecting");
    if (await target.evaluate(node => getComputedStyle(node).display === "grid")) assert.deepEqual(await target.evaluate(rowControls), beforeReconnect, prefix + " reconnect retains name/switch/menu geometry");
    await photo(page, prefix + "-scoped-pending");
    assert.deepEqual(await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "reloadServers").at(-1).request), { serverId: "code", expectedRevision: 1 });
    assert.equal(await peerNode.evaluate(node => node === document.querySelector('[data-ui-mcp-server="search"]')), true);
    await release(page, "reloadServers");
    await expect(retryServer).toBeEnabled();
    evidence.paths.push({ config, scopedReconnect: "exact selected ID/revision; one pending request; retained peer node and target controls geometry" });
    const add = page.locator('[data-ui-mcp-add]'); await add.click();
    const editor = page.locator('[data-ui-editor-dialog]'); await expect(editor.locator('input[name="label"]')).toBeFocused();
    await editor.locator('header button').focus();
    await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    await page.evaluate(async () => {
      await Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getTiming().iterations)).map(animation => animation.finished.catch(() => {})));
    });
    for (const [name, actual, expected] of [
      ["editor header", await editor.locator('header').evaluate(inspect), await reference.locator('#d-provider .dialog-head').evaluate(inspect)],
      ["editor title", await editor.locator('header h2').evaluate(inspect), await reference.locator('#d-provider h2').evaluate(inspect)],
      ["input", await editor.locator('input[name="label"]').evaluate(inspect), await reference.locator('#sc-name').evaluate(inspect)],
    ]) { assert.deepEqual(actual, expected, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual, expected }); }
    const background = await first.boundingBox();
    await editor.locator('input[name="label"]').fill("临时服务"); await editor.locator('input[name="url"]').fill("https://new.invalid/mcp");
    await editor.getByRole('button', { name: text.cancel, exact: true }).click();
    const confirmation = page.locator('[data-ui-settings-confirmation="mcp-discard"]'); await confirmation.waitFor();
    await photo(page, prefix + "-dirty-confirm");
    await confirmation.getByRole('button', { name: text.cancel, exact: true }).click();
    await expect(editor.locator('input[name="label"]')).toHaveValue("临时服务");
    assert.deepEqual(await first.boundingBox(), background, `${prefix}: background does not resize`);
    await respond(page, "saveServer", [failed]); await editor.locator('button[type="submit"]').click();
    await editor.locator('[data-ui-mcp-error]').waitFor(); await photo(page, prefix + "-save-error");
    const footer = await editor.locator('footer').boundingBox(), bounds = await editor.boundingBox();
    assert.ok(footer.y >= bounds.y && footer.y + footer.height <= bounds.y + bounds.height, `${prefix}: sticky actions`);
    await editor.getByRole('button', { name: text.cancel, exact: true }).click();
    await confirmation.getByRole('button', { name: text.discard, exact: true }).click(); await editor.waitFor({ state: "detached" }); await expect(add).toBeFocused();
    await first.locator('button').first().click(); await page.getByRole('button', { name: text.edit, exact: true }).waitFor();
    await page.getByRole('button', { name: text.edit, exact: true }).click();
    await editor.locator('input[name="label"]').fill("修改后的服务");
    await respond(page, "saveServer", [success({ ...applied(), kind: "conflict", expectedRevision: 1, currentRevision: 3 })]);
    await editor.locator('button[type="submit"]').click(); await expect(editor.locator('button[type="submit"]')).toHaveCount(0);
    await respond(page, "readDetail", [failed, success({ ...detail, revision: 3, transport: { ...detail.transport, url: "https://current.invalid/mcp" } })]);
    await editor.getByRole('button', { name: text.review, exact: true }).click(); await editor.getByRole('button', { name: text.review, exact: true }).click();
    await editor.locator('[data-ui-mcp-conflict-review]').waitFor(); await photo(page, prefix + "-conflict-review");
    await editor.getByRole('button', { name: text.accept, exact: true }).click();
    await respond(page, "saveServer", [success(applied({ servers: { ...rows, servers: [{ ...rows.servers[0], revision: 4, label: "修改后的服务" }, rows.servers[1]] } }))]);
    await editor.locator('button[type="submit"]').click(); await editor.waitFor({ state: "detached" });
    const save = await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "saveServer").at(-1).request);
    assert.equal(save.expectedRevision, 3); assert.equal(save.label, "修改后的服务");
    await page.getByRole('button', { name: text.resources, exact: true }).click();
    await respond(page, "previewResource", [failed, success({ text: "只读资料预览", truncated: false })]);
    await page.getByRole('button', { name: text.preview, exact: true }).click(); await page.locator('[data-ui-mcp-error]').waitFor();
    const ordinary = page.locator('[data-ui-mcp-error]').getByRole('button', { name: text.retry, exact: true }), secondary = system.getByRole('button', { name: "次要操作", exact: true });
    for (const state of ["rest", "hover", "press", "disabled"]) {
      if (state === "hover" || state === "press") { await ordinary.hover(); await secondary.hover(); }
      if (state === "press") {
        await ordinary.evaluate(node => node.addEventListener("click", event => { event.preventDefault(); event.stopImmediatePropagation(); }, { capture: true, once: true }));
        await page.mouse.down(); await system.mouse.down();
      }
      if (state === "disabled") { await page.mouse.up(); await system.mouse.up(); await page.mouse.move(0, 0); await system.mouse.move(0, 0); await ordinary.evaluate(node => { node.disabled = true; }); await secondary.evaluate(node => { node.disabled = true; }); }
      const actual = await ordinary.evaluate(buttonStyle), expected = await secondary.evaluate(buttonStyle);
      if (config.touch) { assert.equal(actual.height, state === "press" ? 42.68 : 44); delete actual.height; delete expected.height; }
      assert.deepEqual(actual, expected, `${prefix}: system secondary ${state}`);
      const aTransform = await ordinary.evaluate(node => getComputedStyle(node).transform), bTransform = await secondary.evaluate(node => getComputedStyle(node).transform);
      assert.equal(aTransform, bTransform, `${prefix}: system press transform`);
      evidence.comparisons.push({ config, name: `system secondary ${state}`, actual, expected, transform: aTransform });
    }
    await ordinary.evaluate(node => { node.disabled = false; });
    await page.locator('[data-ui-mcp-error]').getByRole('button', { name: text.retry, exact: true }).click(); await page.getByText("只读资料预览", { exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: zh ? "用作草稿" : "Use as draft", exact: true }).count(), 0);
    await photo(page, prefix + "-resource-preview");
    await page.getByRole('button', { name: text.prompts, exact: true }).click(); await page.getByRole('button', { name: text.preview, exact: true }).click();
    await page.locator('[data-ui-mcp-settings] input[maxlength="16384"]').fill("版本核对");
    await respond(page, "previewPrompt", [success({ text: "请核对当前版本", truncated: false })]); await page.getByRole('button', { name: text.preview, exact: true }).last().click();
    await page.getByText("请核对当前版本", { exact: true }).waitFor(); await photo(page, prefix + "-prompt-preview");
    await respond(page, "authStatus", [{ ...success({ status: "complete" }), hold: true }]);
    await respond(page, "beginAuth", [success({ state: "fixture-auth-state", authorizationUrl: "https://fixture.invalid/auth" })]);
    await page.getByRole('button', { name: zh ? "在浏览器中登录" : "Sign in with browser", exact: true }).click();
    await page.getByRole('button', { name: zh ? "取消登录" : "Cancel sign-in", exact: true }).waitFor(); await photo(page, prefix + "-auth-pending");
    await page.getByRole('button', { name: zh ? "取消登录" : "Cancel sign-in", exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "cancelAuth").map(call => call.request)), [{ state: "fixture-auth-state" }]);
    const reads = await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "listServers").length);
    await release(page, "authStatus"); await settled(page);
    assert.equal(await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "listServers").length), reads, `${prefix}: cancelled auth cannot refresh the page`);
    await page.getByRole('button', { name: text.remove, exact: true }).click();
    const remove = page.locator('[data-ui-settings-confirmation="mcp-remove"]'); await expect(remove.getByRole('button', { name: text.cancel, exact: true })).toBeFocused();
    await respond(page, "removeServer", [{ ...failed, hold: true }]); await remove.getByRole('button', { name: text.remove, exact: true }).click();
    await remove.press("Escape"); await expect(remove).toBeVisible(); await release(page, "removeServer");
    await remove.getByRole('alert').waitFor(); await photo(page, prefix + "-remove-error");
    await respond(page, "removeServer", [success(applied({ servers: { ...rows, servers: [rows.servers[1]] } }))]);
    await remove.getByRole('button', { name: text.remove, exact: true }).click(); await remove.waitFor({ state: "detached" }); await expect(add).toBeFocused();
    await expect(page.locator('[data-ui-mcp-server="search"]')).toHaveCount(0);
    // Form transport cache, advanced fields, JSON validation and partial-success retry.
    await add.click(); await editor.locator('input[name="label"]').fill("传输草稿"); await editor.locator('input[name="url"]').fill("https://transport.invalid/mcp");
    const choose = async (name, option) => { await editor.locator(`[data-ui-select="${name}"]`).click(); await page.getByRole('option', { name: option }).click(); };
    await choose("transport", /stdio/u); await editor.locator('input[name="command"]').fill("fixture-mcp");
    await editor.getByRole('button', { name: zh ? "添加参数" : "Add argument", exact: true }).click();
    await editor.locator('textarea[name="arg-0"]').fill("one two\n中文");
    await editor.locator('[data-ui-disclosure-trigger]').click(); await editor.locator('input[name="cwd"]').fill("/fixture/work");
    await choose("protocolVersion", "2026-07-28"); await photo(page, prefix + "-stdio-advanced");
    await choose("transport", /HTTP/u); await expect(editor.locator('input[name="url"]')).toHaveValue("https://transport.invalid/mcp");
    await choose("transport", /stdio/u); await expect(editor.locator('textarea[name="arg-0"]')).toHaveValue("one two\n中文");
    await editor.getByRole('button', { name: "JSON", exact: true }).click();
    const json = editor.locator('textarea[name="mcpJson"]'); await expect(json).toHaveValue(/fixture-mcp/u);
    await json.fill("{invalid"); await expect(editor.locator('button[type="submit"]')).toBeDisabled(); await photo(page, prefix + "-json-invalid");
    const before = await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "saveServer").length);
    await json.fill(JSON.stringify({ mcpServers: { first: { url: "https://one.invalid/mcp", headers: { authorization: "fixture-secret" } }, second: { command: "fixture-mcp", args: ["one two", "", "中文\nsecond"], enabled: false } } }, null, 2));
    await expect(editor.locator('[data-ui-mcp-import-preview] > li')).toHaveCount(2);
    assert.equal(await page.evaluate(() => window.__lunarMcpCalls.filter(call => call.method === "saveServer").length), before);
    await respond(page, "stageCredential", [success({ kind: "assistant-host.mcp-credential-setup", setupId: "setup_fixture", expiresAt: Date.now() + 60000 })]);
    await respond(page, "saveServer", [success(applied()), failed]); await editor.locator('button[type="submit"]').click();
    await editor.locator('[data-ui-mcp-error]').waitFor(); await photo(page, prefix + "-json-partial");
    await respond(page, "saveServer", [success(applied())]); await editor.locator('button[type="submit"]').click(); await editor.waitFor({ state: "detached" });
    const imports = await page.evaluate(before => window.__lunarMcpCalls.filter(call => call.method === "saveServer").slice(before).map(call => call.request), before);
    assert.deepEqual(imports.map(request => request.label), ["first", "second", "second"]); assert.equal(imports[1].serverId, imports[2].serverId);
    assert.deepEqual(imports[2].transport.args, ["one two", "", "中文\nsecond"]);
    const navToggle = page.locator('[data-ui-settings-navigation-open]'); if (await navToggle.isVisible()) await navToggle.click(); await page.locator('[data-ui-action="close-settings"]').click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue("主聊天草稿不要丢失");
    evidence.paths.push({ config, paths: ["list read failure/retry", "list/mark/status/buttons vs reference", "system button rest/hover/press/disabled", "modal and dirty navigation", "save failure and short-screen footer", "conflict read failure/review/exact revision save", "resource read failure/retry", "explicit prompt preview", "pending OAuth/exact cancel", "remove pending Escape/error/retry/focus", "HTTP/stdio/advanced draft preservation", "JSON validation/partial success/exact retry", "conversation draft preserved"], calls: await page.evaluate(() => window.__lunarMcpCalls) });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  await writeFile(join(out, "mcp-settings.json"), JSON.stringify(evidence, null, 2));
  process.stdout.write(JSON.stringify({ cases: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }) + "\n");
} finally { await browser.close(); await new Promise(done => server.close(done)); }
