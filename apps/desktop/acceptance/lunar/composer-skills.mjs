import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const out = resolve(process.argv[2] ?? "target/2016-composer-skills/desktop");
await mkdir(out, { recursive: true });
await buildNode({ entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"] });
const run = await mkdtemp(join(tmpdir(), "wanex-composer-skills-"));
const sample = join(run, "skills", "review-notes");
await mkdir(sample, { recursive: true });
const marker = "Unique selected skill instruction 2016";
await writeFile(join(sample, "SKILL.md"), `---\nname: review-notes\ndescription: Review the notes\n---\n${marker}\n`);
const observations = [];
const errors = [];
let held;
const server = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  const { messages } = JSON.parse(body);
  const system = messages.filter(m => m.role === "system").map(m => m.content).join("\n");
  const user = JSON.stringify(messages.findLast(m => m.role === "user")?.content);
  const member = system.match(/"self":\{[^}]*"name":"(lead|reviewer)"/u)?.[1];
  const auxiliary = system.includes("Classify how") || system.includes("Name the user's conversation") || system.includes("predict");
  const summary = user.includes("[Quoted conversation source]");
  observations.push({ member, skill: system.includes(marker), summary, auxiliary, user: user?.slice(-140) });
  const answer = system.includes("Classify how") ? '{"style":"parallel"}' : auxiliary ? '{"title":"验收"}' :
    summary ? "Earlier test notes recorded." : member ? `Reply from ${member}.` :
    user.includes("History") ? "History saved. " + "Recorded historical detail. ".repeat(1600) : "Ordinary answer.";
  res.writeHead(200, { "content-type": "text/event-stream" });
  if (member && user.includes("hold-round")) { held = res; res.flushHeaders(); return; }
  res.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content: answer }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 4000, completion_tokens: 100, total_tokens: 4100 } })}\n\ndata: [DONE]\n\n`);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
let app, page;
try {
  const env = { ...process.env, WANEX_TEAM_RECOVERY_DIR: run, WANEX_TEAM_RECOVERY_SEED: "1", WANEX_COMPOSER_SKILLS: "1",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"), WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${server.address().port}/v1` };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env });
  page = await app.firstWindow();
  page.on("pageerror", e => errors.push(e.message));
  await prepareAcceptancePage(page);
  await expect(page.locator('textarea[name="team-message"]')).toBeVisible();
  await page.locator('[data-ui-action="new-conversation"]').click();
  const ordinary = page.locator('[data-ui-composer] textarea[name="text"]');
  const option = slug => page.getByRole("option").filter({ hasText: slug });
  const menu = page.locator("[data-ui-composer-commands]");
  await ordinary.fill("/");
  const actions = menu.getByRole("group", { name: "命令", exact: true });
  const skills = menu.getByRole("group", { name: "技能", exact: true });
  await expect(actions.getByRole("option").first()).toBeVisible();
  await expect(skills.getByRole("option", { name: /review-notes/u })).toBeVisible();
  await page.screenshot({ path: join(out, "grouped-menu.png") });
  for (let i = await actions.getByRole("option").count(); i > 0; i--) await ordinary.press("ArrowDown");
  await expect(skills.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await ordinary.press("ArrowUp");
  await expect(actions.getByRole("option").last()).toHaveAttribute("aria-selected", "true");
  await ordinary.fill("Please check /review");
  await expect(option("/review-notes")).toBeVisible();
  await expect(menu.getByRole("group")).toHaveCount(0);
  await page.screenshot({ path: join(out, "skills.png") });
  await ordinary.press("Enter");
  await expect(ordinary).toHaveValue("Please check ");
  await expect(page.getByRole("button", { name: "移除 review-notes" })).toBeVisible();
  await ordinary.press("Enter");
  await expect.poll(() => observations.some(o => o.skill && !o.member && !o.auxiliary)).toBe(true);
  await expect(page.getByText("Ordinary answer.", { exact: true }).first()).toBeVisible();
  await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  for (let i = 1; i <= 5; i++) {
    await ordinary.fill("History " + i);
    await ordinary.press("Enter");
    await expect(page.locator("[data-ui-assistant-response]").filter({ hasText: "History saved." })).toHaveCount(i);
    await expect(page.locator("[data-ui-assistant-shell]")).toHaveAttribute("data-ui-conversation-state", "succeeded");
  }
  await ordinary.fill("/compact");
  await expect(option("/compact")).toBeVisible();
  await ordinary.press("Enter");
  await expect.poll(() => observations.filter(o => o.summary).length).toBe(1);
  await ordinary.fill("/new");
  await expect(option("/new")).toBeVisible();
  await ordinary.press("Enter");
  await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();
  await page.locator("[data-ui-team-row]").filter({ hasText: "恢复验收群组" }).click();
  const team = page.locator('textarea[name="team-message"]');
  await team.fill("/review");
  await expect(option("/review-notes")).toHaveCount(1);
  await team.press("Enter");
  await expect(page.getByRole("option").filter({ hasText: "reviewer" })).toBeVisible();
  await expect(menu.getByRole("group")).toHaveCount(0);
  await page.screenshot({ path: join(out, "group-member-picker.png") });
  await team.press("Escape");
  await expect(team).toHaveValue("/review");
  await team.fill("/review-n");
  await team.press("Enter");
  await page.getByRole("option").filter({ hasText: "reviewer" }).click();
  await expect(team).toHaveValue("@reviewer ");
  await page.getByRole("button", { name: "移除 review-notes" }).click();
  await team.fill("@reviewer /review");
  await expect(option("/review-notes")).toHaveCount(1);
  await team.press("Enter");
  await team.press("End");
  await team.pressSequentially("@lead compare notes");
  await team.press("Enter");
  await expect.poll(() => observations.filter(o => o.member && !o.auxiliary).length).toBe(2);
  assert.deepEqual(observations.filter(o => o.member && !o.auxiliary).map(o => [o.member, o.skill]).sort(),
    [["lead", false], ["reviewer", true]]);
  const send = page.locator('[data-ui-team-composer] button[type="submit"]');
  await team.fill("@lead hold-round");
  await expect(send).toBeEnabled();
  await send.click();
  await expect.poll(() => !!held).toBe(true);
  await team.fill("/stop");
  await expect(option("/stop")).toBeVisible();
  await expect(menu.getByRole("group")).toHaveCount(0);
  await team.press("Enter");
  await expect(page.locator('[data-ui-team-round-status="running"]')).toHaveCount(0);
  assert.equal(observations.some(o => o.user?.includes("/stop")), false);
  const windows = await app.evaluate(() => globalThis.__teamRecoveryEvidence);
  assert.deepEqual(windows, { shown: 0, focused: 0 });
  assert.deepEqual(errors, []);
  await writeFile(join(out, "evidence.json"), JSON.stringify({ windows, errors, observations }, null, 2));
  console.log("Electron verified ordinary skill binding, compaction, new chat, exact group member skill and stop.");
} catch (error) {
  console.error(observations, errors, await page?.locator("body").innerText().then(s => s.slice(-1800)).catch(() => ""));
  throw error;
} finally {
  held?.destroy();
  await app?.close();
  server.closeAllConnections();
  await new Promise(done => server.close(done));
  await rm(run, { recursive: true, force: true });
}
