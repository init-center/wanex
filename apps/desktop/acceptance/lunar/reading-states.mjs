import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

const fixtures = resolve("target/1936-lunar-repair"), out = resolve(process.argv[2] ?? "target/1940-lunar-reading/current");
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const avatarIds = ["pearl", "mona", "leonardo", "rembrandt", "vangogh", "ada", "beethoven", "newton"];
const originalAssistants = JSON.parse(await readFile(join(fixtures, "assistants.json"), "utf8"));
const assistants = avatarIds.map((avatarId, index) => ({ ...originalAssistants[0], id: `asst_avatar_${index}`, name: ["珍珠少女", "蒙娜丽莎", "达·芬奇", "伦勃朗", "梵高", "阿达", "贝多芬", "牛顿"][index], avatarId }));
let active;
const evidence = { configurations: [], comparisons: [], motion: [], screenshots: [], errors: [], external: [] };
const server = createServer(async (req, res) => {
  try {
    const path = req.url.slice(1).split("?")[0];
    if (path === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (path === "resources.json") { res.setHeader("Content-Type", "application/json"); return res.end("{}"); }
    if (path === "assistants.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(assistants)); }
    if (["app.js", "app.css"].includes(path)) { res.setHeader("Content-Type", path.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, path))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'");
    res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const referenceURL = pathToFileURL("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html").href;
const markdown = "# 阅读区标题\n\n正文中包含 **重点**、*强调*、`inline code` 和 [链接](https://example.invalid)。\n\n## 布局与组件\n\n- 第一项\n- 第二项\n  - 嵌套项\n\n### 核对细节\n\n> 引用内容\n\n```typescript\nconst value = 42;\n```\n\n| 名称 | 数量 |\n| --- | ---: |\n| 项目 | 12 |";
function snapshot(config, state = "succeeded", parts = [{ key: "answer", type: "text", text: markdown }]) {
  const next = structuredClone(base), now = Date.now();
  const preferences = { ...next.status.value.state.preferences, theme: config.mode, language: config.locale, motion: "full" };
  next.status.value.state.preferences = next.settings.value.renderer.preferences = preferences; next.view.theme = config.mode;
  const row = { id: "answer", kind: "message", role: "assistant", status: state === "running" ? "running" : "completed", createdAt: now - 3000, updatedAt: now, parts, capabilityRequests: [] };
  next.conversation.historyRows = [next.conversation.historyRows[0], row];
  next.conversation.state = next.view.conversationState = state;
  next.conversation.canCancel = next.view.conversationCanCancel = state === "running";
  next.conversation.canSubmit = next.view.conversationCanSubmit = state !== "running";
  const operation = next.conversation.operation;
  Object.assign(operation, { state, createdAt: now - 3000, updatedAt: now, ...(state === "running" ? { finishedAt: undefined } : { finishedAt: now }) });
  operation.transcript.rows = next.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id })); operation.transcript.totalRows = operation.transcript.rows.length;
  operation.capabilities = { terminal: state !== "running", regeneratable: state !== "running", cancellable: state === "running", steerable: false };
  next.view.recentSessions = ["running", "approval", "failed", "completed", "waiting"].map((state, i) => ({ ...next.view.recentSessions[0], sessionId: `sidebar-${i}`, label: ["检查工具输出", "等待你批准", "连接没有完成", "整理项目笔记", "等待输入"][i], selected: i === 0, updatedAt: now, ...(state === "failed" || state === "completed" ? { attention: state } : { activity: state }) }));
  next.team.conversations = [{ conversationId: "group", title: "设计讨论", mode: "discussion", status: "active", memberCount: 3, revision: 1, selected: false, updatedAt: now }];
  return next;
}
async function publish(page, next) { active = next; await page.evaluate(next => window.__lunarPublishSnapshot(next), next); }
async function photo(page, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflow`);
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
const style = (node, props) => Object.fromEntries(props.map(prop => [prop, getComputedStyle(node).getPropertyValue(prop)]));
async function compare(page, reference, selector, html, referenceSelector, props, name) {
  const actual = await page.locator(selector).first().evaluate(style, props);
  const expected = await reference.evaluate(({ html, selector, props }) => {
    let root = document.querySelector("#check-reference"); if (!root) { root = document.createElement("div"); root.id = "check-reference"; document.body.append(root); }
    root.innerHTML = html; return Object.fromEntries(props.map(prop => [prop, getComputedStyle(root.querySelector(selector)).getPropertyValue(prop)]));
  }, { html, selector: referenceSelector, props });
  evidence.comparisons.push({ name, actual, expected }); assert.deepEqual(actual, expected, name);
}
async function compareDisclosure(page, reference, trigger, name) {
  const id = await trigger.getAttribute("aria-controls"), panel = page.locator(`[id="${id}"]`);
  await panel.evaluate(async node => { await Promise.all(node.getAnimations({ subtree: true }).filter(animation => Number.isFinite(animation.effect.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {}))); });
  const height = await panel.evaluate(node => node.getBoundingClientRect().height);
  await reference.evaluate(height => {
    const node = document.createElement("div"); node.id = "disclosure-reference"; node.className = "disc-body"; node.dataset.open = "true";
    node.innerHTML = `<div><div style="height:${height}px"></div></div>`; document.body.append(node); node.getBoundingClientRect();
  }, height);
  const original = reference.locator('#disclosure-reference');
  for (const open of [false, true]) {
    await trigger.evaluate(async node => {
      node.click(); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const panel = document.getElementById(node.getAttribute("aria-controls"));
      panel._lunarAnimations = panel.getAnimations({ subtree: true }); for (const animation of panel._lunarAnimations) animation.pause();
    });
    await original.evaluate(async (node, open) => {
      node.dataset.open = String(open); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      node._lunarAnimations = node.getAnimations({ subtree: true }); for (const animation of node._lunarAnimations) animation.pause();
    }, open);
    const sample = (node, elapsed) => {
      for (const animation of node._lunarAnimations) animation.currentTime = elapsed;
      const inner = getComputedStyle(node.firstElementChild);
      return { height: node.getBoundingClientRect().height, opacity: Number(inner.opacity), translate: parseFloat(inner.translate.split(" ").at(-1)) || 0, animations: node._lunarAnimations.length };
    };
    const frames = [];
    evidence.motion.push({ name: `${name}-${open ? "open" : "close"}-effects`, height,
      actual: await panel.evaluate(node => node._lunarAnimations.map(animation => ({ frames: animation.effect.getKeyframes(), timing: animation.effect.getTiming() }))),
      expected: await original.evaluate(node => node._lunarAnimations.map(animation => ({ frames: animation.effect.getKeyframes(), timing: animation.effect.getTiming() }))),
    });
    for (const elapsed of [0, 115, 230, 345, 460]) {
      const actual = await panel.evaluate(sample, elapsed), expected = await original.evaluate(sample, elapsed);
      assert.ok(actual.animations >= 3 && expected.animations >= 3, `${name} needs height, opacity and translation transitions`);
      assert.ok(Math.abs(actual.height - expected.height) < 1, `${name} ${open} height at ${elapsed}: ${JSON.stringify({ actual, expected })}`);
      assert.ok(Math.abs(actual.opacity - expected.opacity) < .001, `${name} ${open} opacity at ${elapsed}`);
      assert.ok(Math.abs(actual.translate - expected.translate) < .01, `${name} ${open} translation at ${elapsed}`);
      frames.push({ elapsed, actual, expected });
    }
    evidence.motion.push({ name: `${name}-${open ? "open" : "close"}`, frames });
    await panel.evaluate(async node => { for (const animation of node._lunarAnimations) animation.finish(); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
    await original.evaluate(node => { for (const animation of node._lunarAnimations) animation.finish(); });
    assert.equal(await panel.getAttribute("inert") !== null, !open);
    if (!open) {
      await panel.waitFor({ state: "hidden" });
      assert.equal(await panel.locator('[data-ui-reasoning]').count(), 0, "closed process must release its presented body after exit");
    } else {
      await panel.waitFor({ state: "visible" });
      assert.equal(await panel.locator('[data-ui-reasoning]').count(), 1, "reopening must restore the reasoning body");
    }
  }
  await original.evaluate(node => node.remove());
}
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 1440, mode: "dark", locale: "en" }, { width: 390, mode: "light", locale: "zh-CN", touch: true }, { width: 390, mode: "dark", locale: "en", touch: true }]) {
    active = snapshot(config);
    const context = await browser.newContext({ viewport: { width: config.width, height: 960 }, hasTouch: !!config.touch, reducedMotion: "no-preference" });
    await context.route("**/*", route => /^(file:|data:|blob:)/.test(route.request().url()) || route.request().url().startsWith(origin) ? route.continue() : (evidence.external.push(route.request().url()), route.abort()));
    const page = await context.newPage(), reference = await context.newPage(); page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor();
    await reference.goto(referenceURL); await reference.evaluate(mode => { document.documentElement.dataset.mode = mode; document.documentElement.dataset.theme = "moon"; }, config.mode);
    const prefix = `${config.width}-${config.mode}-${config.locale}`;
    for (const tag of ["h1", "h2", "h3", "ul", "blockquote"]) {
      await compare(page, reference, `[data-ui-conversation-row="answer"] [data-ui-rich-text] ${tag}`, `<div class="md"><${tag}>内容</${tag}></div>`, tag, ["font-size", "line-height", "font-weight", "padding", "border-radius", "background-color"], `${prefix}-markdown-${tag}`);
    }
    assert.equal(await page.locator('[data-ui-rich-text] h1').first().evaluate(node => getComputedStyle(node).marginTop), "0px");
    await compare(page, reference, '[data-ui-rich-text] pre', '<div class="md-code"><pre>code</pre></div>', 'pre', ["font-size", "line-height", "padding"], `${prefix}-code`);
    await compare(page, reference, '[data-ui-rich-text] th', '<div class="md-table"><table><thead><tr><th>名称</th></tr></thead></table></div>', 'th', ["font-size", "font-weight", "padding"], `${prefix}-table`);
    await photo(page, prefix + "-markdown");
    // The sidebar state slot is independent from text and remains available in the mobile drawer.
    if (config.width < 861) await page.locator('[data-ui-action="open-conversations"]').click();
    for (const state of ["running", "approval", "failed", "completed", "waiting"]) assert.equal(await page.locator(`li[data-ui-session-state="${state}"] [data-ui-moon]`).count(), 1);
    const group = page.locator('[data-ui-action="toggle-groups"]'), menu = page.locator('[data-ui-session-menu-trigger]').first();
    if (!config.touch) {
      await page.mouse.move(800, 20);
      await group.evaluate(async node => { await Promise.all(node.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); });
      assert.equal(await group.locator('svg').first().evaluate(node => getComputedStyle(node).width), "0px");
      await group.focus(); await page.waitForFunction(() => parseFloat(getComputedStyle(document.querySelector('[data-ui-action="toggle-groups"] svg')).width) > 13.9);
      await group.click(); assert.equal(await group.getAttribute("aria-expanded"), "false"); await group.click();
      await page.locator('[data-ui-session-title]').first().hover();
      assert.equal(await menu.locator('svg > *').first().evaluate(node => getComputedStyle(node).animationName), "none", "row hover must not animate the menu");
      await menu.hover();
      const frames = [];
      for (const fraction of [0, .2, .4, .6, .8, 1]) {
        const actual = await menu.evaluate((node, fraction) => { for (const animation of node.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) * fraction; } return [...node.querySelectorAll('svg > *')].map(dot => ({ translate: getComputedStyle(dot).translate, delay: getComputedStyle(dot).animationDelay })); }, fraction);
        const expected = await reference.evaluate(({ fraction }) => {
          let node = document.querySelector('#dots-reference'); if (!node) { node = document.createElement('button'); node.id = 'dots-reference'; node.innerHTML = '<svg class="ic ic-ellipsis" viewBox="0 0 24 24"><circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/></svg>'; document.body.append(node); node.focus(); }
          for (const animation of node.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) * fraction; }
          return [...node.querySelectorAll('svg > *')].map(dot => ({ translate: getComputedStyle(dot).translate, delay: getComputedStyle(dot).animationDelay }));
        }, { fraction });
        assert.deepEqual(actual, expected, `${prefix} ellipsis frame ${fraction}`); frames.push({ fraction, actual, expected });
      }
      evidence.motion.push({ name: prefix + "-ellipsis", frames });
      assert.equal(await menu.evaluate(node => getComputedStyle(node).borderRadius), "999px");
    }
    await photo(page, prefix + "-sidebar-states");
    if (config.width < 861) await page.locator('[data-ui-action="close-conversations"]').click();
    const reasoning = [{ key: "reasoning", type: "reasoning", text: "## 核对设计\n\n- 保留读者的位置\n- 明确运行与结束状态\n\n" + "继续核对真实的工具输出与会话状态。".repeat(18) }];
    await publish(page, snapshot(config, "running", reasoning));
    await page.locator('[data-ui-reasoning]').waitFor();
    const lead = page.locator('[data-ui-process-summary] > button').first();
    await lead.hover();
    assert.equal(await page.locator('[data-ui-process-indicator] > span').first().evaluate(node => getComputedStyle(node).opacity), "1");
    const sweep = page.locator('[data-ui-process-summary] [role="status"]').first();
    await reference.evaluate(() => { const node = document.createElement("span"); node.id = "sweep-reference"; node.className = "shimmer"; node.textContent = "正在思考"; document.body.append(node); const moon = document.createElement("span"); moon.id = "moon-reference"; moon.className = "moon moon-working"; document.body.append(moon); });
    const frames = [];
    for (const fraction of [0, .25, .5, .75, 1]) {
      const seek = (node, fraction) => { for (const animation of node.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) * fraction; } };
      await sweep.evaluate(seek, fraction); await reference.locator('#sweep-reference').evaluate(seek, fraction);
      const sample = node => ({ position: getComputedStyle(node).backgroundPosition, size: getComputedStyle(node).backgroundSize });
      const actual = await sweep.evaluate(sample), expected = await reference.locator('#sweep-reference').evaluate(sample);
      assert.deepEqual(actual, expected, `${prefix} sweep ${fraction}`);
      const moon = page.locator('[data-ui-process-indicator] [data-ui-moon="working"]').first();
      await moon.evaluate(seek, fraction); await reference.locator('#moon-reference').evaluate(seek, fraction);
      const actualPhase = await moon.evaluate(node => Number(getComputedStyle(node, "::before").getPropertyValue("--wanex-lunar-phase")));
      const expectedPhase = await reference.locator('#moon-reference').evaluate(node => Number(getComputedStyle(node, "::before").getPropertyValue("--phase")));
      assert.ok(Math.abs(actualPhase - expectedPhase) < .00001, `${prefix} moon ${fraction}`);
      frames.push({ fraction, actual, expected, actualPhase, expectedPhase });
    }
    evidence.motion.push({ name: prefix + "-sweep-moon", frames });
    await compareDisclosure(page, reference, lead, prefix + "-process-disclosure");
    await compare(page, reference, '[data-ui-reasoning]', '<div class="pseg-text think">思考</div>', '.think', ["font-size", "line-height"], prefix + "-reasoning");
    const expanded = page.locator('[data-ui-reasoning]').locator('..').locator('button'); await expanded.click();
    assert.equal(await page.locator('[data-ui-reasoning]').getAttribute('data-ui-reasoning-expanded'), "true");
    await photo(page, prefix + "-reasoning");
    // Tools use actual presentation metadata; this fixture admits no detail I/O or execution.
    const tools = ["read", "execute"].map((action, index) => ({ key: `tool-${index}`, type: "tool", name: index ? "workspace_run" : "workspace_read", state: index ? "running" : "succeeded", presentation: { action, summary: index ? "运行命令" : "读取文件", targets: [index ? "python3 -c 'print(42)'" : "src/main.ts"], details: [{ label: "输出", value: "42" }] } }));
    const toolSnapshot = snapshot(config, "running", tools); toolSnapshot.conversation.operation.childTasks = [{ id: "child", name: "核对样式", state: "running", text: "", truncated: false }, { id: "finished", name: "检查布局", state: "succeeded", text: "已检查 **布局**。", truncated: false }];
    toolSnapshot.conversation.queuedMessages = [{ kind: "assistant.conversation-queue.item", operationId: "queued", sessionId: "session_react", state: "queued", text: "随后再检查设置页面", revision: 1, mutable: true, canSteer: true, attachmentCount: 0, createdAt: 1, updatedAt: 1 }];
    await publish(page, toolSnapshot); await page.locator('[data-ui-tool-key="tool-1"]').waitFor();
    await compare(page, reference, '[data-ui-tool-key="tool-1"] [data-ui-disclosure-trigger]', '<button class="row">tool</button>', '.row', [...(config.touch ? [] : ["min-height"]), "gap", "padding", "border-radius"], prefix + "-tool");
    await compare(page, reference, '[data-ui-queued-message]', '<div class="queued">queue</div>', '.queued', [...(config.touch ? [] : ["min-height"]), "padding", "border-radius", "background-color"], prefix + "-queue");
    if (config.touch) {
      assert.equal(await page.locator('[data-ui-tool-key="tool-1"] [data-ui-disclosure-trigger]').evaluate(node => getComputedStyle(node).minHeight), "44px");
      assert.equal(await page.locator('[data-ui-queued-message]').evaluate(node => getComputedStyle(node).minHeight), "44px");
      evidence.comparisons.push({ name: prefix + "-touch-targets", actual: "44px", reference: "28px tool / 36px queue", reason: "Preserve the established coarse-pointer target requirement" });
    }
    await page.locator('[data-ui-child-task]').first().waitFor();
    await page.locator('[data-ui-child-task]').nth(1).locator('button').click();
    assert.equal(await page.locator('[data-ui-child-task-result] strong').textContent(), "布局");
    await page.locator('[data-ui-action="edit-queued-message"]').click();
    const editor = page.locator('[data-ui-queued-message] textarea'); await editor.fill("新问题");
    const conflict = structuredClone(toolSnapshot); conflict.conversation.queuedMessages[0].revision = 2; await publish(page, conflict);
    await page.waitForFunction(() => document.querySelector('[data-ui-action="save-queued-message"]')?.disabled);
    assert.equal(await editor.inputValue(), "新问题"); await photo(page, prefix + "-tools-queue-conflict");
    const failed = snapshot(config, "failed", [...reasoning, { key: "partial", type: "text", text: "保留已收到的正文。" }]);
    failed.conversation.canContinue = true; failed.conversation.operation.error = { code: "output_limit", category: "provider", message: "Output limit" };
    await publish(page, failed); await page.locator('[data-ui-incomplete-reply]').waitFor();
    await page.mouse.move(0, 0);
    const failedSummary = page.locator('[data-ui-process-summary] > button');
    assert.equal(await failedSummary.getAttribute('aria-expanded'), 'true', 'a prior reader expansion survives settlement');
    await failedSummary.click();
    const cold = await context.newPage();
    cold.on('pageerror', error => evidence.errors.push(error.message));
    cold.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await cold.goto(origin); await cold.locator('[data-ui-incomplete-reply]').waitFor();
    assert.equal(await cold.locator('[data-ui-process-summary] > button').getAttribute('aria-expanded'), 'false', 'a fresh unfinished answer starts with its process folded');
    assert.equal(await cold.locator('[data-ui-process-terminal] > span').first().evaluate(node => getComputedStyle(node).opacity), '1', 'the failed state mark is visible before interaction');
    await cold.close();
    await compare(page, reference, '[data-ui-process-title]', '<div class="process"><button class="row process-head"><span class="label">未完成</span><span>用时 3秒</span></button></div>', '.label', ['color', 'font-size', 'line-height', 'font-weight'], prefix + '-failed-process-title');
    await compare(page, reference, '[data-ui-process-duration]', '<div class="process"><button class="row process-head"><span>用时 3秒</span></button></div>', 'span', ['color', 'font-size', 'line-height', 'font-weight'], prefix + '-failed-process-duration');
    assert.equal(await page.locator('[data-ui-process-summary] [data-ui-status-glyph="failed"]').count(), 1);
    assert.equal(await page.locator('[data-ui-process-title]').textContent(), config.locale === 'en' ? 'Unfinished' : '未完成');
    const partialText = page.locator('[data-ui-rich-text][data-ui-partial]');
    await compare(page, reference, '[data-ui-rich-text][data-ui-partial] > p:last-child', '<div class="md" data-partial="true"><p>保留已收到的正文。</p></div>', 'p', ["mask-image", "max-width"], prefix + "-partial-text");
    assert.equal(await partialText.textContent(), "保留已收到的正文。", 'the unfinished cue preserves all received text');
    assert.equal(await partialText.count(), 1, 'only the actual final text is marked incomplete');
    await partialText.hover();
    assert.equal(await partialText.locator('p').evaluate(node => getComputedStyle(node).maskImage), 'none', 'the reader can inspect the complete tail');
    await page.mouse.move(0, 0);
    await compare(page, reference, '[data-ui-incomplete-reply]', '<div class="notice"><div class="grow">未完成</div></div>', '.notice', ["padding", "gap", "border-radius", "background-color"], prefix + "-notice");
    assert.equal(await page.locator('[data-ui-action="continue-conversation"]').count(), 1);
    assert.equal(await page.locator('[data-ui-conversation-failure]').count(), 1);
    const before = await page.evaluate(() => window.__lunarActions.filter(a => a.type === "continue-conversation").length);
    await page.locator('[data-ui-action="continue-conversation"]').click();
    assert.equal(await page.evaluate(() => window.__lunarActions.filter(a => a.type === "continue-conversation").length), before + 1);
    await photo(page, prefix + "-incomplete");
    const planned = snapshot(config, "succeeded", [{ key: "plan", type: "text", text: "## 修改计划\n\n1. 修复阅读区排版\n2. 核对运行状态\n3. 保留输入草稿" }]); planned.conversation.operation.plan = { ready: true };
    await publish(page, planned); await page.locator('[data-ui-plan-card]').waitFor();
    assert.equal(await page.locator('[data-ui-partial]').count(), 0, 'a completed reply never retains an incomplete cue');
    await compare(page, reference, '[data-ui-plan-card]', '<div class="plan-card"></div>', '.plan-card', ["padding", "gap", "border-radius", "background-color"], prefix + "-plan");
    assert.equal(await page.locator('[data-ui-plan-card] [data-ui-action="implement-conversation-plan"]').count(), 1);
    await photo(page, prefix + "-plan");
    planned.conversation.operation.plan = { ready: false }; await publish(page, planned); await page.waitForFunction(() => !document.querySelector('[data-ui-plan-card]'));
    // All approved identities share the exact prototype backgrounds in either mode.
    if (config.width < 861) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click(); if (config.width < 861) await page.locator('[data-ui-settings-navigation-open]').click();
    await page.locator('[data-ui-settings-nav="assistants"]').click();
    await page.locator('[data-ui-settings-panel] [data-ui-avatar="pearl"]').first().waitFor();
    for (const avatar of avatarIds) {
      const actual = await page.locator(`[data-ui-settings-panel] [data-ui-avatar="${avatar}"]`).first().evaluate(node => getComputedStyle(node).backgroundColor);
      const expected = await reference.evaluate(avatar => { const node = document.createElement('span'); node.className = "avatar"; node.dataset.a = avatar; document.body.append(node); const value = getComputedStyle(node).backgroundColor; node.remove(); return value; }, avatar);
      evidence.comparisons.push({ name: prefix + "-avatar-" + avatar, actual, expected }); assert.equal(actual, expected);
    }
    await photo(page, prefix + "-avatars");
    evidence.configurations.push(config); await context.close();
  }
  active = snapshot({ mode: "light", locale: "en" }, "running", [{ key: "thought", type: "reasoning", text: "Reasoning while respecting reduced motion." }]);
  const reducedContext = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
  const reduced = await reducedContext.newPage(); reduced.on("pageerror", error => evidence.errors.push(error.message));
  reduced.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
  await reduced.goto(origin); await reduced.locator('[data-ui-reasoning]').waitFor();
  assert.equal(await reduced.locator('[data-ui-moon="working"]').first().evaluate(node => getComputedStyle(node, "::before").animationName), "none");
  assert.equal(await reduced.locator('[data-ui-process-summary] [role="status"]').first().evaluate(node => getComputedStyle(node).animationName), "none");
  await reduced.locator('[data-ui-session-menu-trigger]').first().focus();
  assert.equal(await reduced.locator('[data-ui-session-menu-trigger] svg > *').first().evaluate(node => getComputedStyle(node).animationName), "none");
  evidence.motion.push({ name: "reduced-motion", moon: "none", sweep: "none", ellipsis: "none" });
  const reducedTrigger = reduced.locator('[data-ui-process-summary] > button').first();
  await reducedTrigger.click(); await reduced.locator('[data-ui-reasoning]').waitFor({ state: "detached" });
  await reducedTrigger.click(); await reduced.locator('[data-ui-reasoning]').waitFor();
  await photo(reduced, "reduced-motion"); await reducedContext.close();
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []);
} finally {
  await writeFile(join(out, "reading-states.json"), JSON.stringify(evidence, null, 2)); await browser.close(); server.close();
}
