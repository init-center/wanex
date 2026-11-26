import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile, symlink, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { buildNode } from '../../../../scripts/toolchain/node-build.mjs';
import { resolveWorkspaceElectronExecutable } from '../../scripts/electron-runtime.mjs';

const out = resolve(process.argv[2] ?? 'target/1996-user-skills/electron');
await mkdir(out, { recursive: true });
const run = await mkdtemp(join(tmpdir(), 'wanex-user-skills-'));
const { _electron, expect } = createRequire(new URL('../../package.json', import.meta.url))('@playwright/test');
const env = { ...process.env, HOME: run, WANEX_SKILL_ACCEPTANCE: run, WANEX_SKILL_SERVICE: resolve('target/debug/wanex-system-service') };
delete env.ELECTRON_RUN_AS_NODE;
let application;
const errors = [], evidence = [];
async function launch() {
  application = await _electron.launch({ executablePath: resolveWorkspaceElectronExecutable(), args: [join(out, 'main.cjs')], env, timeout: 60000 });
  application.process().stderr.on('data', bytes => process.stderr.write(bytes));
  const page = await application.firstWindow({ timeout: 60000 });
  page.on('pageerror', error => errors.push(error.message));
  await page.locator('[data-ui-action="open-settings"]').click();
  await page.locator('[data-ui-settings-nav="skills"]').click();
  return page;
}
async function stored() { return application.evaluate(async () => (await globalThis.__skillAcceptance.host.skillLibrary.list()).skills); }
async function record() {
  const state = await application.evaluate(() => globalThis.__skillAcceptance.evidence);
  assert.deepEqual(state, { shown: 0, focused: 0, external: [] }); evidence.push(state);
}
try {
  await buildNode({ cwd: process.cwd(), entry: { main: resolve('apps/desktop/acceptance/lunar/skill-sources-main.ts') }, outDir: out, format: 'cjs', target: 'es2022', entryFileNames: '[name].cjs', external: ['electron'] });
  const shared = join(run, '.agents/skills/shared-review');
  await mkdir(shared, { recursive: true });
  const original = '---\nname: shared-review\ndescription: 核对共享技能\nmetadata:\n  requires: { bins: [example-cli] }\n---\n核对文件内容与更改目的。\n';
  await writeFile(join(shared, 'SKILL.md'), original);
  await symlink(shared, join(run, '.agents/skills/alias'));
  let page = await launch();
  await expect(page.locator('[data-ui-skill-source="personal"] h3')).toHaveText('我的技能');
  await expect(page.locator('[data-ui-skill-row]')).toHaveCount(1);
  const first = (await stored())[0];
  assert.equal(first.name, 'shared-review'); assert.equal(first.scope, 'shared'); assert.equal(first.enabled, true);
  await page.locator(`[data-ui-skill-menu="${first.id}"]`).focus(); await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '停用', exact: true }).click();
  await expect(page.locator('[data-ui-skill-disabled]')).toHaveText('已停用');
  await expect.poll(async () => (await stored())[0].enabled).toBe(false);
  await record(); await application.close(); application = undefined;

  page = await launch();
  await expect(page.locator('[data-ui-skill-disabled]')).toHaveText('已停用');
  const reopened = (await stored())[0];
  assert.equal(reopened.id, first.id); assert.equal(reopened.enabled, false); assert.ok(reopened.revision > first.revision);
  await page.locator(`[data-ui-skill-id="${first.id}"]`).click();
  await expect(page.locator('[data-ui-skill-dialog]')).toContainText('核对文件内容与更改目的。');
  await page.keyboard.press('Escape');
  await page.locator(`[data-ui-skill-menu="${first.id}"]`).click();
  await expect(page.getByRole('menuitem', { name: '启用', exact: true })).toBeVisible();
  await page.screenshot({ path: join(out, 'persisted-menu.png'), animations: 'disabled' });
  await expect(page.getByRole('menuitem', { name: '移除技能', exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: '启用', exact: true }).click();
  await expect(page.locator('[data-ui-skill-disabled]')).toHaveCount(0);
  await expect.poll(async () => (await stored())[0].enabled).toBe(true);
  assert.equal(await readFile(join(shared, 'SKILL.md'), 'utf8'), original);
  await record(); assert.deepEqual(errors, []);
  await writeFile(join(out, 'evidence.json'), JSON.stringify({ evidence, first, reopened, errors, sourceUnmodified: true }, null, 2));
  console.log('Hidden Electron: real Host/native shared discovery, symlink dedup, disable, process restart, detail and enable passed; zero show/focus/external requests.');
} finally { await application?.close(); await rm(run, { recursive: true, force: true }); }
