#!/usr/bin/env node
import { prepareAcceptancePage } from "../apps/desktop/acceptance/session.mjs";
import assert from "node:assert/strict";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
const { chromium, expect } = createRequire(join(root, "apps/desktop/package.json"))("@playwright/test");
await mkdir(join(root, "target/skills-mcp-proof"), { recursive: true });
const output = await mkdtemp(join(root, "target/skills-mcp-proof/run-")), profile = join(output, "profile"), folder = join(output, "review-code");
await mkdir(join(folder, "references"), { recursive: true });
await writeFile(join(folder, "SKILL.md"), "---\nname: review-code\ndescription: 检查代码正确性与设计边界\n---\n先核对目标，再审阅实现。\n");
await writeFile(join(folder, "references/checklist.md"), "核对上下文、权限和失败恢复。\n");
const methods = [], errors = [], violations = [], requests = [], owned = new Set();
const connections = [];
let sseStream;
const exactArguments = ["with spaces", "", "中文\n第二行"];
const stdioFixture = join(output, "mcp-stdio.mjs");
await writeFile(stdioFixture, `import readline from "node:readline";readline.createInterface({input:process.stdin}).on("line",line=>{const m=JSON.parse(line);if(m.id===undefined)return;const result=m.method==="server/discover"?{supportedVersions:["2026-07-28"],capabilities:{tools:{}}}:{resultType:"complete",ttlMs:0,cacheScope:"private",tools:[{name:"stdio_echo",description:JSON.stringify(process.argv.slice(2)),inputSchema:{type:"object"}}]};process.stdout.write(JSON.stringify({jsonrpc:"2.0",id:m.id,result})+"\\n")});`);
const mcp = createServer(async (req, res) => {
  connections.push({ method: req.method, path: req.url });
  if (req.url === "/denied") { req.resume(); res.writeHead(403); res.end(); return; }
  if (req.url === "/sse" && req.method === "GET") { req.resume(); sseStream = res; res.writeHead(200, { "content-type": "text/event-stream" }); res.write("event: endpoint\ndata: /sse/messages\n\n"); return; }
  if (req.method !== "POST") { req.resume(); res.writeHead(405); res.end(); return; }
  let raw = ""; for await (const chunk of req) raw += chunk;
  const message = JSON.parse(raw); methods.push(message.method);
  if (message.id === undefined) { res.writeHead(202); res.end(); return; }
  let result;
  if (req.url === "/modern" && message.method === "server/discover") result = { supportedVersions: ["2026-07-28"], capabilities: { tools: {}, resources: {}, prompts: {} } };
  else if (message.method === "initialize") result = { protocolVersion: "2025-03-26", capabilities: { tools: {}, resources: {}, prompts: {} }, serverInfo: { name: "notes", version: "1" } };
  else if (message.method === "tools/list") result = { tools: [{ name: "lookup", description: "查找团队资料", inputSchema: { type: "object", properties: { query: { type: "string" } } } }] };
  else if (message.method === "resources/list") result = { resources: [{ name: "发布说明", uri: "memo://release", description: "当前发布的只读记录", mimeType: "text/plain" }] };
  else if (message.method === "prompts/list") result = { prompts: [{ name: "review", description: "审阅指定主题", arguments: [{ name: "topic", required: true }] }] };
  else if (message.method === "resources/read") result = { contents: [{ uri: "memo://release", text: "安全的资料预览，不会进入模型上下文。" }] };
  else if (message.method === "prompts/get") result = { messages: [{ role: "user", content: { type: "text", text: `请审阅：${message.params.arguments.topic}` } }] };
  else { res.writeHead(400); res.end(); return; }
  if (req.url === "/modern") result = { ...result, resultType: "complete", ttlMs: 0, cacheScope: "private" };
  const encoded = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
  if (req.url === "/sse/messages") { res.writeHead(202); res.end(); sseStream.write(`event: message\ndata: ${encoded}\n\n`); }
  else { res.writeHead(200, { "content-type": "application/json" }); res.end(encoded); }
});
await new Promise(resolve => mcp.listen(0, "127.0.0.1", resolve));
let child, browser, page, exited, stdout = "", stderr = "", passed = false;
async function launch() {
  child = spawn(process.execPath, [join(root, "apps/desktop/scripts/dev.mjs")], { cwd: root, env: { ...process.env, WANEX_DESKTOP_DEV_PORT: "0", WANEX_DESKTOP_DEV_USER_DATA: profile, WANEX_DESKTOP_ACCEPTANCE_MODE: "background", WANEX_DESKTOP_DEV_INSPECT: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", data => { stdout += data; }); child.stderr.on("data", data => { stderr += data; });
  exited = new Promise(resolve => child.once("exit", (code, signal) => resolve({ code, signal })));
  await expect.poll(() => stdout.includes("Wanex desktop development:"), { timeout: 60000 }).toBe(true);
  const port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); page = browser.contexts()[0].pages()[0]; await prepareAcceptancePage(page);
  page.setDefaultTimeout(10000); page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (/\/v1\/|chat\/completions|responses$/.test(request.url())) requests.push(request.url()); });
  await page.addInitScript(() => { window.violations = []; document.addEventListener("securitypolicyviolation", event => window.violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI, styles: [...document.querySelectorAll("style")].filter(node => node.sheet === null).map(node => node.textContent) })); });
  await page.reload(); await expect(page.locator("[data-ui-assistant-shell]")).toBeVisible();
}
async function action(action) {
  return page.evaluate(async action => { const c = document.querySelector("script[data-app-client]").dataset; return (await fetch(c.requestPath, { method: "POST", headers: { "content-type": "application/json", "x-wanex-host-session": c.hostSessionToken }, body: JSON.stringify({ kind: "web.request", operation: "dispatchAction", requestId: crypto.randomUUID(), action }) })).json(); }, action);
}
async function openSettings() {
  const opener = page.getByRole("button", { name: /^(Open settings|打开设置)$/ });
  if (!await opener.isVisible()) await page.locator('[data-ui-action="open-conversations"]').click();
  await opener.click();
}
async function preferences(language, theme) {
  assert.equal((await action({ type: "update-preferences", input: { preferences: { language, theme } } })).ok, true);
  // The external API does not own this Renderer's action snapshot. Reopen from
  // persisted preferences and assert the actual rendered locale/theme before QA.
  await page.reload();
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("lang", language);
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute("data-theme", theme);
  await openSettings();
}
async function capture(name) { await page.screenshot({ path: join(output, name + ".png"), fullPage: true, animations: "disabled" }); }
async function stop() {
  if (!child) return;
  const rows = (await promisify(execFile)("ps", ["-axo", "pid=,ppid="])).stdout.trim().split("\n").map(row => row.trim().split(/\s+/).map(Number));
  owned.add(child.pid); for (let size = 0; size !== owned.size;) { size = owned.size; for (const [pid, parent] of rows) if (owned.has(parent)) owned.add(pid); }
  await browser?.close(); child.kill("SIGTERM"); assert.equal((await exited).code, 0, "Desktop development must shut down without acceptance violations");
  await expect.poll(() => [...owned].every(pid => { try { process.kill(pid, 0); return false; } catch { return true; } })).toBe(true);
}
try {
  await launch();
  await preferences("zh-CN", "light");
  await page.locator('[data-ui-settings-nav="skills"]').click();
  const navIcons = await page.locator('[data-ui-settings-nav] svg').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-ui-icon")));
  assert.equal(new Set(navIcons).size, navIcons.length, "Settings categories have distinct icon silhouettes");
  await expect(page.locator('[data-ui-select="skillScope"]')).toBeVisible();
  await expect(page.locator('[data-ui-skills-settings] input[type="search"]')).toHaveCount(0);
  await capture("skills-empty-zh");
  await page.locator('[data-ui-skills-settings] input[type="file"]').setInputFiles(folder);
  await expect(page.getByRole("heading", { name: "预览技能" })).toBeVisible();
  await expect(page.locator('[data-ui-skills-settings]')).toContainText("references/checklist.md");
  await page.getByRole("button", { name: "导入", exact: true }).click();
  await expect(page.locator('[data-ui-skill-id]')).toHaveCount(1);
  await page.locator('[data-ui-skill-id]').click();
  await expect(page.locator('[data-ui-skills-settings] pre').first()).toContainText("先核对目标");
  await capture("skill-detail-zh");
  await page.locator('[data-ui-settings-nav="tool-servers"]').click();
  await page.locator('[data-ui-mcp-add]').click();
  const transport = page.locator('[data-ui-select="transport"]');
  await transport.press("ArrowDown");
  await expect(page.getByRole("listbox")).toBeVisible();
  await capture("mcp-transport-open-zh");
  await page.getByRole("listbox").press("Escape");
  await expect(transport).toBeFocused();
  await expect(page.locator('[data-ui-mcp-form]')).toBeVisible();
  const advanced = page.locator('[data-ui-mcp-form] details').first();
  assert((await advanced.boundingBox()).height <= 48, "Collapsed advanced settings stays a compact disclosure");
  const enabled = page.locator('[data-ui-mcp-form] label').filter({ has: page.getByRole("switch") });
  assert.equal(await enabled.evaluate(node => getComputedStyle(node).flexDirection), "row");
  await capture("mcp-add-zh");
  await advanced.locator("summary").click();
  await expect(page.locator('input[name="connectTimeoutMs"]')).toBeVisible();
  await capture("mcp-advanced-zh");
  await advanced.locator("summary").click();
  await page.locator('input[name="label"]').fill("团队资料");
  await page.locator('input[name="url"]').fill(`http://127.0.0.1:${mcp.address().port}/mcp`);
  await page.locator('[data-ui-mcp-form] button[type="submit"]').click();
  await expect(page.getByRole("heading", { name: "团队资料", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "lookup", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "资料", exact: true }).click();
  await page.getByRole("button", { name: "预览", exact: true }).click();
  await expect(page.locator('[data-ui-mcp-settings] pre')).toContainText("不会进入模型上下文");
  assert.equal(methods.filter(name => name === "tools/call").length, 0);
  await page.getByRole("button", { name: "提示词", exact: true }).click(); await page.getByRole("button", { name: "预览", exact: true }).click();
  await page.locator('[data-ui-mcp-settings] form input').fill("本次发布");
  await page.locator('[data-ui-mcp-settings] form button[type="submit"]').click();
  await expect(page.getByRole("button", { name: "用作草稿", exact: true })).toBeVisible();
  await capture("mcp-prompt-zh");
  await page.getByRole("button", { name: "用作草稿", exact: true }).click();
  await expect(page.locator('[data-ui-composer] textarea')).toHaveValue("请审阅：本次发布");
  assert.equal(requests.length, 0, "Previews and draft adoption never invoke a model");
  await openSettings(); await page.locator('[data-ui-settings-nav="tool-servers"]').click();
  await page.locator('[data-ui-mcp-server]').click(); await page.getByRole("button", { name: "编辑连接", exact: true }).click();
  await page.locator('input[name="label"]').fill("团队资料草稿");
  await page.locator('[data-ui-settings-nav="skills"]').click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "取消", exact: true }).click();
  await expect(page.locator('input[name="label"]')).toHaveValue("团队资料草稿");
  await page.locator('[data-ui-mcp-form] button[type="submit"]').click();
  await expect(page.getByRole("heading", { name: "团队资料草稿", exact: true })).toBeVisible();
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    const language = theme === "light" ? "en" : "zh-CN";
    await page.setViewportSize({ width, height: 950 });
    await preferences(language, theme);
    await page.locator('[data-ui-settings-nav="general"]').click();
    await expect(page.locator('[data-ui-select="language"]')).toBeVisible();
    await expect(page.locator('[data-ui-preference="theme"]')).toHaveCount(0);
    await capture(`${width}-${theme}-${language}-general`);
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    await expect(page.locator('[data-ui-preference="theme"]')).toHaveCount(3);
    await expect(page.locator('[data-ui-select="language"]')).toHaveCount(0);
    await capture(`${width}-${theme}-${language}-appearance`);
    await page.locator('[data-ui-settings-nav="models"]').click();
    await expect(page.locator('[data-ui-provider-form]')).toBeVisible();
    await capture(`${width}-${theme}-${language}-models`);
    await page.locator('[data-ui-select="presetId"]').click();
    await page.locator('[data-ui-select-option="openai-compatible"]').click();
    await page.locator('[data-ui-provider-advanced] summary').click();
    const modelSwitches = page.locator('[data-ui-provider-form] input[role="switch"]');
    assert.equal(await modelSwitches.count(), 3);
    for (const control of await modelSwitches.all()) {
      const geometry = await control.evaluate(node => {
        const root = node.parentElement, label = node.closest("label");
        return { width: root.getBoundingClientRect().width, height: root.getBoundingClientRect().height, direction: getComputedStyle(label).flexDirection };
      });
      assert.deepEqual(geometry, { width: 36, height: 22, direction: "row" }, "Provider switches keep the shared geometry inside the legacy form shell");
    }
    await capture(`${width}-${theme}-${language}-model-capabilities`);
    await page.locator('[data-ui-settings-nav="tool-servers"]').click();
    await page.locator('[data-ui-mcp-add]').click();
    await expect(page.locator('[data-ui-select="transport"]')).toBeVisible();
    await page.locator('[data-ui-select="transport"]').press("ArrowDown");
    await expect(page.getByRole("listbox")).toBeVisible();
    const menu = await page.getByRole("listbox").boundingBox();
    assert(menu.x >= 0 && menu.x + menu.width <= width, "Select popup fits the viewport");
    await capture(`${width}-${theme}-${language}-mcp-select`);
    await page.getByRole("listbox").press("Escape");
    await expect(page.locator('[data-ui-select="transport"]')).toBeFocused();
    await page.locator('[data-ui-mcp-form] details summary').first().click();
    await capture(`${width}-${theme}-${language}-mcp-expanded`);
    await page.locator('[data-ui-settings-nav="skills"]').click();
    await expect(page.locator('[data-ui-skill-id]')).toHaveCount(1); await capture(`${width}-${theme}-${language}-skills`);
    await page.locator('[data-ui-settings-nav="tool-servers"]').click(); await page.locator('[data-ui-mcp-server]').click();
    await expect(page.getByRole("heading", { name: "lookup", exact: true })).toBeVisible(); await capture(`${width}-${theme}-${language}-server`);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    violations.push(...await page.evaluate(() => window.violations ?? []));
  }
  await page.setViewportSize({ width: 390, height: 950 });
  await preferences("en", "light");
  const base = `http://127.0.0.1:${mcp.address().port}`;
  const beforeImport = connections.length;
  const importConfig = JSON.stringify({ mcpServers: {
    Modern: { type: "http", url: `${base}/modern`, protocolVersion: "2026-07-28", headers: { "x-fixture": "write-only-fixture" } },
    Local: { type: "stdio", command: process.execPath, args: [stdioFixture, ...exactArguments], protocolVersion: "2026-07-28" },
    Legacy: { type: "sse", url: `${base}/sse` },
    Denied: { type: "http", url: `${base}/denied` },
    Invalid: { type: "http", url: `${base}/modern`, unsupported: true },
  } }, null, 2);
  async function importPreview() {
    await page.locator('[data-ui-settings-nav="tool-servers"]').click();
    await page.locator('[data-ui-mcp-add]').click();
    await page.getByRole("button", { name: "JSON", exact: true }).click();
    await page.locator('textarea[name="mcpJson"]').fill(importConfig);
  }
  await importPreview();
  await expect(page.locator('[data-ui-mcp-import-preview] li')).toHaveCount(5);
  assert.equal(connections.length, beforeImport, "JSON preview never connects");
  for (const width of [1440, 768, 390]) for (const theme of ["light", "dark"]) {
    const language = theme === "light" ? "en" : "zh-CN";
    await page.setViewportSize({ width, height: 950 });
    await preferences(language, theme);
    await importPreview();
    await expect(page.locator('[data-ui-mcp-import-preview] li')).toHaveCount(5);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await capture(`${width}-${theme}-${language}-mcp-json`);
  }
  await preferences("en", "light");
  await importPreview();
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.locator('[data-ui-mcp-form] button[type="submit"]').click();
  await expect(page.locator('[data-ui-mcp-server]')).toHaveCount(5);
  await page.locator('[data-ui-mcp-server]').filter({ hasText: "Modern" }).click();
  await expect(page.locator('[data-ui-mcp-connection]')).toContainText("2026-07-28");
  await page.getByRole("button", { name: "Edit connection", exact: true }).click();
  await expect(page.locator('input[type="password"]')).toHaveValue("");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const retained = await page.locator('textarea[name="mcpJson"]').inputValue();
  assert(!retained.includes("write-only-fixture")); assert.deepEqual(JSON.parse(retained).mcpServers.Modern.headers, { "x-fixture": { keep: true } });
  await capture("modern-credential-markers");
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await page.locator('input[name="label"]').fill("Modern edited");
  await page.locator('[data-ui-mcp-form] button[type="submit"]').click();
  await expect(page.getByRole("heading", { name: "Modern edited", exact: true })).toBeVisible();
  await page.locator("[data-ui-mcp-settings]").getByRole("button", { name: "Tool servers", exact: true }).click();
  await page.locator('[data-ui-mcp-server]').filter({ hasText: "Local" }).click();
  await expect(page.getByRole("heading", { name: "stdio_echo", exact: true })).toBeVisible();
  await expect(page.locator('[data-ui-mcp-settings]')).toContainText(JSON.stringify(exactArguments));
  await expect(page.locator('[data-ui-mcp-connection]')).toHaveText("stdio · 2026-07-28");
  await page.getByRole("button", { name: "Edit connection", exact: true }).click();
  await page.locator('[data-ui-mcp-form] details summary').click();
  assert((await page.locator('input[name="cwd"]').inputValue()).includes("mcp-workdirs/"));
  for (let index = 0; index < exactArguments.length; index++) await expect(page.locator(`textarea[name="arg-${index + 1}"]`)).toHaveValue(exactArguments[index]);
  await capture("local-exact-arguments-and-cwd");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.locator("[data-ui-mcp-settings]").getByRole("button", { name: "Tool servers", exact: true }).click();
  await page.locator('[data-ui-mcp-server]').filter({ hasText: "Legacy" }).click();
  await expect(page.locator('[data-ui-mcp-connection]')).toContainText("2025-03-26");
  await capture("legacy-sse-connection");
  await page.locator("[data-ui-mcp-settings]").getByRole("button", { name: "Tool servers", exact: true }).click();
  await page.locator('[data-ui-mcp-server]').filter({ hasText: "Denied" }).click();
  await expect(page.getByRole("status").filter({ hasText: "denied access" })).toBeVisible();
  await capture("connection-denied-diagnostic");
  assert(!connections.some(c => c.path === "/denied" && c.method === "GET"), "Authentication failures never fall back to SSE");
  await page.locator("[data-ui-mcp-settings]").getByRole("button", { name: "Tool servers", exact: true }).click();
  await page.locator('[data-ui-mcp-add]').click();
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  const beforeSingle = connections.length;
  await page.locator('textarea[name="mcpJson"]').fill(JSON.stringify({ command: "node", args: exactArguments, enabled: false }));
  await page.locator('input[name="label"]').fill("Single preview");
  await expect(page.locator('[data-ui-mcp-import-preview]')).toContainText("Single preview");
  await page.getByRole("button", { name: "Form", exact: true }).click();
  await expect(page.locator('textarea[name="arg-2"]')).toHaveValue(exactArguments[2]);
  await capture("single-json-to-form");
  assert.equal(connections.length, beforeSingle, "Switching a single JSON connection to Form has no execution effects");
  await preferences("zh-CN", "dark");
  await page.setViewportSize({ width: 390, height: 950 });
  await page.locator('[data-ui-settings-nav="general"]').click();
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  assert(await page.evaluate(() => matchMedia("(pointer: coarse)").matches));
  for (const control of await page.locator('[data-ui-general-settings] input[role="switch"]').all()) {
    const bounds = await control.boundingBox();
    assert(bounds.width >= 44 && bounds.height >= 44, "Touch switches retain a 44px hit target");
  }
  await capture("390-touch-general");
  await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
  await capture("390-touch-forced-colors-general");
  await touch.detach();
      const expectedBodyLock = {
        directive: "style-src-elem",
        blocked: "inline",
        styles: [
          "\n  .with-scroll-bars-hidden {\n   overflow: hidden !important;\n   padding-right: 0px !important;\n  }\n  body[data-scroll-locked] {\n    overflow: hidden !important;\n    overscroll-behavior: contain;\n    position: relative !important;\n    padding-left: 0px;\n    padding-top: 0px;\n    padding-right: 0px;\n    margin-left:0;\n    margin-top:0;\n    margin-right: 0px !important;\n    \n  }\n  \n  .right-scroll-bar-position {\n    right: 0px !important;\n  }\n  \n  .width-before-scroll-bar {\n    margin-right: 0px !important;\n  }\n  \n  .right-scroll-bar-position .right-scroll-bar-position {\n    right: 0 !important;\n  }\n  \n  .width-before-scroll-bar .width-before-scroll-bar {\n    margin-right: 0 !important;\n  }\n  \n  body[data-scroll-locked] {\n    --removed-body-scroll-bar-size: 0px;\n  }\n",
        ],
      };

  const expectedScrollArea = "[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}";
  for (const violation of violations) {
    assert.equal(violation.directive, "style-src-elem"); assert.equal(violation.blocked, "inline");
    assert(violation.styles.length > 0);
    for (const style of violation.styles) assert([expectedBodyLock.styles[0], expectedScrollArea].includes(style), "Unexpected blocked inline style");
  }
  assert.deepEqual(errors, []); assert.equal(requests.length, 0);
  passed = true;
} finally {
  if (!passed && page) await capture("failure").catch(() => {});
  await stop(); mcp.closeAllConnections(); await new Promise(resolve => mcp.close(resolve));
  await writeFile(join(output, "desktop.log"), stdout + "\n" + stderr);
  await writeFile(join(output, "result.json"), JSON.stringify({ passed, methods, connections, errors, violations, modelRequests: requests, ownedProcessesClosed: true, output }, null, 2));
  console.log(output);
}
