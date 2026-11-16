import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

export async function checkMotion({ browser, url, snapshot, out, errors, requests }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, reducedMotion: "no-preference" });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => { if (!request.url().startsWith(url)) requests.push(request.url()); });
  const next = structuredClone(snapshot);
  Object.assign(next.view, { theme: "light", palette: "moon", motion: "full" });
  Object.assign(next.status.value.state.preferences, { theme: "light", palette: "moon", motion: "full" });
  next.settings.value.renderer.preferences = next.status.value.state.preferences;
  try {
    await page.goto(url);
    await page.locator("[data-ui-composer] textarea").waitFor();
    await page.evaluate(next => window.__lunarPublishSnapshot(next), next);
    await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]')?.getAttribute("data-theme") === "light");
    const composer = page.locator("[data-ui-composer] textarea");
    await composer.fill("保留这个尚未发送的草稿");
    await composer.focus();
    const themeToggle = page.locator('[data-ui-action="toggle-theme"]');
    await themeToggle.focus();
    const origin = await themeToggle.boundingBox();
    await themeToggle.press('Enter');
    await page.waitForFunction(() => document.documentElement.dataset.lunarThemeTransition === "close");
    const themeOrigin = await page.evaluate(() => ["x", "y"].map(name => parseFloat(document.documentElement.style.getPropertyValue(`--lunar-theme-${name}`))));
    assert.ok(Math.abs(themeOrigin[0] - origin.x - origin.width / 2) < 1);
    assert.ok(Math.abs(themeOrigin[1] - origin.y - origin.height / 2) < 1);
    await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]').dataset.theme === "dark" && !document.documentElement.dataset.lunarThemeTransition);
    await themeToggle.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]').dataset.theme === "light" && !document.documentElement.dataset.lunarThemeTransition);
    assert.equal(await themeToggle.evaluate(node => node === document.activeElement), true);
    assert.equal(await composer.inputValue(), "保留这个尚未发送的草稿");
    const sidebarToggle = page.locator('[data-ui-action="toggle-sidebar"]');
    await sidebarToggle.focus(); await sidebarToggle.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-ui-layout]')?.getAttribute('data-ui-sidebar-collapsed') === 'true');
    const layoutMotion = await page.locator('[data-ui-layout]').evaluate(node => node.getAnimations().map(animation => ({ property: animation.transitionProperty, duration: animation.effect.getTiming().duration })));
    assert.ok(layoutMotion.some(row => row.property === 'grid-template-columns' && row.duration === 460), JSON.stringify(layoutMotion));
    // Keyboard input reverses an in-flight transition without waiting for animation stability.
    await sidebarToggle.press('Enter');
    await page.waitForFunction(() => document.querySelector('[data-ui-layout]')?.getAttribute('data-ui-sidebar-collapsed') === 'false');
    const panelToggle = page.locator('[data-ui-action="open-results"]');
    await panelToggle.focus(); await panelToggle.press('Enter');
    await page.waitForFunction(() => !document.querySelector('[data-ui-workbench]').hidden);
    const panelMotion = await page.locator('[data-ui-workbench]').evaluate(node => node.getAnimations().map(animation => ({ property: animation.transitionProperty, duration: animation.effect.getTiming().duration })));
    assert.ok(panelMotion.some(row => row.property === 'translate' && row.duration === 460), JSON.stringify(panelMotion));
    await panelToggle.press('Enter');
    assert.equal(await page.locator('[data-ui-workbench]').evaluate(node => node.inert), true);
    await panelToggle.press('Enter');
    assert.equal(await page.locator('[data-ui-workbench]').evaluate(node => node.hidden || node.inert), false);
    await panelToggle.press('Enter');
    await page.locator('[data-ui-workbench]').waitFor({ state: 'hidden' });
    const sessionMenu = page.locator('[data-ui-session-menu-trigger="session_react"]');
    await sessionMenu.focus(); await sessionMenu.press('ArrowDown');
    // Entry stagger starts after Base UI has resolved the initial position.
    // Sampling while data-starting-style is present intentionally reads none.
    await page.waitForFunction(() => {
      const menu = document.querySelector('[data-ui-session-menu]');
      return menu && !menu.hasAttribute('data-starting-style');
    });
    const menuMotion = await page.locator('[data-ui-session-menu] [role="menuitem"]').first().evaluate(node => ({ border: getComputedStyle(node).borderTopWidth, animation: getComputedStyle(node).animationName }));
    assert.equal(menuMotion.border, '0px'); assert.match(menuMotion.animation, /menu-item-in/);
    await page.keyboard.press('Escape');
    await composer.focus();
    next.conversation.operation.statistics.totalTokens = 28100;
    next.conversation.operation.statistics.inputTokens = 25800;
    await page.evaluate(next => window.__lunarPublishSnapshot(next), next);
    await page.waitForFunction(() => document.querySelector('[data-ui-statistics-trigger="usage"]')?.textContent.includes("2.8"));
    assert.equal(await composer.inputValue(), "保留这个尚未发送的草稿");
    assert.equal(await composer.evaluate(node => node === document.activeElement), true);
    await page.waitForTimeout(500);
    const digits = await page.locator('[data-ui-conversation-statistics] [data-ui-rolling-value] [style]').evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node), pseudo = getComputedStyle(node, "::before");
      return { digit: Number(style.getPropertyValue("--digit")), height: node.getBoundingClientRect().height, line: parseFloat(style.lineHeight), translate: pseudo.translate, duration: pseudo.transitionDuration };
    }));
    assert.ok(digits.length > 3);
    for (const digit of digits) {
      assert.ok(digit.height >= 16 && Math.abs(digit.height - digit.line) < 0.5);
      assert.ok(parseFloat(digit.duration) > 0);
      const offset = Number(digit.translate.split(" ")[1]?.replace("px", "") ?? 0);
      assert.ok(Math.abs(offset + digit.digit * digit.line) < 0.5, JSON.stringify(digit));
    }
    await page.screenshot({ path: join(out, "motion-numbers.png") });
    await page.locator('[data-ui-action="open-settings"]').click();
    await page.locator('[data-ui-settings-nav="appearance"]').click();
    const mode = value => page.locator(`[data-ui-preference="theme"][data-ui-preference-value="${value}"]`);
    await mode("dark").click();
    await page.waitForFunction(() => document.documentElement.dataset.lunarThemeTransition === "close");
    await page.screenshot({ path: join(out, "motion-theme-close.png") });
    await mode("light").click();
    await mode("dark").click();
    await page.waitForFunction(() => document.querySelector('[data-ui-assistant-shell]')?.getAttribute("data-theme") === "dark" && !document.documentElement.dataset.lunarThemeTransition);
    await page.locator('[data-ui-preference="motion"][data-ui-preference-value="reduce"]').click();
    await mode("light").click();
    assert.equal(await page.locator('[data-ui-assistant-shell]').getAttribute("data-theme"), "light");
    assert.equal(await page.evaluate(() => document.documentElement.dataset.lunarThemeTransition), undefined);
    await page.locator('[data-ui-action="close-settings"]').click();
    const reduced = await page.locator('[data-ui-rolling-value] [style]').first().evaluate(node => getComputedStyle(node, "::before").transitionDuration);
    assert.ok(parseFloat(reduced) < 0.001);
    assert.equal(await composer.inputValue(), "保留这个尚未发送的草稿");
    await page.screenshot({ path: join(out, "motion-reduced.png") });
    await writeFile(join(out, "motion.json"), JSON.stringify({ normal: true, reversal: true, reduced, draftPreserved: true, digits, layoutMotion, panelMotion, menuMotion }, null, 2));
  } finally { await context.close(); }
}
