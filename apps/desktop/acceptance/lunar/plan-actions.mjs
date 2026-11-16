import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Actual production renderer with explicit controlled outcomes. No real model, Host or user store.
const fixtures = resolve("target/1936-lunar-repair"), out = resolve(process.argv[2] ?? "target/1942-lunar-plans/current");
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const evidence = { configurations: [], comparisons: [], motion: [], screenshots: [], paths: [], errors: [], externalRequests: [] };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split("?")[0];
    if (name === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (["assistants.json", "resources.json"].includes(name)) { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, name))); }
    if (["app.js", "app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader("Content-Type", "text/html");
    res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const design = pathToFileURL("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html").href;
const text = "先保留现有行为。\n\n<proposed_plan>\n## 更新阅读体验\n\n1. 保留现有草稿和阅读位置。\n2. 更新计划卡的操作区并验证错误反馈。\n</proposed_plan>\n\n完成后核对结果。";
function proposal(config, operationId = "operation_react") {
  const next = structuredClone(base), now = Date.now();
  const preferences = { ...next.status.value.state.preferences, theme: config.mode, language: config.locale, motion: "full" };
  next.status.value.state.preferences = next.settings.value.renderer.preferences = preferences; next.view.theme = config.mode;
  next.conversation.historyRows = [next.conversation.historyRows[0], { id: "plan-answer", kind: "message", role: "assistant", status: "completed", createdAt: now - 1000, updatedAt: now, parts: [{ key: "proposal", type: "text", text }], capabilityRequests: [] }];
  Object.assign(next.conversation, { state: "succeeded", operationId, canSubmit: true, canCancel: false, canQueueFollowUp: false });
  Object.assign(next.view, { conversationState: "succeeded", conversationCanSubmit: true, conversationCanCancel: false });
  Object.assign(next.conversation.operation, { operationId, state: "succeeded", conversationMode: "plan", plan: { ready: true, content: { title: "更新阅读体验", summary: "# 更新阅读体验", steps: [{ id: "read", title: "保留现有草稿和阅读位置", detail: "不打断当前阅读" }, { id: "verify", title: "更新计划卡的操作区并验证错误反馈" }] } }, createdAt: now - 2000, updatedAt: now, finishedAt: now, childTasks: [], statistics: undefined });
  next.conversation.operation.transcript = { rows: next.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id })), totalRows: 2, truncated: false };
  return next;
}
async function photo(page, name) {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name + " overflow");
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
const style = (node, props) => Object.fromEntries(props.map(prop => [prop, getComputedStyle(node).getPropertyValue(prop)]));
async function compare(page, reference, actual, expected, props, name) {
  const values = await page.locator(actual).evaluate(style, props), target = await reference.locator(expected).evaluate(style, props);
  assert.deepEqual(values, target, name); evidence.comparisons.push({ name, actual: values, expected: target });
}
async function comparePress(page, reference, name) {
  const actual = page.locator('[data-ui-action="edit-conversation-plan"]'), expected = reference.locator('#plan-reference [data-plan="edit"]');
  for (const [target, locator] of [[page, actual], [reference, expected]]) {
    await locator.hover();
    await target.mouse.down();
    await locator.evaluate(async node => {
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      node._planPress = node.getAnimations().filter(animation => animation.transitionProperty === "transform");
      for (const animation of node._planPress) { animation.pause(); animation.currentTime = 0; }
    });
  }
  const seek = (node, fraction) => {
    for (const animation of node._planPress) animation.currentTime = Number(animation.effect.getTiming().duration) * fraction;
    return getComputedStyle(node).transform;
  };
  const frames = [];
  for (const fraction of [0, .25, .5, .75, 1]) {
    const value = await actual.evaluate(seek, fraction), original = await expected.evaluate(seek, fraction);
    assert.equal(value, original, name + " press " + fraction); frames.push({ fraction, actual: value, expected: original });
  }
  assert.notEqual(frames[0].actual, frames.at(-1).actual, "press must move");
  for (const target of [page, reference]) { await target.mouse.move(1, 1); await target.mouse.up(); }
  evidence.motion.push({ name, frames });
}
async function compareProgress(page, reference, snapshot, name) {
  const actual = page.locator('[data-ui-plan-card] [role="progressbar"] i'), expected = reference.locator('#plan-reference .plan-progress i');
  await reference.locator('#plan-reference .plan-progress').evaluate(node => { node.style.width = "300px"; });
  await expected.evaluate(async node => { node.style.width = "0%"; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  await page.evaluate(value => window.__lunarPublishSnapshot(value), snapshot);
  await expect(page.locator('[data-ui-plan-card] [role="progressbar"]')).toHaveAttribute("aria-valuenow", "1");
  await expected.evaluate(node => { node.style.width = "50%"; });
  for (const locator of [actual, expected]) await locator.evaluate(async node => {
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    node._progress = node.getAnimations().filter(animation => animation.transitionProperty === "width");
    for (const animation of node._progress) { animation.pause(); animation.currentTime = 0; }
  });
  const read = (node, fraction) => {
    for (const animation of node._progress) animation.currentTime = Number(animation.effect.getTiming().duration) * fraction;
    return { animations: node._progress.length, fraction: parseFloat(getComputedStyle(node).width) / node.parentElement.clientWidth, duration: getComputedStyle(node).transitionDuration, easing: getComputedStyle(node).transitionTimingFunction };
  };
  const frames = [];
  for (const fraction of [0, .25, .5, .75, 1]) {
    const value = await actual.evaluate(read, fraction), original = await expected.evaluate(read, fraction);
    assert.equal(value.animations, 1); assert.equal(original.animations, 1);
    assert.equal(value.duration, original.duration); assert.equal(value.easing, original.easing);
    assert.ok(Math.abs(value.fraction - original.fraction) < .001, name + " progress " + fraction);
    frames.push({ fraction, actual: value, expected: original });
  }
  assert.ok(frames.at(-1).actual.fraction > frames[0].actual.fraction);
  evidence.motion.push({ name: name + " confirmed progress", frames });
}
try {
  for (const config of [
    { width: 1440, height: 960, mode: "light", locale: "zh-CN" },
    { width: 768, height: 960, mode: "dark", locale: "en" },
    { width: 390, height: 844, mode: "light", locale: "zh-CN" },
    { width: 390, height: 480, mode: "dark", locale: "en", touch: true },
  ]) {
    const prefix = `${config.width}x${config.height}-${config.mode}-${config.locale}`;
    active = proposal(config);
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height }, colorScheme: config.mode, hasTouch: !!config.touch });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(prefix + ": " + String(error)));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(prefix + ": " + message.text()); });
    await page.route("**/*", route => {
      if (route.request().url().startsWith(origin + "/")) return route.continue();
      evidence.externalRequests.push(route.request().url()); return route.abort();
    });
    await page.goto(origin); await page.locator('[data-ui-plan-card]').waitFor();
    assert.ok((await page.locator('[data-ui-conversation-timeline]').innerText()).includes("先保留现有行为。"));
    assert.ok((await page.locator('[data-ui-conversation-timeline]').innerText()).includes("完成后核对结果。"));
    await reference.goto(design);
    await reference.evaluate(({ mode, touch }) => {
      document.documentElement.dataset.mode = mode;
      const fixture = document.createElement("section"); fixture.id = "plan-reference";
      fixture.style.cssText = "position:fixed;inset:80px 20px auto;z-index:999;background:var(--sheet);padding:20px";
      fixture.innerHTML = '<div class="plan-card"><div class="card-head">计划</div><ol class="plan-steps"><li data-state="pending"><span class="glyph"></span><div><span>保留现有草稿和阅读位置</span><p>不打断当前阅读</p></div></li><li data-state="pending"><span class="glyph"></span><div><span>更新计划卡的操作区并验证错误反馈</span></div></li></ol><div class="plan-progress"><i></i></div><div class="card-foot"><button class="btn btn-sm btn-ghost" data-plan="edit">修改计划</button><button class="btn btn-sm btn-primary" data-plan="go">按此计划执行</button></div></div>';
      if (touch) for (const button of fixture.querySelectorAll("button")) button.style.height = "44px";
      document.body.append(fixture);
    }, config);
    // Match the design's native mode owner (palette remains Moon in both pages).
    await reference.evaluate(mode => { document.documentElement.style.colorScheme = mode; }, config.mode);
    await compare(page, reference, '[data-ui-plan-card]', '#plan-reference .plan-card', ["display", "gap", "padding", "border-radius", "background-color"], prefix + " tray");
    await compare(page, reference, '[data-ui-plan-card] > div:first-child', '#plan-reference .card-head', ["min-height", "gap", "padding", "font-size", "font-weight"], prefix + " heading");
    await compare(page, reference, '[data-ui-plan-steps]', '#plan-reference .plan-steps', ["display", "flex-direction", "gap"], prefix + " steps");
    await compare(page, reference, '[data-ui-plan-step="read"]', '#plan-reference .plan-steps li:first-child', ["display", "align-items", "gap", "padding", "border-radius", "background-color"], prefix + " step");
    await compare(page, reference, '[data-ui-plan-step="read"] > div > div:nth-child(2) p', '#plan-reference .plan-steps li p', ["font-size", "line-height", "color"], prefix + " detail");
    await compare(page, reference, '[data-ui-plan-actions]',  '#plan-reference .card-foot', ["padding"], prefix + " footer");
    await compare(page, reference, '[data-ui-plan-actions] > div', '#plan-reference .card-foot', ["gap", "justify-content", "align-items"], prefix + " buttons");
    for (const action of ["edit", "implement"]) {
      const selector = `[data-ui-action="${action}-conversation-plan"]`, original = `#plan-reference [data-plan="${action === "edit" ? "edit" : "go"}"]`;
      await compare(page, reference, selector, original, ["background-color", "color", "font-size", "font-weight", "border-radius", "padding", "height", "gap", "transition-property", "transition-duration", "transition-timing-function"], prefix + " " + action);
      if (!config.touch) {
        await page.locator(selector).hover(); await reference.locator(original).hover();
        await page.locator(selector).evaluate(async node => { await Promise.all(node.getAnimations().map(a => a.finished.catch(() => {}))); });
        await reference.locator(original).evaluate(async node => { await Promise.all(node.getAnimations().map(a => a.finished.catch(() => {}))); });
        await compare(page, reference, selector, original, ["background-color", "color", "cursor"], prefix + " " + action + " hover");
      }
    }
    if (!config.touch) await comparePress(page, reference, prefix);
    await photo(page, prefix + "-ready"); await photo(reference, prefix + "-reference");
    if (config.width <= 390) {
      await page.locator('[data-ui-plan-card]').scrollIntoViewIfNeeded();
      await photo(page, prefix + "-ready-reader");
    }
    const edit = page.locator('[data-ui-action="edit-conversation-plan"]'), composer = page.locator('[data-ui-composer] textarea');
    await edit.focus(); await page.keyboard.press("Enter");
    await expect(composer).toBeFocused();
    assert.equal(await composer.getAttribute("placeholder"), config.locale === "zh-CN" ? "你希望如何修改这个计划？" : "How would you like to change this plan?");
    assert.deepEqual(await page.evaluate(() => window.__lunarActions), []);
    await composer.fill("保留这份草稿"); await composer.evaluate(node => node.setSelectionRange(1, 5));
    await edit.click(); await expect(composer).toBeFocused();
    assert.equal(await composer.inputValue(), "保留这份草稿");
    assert.deepEqual(await composer.evaluate(node => [node.selectionStart, node.selectionEnd]), [1, 5]);
    await photo(page, prefix + "-edit");
    const revised = proposal(config, "revised-plan"); revised.generatedAt += 1;
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-conversation", [{ ok: true, action: "submit-conversation", snapshot }]), revised);
    await page.locator('[data-ui-composer] button[type="submit"]').click();
    await expect(composer).toHaveValue("");
    const submitted = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "submit-conversation"));
    assert.equal(submitted.length, 1); assert.equal(submitted[0].input.conversationMode, "plan"); assert.equal(submitted[0].input.text, "保留这份草稿");
    assert.notEqual(await composer.getAttribute("placeholder"), "你希望如何修改这个计划？");
    assert.notEqual(await composer.getAttribute("placeholder"), "How would you like to change this plan?");
    active = revised;
    await page.evaluate(snapshot => window.__lunarRespondActions("execute-plan-proposal", [{ ok: false, action: "execute-plan-proposal", snapshot, message: "PRIVATE_FIXTURE_ERROR", hold: true }]), active);
    const implement = page.locator('[data-ui-action="implement-conversation-plan"]');
    await implement.click(); await expect(implement).toBeDisabled(); await expect(edit).toBeDisabled();
    await photo(page, prefix + "-busy");
    await page.evaluate(() => window.__lunarReleaseAction("execute-plan-proposal"));
    await page.locator('[data-ui-plan-actions] [role="alert"]').waitFor();
    await expect(implement).toBeEnabled(); await expect(edit).toBeEnabled();
    assert.equal(await page.locator('[data-ui-error]').count(), 0);
    assert.ok(!(await page.locator("body").innerText()).includes("PRIVATE_FIXTURE_ERROR"));
    await photo(page, prefix + "-error");
    const running = structuredClone(active);
    running.conversation.state = running.view.conversationState = "running";
    running.conversation.operationId = running.conversation.operation.operationId = "execution";
    Object.assign(running.conversation.operation, { state: "running", conversationMode: "default", plan: undefined, finishedAt: undefined });
    running.conversation.canSubmit = running.view.conversationCanSubmit = false;
    running.conversation.canCancel = running.view.conversationCanCancel = true;
    await page.evaluate(snapshot => window.__lunarRespondActions("execute-plan-proposal", [{ ok: true, action: "execute-plan-proposal", snapshot }]), running);
    await implement.click(); await implement.waitFor({ state: "detached" });
    assert.equal(await page.locator('[data-ui-plan-mode]').count(), 0);
    const executions = await page.evaluate(() => window.__lunarActions.filter(action => action.type === "execute-plan-proposal"));
    assert.equal(executions.length, 2); assert.deepEqual(executions[1], executions[0]);
    assert.equal(executions[0].input.conversation.operationId, "revised-plan");
    await photo(page, prefix + "-accepted");
    active = proposal(config, "retired-proposal"); active.generatedAt += 2;
    await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), active);
    await page.locator('[data-ui-plan-actions]').waitFor();
    await page.evaluate(snapshot => window.__lunarRespondActions("execute-plan-proposal", [{ ok: false, action: "execute-plan-proposal", snapshot, message: "PRIVATE_RETIRED_PLAN" }]), running);
    await implement.click();
    await expect(page.locator('[data-ui-error]')).toHaveText(config.locale === "zh-CN" ? "未能确认计划执行" : "Could not confirm plan execution");
    assert.equal(await page.locator('[data-ui-plan-actions]').count(), 0);
    assert.ok(!(await page.locator("body").innerText()).includes("PRIVATE_RETIRED_PLAN"));
    await photo(page, prefix + "-retired-error");
    evidence.paths.push({ config, edit: "keyboard focus; empty hint; draft and selection retained; no request", submit: "Plan mode retained", execution: "locked while pending; inline safe error; exact idempotent explicit retry; canonical acceptance exits Plan" });
    // The new buttons retain the design's restrained press, and reduced motion disables it.
    await page.emulateMedia({ reducedMotion: "reduce" });
    active = proposal(config, "reduced-plan"); active.generatedAt += 2;
    await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), active);
    await page.locator('[data-ui-plan-actions]').waitFor();
    assert.equal(await page.locator('[data-ui-action="edit-conversation-plan"]').evaluate(node => getComputedStyle(node).transitionProperty), "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    if (await page.locator('[data-ui-error] button').count()) await page.locator('[data-ui-error] button').click();
    const execution = proposal(config, "executing-plan");
    const sourceRow = execution.conversation.historyRows.at(-1);
    const progress = { ...execution.conversation.operation.plan, ready: false, sourceMessageId: sourceRow.id, executionState: "running", progressComplete: true };
    progress.content.steps[0].state = "pending"; progress.content.steps[1].state = "running";
    sourceRow.plan = structuredClone(progress);
    sourceRow.process = { key: "source-plan", state: "succeeded", createdAt: sourceRow.createdAt, finishedAt: sourceRow.updatedAt };
    const currentRow = { ...structuredClone(sourceRow), id: "execution-answer", plan: undefined, process: undefined, parts: [{ key: "execution-text", type: "text", text: "执行中的实际回复" }] };
    execution.conversation.historyRows.push(currentRow);
    Object.assign(execution.conversation.operation, { state: "running", conversationMode: "default", plan: progress, childTasks: [
      { id: "child-one", name: "资料核对", state: "running", text: "", truncated: false },
      { id: "child-two", name: "资料核对", state: "succeeded", text: "核对完成", truncated: false },
    ], transcript: { rows: [{ ...currentRow, key: currentRow.id }], totalRows: 1, truncated: false } });
    execution.conversation.state = "running"; execution.generatedAt += 10;
    await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), execution);
    await expect(page.locator('[data-ui-plan-card]')).toHaveCount(1);
    await expect(page.locator('[data-ui-plan-step="verify"] [data-ui-status-glyph="working"]')).toHaveCount(1);
    await expect(page.locator('[data-ui-plan-mode]')).toHaveCount(0);
    await page.locator('[data-ui-plan-card]').scrollIntoViewIfNeeded();
    progress.content.steps[0].state = "completed"; sourceRow.plan = structuredClone(progress); execution.generatedAt++;
    await compareProgress(page, reference, execution, prefix);
    await expect(page.locator('[data-ui-plan-card] [role="progressbar"]')).toHaveAttribute("aria-valuenow", "1");
    await compare(page, reference, '[data-ui-plan-card] [role="progressbar"]', '#plan-reference .plan-progress', ["height", "margin", "border-radius", "background-color", "overflow"], prefix + " progress track");
    await expect(page.locator('[data-ui-child-task] [data-ui-avatar]')).toHaveCount(2);
    const identities = await page.locator('[data-ui-child-task] [data-ui-avatar]').evaluateAll(nodes => nodes.map(node => node.dataset.uiAvatarOwner));
    await page.locator('[data-ui-plan-card]').scrollIntoViewIfNeeded();
    await photo(page, prefix + "-execution-progress");
    progress.executionState = "cancelled"; sourceRow.plan = structuredClone(progress); execution.conversation.operation.state = "cancelled"; execution.conversation.state = "cancelled"; execution.generatedAt++;
    await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), execution);
    await expect(page.locator('[data-ui-plan-card] [data-ui-status-glyph="working"]')).toHaveCount(0);
    await expect(page.locator('[data-ui-plan-card] [role="progressbar"]')).toHaveAttribute("aria-valuenow", "1");
    await photo(page, prefix + "-partial-stopped");
    assert.deepEqual(identities, ["child-one", "child-two"]);
    evidence.paths.push({ config, plan: "one source-owned structured card; confirmed count; partial cancellation stops motion", children: "two stable dynamic portraits" });
    evidence.configurations.push(config);
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors.length, externalRequests: evidence.externalRequests.length }));
} finally {
  await writeFile(join(out, "plan-actions.json"), JSON.stringify(evidence, null, 2));
  await browser.close(); await new Promise(done => server.close(done));
}
