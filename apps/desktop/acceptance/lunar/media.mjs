import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { DIAGRAM_SCRIPT } from "../../../../packages/assistant-ui/src/generated/diagram-script.ts";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";
const fixtures = resolve(process.argv[2] ?? "target/1936-lunar-repair"), out = resolve(process.argv[3] ?? "target/1939-lunar-media");
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
let locale = "zh-CN";
const base = JSON.parse(await readFile(join(fixtures, "fixture.json"), "utf8"));
const bytes = {}, resources = {};
for (let i = 0; i < 6; i++) {
  const id = `image-${i}`;
  bytes[id] = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600" viewBox="0 0 800 600"><rect width="800" height="600" fill="${["#739781", "#a9967a", "#7f97aa", "#b9a1a0", "#9291ab", "#a0a979"][i]}"/><circle cx="550" cy="170" r="80" fill="#f2e2b5"/><path d="M0 520 260 160 600 600H0" fill="#3e5c56"/><path d="m260 600 300-300 240 240v60" fill="#58776a"/></svg>`);
  resources[id] = resource(id, "image", "image/svg+xml", `山景 ${i + 1}`);
}
// Actual two-second PCM fixture; no mocked media clock or external fetch.
const wav = Buffer.alloc(44 + 8000 * 2 * 2); wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);
bytes.audio = wav; resources.audio = resource("audio", "audio", "audio/wav", "周会录音");
function resource(id, kind, mediaType, label) { return { key: id, type: "resource", resourceId: id, sha256: createHash("sha256").update(bytes[id]).digest("hex"), sizeBytes: bytes[id].length, kind, mediaType, label, origin: "model_output" }; }
let active;
const evidence = { cases: [], comparisons: [], screenshots: [], errors: [], external: [], bytes: [], motion: [] };
const server = createServer(async (req, res) => {
  try {
    const path = req.url.slice(1).split("?")[0];
    if (path === "assets/diagram.js") { res.writeHead(200, { "Content-Type": "text/javascript", "Access-Control-Allow-Origin": "null", "Cross-Origin-Resource-Policy": "cross-origin" }); return res.end(DIAGRAM_SCRIPT); }
    if (path === "assets/diagram.html") { res.writeHead(200, { "Content-Type": "text/html", "Content-Security-Policy": "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; script-src 'self'; style-src 'unsafe-inline'; sandbox allow-scripts" }); return res.end('<!doctype html><meta charset="utf-8"><script type="module" src="/assets/diagram.js" crossorigin="anonymous"></script>'); }
    if (path === "fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
    if (path === "resources.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(resources)); }
    if (path === "assistants.json") { res.setHeader("Content-Type", "application/json"); return res.end(await readFile(join(fixtures, path))); }
    if (path.startsWith("bytes/")) { const id = path.slice(6); evidence.bytes.push(id); res.setHeader("Content-Type", resources[id].mediaType); res.setHeader("Accept-Ranges", "bytes");
      const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
      if (range) { const start = Number(range[1]), end = range[2] ? Number(range[2]) : bytes[id].length - 1; res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${bytes[id].length}`, "Content-Length": end - start + 1 }); return res.end(bytes[id].subarray(start, end + 1)); }
      res.setHeader("Content-Length", bytes[id].length); return res.end(bytes[id]); }
    if (["app.js", "app.css"].includes(path)) { res.setHeader("Content-Type", path.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, path))); }
    res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'"); res.setHeader("Content-Type", "text/html"); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
// Raster fixture bytes make the real verified original-image download path testable.
const rasterContext = await browser.newContext({ viewport: { width: 800, height: 600 } });
const rasterPage = await rasterContext.newPage();
for (let i = 0; i < 6; i++) { const id = `image-${i}`; await rasterPage.setContent(`<style>body{margin:0}</style>${bytes[id].toString()}`); bytes[id] = await rasterPage.screenshot(); resources[id] = resource(id, "image", "image/png", `山景 ${i + 1}`); }
await rasterContext.close();
function snapshot(parts, mode, role = "assistant") {
  const next = structuredClone(base);
  next.view.theme = mode;
  next.status.value.state.preferences = { ...next.status.value.state.preferences, theme: mode, language: locale, motion: "full" };
  next.settings.value.renderer.preferences = next.status.value.state.preferences;
  next.conversation.historyRows = [{ ...next.conversation.historyRows[0], id: "media", role, parts, capabilityRequests: [], workspaceChanges: [] }];
  next.conversation.operation = undefined; next.conversation.operationId = undefined;
  if (parts.some(part => part.type === "tool" && part.state === "running")) {
    const operation = { ...structuredClone(base.conversation.operation), operationId: "media-generation", state: "running", createdAt: Date.now() - 2000, updatedAt: Date.now(), finishedAt: undefined };
    operation.transcript.rows = next.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id }));
    operation.transcript.totalRows = 1; operation.capabilities = { terminal: false, cancellable: true, steerable: true, regeneratable: false };
    next.conversation.operation = operation; next.conversation.operationId = operation.operationId; next.conversation.state = next.view.conversationState = "running";
    next.conversation.canCancel = next.view.conversationCanCancel = true;
    next.conversation.canSubmit = next.view.conversationCanSubmit = false;
  }
  return next;
}
async function publish(page, parts, mode, role) { active = snapshot(parts, mode, role); await page.evaluate(next => window.__lunarPublishSnapshot(next), active); }
async function photo(page, name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${name}: horizontal overflow`);
  for (const bounds of await page.locator('dialog[open]').evaluateAll(nodes => nodes.map(node => { const box = node.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, viewport: innerHeight, footer: node.querySelector("footer")?.getBoundingClientRect().bottom }; }))) {
    assert.ok(bounds.top >= -1 && bounds.bottom <= bounds.viewport + 1, `${name}: viewer within viewport`);
    if (bounds.footer !== undefined) assert.ok(bounds.footer <= bounds.bottom + 1, `${name}: image actions visible`);
  }
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" }); evidence.screenshots.push(name);
}
function measure(node) { const style = getComputedStyle(node), rect = node.getBoundingClientRect(); return { width: rect.width, height: rect.height, gap: style.gap, radius: style.borderRadius, columns: style.gridTemplateColumns, background: style.backgroundColor }; }
async function compareStyles(actual, expected, properties, name) {
  const read = (node, keys) => Object.fromEntries(keys.map(key => [key, getComputedStyle(node).getPropertyValue(key)]));
  const a = await actual.evaluate(read, properties), e = await expected.evaluate(read, properties);
  evidence.comparisons.push({ name, actual: a, expected: e }); assert.deepEqual(a, e, name);
}
async function compareMotion(actual, expected, name, properties) {
  for (const node of [actual, expected]) await node.evaluate(node => {
    node._mediaMotion = node.getAnimations().find(animation => animation.constructor.name === 'CSSAnimation');
    assertMotion(node._mediaMotion);
    function assertMotion(animation) { if (!animation) throw new Error('Missing authored media motion'); animation.pause(); }
  });
  const frames = [];
  for (const fraction of [0, .25, .5, .75, 1]) {
    const read = (node, { fraction, properties }) => {
      const animation = node._mediaMotion, timing = animation.effect.getTiming(); animation.currentTime = Number(timing.duration) * fraction;
      return { duration: timing.duration, easing: timing.easing === 'linear' ? animation.effect.getKeyframes()[0].easing : timing.easing, ...Object.fromEntries(properties.map(key => [key, getComputedStyle(node).getPropertyValue(key)])) };
    };
    const a = await actual.evaluate(read, { fraction, properties }), e = await expected.evaluate(read, { fraction, properties });
    assert.deepEqual(a, e, `${name} ${fraction}`); frames.push({ fraction, actual: a, expected: e });
  }
  evidence.motion.push({ name, frames });
  for (const node of [actual, expected]) await node.evaluate(node => node._mediaMotion.finish());
}
const referenceURL = pathToFileURL("/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html").href;
try {
  for (const config of [{ width: 1440, mode: "light", locale: "zh-CN" }, { width: 390, mode: "dark", locale: "zh-CN" }, { width: 390, height: 480, mode: "light", locale: "en", touch: true }]) {
    locale = config.locale;
    active = snapshot([resources["image-0"]], config.mode);
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: config.touch ?? false, reducedMotion: "no-preference" });
    await context.addInitScript(() => {
      window.__mediaCopies = []; window.__mediaRejectCopy = false;
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__mediaCopies.push(text); if (window.__mediaRejectCopy) throw new Error('PRIVATE_CLIPBOARD_FAILURE'); } } });
      // Observe fixture-owned blobs directly. Host CSP deliberately disallows
      // fetching blob URLs; inspection must not broaden that policy.
      window.__mediaBlobs = new Map();
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = blob => { const url = create(blob); window.__mediaBlobs.set(url, blob); return url; };
      URL.revokeObjectURL = url => { window.__mediaBlobs.delete(url); revoke(url); };
    });
    await context.route("**/*", route => /^(file:|data:|blob:)/.test(route.request().url()) || route.request().url().startsWith(origin) ? route.continue() : (evidence.external.push(route.request().url()), route.abort()));
    const page = await context.newPage(), reference = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor();
    await reference.goto(referenceURL);
    await reference.evaluate(mode => { document.documentElement.dataset.mode = mode; document.documentElement.dataset.theme = "moon"; }, config.mode);
    const prefix = `${config.width}${config.height ? `x${config.height}` : ""}-${config.mode}-${config.locale}`;
    for (const n of [1, 2, 3, 4, 6]) {
      await publish(page, Object.values(resources).slice(0, n), config.mode);
      const grid = page.locator('[data-ui-image-gallery] > div').first();
      await page.waitForFunction(n => document.querySelectorAll('[data-ui-resource-preview][data-ui-preview-state="ready"]').length === Math.min(n, 4), n);
      await grid.scrollIntoViewIfNeeded();
      const actual = await grid.evaluate(measure);
      const expected = await reference.evaluate(({ n, width }) => {
        const box = document.createElement("div"); box.style.width = width + "px";
        box.innerHTML = `<div class="pics" data-n="${Math.min(n, 4)}">${Array.from({ length: Math.min(n, 4) }, () => '<div class="pic"></div>').join("")}</div>`;
        document.body.append(box); const node = box.firstChild, css = getComputedStyle(node), rect = node.getBoundingClientRect();
        const result = { width: rect.width, height: rect.height, gap: css.gap, radius: css.borderRadius, columns: css.gridTemplateColumns, background: css.backgroundColor }; box.remove(); return result;
      }, { n, width: actual.width });
      for (const key of ["width", "height", "gap", "radius", "columns"]) assert.equal(actual[key], expected[key], `${prefix} ${n} images ${key}`);
      evidence.comparisons.push({ ...config, n, actual, expected });
      await photo(page, `${prefix}-grid-${n}`);
    }
    assert.equal(await page.locator('[data-ui-image-gallery]').textContent().then(text => text.includes("+2")), true);
    const open = page.locator('[data-ui-image-enlarge]').nth(3); await open.click();
    const viewer = page.locator('dialog[open]'); await viewer.waitFor();
    await photo(page, `${prefix}-viewer-four`);
    await page.keyboard.press("ArrowRight"); await page.locator('[data-ui-viewer-image="image-4"] img').waitFor();
    await page.keyboard.press("ArrowRight"); await page.locator('[data-ui-viewer-image="image-5"] img').waitFor();
    assert.equal(await viewer.locator('[data-go="1"]').isDisabled(), true);
    await reference.evaluate(() => { const node = document.createElement('div'); node.id = 'viewer-motion-reference'; node.innerHTML = '<div class="viewer-stage"><svg style="--dir:1" viewBox="0 0 800 600"><rect width="800" height="600"/></svg></div>'; document.body.append(node); });
    await compareMotion(page.locator('[data-ui-viewer-image="image-5"] img'), reference.locator('#viewer-motion-reference svg'), prefix + '-viewer-next', ['opacity', 'transform']);
    const actualViewer = await viewer.evaluate(measure);
    await reference.locator('#d-viewer').evaluate(node => node.showModal());
    await reference.evaluate(async () => { await Promise.all(document.getAnimations().filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime)).map(animation => animation.finished.catch(() => {}))); });
    const expectedViewer = await reference.locator('#d-viewer').evaluate(node => { const css = getComputedStyle(node); return { width: node.getBoundingClientRect().width, radius: css.borderRadius, background: css.backgroundColor }; });
    for (const key of ["width", "radius", "background"]) assert.equal(actualViewer[key], expectedViewer[key], `${prefix} viewer ${key}`);
    evidence.comparisons.push({ ...config, viewer: { actual: actualViewer, expected: expectedViewer } });
    await reference.locator('#d-viewer').evaluate(node => node.close());
    const downloadEvent = page.waitForEvent("download"); await viewer.locator('[data-ui-image-save]').click();
    const download = await downloadEvent, downloadPath = join(out, `${prefix}-original.png`); await download.saveAs(downloadPath);
    assert.equal(createHash("sha256").update(await readFile(downloadPath)).digest("hex"), resources["image-5"].sha256);
    await photo(page, `${prefix}-viewer-six`);
    await page.keyboard.press("Escape"); assert.equal(await open.evaluate(node => document.activeElement === node), true);
    await publish(page, [resources["image-0"], resources["image-1"]], config.mode, "user");
    await page.locator('[data-ui-image-count="2"]').waitFor(); await photo(page, `${prefix}-user-images`);
    await publish(page, [resources.audio], config.mode);
    assert.equal(await page.locator("audio").count(), 0);
    await page.locator('[data-ui-resource-media="audio"] button').click();
    await page.waitForFunction(() => document.querySelector('[data-ui-resource-media="audio"]')?.dataset.uiMediaState === "ready");
    const toggle = page.locator('[data-ui-audio-toggle]');
    await page.waitForFunction(() => document.querySelector('[data-ui-audio-time]')?.textContent.includes("0:02"));
    if (await page.locator("audio").evaluate(node => !node.paused)) await toggle.click();
    const seek = page.locator('[data-ui-resource-media="audio"] input[type="range"]');
    await seek.focus(); await page.keyboard.press("End");
    evidence.audioDiagnostic = await page.locator("audio").evaluate(node => ({ paused: node.paused, duration: node.duration, position: node.currentTime, seekable: node.seekable.length, seekableEnd: node.seekable.length ? node.seekable.end(0) : null, range: document.querySelector('input[type="range"]')?.value, active: document.activeElement?.outerHTML }));
    await page.waitForFunction(() => Number(document.querySelector('audio').currentTime) > 1.8);
    await photo(page, `${prefix}-audio`);
    await publish(page, [{ key: "markdown", type: "text", text: "- [x] 已完成的任务\n  - [ ] 仍需处理的子任务\n- [ ] 下一步\n\n$$\nx = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}\n$$" }], config.mode);
    await page.locator('math[display="block"]').waitFor();
    const mathStyle = await page.locator('math[display="block"]').evaluate(node => { const css = getComputedStyle(node.parentElement); return { background: css.backgroundColor, padding: css.padding, radius: css.borderRadius }; });
    const originalMathStyle = await reference.evaluate(() => { const node = document.createElement("div"); node.className = "md-math"; document.body.append(node); const css = getComputedStyle(node); const result = { background: css.backgroundColor, padding: css.padding, radius: css.borderRadius }; node.remove(); return result; });
    assert.deepEqual(mathStyle, originalMathStyle);
    evidence.comparisons.push({ ...config, mathStyle, originalMathStyle });
    assert.equal(await page.locator('li[data-task="done"] > input').evaluate(node => getComputedStyle(node).opacity), "1");
    await photo(page, `${prefix}-math-tasks`);
    const graph = 'graph LR\n Q[提问] --> R[思考] --> T[调用工具] --> A[回复]\n';
    await publish(page, [{ key: "diagram", type: "text", text: '```mermaid\n' + graph + '```' }], config.mode);
    const diagram = page.locator('[data-ui-diagram-preview] img'); await diagram.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('[data-ui-diagram-preview] img')?.naturalWidth > 0);
    await reference.evaluate(() => { const node = document.createElement('div'); node.id = 'diagram-reference'; node.className = 'md-block md-diagram'; node.innerHTML = '<div class="md-block-head"><span>图表</span><button class="icon-btn icon-btn-sm"><svg class="ic ic-14"></svg></button></div><div class="canvas"><svg viewBox="0 0 560 120"><rect class="node" width="100" height="44" rx="14"/><text>提问</text><path class="edge" d="M110 40H150"/></svg></div>'; document.body.append(node); });
    await reference.locator('#diagram-reference').evaluate((node, width) => { node.style.width = width + 'px'; }, await page.locator('[data-ui-diagram]').evaluate(node => node.getBoundingClientRect().width));
    await compareStyles(page.locator('[data-ui-diagram]'), reference.locator('#diagram-reference'), ['border-radius', 'background-color', 'padding'], prefix + '-diagram-shell');
    await compareStyles(page.locator('[data-ui-diagram-header]'), reference.locator('#diagram-reference .md-block-head'), ['padding', 'font-size', 'line-height', 'color'], prefix + '-diagram-header');
    assert.equal(await page.locator('[data-ui-diagram-header]').evaluate(node => node.getBoundingClientRect().height), config.touch ? 46 : 32);
    await compareStyles(page.locator('[data-ui-diagram-preview]'), reference.locator('#diagram-reference .canvas'), ['border-radius', 'background-color', 'padding', 'overflow-x'], prefix + '-diagram-canvas');
    await compareStyles(diagram, reference.locator('#diagram-reference .canvas svg'), ['display', 'min-width', 'max-width', 'margin-top', 'margin-bottom'], prefix + '-diagram-image');
    // Auto margins serialize differently for an intrinsic SVG and an image.
    // Measure centering when the image fits; narrow canvases deliberately scroll.
    for (const node of [diagram, reference.locator('#diagram-reference .canvas svg')]) assert.ok(await node.evaluate(node => {
      const image = node.getBoundingClientRect(), canvas = node.parentElement.getBoundingClientRect();
      return image.width > canvas.width - 40 || Math.abs(image.left + image.width / 2 - canvas.left - canvas.width / 2) <= 1 / 64;
    }), 'diagram centers to one browser layout quantum');
    const verifyDiagramTheme = async name => {
      const source = await diagram.evaluate(node => window.__mediaBlobs.get(node.src).text());
      await writeFile(join(out, name + '.svg'), source);
      const rendered = await context.newPage();
      try {
        await rendered.setContent(source);
        await compareStyles(rendered.locator('.pele-node rect').first(), reference.locator('#diagram-reference .node'), ['fill', 'stroke', 'filter', 'rx', 'ry'], name + '-node');
        await compareStyles(rendered.locator('.pele-node text').first(), reference.locator('#diagram-reference text'), ['fill', 'font-family', 'font-size'], name + '-label');
        await compareStyles(rendered.locator('.pele-edges path:not(.pele-marker)').first(), reference.locator('#diagram-reference .edge'), ['stroke', 'stroke-width'], name + '-edge');
        // The image scales the entire SVG: a correct internal font can still become unreadable.
        const metrics = await rendered.locator('svg').evaluate(node => ({ width: node.viewBox.baseVal.width,
          font: parseFloat(getComputedStyle(node.querySelector('.pele-node text')).fontSize),
          nodeWidth: node.querySelector('.pele-node rect').getBBox().width }));
        const displayWidth = await diagram.evaluate(node => node.getBoundingClientRect().width);
        const expected = await reference.locator('#diagram-reference .canvas svg').evaluate(node => ({
          font: parseFloat(getComputedStyle(node.querySelector('text')).fontSize) * node.getBoundingClientRect().width / node.viewBox.baseVal.width,
          nodeWidth: node.querySelector('.node').getBBox().width }));
        const font = metrics.font * displayWidth / metrics.width;
        assert.ok(metrics.nodeWidth > 0 && metrics.nodeWidth <= expected.nodeWidth, name + ': short labels stay compact within the reference node width');
        assert.ok(font >= expected.font, name + ': displayed labels remain at least as readable as the reference');
        evidence.comparisons.push({ name: name + '-display-scale', ...metrics, internalFont: metrics.font, font, referenceFont: expected.font, displayWidth });
      } finally { await rendered.close(); }
    };
    await verifyDiagramTheme(prefix + '-diagram');
    const sourceButton = page.locator('[data-ui-diagram-source]'), graphCopy = page.locator('[data-ui-diagram-header] [data-ui-copy-code]');
    await graphCopy.evaluate(node => { node.click(); node.click(); });
    assert.deepEqual(await page.evaluate(() => window.__mediaCopies), [graph], 'copy uses exact source once, without OS clipboard access');
    await sourceButton.click(); await page.locator('[data-ui-diagram] pre code').waitFor();
    assert.equal(await page.locator('[data-ui-diagram] pre code').textContent(), graph); await photo(page, prefix + '-diagram-source');
    await sourceButton.click(); await diagram.waitFor();
    await photo(page, `${prefix}-diagram`);
    const enlarge = page.locator(`[data-ui-rich-text] button[aria-label="${locale === "en" ? "Enlarge diagram" : "放大图表"}"]`);
    await enlarge.click(); await page.locator('dialog[open]').waitFor(); await photo(page, `${prefix}-diagram-viewer`); await page.keyboard.press("Escape");
    assert.equal(await enlarge.evaluate(node => document.activeElement === node), true, 'diagram closes to its actual opener');
    if (config.width === 1440) {
      for (const palette of ['moon', 'sand', 'jade', 'ink']) for (const mode of ['light', 'dark']) {
        const previousURL = await diagram.getAttribute('src');
        const next = snapshot([{ key: 'diagram', type: 'text', text: '```mermaid\n' + graph + '```' }], mode);
        next.view.palette = next.status.value.state.preferences.palette = next.settings.value.renderer.preferences.palette = palette;
        active = next; await page.evaluate(next => window.__lunarPublishSnapshot(next), next);
        await page.waitForFunction(({ previousURL, palette, mode }) => {
          const image = document.querySelector('[data-ui-diagram-preview] img'), shell = document.querySelector('[data-ui-assistant-shell]');
          return image?.naturalWidth > 0 && (previousURL !== image.src || (palette === 'moon' && mode === 'light')) && shell?.dataset.palette === palette && shell?.dataset.theme === mode;
        }, { previousURL, palette, mode });
        await reference.evaluate(({ palette, mode }) => { document.documentElement.dataset.theme = palette; document.documentElement.dataset.mode = mode; }, { palette, mode });
        await verifyDiagramTheme(`diagram-${palette}-${mode}`);
        await photo(page, `diagram-${palette}-${mode}`);
      }
      const system = snapshot([{ key: 'diagram', type: 'text', text: '```mermaid\n' + graph + '```' }], 'system');
      await page.emulateMedia({ colorScheme: 'dark' });
      active = system; await page.evaluate(next => window.__lunarPublishSnapshot(next), system);
      await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]')?.dataset.theme === 'system' && document.querySelector('[data-ui-diagram-preview] img')?.naturalWidth > 0);
      for (const mode of ['light', 'dark']) {
        const previousURL = await diagram.getAttribute('src');
        await page.emulateMedia({ colorScheme: mode });
        await page.waitForFunction(({ previousURL }) => {
          const image = document.querySelector('[data-ui-diagram-preview] img');
          return image?.naturalWidth > 0 && image.src !== previousURL;
        }, { previousURL });
        await reference.evaluate(mode => { document.documentElement.dataset.theme = 'moon'; document.documentElement.dataset.mode = mode; }, mode);
        await verifyDiagramTheme(`diagram-system-${mode}`);
      }
      await publish(page, [{ key: 'diagram', type: 'text', text: '```mermaid\n' + graph + '```' }], config.mode);
      await page.waitForFunction(() => document.querySelector('[data-ui-diagram-preview] img')?.naturalWidth > 0 && document.querySelector('[data-ui-assistant-shell]')?.dataset.palette === 'moon');
      await reference.evaluate(mode => { document.documentElement.dataset.theme = 'moon'; document.documentElement.dataset.mode = mode; }, config.mode);
    }
    const invalidGraph = 'graph LR\n A[';
    await publish(page, [{ key: 'diagram', type: 'text', text: '```mermaid\n' + invalidGraph + '\n```' }], config.mode);
    await page.getByText(locale === 'en' ? 'Preview unavailable. The source is preserved.' : '暂时无法预览，源码已保留。', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-ui-diagram] pre code').textContent(), invalidGraph + '\n');
    await page.evaluate(() => { window.__mediaRejectCopy = true; }); await graphCopy.click(); await page.locator('[data-ui-copy-state="failed"]').waitFor();
    assert.equal(await page.getByText('PRIVATE_CLIPBOARD_FAILURE').count(), 0); await photo(page, prefix + '-diagram-failed');
    await page.evaluate(() => { window.__mediaRejectCopy = false; }); await graphCopy.click();
    await page.locator('[data-ui-diagram-header] [data-ui-copy-state="succeeded"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.__mediaCopies), [graph, invalidGraph + '\n', invalidGraph + '\n']);
    await publish(page, [{ key: 'diagram', type: 'text', text: '```mermaid\ngraph LR\nclick A "https://external.invalid/secret"\n```' }], config.mode);
    await page.waitForFunction(() => document.querySelector('[data-ui-diagram-source]')?.disabled);
    assert.equal(await sourceButton.isDisabled(), true); assert.equal(await page.locator('[data-ui-diagram] iframe').count(), 0, 'unsafe input never enters the renderer');
    const run = snapshot([], config.mode), op = structuredClone(base.conversation.operation);
    run.conversation.operation = op;
    run.conversation.operationId = op.operationId;
    run.conversation.historyRows = [structuredClone(base.conversation.historyRows[0])];
    run.conversation.state = run.view.conversationState = op.state = 'running';
    run.conversation.canCancel = run.view.conversationCanCancel = true;
    run.conversation.canSubmit = run.view.conversationCanSubmit = false;
    op.createdAt = Date.now() - 2000; op.updatedAt = Date.now();
    op.finishedAt = undefined; op.capabilities = { terminal: false, cancellable: true, steerable: true, regeneratable: false };
    op.transcript.rows = run.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id })); op.transcript.totalRows = op.transcript.rows.length;
    active = run; await page.evaluate(next => window.__lunarPublishSnapshot(next), run);
    const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留我的草稿');
    let sequence = 0;
    const delta = async (partType, partId, text, outputPhase) => page.evaluate(event => window.__lunarPublishEvent(event), {
      kind: 'assistant-part-delta', sessionId: run.conversation.sessionId, operationId: op.operationId,
      attemptId: 'media-live', invocationId: 'media-invocation', partType, partId, text,
      ...(outputPhase ? { outputPhase } : {}), sequence: ++sequence, at: Date.now(),
    });
    await delta('reasoning', 'thought', '先核对原始记录，再整理结果。');
    await page.locator('[data-ui-reasoning] [data-ui-stream-chunk]').waitFor();
    assert.equal(await page.locator('[data-ui-reasoning] [data-ui-stream-caret]').count(), 0, 'reasoning streams without the answer caret');
    await delta('text', 'commentary', '正在核对结果。', 'commentary');
    await page.locator('[data-ui-process-commentary] [data-ui-stream-chunk]').waitFor();
    assert.equal(await page.locator('[data-ui-process-commentary] [data-ui-stream-caret]').count(), 0);
    const initialText = '```typescript\nconst answer = 42;\n```\n\n中文输出👨‍👩‍👧‍👦';
    await delta('text', 'answer', initialText, 'final_answer');
    const live = page.locator('[data-ui-transient-assistant]'), firstChunk = live.locator('[data-ui-stream-chunk]').first(), caret = live.locator('[data-ui-stream-caret]');
    await caret.waitFor(); await firstChunk.evaluate(node => { window.__firstLiveChunk = node; window.__firstLiveText = node.firstChild; const range = document.createRange(); range.setStart(node.firstChild, 0); range.setEnd(node.firstChild, 2); getSelection().removeAllRanges(); getSelection().addRange(range); });
    await delta('text', 'answer', '这部分直接呈现，不增加打字等待。', 'final_answer');
    assert.equal(await firstChunk.evaluate(node => node === window.__firstLiveChunk && node.firstChild === window.__firstLiveText && getSelection().anchorNode === window.__firstLiveText), true);
    await reference.evaluate(() => { const node = document.createElement('div'); node.id = 'stream-reference'; node.className = 'md'; node.innerHTML = '<p><span class="stream-chunk">流式内容</span><span class="caret"></span></p>'; document.body.append(node); });
    await compareStyles(caret, reference.locator('#stream-reference .caret'), ['width', 'height', 'margin-inline-start', 'vertical-align', 'border-radius', 'background-color'], prefix + '-stream-caret');
    await compareMotion(firstChunk, reference.locator('#stream-reference .stream-chunk'), prefix + '-stream-chunk', ['opacity']);
    // The caret repeats at one second; sample only one identical authored cycle.
    for (const node of [caret, reference.locator('#stream-reference .caret')]) await node.evaluate(node => { node._mediaMotion = node.getAnimations()[0]; node._mediaMotion.pause(); });
    const caretFrames = [];
    for (const fraction of [0, .25, .5, .75, 1]) {
      const read = (node, fraction) => { const animation = node._mediaMotion, timing = animation.effect.getTiming(); animation.currentTime = Number(timing.duration) * fraction; return { duration: timing.duration, easing: animation.effect.getKeyframes()[0].easing, opacity: getComputedStyle(node).opacity }; };
      const a = await caret.evaluate(read, fraction), e = await reference.locator('#stream-reference .caret').evaluate(read, fraction); assert.deepEqual(a, e); caretFrames.push({ fraction, actual: a, expected: e });
    }
    evidence.motion.push({ name: prefix + '-stream-caret', frames: caretFrames });
    // A short-screen reader is intentionally not pulled to the bottom by live output.
    // Inspect the preserved reading position, then use the real affordance to view the text.
    if (config.height === 480) {
      await photo(page, prefix + '-streaming-reader');
      await page.locator('[data-ui-action="jump-to-latest"]').click();
      await live.scrollIntoViewIfNeeded();
    }
    await photo(page, prefix + '-streaming');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await firstChunk.evaluate(node => getComputedStyle(node).animationName), 'none');
    assert.equal(await caret.evaluate(node => getComputedStyle(node).animationName), 'none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const reduced = structuredClone(active);
    reduced.view.motion = reduced.status.value.state.preferences.motion = reduced.settings.value.renderer.preferences.motion = 'reduce';
    active = reduced; await page.evaluate(next => window.__lunarPublishSnapshot(next), reduced);
    await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]')?.dataset.motion === 'reduce');
    assert.equal(await firstChunk.evaluate(node => getComputedStyle(node).animationName), 'none');
    assert.equal(await caret.evaluate(node => getComputedStyle(node).animationName), 'none');
    const completedText = initialText + '这部分直接呈现，不增加打字等待。';
    await publish(page, [{ key: 'completed-answer', type: 'text', text: completedText }], config.mode);
    await page.locator('[data-ui-conversation-row="media"] pre code').waitFor();
    assert.equal(await page.locator('[data-ui-stream-caret]').count(), 0, 'completion removes the live cursor');
    assert.equal(await page.locator('[data-ui-transient-assistant]').count(), 0, 'canonical answer replaces transient ownership');
    assert.equal(await draft.inputValue(), '保留我的草稿');
    assert.equal((await page.evaluate(() => window.__lunarActions)).filter(action => !['read-group-folders', 'list-assistants', 'read-context-compaction'].includes(action.type)).length, 0, 'media and streaming adds no execution');
    await publish(page, [{ key: "generate", type: "tool", name: "image_generate", state: "running", activityMessages: { summary: { code: "generate_image" }, details: [] } }], config.mode, "tool");
    const generating = page.locator('[data-ui-image-generating]'); await generating.waitFor(); await generating.scrollIntoViewIfNeeded();
    const geometry = await generating.evaluate(node => { const frame = node.firstChild.getBoundingClientRect(), moon = node.querySelector('[data-ui-moon]').getBoundingClientRect(); return { ratio: frame.width / frame.height, moon: parseFloat(getComputedStyle(node.querySelector("[data-ui-moon]")).width) }; });
    assert.ok(Math.abs(geometry.ratio - 4 / 3) < .01); assert.equal(geometry.moon, 26);
    await reference.evaluate(() => { const node = document.createElement("div"); node.id = "motion-reference"; node.innerHTML = '<div class="pic pic-wait"><span class="moon moon-working"></span></div><div class="pic reveal"><svg viewBox="0 0 800 600"><rect width="800" height="600"/></svg></div>'; document.body.append(node); });
    const motionComparisons = [];
    for (const fraction of [0, .25, .5, .75, 1]) {
      await reference.locator('#motion-reference .pic-wait').evaluate((node, fraction) => { for (const animation of node.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) * fraction; } }, fraction);
      await generating.evaluate((node, fraction) => { for (const animation of node.getAnimations({ subtree: true })) { animation.pause(); animation.currentTime = Number(animation.effect.getTiming().duration) * fraction; } }, fraction);
      const actual = await generating.locator('div').first().evaluate(node => getComputedStyle(node, "::before").backgroundPosition);
      const expected = await reference.locator('#motion-reference .pic-wait').evaluate(node => getComputedStyle(node, "::before").backgroundPosition);
      assert.equal(actual, expected, `${prefix} sheen ${fraction}`);
      motionComparisons.push({ kind: "sheen", fraction, actual, expected });
      await page.screenshot({ path: join(out, `${prefix}-generation-${fraction}.png`) });
    }
    evidence.motion.push({ ...config, generation: geometry, frames: [0, .25, .5, .75, 1], limitation: "production animation sampled at five phases; not a full pixel equivalence claim" });
    const completed = structuredClone(active);
    completed.conversation.historyRows[0].parts = [resources["image-0"]];
    completed.conversation.operation.state = "succeeded"; completed.conversation.operation.finishedAt = Date.now();
    completed.conversation.operation.transcript.rows = completed.conversation.historyRows.map(({ id, ...row }) => ({ ...row, key: id }));
    await page.evaluate(next => window.__lunarPublishSnapshot(next), completed);
    const revealed = page.locator('[data-ui-image-reveal="true"]'); await revealed.waitFor();
    for (const node of [revealed, reference.locator('#motion-reference .reveal svg')]) await node.evaluate(node => {
      node._mediaReveal = node.getAnimations().find(animation => animation.constructor.name === 'CSSAnimation');
      if (!node._mediaReveal) throw new Error('Missing image reveal');
      node._mediaReveal.pause();
    });
    for (const fraction of [0, .25, .5, .75, 1]) {
      // Read in the same task as seeking. Seeking the exact end queues the
      // product's real animationend cleanup; a second round trip reads its
      // post-animation style instead of the authored terminal frame.
      const sample = (node, fraction) => {
        const animation = node._mediaReveal, timing = animation.effect.getTiming();
        animation.currentTime = Number(timing.duration) * fraction;
        const css = getComputedStyle(node);
        const scale = css.scale === 'none' ? new DOMMatrix(css.transform).a : Number(css.scale);
        return { duration: timing.duration, easing: animation.effect.getKeyframes()[0].easing, clip: css.clipPath.replace(" at 50% 50%", ""), filter: css.filter, scale };
      };
      const actual = await revealed.evaluate(sample, fraction), expected = await reference.locator('#motion-reference .reveal svg').evaluate(sample, fraction);
      assert.deepEqual(actual, expected, `${prefix} reveal ${fraction}`);
      motionComparisons.push({ kind: "reveal", fraction, actual, expected });
      await page.screenshot({ path: join(out, `${prefix}-reveal-${fraction}.png`) });
    }
    evidence.motion.at(-1).comparisons = motionComparisons;
    await publish(page, [{ key: "generate-reduced", type: "tool", name: "image_generate", state: "running", activityMessages: { summary: { code: "generate_image" }, details: [] } }], config.mode, "tool");
    await generating.waitFor();
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await generating.locator('[data-ui-moon]').evaluate(node => getComputedStyle(node, "::before").animationName), "none");
    evidence.cases.push({ ...config, grid: [1, 2, 3, 4, 6], viewer: "keyboard / boundary / focus return", audio: "actual WAV / on-demand / keyboard seek", richText: "MathML / nested task", generation: "moon / sheen / reduced motion" });
    await page.emulateMedia({ forcedColors: "active" });
    await photo(page, `${prefix}-forced-colors`);
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []);
} finally {
  await writeFile(join(out, "media.json"), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
