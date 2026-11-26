import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire, stripTypeScriptTypes } from "node:module";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { buildBrowser } from "../../../../scripts/toolchain/browser-build.mjs";

// Controlled application Client, actual renderer/CSS and browser events. No
// model, user profile, native foreground, or filesystem mutation acceptance.
const out = resolve(process.argv[2] ?? "target/lunar-settings/group-mentions");
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve("apps/desktop/acceptance/lunar/entry.tsx"), outDir: out, fileName: "app.js", format: "es" });
const source = await readFile("packages/assistant-ui/test/client-renderer.test.tsx", "utf8");
const baseSource = source.slice(source.indexOf("function baseSnapshot()"), source.indexOf("\nfunction scheduleSnapshot()"));
const teamSource = source.slice(source.indexOf("function teamSnapshot("), source.indexOf("\nfunction commandPaletteSnapshot()"));
const assistants = ["reviewer", "writer"].map(id => ({ id: `asst_${id}`, name: "Ada", revision: 1, description: id, identity: "", workingRules: "", archived: false, avatarId: id === "writer" ? "ada" : "pearl", access: "read_only" }));
const make = new Function(stripTypeScriptTypes(baseSource + "\nconst teamAssistants = " + JSON.stringify(assistants) + ";\n" + teamSource) + ";return teamSnapshot({ secondAgent: true });");
let active;
const server = createServer(async (req, res) => {
  const name = req.url.split("?")[0];
  if (name === "/fixture.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(active)); }
  if (name === "/assistants.json" || name === "/resources.json") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify(name === "/resources.json" ? {} : assistants)); }
  if (["/app.js", "/app.css"].includes(name)) { res.setHeader("Content-Type", name.endsWith("css") ? "text/css" : "application/javascript"); return res.end(await readFile(join(out, name.slice(1)))); }
  res.setHeader("Content-Security-Policy", "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'");
  res.setHeader("Content-Type", "text/html");
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve("apps/desktop/package.json"))("@playwright/test");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const evidence = { configurations: [], errors: [], external: [], captures: [] };
try {
  for (const cfg of [
    { width: 1440, mode: "light", locale: "en", motion: "full" },
    { width: 390, mode: "light", locale: "zh-CN", motion: "full" },
    { width: 390, mode: "dark", locale: "zh-CN", motion: "reduce" },
  ]) {
    active = make();
    const preferences = { theme: cfg.mode, language: cfg.locale, motion: cfg.motion };
    active.status.value.state.preferences = preferences;
    active.settings = { ok: false };
    Object.assign(active.view, preferences);
    active.team.page.assistants = assistants;
    active.team.page.participants.filter(x => x.kind === "agent").forEach(x => { x.displayName = "Ada"; });
    active.team.page.messages[0].content[0] = { type: "text", partId: "user-text", text: "@Ada compare", mentions: [{ start: 0, end: 4, participantId: "participant_specialist", displayName: "Ada" }] };
    const context = await browser.newContext({ viewport: { width: cfg.width, height: 900 }, reducedMotion: cfg.motion === "reduce" ? "reduce" : "no-preference" });
    const page = await context.newPage();
    page.on("pageerror", error => evidence.errors.push(error.message));
    page.on("request", req => { if (!req.url().startsWith(origin)) evidence.external.push(req.url()); });
    await page.goto(origin);
    const input = page.locator('textarea[name="team-message"]');
    await expect(input).toBeEnabled();
    await expect(page.locator('[data-mention-participant="participant_specialist"]')).toHaveText("@Ada");
    await input.fill("@Ad"); await input.press("ArrowDown");
    const menu = page.locator('[data-ui-team-mentions]');
    await expect(menu).toBeVisible();
    await expect(menu.locator('[role="option"]')).toHaveCount(2);
    await expect.poll(() => menu.evaluate(node => Math.round(node.getBoundingClientRect().width))).toBe(240);
    const avatar = menu.locator('[data-ui-avatar]').first();
    assert.equal(await avatar.evaluate(node => Math.round(node.getBoundingClientRect().width)), 24);
    await input.press("Tab");
    await expect(input).toHaveValue("@Ada ");
    await input.press("End"); await input.pressSequentially("@Ad");
    await input.press("Enter");
    await expect(input).toHaveValue("@Ada @Ada ");
    await page.evaluate(snapshot => window.__lunarRespondActions("submit-team-round", [{ ok: false, action: "submit-team-round", snapshot }]), active);
    await input.press("Enter");
    await expect(input).toBeEnabled();
    const calls = await page.evaluate(() => window.__lunarActions.filter(x => x.type === "submit-team-round"));
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0].input.targetParticipantIds, ["participant_specialist", "participant_reviewer"]);
    assert.deepEqual(calls[0].input.mentions.map(x => [x.start, x.end, x.participantId]), [[0, 4, "participant_specialist"], [5, 9, "participant_reviewer"]]);
    await expect(input).toHaveValue("@Ada @Ada ");
    // Composition keydowns must neither select a candidate nor submit a round.
    await input.fill("@Ad");
    await input.dispatchEvent("compositionstart");
    await input.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
    await expect(input).toHaveValue("@Ad");
    await input.dispatchEvent("compositionend");
    await input.press("Escape"); await expect(menu).toHaveCount(0);
    await input.fill("@Ad"); await input.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.evaluate(() => {
      for (const animation of document.getAnimations()) {
        if (animation.effect?.getTiming().iterations !== Infinity) animation.finish();
      }
      return new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const name = `${cfg.locale}-${cfg.mode}-${cfg.width}`;
    await page.screenshot({ path: join(out, `${name}.png`) }); evidence.captures.push(name);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    evidence.configurations.push({ ...cfg, calls: calls.length });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.external, []);
} finally {
  await writeFile(join(out, "evidence.json"), JSON.stringify(evidence, null, 2));
  await browser.close(); await new Promise(done => server.close(done));
}
