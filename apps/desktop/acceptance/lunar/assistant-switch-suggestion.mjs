import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const output = resolve(process.argv[2] ?? "target/2014-suggestion-switch/desktop");
await mkdir(output, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: output, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
});
const generic = "把方案整理成实施步骤";
const bound = "请从你暂停的那一步继续执行";
const requests = [];
const server = createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const system = JSON.stringify(body.messages.filter(message => message.role === "system"));
  const prediction = system.includes("Predict at most one short message");
  const title = system.includes("Name the user's conversation");
  requests.push(title ? "title" : prediction ? "prediction" : "conversation");
  const content = title ? '{"title":"切换智能体验收"}'
    : prediction ? JSON.stringify(JSON.stringify(body.messages).includes("暂停执行")
      ? { suggestion: bound, assistantBound: true } : { suggestion: generic })
    : "可以按目标拆分并逐步验证。";
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.end(`data: ${JSON.stringify({ choices: [{ delta: { role: "assistant", content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const profile = await mkdtemp(join(tmpdir(), "wanex-suggestion-switch-"));
let app;
try {
  const env = {
    ...process.env, WANEX_TEAM_RECOVERY_DIR: profile, WANEX_TEAM_RECOVERY_SEED: "1",
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${server.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(output, "main.cjs")], env, timeout: 30_000 });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await prepareAcceptancePage(page);
  await page.locator('[data-ui-action="open-settings"]').click();
  await page.locator('[data-ui-settings-nav="general"]').click();
  const toggle = page.locator('input[name="composerPredictions"]');
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.locator('[data-ui-action="close-settings"]').click();
  await page.locator('[data-ui-action="new-conversation"]').click();
  await expect(page.locator("[data-ui-empty-stage]")).toBeVisible();

  const input = page.locator('[data-ui-composer] textarea[name="text"]');
  const selector = page.locator("[data-ui-assistant-selector]");
  const hint = page.locator("[data-ui-composer-prediction]");
  const predictions = () => requests.filter(kind => kind === "prediction").length;
  async function send(text) {
    await input.fill(text);
    await page.getByRole("button", { name: "发送消息", exact: true }).click();
  }
  async function select(id, name) {
    await selector.click();
    await page.locator(`[data-ui-assistant-option="${id}"]`).click();
    await expect(selector).toContainText(name);
  }

  await send("请给出一个方案");
  await expect(input).toHaveAttribute("placeholder", generic);
  await select("asst_reviewer", "reviewer");
  await expect(input).toHaveAttribute("placeholder", generic);
  await expect(input).toHaveValue("");
  await input.focus();
  await input.press("Tab");
  await expect(input).toHaveValue(generic);
  assert.equal(predictions(), 1);
  assert.equal(requests.filter(kind => kind === "conversation").length, 1);

  await send("暂停执行");
  await expect(input).toHaveAttribute("placeholder", bound);
  await select("asst_lead", "lead");
  await expect(hint).toHaveCount(0);
  await select("asst_reviewer", "reviewer");
  await expect(input).toHaveAttribute("placeholder", bound);
  assert.equal(predictions(), 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  await writeFile(join(output, "evidence.json"), JSON.stringify({ passed: true, requests, errors }, null, 2));
  console.log("Hidden Electron verified continued suggestion visibility and assistant-dependent suppression.");
} finally {
  await app?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
