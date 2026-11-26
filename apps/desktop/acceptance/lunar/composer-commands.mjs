import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron as electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const output = resolve(process.argv[2] ?? "target/2015-composer-commands/desktop");
await mkdir(output, { recursive: true });
await buildNode({
  entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: output, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"],
});

let providerRequests = 0;
const server = createServer((_request, response) => {
  providerRequests++;
  response.writeHead(500).end();
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const profile = await mkdtemp(join(tmpdir(), "wanex-composer-commands-"));
let app;
try {
  const env = {
    ...process.env,
    WANEX_TEAM_RECOVERY_DIR: profile,
    WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"),
    WANEX_TEAM_RECOVERY_PROVIDER: `http://127.0.0.1:${server.address().port}/v1`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(output, "main.cjs")], env });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await prepareAcceptancePage(page);
  const composer = page.locator("[data-ui-composer] textarea");
  const commands = page.getByRole("listbox", { name: "对话命令" });
  await composer.press("/");
  await expect(commands.getByRole("option")).toHaveCount(2);
  await expect(composer).toBeFocused();
  await composer.press("Enter");
  await expect(page.locator("[data-ui-plan-mode]")).toBeVisible();
  await composer.press("/");
  await expect(commands.getByText("退出计划模式")).toBeVisible();
  await composer.press("Enter");
  await expect(page.locator("[data-ui-plan-mode]")).toHaveCount(0);

  await composer.press("/");
  await composer.press("g");
  await composer.press("o");
  await expect(commands.getByRole("option")).toHaveCount(1);
  await composer.press("Enter");
  await expect(page.locator('[data-ui-composer-mode="goal"]')).toBeVisible();
  await expect(composer).toBeFocused();
  await composer.fill("这是一份目标草稿");

  await composer.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
  const search = page.locator("[data-ui-command-search]");
  await expect(search).toBeFocused();
  await expect(page.locator('[data-ui-command="assistant.status"]')).toHaveCount(0);
  await search.fill("状态");
  await expect(page.locator("[data-ui-command-palette]").getByRole("option")).toHaveCount(0);
  await search.fill("设置");
  await search.press("Enter");
  await expect(page.locator("[data-ui-settings-panel]")).toBeVisible();
  await page.locator('[data-ui-action="close-settings"]').click();
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue("这是一份目标草稿");

  const windows = await app.evaluate(() => globalThis.__teamRecoveryEvidence);
  assert.deepEqual(windows, { shown: 0, focused: 0 });
  assert.deepEqual(errors, []);
  assert.equal(providerRequests, 0);
  await writeFile(join(output, "evidence.json"), JSON.stringify({ passed: true, windows, errors, providerRequests }, null, 2));
  console.log("Hidden Electron verified inline plan and goal commands, global Settings, and draft restoration.");
} finally {
  await app?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true });
}
