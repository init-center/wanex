import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

// Compare against the user-approved HTML itself, including both sides of each breakpoint.
const require = createRequire(new URL("../../package.json", import.meta.url));
const { chromium } = require("@playwright/test");
const fixture = resolve(process.argv[2]);
const out = resolve(process.argv[3]);
const reference = "/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html";
await mkdir(out, { recursive: true });
const csp = "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'";
const server = createServer(async (request, response) => {
  const path = request.url.slice(1);
  if (["app.js", "app.css", "fixture.json", "assistants.json", "resources.json"].includes(path)) {
    response.setHeader("Content-Type", path.endsWith("js") ? "text/javascript" : path.endsWith("css") ? "text/css" : "application/json");
    response.end(await readFile(join(fixture, path))); return;
  }
  response.setHeader("Content-Security-Policy", csp); response.setHeader("Content-Type", "text/html");
  response.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, channel: "chrome" });
const evidence = [], errors = [];
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) <= 1, `${label}: ${actual} vs prototype ${expected}`);
async function settled(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(document.getAnimations().filter(a => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a => a.finished.catch(() => {})));
  });
}
// This is a comparison with the actual prototype, not a screenshot-count gate.
try {
  for (const theme of ["light", "dark"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "reduce" });
    const actual = await context.newPage(), original = await context.newPage();
    actual.on("pageerror", error => errors.push(error.message));
    await original.goto(`file://${reference}?quiet=1&motion=reduce&mode=${theme}&conv=weather`);
    await original.waitForFunction(() => !document.querySelector('[data-booting]'));
    await actual.goto(url); await actual.locator('[data-ui-composer] textarea').waitFor();
    await actual.evaluate(async theme => { const next = await (await fetch('/fixture.json')).json(); next.view.theme = theme; next.status.value.state.preferences.theme = theme; next.settings.value.renderer.preferences.theme = theme; window.__lunarPublishSnapshot(next); }, theme);
    await actual.waitForFunction(theme => document.querySelector('[data-ui-assistant-shell]').dataset.theme === theme, theme);
    await settled(actual); await settled(original);
    const expectedHeader = await original.locator('.sheet-head').evaluate(node => {
      const cy = node => { const box = node.getBoundingClientRect(); return box.top + box.height / 2; };
      return { center: cy(node), lights: cy(document.querySelector('.lights')), toggle: cy(document.querySelector('.sb-head button')), title: cy(node.querySelector('h1')), right: cy(node.querySelector('#panel-toggle')), icon: document.querySelector('.sb-toggle').getBoundingClientRect().width };
    });
    const observedHeader = await actual.locator('[data-ui-topbar]').evaluate(node => {
      const cy = node => { const box = node.getBoundingClientRect(); return box.top + box.height / 2; };
      return { center: cy(node), toggle: cy(node.querySelector('[data-ui-action="toggle-sidebar"]')), title: cy(node.querySelector('h1')), right: cy(node.querySelector('[data-ui-action="open-results"]')), icon: node.querySelector('[data-ui-action="toggle-sidebar"] svg').getBoundingClientRect().width };
    });
    for (const [key, value] of Object.entries(observedHeader)) near(value, expectedHeader[key], `header ${key}`);
    const measureThemeToggle = node => {
      const box = node.getBoundingClientRect(), sidebar = node.closest('aside').getBoundingClientRect();
      return { width: box.width, height: box.height, right: sidebar.right - box.right, bottom: sidebar.bottom - box.bottom,
        radius: getComputedStyle(node).borderRadius, icons: [...node.querySelectorAll('svg')].map(icon => ({ width: icon.getBoundingClientRect().width, opacity: getComputedStyle(icon).opacity, paths: [...icon.querySelectorAll('path, circle, line')].map(shape => shape.outerHTML.replace(/ class="[^"]*"/g, '')) })) };
    };
    const themeToggle = actual.locator('[data-ui-action="toggle-theme"]');
    await settled(actual);
    const expectedThemeToggle = await original.locator('.mode-toggle').evaluate(measureThemeToggle);
    const observedThemeToggle = await themeToggle.evaluate(measureThemeToggle);
    await writeFile(join(out, `${theme}-toggle-geometry.json`), JSON.stringify({ expectedThemeToggle, observedThemeToggle }, null, 2));
    for (const key of ['width', 'height', 'right', 'bottom']) near(observedThemeToggle[key], expectedThemeToggle[key], `theme toggle ${key}`);
    assert.equal(observedThemeToggle.radius, expectedThemeToggle.radius);
    // User-requested Josh Comeau morph supersedes the prototype's two-icon swap.
    assert.equal(observedThemeToggle.icons.length, 1);
    assert.equal(observedThemeToggle.icons[0].width, 16);
    assert.equal(await themeToggle.locator('[data-theme-body]').getAttribute('r'), theme === 'dark' ? '9.5' : '6');
    await actual.screenshot({ path: join(out, `${theme}-theme-toggle.png`) });
    const trigger = actual.locator('[data-ui-session-menu-trigger="session_react"]');
    await trigger.focus(); await trigger.press('ArrowDown');
    const menu = actual.locator('[data-ui-session-menu="session_react"]'); await menu.waitFor();
    await original.locator('.conv[data-conv="weather"] .more').click();
    await settled(actual); await settled(original);
    const measure = node => {
      const style = getComputedStyle(node), box = node.getBoundingClientRect();
      const icon = node.querySelector('svg');
      return { width: box.width, height: box.height, border: style.borderTopWidth, padding: style.paddingLeft, textAlign: style.textAlign, font: style.fontSize, weight: getComputedStyle(node.querySelector('span') || node).fontWeight, radius: style.borderRadius, icon: icon?.getBoundingClientRect().width, background: style.backgroundColor };
    };
    const expectedMenu = await original.locator('#m-conv').evaluate(measure);
    const observedMenu = await menu.evaluate(measure);
    const expectedRows = await original.locator('#m-conv > .item').evaluateAll((nodes, source) => nodes.slice(0,3).map(node => {
      const style = getComputedStyle(node), box = node.getBoundingClientRect();
      return { height: box.height, border: style.borderTopWidth, padding: style.paddingLeft, font: style.fontSize, weight: style.fontWeight, radius: style.borderRadius, icon: node.querySelector('svg').getBoundingClientRect().width };
    }));
    const rows = await menu.locator('[role="menuitem"]').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node), box = node.getBoundingClientRect();
      return { height: box.height, border: style.borderTopWidth, padding: style.paddingLeft, font: style.fontSize, weight: getComputedStyle(node.querySelector('[class*="menuTitle"]')).fontWeight, radius: style.borderRadius, icon: node.querySelector('svg').getBoundingClientRect().width, textAlign: style.textAlign };
    }));
    assert.equal(rows.length, 3);
    for (let i = 0; i < rows.length; i++) {
      for (const key of Object.keys(expectedRows[i])) assert.equal(rows[i][key], expectedRows[i][key], `menu row ${i} ${key}`);
      assert.equal(rows[i].textAlign, 'start');
    }
    for (const key of ['width', 'border', 'padding', 'radius']) assert.equal(observedMenu[key], expectedMenu[key], `menu ${key}`);
    const expectedOffset = await original.evaluate(() => document.querySelector('#m-conv').getBoundingClientRect().left - document.querySelector('.conv[data-conv="weather"] .more').getBoundingClientRect().left);
    const actualOffset = await actual.evaluate(() => document.querySelector('[data-ui-session-menu]').getBoundingClientRect().left - document.querySelector('[data-ui-session-menu-trigger="session_react"]').getBoundingClientRect().left);
    near(actualOffset, expectedOffset, 'session menu anchor');
    await actual.screenshot({ path: join(out, `${theme}-session-menu-production.png`) });
    await original.screenshot({ path: join(out, `${theme}-session-menu-prototype.png`) });
    await actual.keyboard.press('Escape'); await trigger.waitFor();
    await actual.waitForFunction(() => document.activeElement?.hasAttribute('data-ui-session-menu-trigger'));
    await trigger.press('ArrowDown'); await menu.getByRole('menuitem', { name: '重命名', exact: true }).click();
    const rename = actual.locator('[data-ui-session-rename="session_react"] input'); await rename.waitFor(); await rename.fill('取消这个标题'); await rename.press('Escape');
    assert.equal(await actual.locator('[data-ui-session-title]').filter({ hasText: '取消这个标题' }).count(), 0);
    await trigger.click(); await menu.getByRole('menuitem', { name: '置顶', exact: true }).click();
    await actual.waitForFunction(() => window.__lunarActions.some(action => action.type === 'update-preferences'));
    await trigger.click(); await menu.getByRole('menuitem', { name: '归档', exact: true }).click();
    await actual.waitForFunction(() => window.__lunarActions.some(action => action.type === 'archive-session'));
    const routes = [];
    for (const [name, selector, popup] of [
      ['add', '[data-ui-action="open-add-menu"]', '[data-ui-add-menu]'],
      ['assistant', '[data-ui-assistant-selector]', '[role="listbox"]'],
      ['model', '[data-ui-model-selector]', '[data-ui-composer-model-popup]'],
      ['reasoning', '[data-ui-reasoning-selector]', '[role="menu"]'],
      ['permissions', '[data-ui-permission-selector]', '[data-ui-permission-menu]'],
    ]) {
      const opener = actual.locator(selector); await opener.click(); const layer = actual.locator(popup).filter({ visible: true }).last(); await layer.waitFor(); await settled(actual);
      const bounds = await layer.boundingBox(); assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 1440);
      await actual.screenshot({ path: join(out, `${theme}-${name}.png`) });
      if (name === 'permissions') {
        const shapes = await actual.locator('[data-ui-permission-mode] svg:first-child').evaluateAll(nodes => nodes.map(node => [...node.querySelectorAll('path')].map(path => path.getAttribute('d'))));
        const expectedShapes = await original.locator('#m-access > [data-preset] svg:first-child').evaluateAll(nodes => nodes.map(node => [...node.querySelectorAll('path')].map(path => path.getAttribute('d'))));
        assert.deepEqual(shapes, expectedShapes);
        await actual.locator('[data-ui-action="manage-workspace-folders"]').focus(); await actual.keyboard.press('ArrowRight');
        await actual.locator('[data-ui-permission-folders-menu]').waitFor();
        await actual.waitForFunction(() => document.activeElement?.hasAttribute('data-ui-folder-back'));
        await settled(actual);
        const folderGeometry = await actual.locator('[data-ui-permission-menu]').evaluate(node => {
          const popup = node.getBoundingClientRect(), panel = node.querySelector('[data-ui-permission-folders-menu]').getBoundingClientRect();
          return { popup: popup.toJSON(), panel: panel.toJSON(), clientWidth: node.clientWidth, scrollWidth: node.scrollWidth, viewportWidth: innerWidth };
        });
        await writeFile(join(out, `${theme}-folders-geometry.json`), JSON.stringify(folderGeometry, null, 2));
        assert.ok(folderGeometry.panel.left >= 12 && folderGeometry.panel.right <= folderGeometry.viewportWidth - 12, 'folder controls must stay inside the viewport');
        assert.ok(folderGeometry.scrollWidth <= folderGeometry.clientWidth + 1, 'folder controls must not need horizontal scrolling');
        await actual.screenshot({ path: join(out, `${theme}-folders-secondary.png`) });
        await actual.keyboard.press('Escape');
        await actual.waitForFunction(() => document.activeElement?.getAttribute('data-ui-action') === 'manage-workspace-folders');
        assert.equal(await layer.isVisible(), true, 'first Escape must leave the permission popup open');
      }
      await actual.keyboard.press('Escape');
      await actual.waitForFunction(selector => document.querySelector(selector) === document.activeElement, selector);
      routes.push({ name, bounds, escapeReturnsFocus: true });
    }
    const inventory = await original.evaluate(() => [...document.querySelectorAll('[popover], dialog')].map(node => ({ id: node.id, kind: node.tagName.toLowerCase(), actions: [...node.querySelectorAll('button')].map(button => button.textContent.trim()).filter(Boolean) })));
    evidence.push({ theme, expectedHeader, observedHeader, expectedMenu, observedMenu, rows, routes, prototypeInventory: inventory,
      deliberateDifferences: ['Prototype delete has no production delete contract', 'Execution location is frozen in an existing conversation', 'Tool tabs require Desktop capability'] });
    await context.close();
  }
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: 'dark', reducedMotion: 'reduce' });
  const touch = await touchContext.newPage();
  touch.on('pageerror', error => errors.push(error.message));
  await touch.goto(url); await touch.locator('[data-ui-composer] textarea').waitFor();
  await touch.evaluate(async () => {
    const next = await (await fetch('/fixture.json')).json();
    next.view.theme = 'system'; next.status.value.state.preferences.theme = 'system'; next.settings.value.renderer.preferences.theme = 'system';
    window.__lunarPublishSnapshot(next);
  });
  await touch.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]').dataset.theme === 'system');
  await touch.locator('[data-ui-composer] textarea').fill('保留主题切换前的草稿');
  await touch.locator('[data-ui-action="open-conversations"]').click();
  const touchToggle = touch.locator('[data-ui-action="toggle-theme"]');
  await touchToggle.waitFor();
  const touchTarget = await touchToggle.boundingBox();
  assert.ok(touchTarget.width >= 44 && touchTarget.height >= 44);
  assert.equal(await touchToggle.locator('[data-theme-body]').getAttribute('r'), '9.5');
  await touchToggle.tap();
  await touch.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]').dataset.theme === 'light');
  await settled(touch);
  assert.equal(await touchToggle.locator('[data-theme-body]').getAttribute('r'), '6');
  await touchToggle.focus(); await touchToggle.press('Space');
  await touch.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]').dataset.theme === 'dark');
  assert.equal(await touchToggle.evaluate(node => node === document.activeElement), true);
  assert.equal(await touch.locator('[data-ui-session-drawer]').getAttribute('data-ui-drawer-open'), 'true');
  assert.equal(await touch.locator('[data-ui-composer] textarea').inputValue(), '保留主题切换前的草稿');
  assert.equal(await touch.evaluate(() => document.documentElement.dataset.lunarThemeTransition), undefined);
  await touch.screenshot({ path: join(out, 'touch-theme-toggle.png') });
  await touchContext.close();
  assert.deepEqual(errors, []);
  await writeFile(join(out, 'evidence.json'), JSON.stringify({ evidence, errors, scope: 'Header geometry, session menu styles/actions and composer popup focus; not exhaustive visual acceptance' }, null, 2));
  console.log('Header/menu prototype comparisons and popup paths passed in light and dark');
} finally { await browser.close(); await new Promise(done => server.close(done)); }
