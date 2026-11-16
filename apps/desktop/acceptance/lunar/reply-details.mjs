import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

const fixtures = resolve("target/1936-lunar-repair"), out = resolve(process.argv[2] ?? "target/1980-lunar-review/browser");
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
function snapshot(config) {
  const next = structuredClone(base), now = Date.now();
  const preferences = { ...next.status.value.state.preferences, theme: config.mode, language: config.locale, motion: config.motion ?? "full" };
  next.status.value.state.preferences = next.settings.value.renderer.preferences = preferences; next.view.theme = config.mode; next.view.motion = config.motion ?? "full";
  next.conversation.history = { revision: "current-history", revisions: [] };
  const user = next.conversation.historyRows[0];
  user.editSource = { rowId: "public-user", cursor: "public-cursor" };
  user.parts = [{ type: "text", key: "question", text: "把天气查询结果整理成文档" }];
  const answer = next.conversation.historyRows[1];
  answer.parts = [
    { type: "text", key: "answer", text: "已整理好文档。" },
    { type: "resource", sourceToolName: "workspace_present_files", key: "docx", resourceId: "docx", sha256: "a".repeat(64), sizeBytes: 9400, kind: "document", label: "天气查询结果.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
    { type: "resource", sourceToolName: "workspace_present_files", key: "md", resourceId: "md", sha256: "b".repeat(64), sizeBytes: 14700, kind: "document", label: "天气查询结果.md", mediaType: "text/markdown" },
  ];
  answer.workspaceChanges = []; answer.process = undefined;
  next.conversation.historyRows = [user, answer];
  next.conversation.operation.transcript.rows = [user, answer].map(({ id, ...row }) => ({ ...row, key: id }));
  next.conversation.operation.transcript.totalRows = 2;
  next.conversation.canRegenerate = true;
  next.view.recentSessions = next.view.recentSessions.slice(0, 2).map((row, index) => ({ ...row, sessionId: index ? "other" : next.conversation.sessionId, label: index ? "另一个会话" : "天气查询", selected: index === 0, updatedAt: now - index * 86400000, activity: undefined, attention: undefined }));
  return next;
}
async function photo(page, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name} overflow`);
  await page.screenshot({ path: join(out, name + ".png") }); evidence.screenshots.push(name);
}
async function compare(page, reference, selector, html, refSelector, props, name) {
  const read = (node, props) => Object.fromEntries(props.map(prop => [prop, getComputedStyle(node).getPropertyValue(prop)]));
  const actual = await page.locator(selector).first().evaluate(read, props);
  const expected = await reference.evaluate(({ html, selector, props }) => {
    let root = document.querySelector("#check-reference"); if (!root) { root = document.createElement("div"); root.id = "check-reference"; document.body.append(root); }
    root.innerHTML = html;
    return Object.fromEntries(props.map(prop => [prop, getComputedStyle(root.querySelector(selector)).getPropertyValue(prop)]));
  }, { html, selector: refSelector, props });
  evidence.comparisons.push({ name, actual, expected });
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    await page.screenshot({ path: join(out, "failed-comparison.png") });
    console.log(await page.locator(selector).first().evaluate(node => ({ html: node.outerHTML, ancestor: node.parentElement.outerHTML.slice(0, 200), rules: [...document.styleSheets].flatMap(sheet => { const read = rules => [...rules].flatMap(rule => rule.cssRules ? read(rule.cssRules) : rule.selectorText && node.matches(rule.selectorText) ? [rule.cssText] : []); try { return read(sheet.cssRules); } catch { return []; } }).filter(text => /padding|background|radius/.test(text)) })));
  }
  assert.deepEqual(actual, expected, name);
}
async function compareCopyFrames(copy, reference, evidence, prefix) {
  await reference.evaluate(() => {
    const button = document.createElement('button'); button.id = 'source-copy'; button.dataset.copy = 'source';
    button.innerHTML = `<svg class="ic ic-14 ic-copy" viewBox="0 0 24 24">${window.WX_ICONS.copy}</svg>`;
    document.body.append(button); button.click();
    const svg = button.querySelector('svg'); svg._out = svg.getAnimations().find(a => a.effect.getKeyframes().some(f => 'opacity' in f)); svg._out.pause();
  });
  const frames = [];
  const read = node => { const s = getComputedStyle(node); return { opacity: Number(s.opacity), scale: parseFloat(s.scale) || 1 }; };
  for (const ms of [0, 45, 89]) {
    const actual = await copy.locator('span').first().evaluate((node, ms) => { for (const a of node._animations) a.currentTime = ms; const s = getComputedStyle(node.firstElementChild); return { opacity: Number(s.opacity), scale: parseFloat(s.scale) || 1 }; }, ms);
    const expected = await reference.locator('#source-copy svg').evaluate((node, ms) => { node._out.currentTime = ms; const s = getComputedStyle(node); return { opacity: Number(s.opacity), scale: parseFloat(s.scale) || 1 }; }, ms);
    for (const key of ['opacity', 'scale']) assert.ok(Math.abs(actual[key] - expected[key]) < .001, `${prefix} copy out ${ms} ${key}`);
    frames.push({ phase: 'out', ms, actual, expected });
  }
  await reference.locator('#source-copy svg').evaluate(async node => {
    node._out.finish(); await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    node._in = node.getAnimations().find(a => a !== node._out && a.effect.getKeyframes().some(f => 'opacity' in f)); node._in.pause();
  });
  for (const ms of [0, 65, 130, 260]) {
    await copy.locator('span').first().evaluate((node, ms) => { for (const a of node._animations) a.currentTime = ms + 90; }, ms);
    const actual = await copy.locator('svg[data-ui-icon="Check"]').evaluate(read);
    const expected = await reference.locator('#source-copy svg').evaluate((node, ms) => { node._in.currentTime = ms; const s = getComputedStyle(node); return { opacity: Number(s.opacity), scale: parseFloat(s.scale) || 1 }; }, ms);
    for (const key of ['opacity', 'scale']) assert.ok(Math.abs(actual[key] - expected[key]) < .001, `${prefix} copy in ${ms} ${key}`);
    frames.push({ phase: 'check', ms, actual, expected });
  }
  evidence.motion.push({ name: prefix + '-source-copy', frames });
  await reference.locator('#source-copy').evaluate(node => node.remove());
}
async function compareEditFrames(bubble, reference, prefix, coarse) {
  const width = await bubble.evaluate(node => node.parentElement.getBoundingClientRect().width);
  await reference.evaluate(width => {
    const root = document.createElement('div'); root.id = 'source-question'; root.className = 'turn user'; root.style.width = width + 'px';
    root.innerHTML = '<div class="bubble">把天气查询结果整理成文档</div><button data-action="edit-question">Edit</button>';
    document.body.append(root); root.querySelector('button').click();
    const node = root.querySelector('.bubble'); node._animations = node.getAnimations().filter(a => a.effect.getKeyframes().some(f => 'width' in f)); for (const a of node._animations) a.pause();
  }, width);
  const original = reference.locator('#source-question .bubble');
  const frames = [];
  const fromTo = node => node._animations[0].effect.getKeyframes().map(frame => parseFloat(frame.height));
  const actualHeights = await bubble.evaluate(fromTo), sourceHeights = await original.evaluate(fromTo);
  if (coarse) {
    assert.equal(await bubble.locator('[data-ui-cancel-question]').evaluate(node => node.getBoundingClientRect().height), 44);
    assert.equal(await original.locator('[data-edit="cancel"]').evaluate(node => node.getBoundingClientRect().height), 28);
    assert.ok(Math.abs((actualHeights[1] - sourceHeights[1]) - 16) < 1, 'declared touch target adaptation only');
  }
  const sample = (node, ms) => { for (const a of node._animations) a.currentTime = ms; const r = node.getBoundingClientRect(); return { width: r.width, height: r.height }; };
  for (const ms of [0, 105, 210, 315, 420]) {
    const actual = await bubble.evaluate(sample, ms), expected = await original.evaluate(sample, ms);
    assert.ok(Math.abs(actual.width - expected.width) < 1, `${prefix} edit width ${ms}: ${JSON.stringify({ actual, expected })}`);
    const progress = (expected.height - sourceHeights[0]) / (sourceHeights[1] - sourceHeights[0]);
    const expectedHeight = coarse ? actualHeights[0] + progress * (actualHeights[1] - actualHeights[0]) : expected.height;
    assert.ok(Math.abs(actual.height - expectedHeight) < 1, `${prefix} edit height ${ms}: ${JSON.stringify({ actual, expected, expectedHeight })}`);
    frames.push({ ms, actual, expected });
  }
  await original.evaluate(node => { for (const a of node._animations) a.finish(); });
  await reference.locator('#source-question').evaluate(node => node.remove());
  return frames;
}

const settle = page => page.evaluate(async () => { await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); });
try {
  for (const config of [
    { width: 1440, height: 960, mode: "light", locale: "zh-CN" },
    { width: 1440, height: 960, mode: "dark", locale: "en" },
    { width: 768, height: 960, mode: "light", locale: "en" },
    { width: 390, height: 960, mode: "light", locale: "zh-CN", touch: true },
    { width: 390, height: 480, mode: "dark", locale: "en", touch: true },
    { width: 1440, height: 960, mode: "light", locale: "en", reduce: true },
    { width: 1440, height: 960, mode: "light", locale: "zh-CN", motion: "reduce" },
  ].filter(config => !process.env.LUNAR_REDUCE_ONLY || config.reduce)) {
    active = snapshot(config);
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height }, hasTouch: !!config.touch, reducedMotion: config.reduce ? "reduce" : "no-preference" });
    await context.route("**/*", route => /^(file:|data:|blob:)/.test(route.request().url()) || route.request().url().startsWith(origin) ? route.continue() : (evidence.external.push(route.request().url()), route.abort()));
    await context.addInitScript(() => {
      window.__copies = []; window.__copyHold = false; window.__copyFail = false;
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: text => {
        window.__copies.push(text);
        if (window.__copyFail) return Promise.reject(new Error("controlled clipboard failure"));
        if (window.__copyHold) return new Promise(resolve => { window.__releaseCopy = resolve; });
        return Promise.resolve();
      } } });
    });
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor(); await settle(page);
    assert.equal(await page.locator('[data-ui-assistant-shell]').getAttribute('data-motion'), config.motion ?? 'full');
    await reference.goto(referenceURL); await reference.evaluate(mode => { document.documentElement.dataset.mode = mode; document.documentElement.dataset.theme = "moon"; }, config.mode);
    const prefix = `${config.width}x${config.height}-${config.mode}-${config.locale}-${config.reduce ? "system-reduce" : config.motion ?? "full"}`;
    const bundle = '[data-ui-result-bundle]';
    // Both previewable and opaque documents belong to one four-pixel stack.
    const cards = page.locator(`${bundle} > [data-ui-resource]`);
    assert.equal(await cards.count(), 2);
    const gaps = await cards.evaluateAll(nodes => nodes.slice(1).map((node, i) => node.getBoundingClientRect().top - nodes[i].getBoundingClientRect().bottom));
    assert.deepEqual(gaps, [4]);
    await compare(page, reference, bundle, '<div class="tray"></div>', '.tray', ["gap", "padding", "border-radius", "background-color"], `${prefix}-deliveries`);
    for (const selector of [`${bundle} > [data-ui-resource="docx"] > [data-ui-resource-presentation]`, `${bundle} > [data-ui-resource="md"]`]) {
      await compare(page, reference, selector, '<div class="tray"><div class="card card-row"></div></div>', '.card', ["padding", "gap", "border-radius", "background-color", "border-width"], `${prefix}-file-${selector.includes('docx') ? 'opaque' : 'markdown'}`);
    }
    const copy = page.locator('[data-ui-copy-message="row_assistant"]');
    const footer = page.locator('[data-ui-message-actions="row_assistant"]');
    assert.equal(await footer.locator('[data-ui-action="regenerate-conversation"]').count(), 1);
    assert.equal(await footer.locator('[data-ui-action="regenerate-conversation"]').textContent(), "");
    const positions = () => footer.evaluate(node => [...node.children].map(child => { const r = child.getBoundingClientRect(); return { tag: child.tagName, x: r.x, y: r.y, width: r.width, height: r.height }; }));
    const before = await positions();
    await page.evaluate(() => { window.__copyHold = true; });
    await copy.click(); assert.equal(await copy.getAttribute('data-ui-copy-state'), 'pending');
    assert.equal(await page.locator('[data-ui-copy-toast]').count(), 0);
    await page.evaluate(() => window.__releaseCopy());
    await page.locator('[data-ui-copy-toast]').waitFor();
    assert.equal(await copy.getAttribute('data-ui-copy-state'), 'succeeded');
    assert.equal(await page.locator('[data-ui-copy-toast]').textContent(), config.locale === 'en' ? 'Reply copied' : '已复制回复');
    assert.deepEqual(await positions(), before, 'copy must not reflow footer');
    await compare(page, reference, '[data-ui-copy-toast] > div', '<div class="toasts"><div class="toast">已复制</div></div>', '.toast', ["min-height", "padding", "border-radius", "background-color", "color", "font-size", "box-shadow"].filter(prop => prop !== "min-height"), `${prefix}-copy-toast`);
    if (!config.reduce && config.motion !== "reduce") {
      const animations = await copy.locator('span').first().evaluate(node => {
        node._animations = node.getAnimations({ subtree: true }).filter(a => a.effect.getKeyframes().some(frame => "opacity" in frame));
        for (const a of node._animations) a.pause();
        return node._animations.map(a => ({ timing: a.effect.getTiming(), frames: a.effect.getKeyframes() }));
      });
      assert.equal(animations.length, 2, JSON.stringify(animations));
      assert.deepEqual(animations.map(a => [a.timing.duration, a.timing.delay]), [[90, 0], [260, 90]]);
      const frames = [];
      for (const ms of [0, 45, 90, 155, 220, 350]) {
        const actual = await copy.locator('span').first().evaluate((node, ms) => {
          for (const a of node._animations) a.currentTime = ms;
          return [...node.children].map(child => ({ opacity: Number(getComputedStyle(child).opacity), scale: getComputedStyle(child).scale }));
        }, ms);
        const expectedOpacity = ms < 90 ? 1 - ms / 90 : 0;
        assert.ok(Math.abs(actual[0].opacity - expectedOpacity) < .001);
        frames.push({ ms, actual });
      }
      evidence.motion.push({ name: prefix + '-copy', animations, frames });
      await compareCopyFrames(copy, reference, evidence, prefix);
      await photo(page, prefix + '-copy');
      await copy.locator('span').first().evaluate(node => { for (const a of node._animations) a.finish(); });
    } else {
      assert.equal(await copy.evaluate(node => node.getAnimations({ subtree: true }).filter(a => a.effect.getKeyframes().some(frame => "opacity" in frame)).length), 0);
      assert.equal(await copy.locator('svg[data-ui-icon="Check"]').evaluate(node => getComputedStyle(node).opacity), "1");
    }
    await page.waitForFunction(() => document.querySelector('[data-ui-copy-message="row_assistant"]').dataset.uiCopyState === "idle");
    await page.evaluate(() => { window.__copyHold = false; window.__copyFail = true; }); await copy.click();
    await page.locator('[data-ui-copy-toast][role="alert"]').waitFor(); assert.equal(await copy.getAttribute('data-ui-copy-state'), 'failed');
    // Canonical absent retry authority remains absent even though the row succeeded.
    const disallowed = structuredClone(active); disallowed.conversation.canRegenerate = false;
    await page.evaluate(next => window.__lunarPublishSnapshot(next), disallowed);
    await page.waitForFunction(() => !document.querySelector('[data-ui-action="regenerate-conversation"]'));
    await page.evaluate(next => window.__lunarPublishSnapshot(next), active);
    await footer.locator('[data-ui-action="regenerate-conversation"]').waitFor();
    const bubble = page.locator('[data-ui-question-bubble="row_user"]');
    await bubble.evaluate(node => { node._original = node; });
    const edit = page.locator('[data-ui-conversation-row="row_user"] [data-ui-edit-question]');
    await page.locator('[data-ui-question-bubble="row_user"]').hover();
    await edit.click(); await page.locator('[data-ui-question-editor] textarea').waitFor();
    await bubble.evaluate(node => { node._animations = node.getAnimations().filter(a => a.effect.getKeyframes().some(f => 'width' in f)); for (const a of node._animations) a.pause(); });
    if (!config.reduce && config.motion !== 'reduce') {
      const frames = await compareEditFrames(bubble, reference, prefix, !!config.touch);
      evidence.motion.push({ name: prefix + '-source-editor', frames });
    }
    await bubble.evaluate(node => { for (const a of node._animations) a.finish(); });
    assert.equal(await bubble.evaluate(node => node === node._original), true);
    assert.equal(await bubble.locator('textarea').evaluate(node => node === document.activeElement), true);
    assert.equal(await bubble.locator('p').count(), 0, 'plain edit has no consequence slogan');
    await compare(page, reference, '[data-ui-question-bubble][data-editing]', '<div class="turn user"><div class="bubble editing"></div></div>', '.bubble', ["padding", "border-radius", "background-color", "box-shadow"], `${prefix}-editor`);
    await compare(page, reference, '[data-ui-question-editor] textarea', '<div class="turn user"><div class="bubble editing"><textarea rows="1"></textarea></div></div>', 'textarea', ["min-height", "max-height", "padding", "resize", "font-size", "line-height"], `${prefix}-textarea`);
    const opening = await bubble.evaluate(node => node._animations.map(a => ({ frames: a.effect.getKeyframes(), timing: a.effect.getTiming() })));
    if (config.reduce || config.motion === "reduce") assert.equal(opening.length, 0);
    else { assert.ok(opening.some(a => a.timing.duration === 420)); evidence.motion.push({ name: prefix + '-edit-open', animations: opening }); }
    await settle(page);
    await page.locator('[data-ui-question-editor] textarea').fill("保留编辑草稿\n第二行\n第三行\n第四行");
    await page.evaluate(next => window.__lunarPublishSnapshot(next), active); await settle(page);
    assert.equal(await page.locator('[data-ui-question-editor] textarea').inputValue(), "保留编辑草稿\n第二行\n第三行\n第四行");
    await photo(page, prefix + '-editor');
    const tall = await bubble.evaluate(node => node.getBoundingClientRect().height);
    await page.locator('[data-ui-cancel-question]').click();
    assert.equal(await bubble.evaluate(node => node === node._original), true);
    const closing = await bubble.evaluate(node => node.getAnimations().map(a => ({ frames: a.effect.getKeyframes(), timing: a.effect.getTiming() })));
    if (!config.reduce && config.motion !== "reduce") {
      assert.ok(closing.some(a => a.timing.duration === 360));
      assert.ok(Math.abs(parseFloat(closing[0].frames[0].height) - tall) < 1, 'close starts at actual typed height');
      evidence.motion.push({ name: prefix + '-edit-close', animations: closing });
    }
    await settle(page); assert.equal(await edit.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('[data-ui-question-editor]').count(), 0);
    if (config.width < 861) await page.locator('[data-ui-action="open-conversations"]').click();
    const row = page.locator(`[data-ui-session="${active.conversation.sessionId}"]`), when = row.locator('[data-ui-session-when]');
    assert.match(await when.textContent(), /^\d{2}:\d{2}$/);
    if (!config.touch) {
      await page.mouse.move(config.width - 10, 5); await settle(page);
      assert.equal(await when.evaluate(node => getComputedStyle(node).opacity), '1');
      const position = await row.boundingBox(); await row.hover(); await settle(page);
      assert.equal(await when.evaluate(node => getComputedStyle(node).opacity), '0');
      assert.deepEqual(await row.boundingBox(), position);
      await row.locator('[data-ui-session-menu-trigger]').focus();
      assert.equal(await when.evaluate(node => getComputedStyle(node).opacity), '0');
    }
    await photo(page, prefix + '-sidebar');
    if (config.width < 861) {
      await page.locator('[data-ui-session-select]').first().focus();
      await page.keyboard.press('Escape');
    }
    // Folder scope is explained by its heading; redundant scope slogans are absent.
    await page.locator('[data-ui-permission-selector]').click();
    const folders = page.locator('[data-ui-permission-folders-menu]');
    await folders.waitFor();
    assert.equal(await folders.locator('header h2').textContent(), config.locale === 'en' ? 'Folders in this conversation' : '此对话中的文件夹');
    assert.equal(await folders.locator('header p').count(), 0);
    assert.equal(await folders.getAttribute('aria-describedby'), null);
    await photo(page, prefix + '-folders');
    await page.keyboard.press('Escape');
    const effects = await page.evaluate(() => window.__lunarActions.filter(a => ['edit-conversation', 'regenerate-conversation', 'continue-conversation'].includes(a.type)));
    assert.deepEqual(effects, [], 'visual inspection and cancel never execute work');
    await page.evaluate(next => window.__lunarRespondActions('regenerate-conversation', [{ ok: true, action: 'regenerate-conversation', snapshot: next, hold: true }]), active);
    await footer.locator('[data-ui-action="regenerate-conversation"]').click();
    const retry = footer.locator('[data-ui-action="regenerate-conversation"]');
    assert.equal(await retry.isDisabled(), true);
    const requests = await page.evaluate(() => window.__lunarActions.filter(a => a.type === 'regenerate-conversation'));
    assert.deepEqual(requests, [{ type: 'regenerate-conversation', input: { sessionId: active.conversation.sessionId, operationId: active.conversation.operationId } }]);
    await page.evaluate(() => window.__lunarReleaseAction('regenerate-conversation'));
    await page.waitForFunction(() => !document.querySelector('[data-ui-action="regenerate-conversation"]').disabled);
    evidence.configurations.push(config); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []);
  evidence.passed = true;
} finally {
  await writeFile(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2));
  await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ passed: evidence.passed, configs: evidence.configurations.length, comparisons: evidence.comparisons.length, motion: evidence.motion.length, screenshots: evidence.screenshots.length }));
