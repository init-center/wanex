import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildNode } from "../../../../scripts/toolchain/node-build.mjs";
import { resolveWorkspaceElectronExecutable } from "../../scripts/electron-runtime.mjs";

const root = process.cwd();
const out = resolve(process.argv[2] ?? "target/1988-archive-delete");
await mkdir(out, { recursive: true });
const run = await mkdtemp(join(tmpdir(), "wanex-archive-"));
const { _electron, expect } = createRequire(new URL("../../package.json", import.meta.url))("@playwright/test");
const service = join(root, "target/debug/wanex-system-service");
const env = { ...process.env, HOME: run, WANEX_ARCHIVE_ACCEPTANCE: run, WANEX_ARCHIVE_SERVICE: service };
delete env.ELECTRON_RUN_AS_NODE;
const evidence = { errors: [], screenshots: [], windows: [], reopened: false };

async function launch(reopen) {
  const application = await _electron.launch({
    executablePath: resolveWorkspaceElectronExecutable(),
    args: [join(out, "main.cjs"), "--enable-logging"],
    env: { ...env, WANEX_ARCHIVE_REOPEN: reopen ? "1" : "0" },
    timeout: 30000,
  });
  application.process().stderr?.on("data", bytes => process.stderr.write(bytes));
  return application;
}

async function openArchive(page) {
  if (await page.locator('[data-ui-action="open-conversations"]').isVisible()) await page.locator('[data-ui-action="open-conversations"]').click();
  await page.locator('[data-ui-action="open-settings"]').click();
  if (await page.locator('[data-ui-settings-navigation-open]').isVisible()) await page.locator('[data-ui-settings-navigation-open]').click();
  await page.locator('[data-ui-settings-nav="archived"]').click();
}

async function capture(page, name) {
  await page.screenshot({ path: join(out, name + ".png"), animations: "disabled" });
  evidence.screenshots.push(name);
}

const physical = (resource) => join(run, "store", "files", resource.path);
const selector = (action, id) => `[data-ui-archive-${action}="${id}"]`;
let application;
try {
  await buildNode({ cwd: root, entry: { main: resolve("apps/desktop/acceptance/lunar/archived-delete-main.ts") },
    outDir: out, format: "cjs", target: "es2022", entryFileNames: "[name].cjs", external: ["electron"] });
  application = await launch(false);
  const page = await application.firstWindow({ timeout: 30000 });
  page.on("pageerror", error => evidence.errors.push(error.message));
  const [deleted, restored] = await application.evaluate(() => globalThis.__archiveAcceptance.seed);
  const [exclusive, shared] = deleted.resources;
  assert.equal(await readFile(physical(exclusive), "utf8"), "exclusive attachment");
  assert.equal(await readFile(physical(shared), "utf8"), "shared attachment");

  await openArchive(page);
  const trash = page.locator(selector("delete", deleted.id));
  const dialog = page.locator('[data-ui-settings-confirmation="archived-conversation"]');
  const cancel = dialog.getByRole("button", { name: "取消", exact: true });
  const confirm = dialog.getByRole("button", { name: "永久删除", exact: true });
  await expect(page.locator(selector("restore", deleted.id))).toBeVisible();
  await expect(page.locator(selector("restore", restored.id))).toBeVisible();
  await expect(page.locator('[data-ui-archived-sessions] li')).toHaveCount(2);
  await capture(page, "archive-desktop");
  await trash.focus();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  await expect(dialog).toContainText("历史记录 Alpha");
  await capture(page, "confirmation-desktop");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trash).toBeFocused();
  assert.equal(await readFile(physical(exclusive), "utf8"), "exclusive attachment");

  await application.evaluate(() => globalThis.__archiveAcceptance.window.setContentSize(390, 680));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(390);
  const touch = await page.context().newCDPSession(page);
  await touch.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(() => trash.evaluate(node => ({ coarse: matchMedia("(pointer: coarse)").matches, width: node.getBoundingClientRect().width }))).toEqual({ coarse: true, width: 44 });
  await capture(page, "archive-narrow");
  const bounds = await trash.boundingBox();
  assert.ok(bounds);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(cancel).toBeFocused();
  await capture(page, "confirmation-narrow");
  // Force the file phase to fail after the database commit. The settings
  // dialog retains the exact retry target even after the archive refresh.
  await rm(physical(exclusive));
  await mkdir(physical(exclusive));
  await confirm.click();
  await expect(trash).toHaveCount(0);
  await expect(dialog.getByRole("alert")).toContainText("未能确认删除");
  await rm(physical(exclusive), { recursive: true });
  await writeFile(physical(exclusive), "exclusive attachment");
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await assert.rejects(stat(physical(exclusive)), { code: "ENOENT" });
  assert.equal(await readFile(physical(shared), "utf8"), "shared attachment");
  await expect(page.locator(selector("restore", restored.id))).toBeVisible();
  await page.locator(selector("restore", restored.id)).click();
  await expect(page.locator(selector("restore", restored.id))).toHaveCount(0);
  evidence.windows.push(await application.evaluate(() => globalThis.__archiveAcceptance.evidence));
  await application.close();

  application = await launch(true);
  const restarted = await application.firstWindow({ timeout: 30000 });
  restarted.on("pageerror", error => evidence.errors.push(error.message));
  await openArchive(restarted);
  await expect(restarted.locator('[data-ui-archived-settings]')).toContainText("没有已归档的对话");
  const db = new DatabaseSync(join(run, "store", "state.db"), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT id FROM session WHERE id = ?").get(deleted.id), undefined);
    assert.equal(db.prepare("SELECT id FROM session_message WHERE session_id = ?").get(deleted.id), undefined);
    assert.equal(db.prepare("SELECT id FROM resource WHERE id = ?").get(exclusive.id), undefined);
    assert.equal(db.prepare("SELECT status FROM session WHERE id = ?").get(restored.id).status, "active");
    assert.equal(db.prepare("SELECT id FROM resource WHERE id = ?").get(shared.id).id, shared.id);
  } finally { db.close(); }
  evidence.windows.push(await application.evaluate(() => globalThis.__archiveAcceptance.evidence));
  evidence.reopened = true;
  assert.deepEqual(evidence.errors, []);
  for (const window of evidence.windows) assert.deepEqual(window, { shown: 0, focused: 0, external: [] });
  await writeFile(join(out, "evidence.json"), JSON.stringify(evidence, null, 2) + "\n");
  console.log("Archived deletion passed in hidden Electron with the local Host and System Service.");
} finally {
  await application?.close().catch(() => {});
  await rm(run, { recursive: true, force: true });
}
