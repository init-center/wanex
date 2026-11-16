import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

const fixtures = resolve("target/1936-lunar-repair"), out = resolve(process.argv[2] ?? "target/1982-theme-morph/browser");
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

const selector = '[data-ui-theme-icon]';
const source = JSON.parse(await readFile(resolve('target/1982-theme-morph/reference-motion.json'), 'utf8'));
function snapshot(config) {
  const next = structuredClone(base);
  const preferences = { ...next.status.value.state.preferences, theme: config.theme ?? 'light', motion: config.motion ?? 'full' };
  next.status.value.state.preferences = next.settings.value.renderer.preferences = preferences;
  next.view.theme = preferences.theme; next.view.motion = preferences.motion;
  return next;
}
const read = node => ({ state: node.dataset.themeState, body: +node.querySelector('[data-theme-body]').getAttribute('r'), clip: +node.querySelector('[data-theme-crescent]').getAttribute('r'), cutout: +node.querySelector('[data-theme-cutout]').getAttribute('cy'), transform: node.querySelector('[data-theme-shape]').getAttribute('transform'), rays: [...node.querySelectorAll('[data-theme-ray]')].map(ray => getComputedStyle(ray).transform) });
async function publish(page, config) { const next = snapshot(config); await page.evaluate(next => window.__lunarPublishSnapshot(next), next); await page.waitForFunction(theme => document.querySelector('[data-ui-assistant-shell]').dataset.theme === theme, config.theme); }
async function endpoint(icon, dark) {
  await icon.page().waitForFunction(({ selector, body }) => [...document.querySelectorAll(selector)].every(node => Math.abs(+node.querySelector('[data-theme-body]').getAttribute('r') - body) < .001), { selector, body: dark ? 9.5 : 6 });
  const value = await icon.evaluate(read);
  assert.ok(Math.abs(value.cutout - (dark ? 4 : -4)) < .001);
  assert.ok(Math.abs(value.clip - (dark ? 10.5 : 7)) < .001);
  assert.equal(value.transform, `rotate(${dark ? 40 : 90} 12 12)`);
  await icon.page().waitForFunction(({ selector, scale }) => [...document.querySelectorAll(selector + ' [data-theme-ray]')].every(ray => Math.abs(new DOMMatrixReadOnly(getComputedStyle(ray).transform).a - scale) < .001), { selector, scale: dark ? 0 : 1 });
  return icon.evaluate(read);
}
try {
  for (const config of [
    { name: 'desktop', width: 1440, theme: 'light' },
    { name: 'dark-first', width: 1440, theme: 'dark' },
    { name: 'touch', width: 390, theme: 'light', touch: true },
    { name: 'system', width: 768, theme: 'system', scheme: 'dark' },
    { name: 'os-reduce', width: 1440, theme: 'light', reduce: true },
    { name: 'app-reduce', width: 1440, theme: 'dark', motion: 'reduce' },
  ]) {
    active = snapshot(config);
    const context = await browser.newContext({ viewport: { width: config.width, height: 960 }, colorScheme: config.scheme ?? 'light', reducedMotion: config.reduce ? 'reduce' : 'no-preference', hasTouch: !!config.touch, isMobile: !!config.touch });
    const page = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : (evidence.external.push(route.request().url()), route.abort()));
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').waitFor();
    await page.locator('[data-ui-composer] textarea').fill('保持草稿');
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    const toggle = page.locator('[data-ui-action="toggle-theme"]'), icon = toggle.locator(selector);
    await page.waitForFunction(() => { const node = document.querySelector('[data-ui-action="toggle-theme"]'); const box = node.getBoundingClientRect(); return box.x >= 0 && box.right <= innerWidth && !node.closest('aside').getAnimations().some(a => a.playState === 'running'); });
    const dark = config.theme === 'dark' || config.theme === 'system' && config.scheme === 'dark';
    const before = await endpoint(icon, dark);
    const glyph = await icon.boundingBox(); assert.equal(glyph.width, 16); assert.equal(glyph.height, 16);
    const shapes = await icon.evaluate((node, html) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const read = svg => [...svg.querySelectorAll('circle')].map(circle => ['cx','cy','r'].map(key => +circle.getAttribute(key)));
      return { actual: read(node), expected: read(doc.querySelector('svg')) };
    }, dark ? source.after : source.before);
    assert.equal(shapes.actual.length, shapes.expected.length);
    shapes.actual.forEach((circle, i) => circle.forEach((value, j) => assert.ok(Math.abs(value - shapes.expected[i][j]) < .0001, 'reference SVG geometry')));
    evidence.comparisons.push({ name: config.name + '-source-geometry', ...shapes });
    const box = await toggle.boundingBox(); assert.ok(box.width >= (config.touch ? 44 : 32));
    // Keep a handle across canonical updates, so replacing SVGs cannot pass.
    await icon.evaluate(node => { window.__themeOriginal = node; });
    const masks = await page.locator('mask[id^="theme-"]').evaluateAll(nodes => nodes.map(node => node.id));
    assert.equal(masks.length, new Set(masks).size);
    await toggle.focus();
    await toggle.press('Space');
    await page.waitForFunction(expected => document.querySelector('[data-ui-assistant-shell]').dataset.theme === expected, dark ? 'light' : 'dark');
    const overlay = await page.evaluate(() => document.documentElement.dataset.lunarThemeTransition ? {
      newAnimation: getComputedStyle(document.documentElement, '::view-transition-new(lunar-theme-control)').animationName,
      oldDisplay: getComputedStyle(document.documentElement, '::view-transition-old(lunar-theme-control)').display,
      layer: getComputedStyle(document.documentElement, '::view-transition-group(lunar-theme-control)').zIndex,
    } : undefined);
    if (overlay) assert.deepEqual(overlay, { newAnimation: 'none', oldDisplay: 'none', layer: '3' });
    if (overlay) {
      const duration = await page.evaluate(() => getComputedStyle(document.documentElement,
        document.documentElement.dataset.lunarThemeTransition === 'close' ? '::view-transition-old(root)' : '::view-transition-new(root)').animationDuration);
      assert.equal(duration, '0.5s');
      evidence.comparisons.push({ name: config.name + '-page-transition-duration', duration });
    }
    const frames = [];
    for (const delay of [0, 70, 100, 160, 330, 650]) {
      if (delay) await page.waitForTimeout(delay);
      frames.push({ time: await page.evaluate(() => performance.now()), ...(await icon.evaluate(read)) });
      if (config.name === 'desktop') {
        await page.screenshot({ path: join(out, `desktop-${frames.length}.png`) });
        await page.screenshot({ path: join(out, `glyph-${frames.length}.png`), clip: { x: box.x - 2, y: box.y - 2, width: box.width + 4, height: box.height + 4 } });
      }
    }
    const after = await endpoint(icon, !dark);
    assert.equal(await icon.evaluate(node => node === window.__themeOriginal), true);
    assert.equal(await toggle.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator('[data-ui-composer] textarea').inputValue(), '保持草稿');
    assert.notEqual(await toggle.evaluate(node => getComputedStyle(node).cursor), 'wait');
    for (const frame of frames) assert.ok(Math.abs((frame.body - 6) / 3.5 - (frame.cutout + 4) / 8) < .00001, 'one coherent SVG geometry');
    if (!config.reduce && config.motion !== 'reduce') assert.ok(frames.some(frame => frame.body > 6.01 && frame.body < 9.49), `${config.name} has intermediate geometry`);
    else assert.ok(frames.every(frame => Math.abs(frame.body - after.body) < .001), `${config.name} snaps`);
    await page.screenshot({ path: join(out, `${config.name}-final.png`) });
    if (config.name === 'desktop') {
      const cycles = [];
      for (const theme of ['light', 'dark', 'light', 'dark', 'light', 'dark']) {
        await toggle.press('Space');
        await page.waitForFunction(theme => document.querySelector('[data-ui-assistant-shell]').dataset.theme === theme, theme);
        cycles.push(await endpoint(icon, theme === 'dark'));
      }
      evidence.comparisons.push({ name: 'six-actual-keyboard-toggles', cycles });
      // A rejected/held save never morphs the accepted state or dispatches twice.
      await page.evaluate(next => window.__lunarRespondActions('update-preferences', [{ ok: false, action: 'update-preferences', snapshot: next, hold: true, message: 'Preferences could not be updated' }]), snapshot({ theme: 'dark' }));
      const count = await page.evaluate(() => window.__lunarActions.length);
      await toggle.click(); await page.waitForFunction(() => document.querySelector('[data-ui-action="toggle-theme"]').getAttribute('aria-disabled') === 'true');
      await toggle.evaluate(node => node.click()); assert.equal(await page.evaluate(() => window.__lunarActions.length), count + 1);
      assert.equal((await icon.evaluate(read)).body, 9.5);
      await page.evaluate(() => window.__lunarReleaseAction('update-preferences'));
      await page.waitForFunction(() => document.querySelector('[data-ui-action="toggle-theme"]').getAttribute('aria-disabled') === 'false');
      assert.equal((await icon.evaluate(read)).body, 9.5);
      // Reverse before completion, then change reduce preference mid-flight.
      await publish(page, { theme: 'light' }); await page.waitForTimeout(80);
      const reversalStart = await icon.evaluate(read);
      await publish(page, { theme: 'dark' }); await endpoint(icon, true);
      assert.ok(reversalStart.body > 6 && reversalStart.body < 9.5);
      await publish(page, { theme: 'light' }); await page.waitForTimeout(70);
      await page.emulateMedia({ reducedMotion: 'reduce' }); await endpoint(icon, false);
      await page.waitForTimeout(100); assert.equal((await icon.evaluate(read)).body, 6);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await publish(page, { theme: 'dark' }); await page.waitForTimeout(60);
      await page.evaluate(() => { document.querySelector('[data-ui-assistant-shell]').dataset.motion = 'reduce'; });
      await endpoint(icon, true);
    }
    if (config.name === 'system') {
      await publish(page, { theme: 'system' }); await endpoint(icon, true);
      const count = await page.evaluate(() => window.__lunarActions.length);
      await page.emulateMedia({ colorScheme: 'light' }); await endpoint(icon, false);
      assert.equal(await page.evaluate(() => window.__lunarActions.length), count);
    }
    evidence.configurations.push({ config, before, after, frames, masks, box, glyph, overlay });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []);
  await writeFile(join(out, 'evidence.json'), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ configurations: evidence.configurations.length, errors: evidence.errors, external: evidence.external }));
} finally { await browser.close(); await new Promise(done => server.close(done)); }
