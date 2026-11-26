import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { _electron, expect } from "@playwright/test";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";
import { prepareAcceptancePage } from "../session.mjs";

const out = resolve(process.argv[2] ?? "target/2025-schedule/electron");
await mkdir(out, { recursive: true });
await buildNode({ entry: { main: "apps/desktop/acceptance/lunar/team-recovery-main.ts" },
  outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"] });
const profile = await mkdtemp(join(tmpdir(), "wanex-schedule-editor-"));
const env = { ...process.env, WANEX_TEAM_RECOVERY_DIR: profile, WANEX_TEAM_RECOVERY_SEED: "0",
  WANEX_TEAM_RECOVERY_SERVICE: resolve("target/debug/wanex-system-service"), WANEX_TEAM_RECOVERY_PROVIDER: "http://127.0.0.1:1/v1" };
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  const launch = async () => {
    app = await _electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, "main.cjs")], env });
    const page = await app.firstWindow();
    await prepareAcceptancePage(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.locator('[data-ui-action="open-settings"]').click();
    await page.locator('[data-ui-settings-nav="schedules"]').click();
    return page;
  };
  let page = await launch();
  const choose = async (field, value) => {
    await page.locator(`[data-ui-select="${field}"]`).click();
    await page.locator(`[role="option"][data-ui-select-option="${value}"]`).click();
  };
  await page.locator('[data-ui-schedule-create]').click();
  const title = '每周摘要';
  await page.locator('[name="title"]').fill(title);
  await page.locator('[name="prompt"]').fill('整理本周事项');
  await choose("frequency", "once");
  await page.getByRole("button", { name: "选择日期" }).click();
  await page.getByRole("button", { name: "下个月" }).click();
  await page.getByRole("button", { name: /^\d{4}-\d{2}-15$/ }).click();
  await choose("frequency", "calendarWeek");
  await page.locator('[name="weekStart"]').fill("2035-01-01");
  await page.getByRole("button", { name: "周五", exact: true }).click();
  await page.locator('[name="scheduleTime"]').fill("17:59");
  await expect(page.locator("[data-ui-schedule-preview]")).toContainText("17:59");
  await expect(page.locator("[data-ui-select-popup]:visible")).toHaveCount(0);
  await page.locator("[data-ui-schedule-form]").screenshot({ path: join(out, "weekly.png"), animations: "disabled", scale: "css" });
  // A future anchor keeps the isolated fixture dormant.
  await page.locator('[data-ui-schedule-form] button[type="submit"]').click();
  await expect(page.locator("[data-ui-schedule]")).toContainText("周一、周五 17:59");
  await app.close(); app = undefined;
  page = await launch();
  await page.locator("[data-ui-schedule-menu]").click();
  await page.locator("[data-ui-schedule-edit]").click();
  await expect(page.locator('[data-ui-select="frequency"]')).toHaveText("自定义重复");
  await expect(page.getByRole("button", { name: "周五", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('[name="scheduleTime"]')).toHaveValue("17:59");
  await expect(page.locator('[name="weekStart"]')).toHaveValue("2035-01-01");
  await expect(page.locator("[data-ui-schedule-preview] li")).toHaveCount(3);
  await page.locator("[data-ui-rule-mode]").click();
  const expression = "5 7 8 1 1 *";
  await page.locator('[name="cronExpression"]').fill(expression);
  await page.locator('[data-ui-schedule-form] button[type="submit"]').click();
  await page.locator("[data-ui-schedule-menu]").click(); await page.locator("[data-ui-schedule-edit]").click();
  await expect(page.locator('[name="cronExpression"]')).toHaveValue(expression);
  assert.deepEqual(await app.evaluate(() => globalThis.__teamRecoveryEvidence), { shown: 0, focused: 0 });
  console.log("Hidden Electron: date selection, 17:59 multi-weekday rule, SQLite save, restart, advanced-rule round trip passed.");
} finally {
  if (app) await app.close();
  await rm(profile, { recursive: true, force: true });
}
