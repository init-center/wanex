import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const out = resolve(process.argv[2] ?? "target/2018-lunar-home");
const reference = pathToFileURL(resolve(process.argv[3] ??
  "../../study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html"));
const sizes = [[1440, 900], [1100, 800], [390, 844]];
const geometry = {};
await mkdir(out, { recursive: true });
await buildNode({ entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"] });
const profile = await mkdtemp(join(tmpdir(), "wanex-home-"));
await mkdir(join(profile, "sample-folder"));
let requests = 0;
const server = createServer((_request, response) => {
  requests++;
  const event = { choices: [{ delta: { role: "assistant", content: "Home workflow fixture response." }, finish_reason: null }] };
  const end = { choices: [{ delta: {}, finish_reason: "stop" }] };
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify(event)}\n\ndata: ${JSON.stringify(end)}\n\ndata: [DONE]\n\n`);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
let app;
try {
  const env = { ...process.env, WANEX_HOME_FIXTURE: "1", WANEX_TEAM_RECOVERY_DIR: profile,
    WANEX_COMPOSER_SKILLS: "1", WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${server.address().port}/v1` };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env });
  const page = await app.firstWindow();
  await prepareAcceptancePage(page);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  async function viewport(width, height) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await page.emulateMedia({ reducedMotion: "reduce" });
  }
  const card = kind => page.locator(`[data-ui-home-action="${kind}"]`);
  async function capture(kind, width) {
    const selectors = kind === "current" ? ["[data-ui-empty-stage] [data-ui-moon]", "[data-ui-empty-stage] h2",
      "[data-ui-composer-surface]", "[data-ui-quick-starts]", "[data-ui-home-action]"] :
      [".hello .moon", "#greeting", "#composer", "#suggest", "#suggest button"];
    await page.locator(selectors[0]).waitFor();
    await page.evaluate(async () => { await document.fonts.ready; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); });
    const metrics = await page.evaluate(selectors => {
      function box(el) {
        const b = el.getBoundingClientRect();
        return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
      }
      const [moon, title, composer, cards, card] = selectors.map(s => document.querySelector(s));
      return { moon: box(moon), title: box(title), composer: box(composer), cards: box(cards), card: box(card),
        columns: getComputedStyle(cards).gridTemplateColumns.split(" ").length,
        overflow: document.documentElement.scrollWidth > innerWidth };
    }, selectors);
    geometry[width] ??= {};
    geometry[width][kind] = metrics;
    await page.screenshot({ path: join(out, `${kind}-${width}.png`), animations: "disabled", scale: "css" });
  }
  for (const [w,h] of sizes) {
    await viewport(w,h);
    await expect(card("grant")).toBeVisible();
    await capture("current",w);
  }
  await viewport(390,480);
  const stage = page.locator("[data-ui-empty-stage]");
  await expect.poll(() => stage.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(card("goal")).toBeEnabled();
  await card("goal").scrollIntoViewIfNeeded();
  await expect(card("goal")).toBeInViewport();
  await viewport(390,844);
  const input = page.locator("[data-ui-composer] textarea");
  await card("plan").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("把 README 翻译成英文");
  await card("goal").click();
  await expect(page.locator("[data-ui-goal-mode]")).toBeVisible();
  await expect(input).toHaveValue("整理下载文件夹，按类型归档");
  await input.fill("保留我写的任务");
  await card("plan").click();
  await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
  await expect(input).toHaveValue("保留我写的任务");
  await card("grant").click();
  await expect(card("explain")).toContainText("sample-folder");
  await expect(input).toHaveValue("保留我写的任务");
  await card("explain").click();
  await expect(input).toHaveValue(/sample-folder/u);
  assert.equal(requests, 0, "preparing a task must never dispatch a model call");
  await card("plan").click();
  await input.fill("验收计划");
  await input.press("Enter");
  await expect(page.locator("[data-ui-assistant-response]").first()).toContainText("Home workflow fixture response.");
  await viewport(1440,900);
  await page.locator('[data-ui-action="new-conversation"]').click();
  await card("regrant").click();
  await expect(card("explain")).toContainText("sample-folder");
  await card("goal").click();
  await input.fill("验收目标");
  await input.press("Enter");
  await expect(page.locator("[data-ui-goal-progress]")).toContainText("验收目标");
  for (const [w,h] of sizes) {
    await viewport(w,h);
    await page.goto(reference.href + "?view=empty&quiet=1&theme=moon&mode=light&motion=reduce");
    await capture("reference",w);
  }
  await writeFile(join(out,"geometry.json"), JSON.stringify(geometry,null,2));
  for (const [w] of sizes) {
    const {current,reference} = geometry[w];
    assert.equal(current.columns, reference.columns);
    assert.equal(current.overflow, false);
    for (const part of ["moon","title","composer","cards","card"]) {
      for (const dim of ["x","y","w","h"]) {
        assert.ok(Math.abs(current[part][dim] - reference[part][dim]) <= 2,
          `${w} ${part}.${dim}: ${current[part][dim]} vs ${reference[part][dim]}`);
      }
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  console.log("Verified Lunar home geometry, keyboard, both workflows and native Host folder grants in hidden Electron.");
} finally {
  await app?.close();
  await new Promise(done => server.close(done));
  await rm(profile, {recursive:true,force:true});
}
