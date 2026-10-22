#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ui = resolve(root, 'packages/assistant-ui');
const requireUi = createRequire(resolve(ui, 'package.json'));
const { build } = requireUi('esbuild');
const ts = requireUi('typescript');
const { chromium } = createRequire(resolve(root, 'apps/desktop/package.json'))('@playwright/test');
const output = resolve(process.env.WANEX_PERMISSION_PROOF_OUTPUT ?? resolve(tmpdir(), 'wanex-permissions'));
await mkdir(output, { recursive: true });
const fixturePath = resolve(ui, 'test/client-renderer.test.tsx');
const source = ts.createSourceFile(fixturePath, await readFile(fixturePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const fixtures = `export ${source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'baseSnapshot').getText(source)}`;
const result = await build({ absWorkingDir: ui, entryPoints: { app: resolve(ui, 'acceptance/permissions/fixture.tsx') }, bundle: true, write: false, outdir: output, platform: 'browser', format: 'iife', target: 'es2022', plugins: [{ name: 'existing-pure-fixtures', setup(builder) {
  builder.onResolve({ filter: /\/fixture-source\.js$/ }, () => ({ path: 'fixtures', namespace: 'fixtures' }));
  builder.onLoad({ filter: /.*/, namespace: 'fixtures' }, () => ({ contents: fixtures, loader: 'tsx', resolveDir: dirname(fixturePath) }));
} }] });
const js = result.outputFiles.find(file => file.path.endsWith('/app.js')).text;
const css = result.outputFiles.find(file => file.path.endsWith('/app.css')).text;
const hostSource = await readFile(resolve(root, 'apps/assistant-host/src/web-host/response.ts'), 'utf8');
const host = await import(`data:text/javascript;base64,${Buffer.from(ts.transpileModule(hostSource, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText).toString('base64')}`);
const server = createServer((request, response) => {
  if (request.url.startsWith('/app.js')) host.sendJavascript(response, js);
  else if (request.url.startsWith('/app.css')) host.sendCss(response, css);
  else host.sendHtml(response, '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js" defer></script></body></html>');
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const receipt = { status: 'running', bundleSha256: createHash('sha256').update(js).digest('hex'), cases: [] };
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const width of [1440, 390]) for (const theme of ['light', 'dark']) for (const language of ['en', 'zh-CN']) {
    const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: theme, reducedMotion: 'reduce', hasTouch: width === 390 });
    await context.addInitScript(() => { window.proofCsp = []; document.addEventListener('securitypolicyviolation', event => window.proofCsp.push({ directive: event.effectiveDirective, source: event.sourceFile, line: event.lineNumber, blocked: event.blockedURI })); });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/?theme=${theme}&lang=${language}`);
    const trigger = page.locator('[data-ui-permission-selector]');
    const entry = page.locator('[data-ui-action="manage-workspace-folders"]');
    const panel = page.locator('[data-ui-permission-folders-menu]');
    const popup = page.locator('[data-ui-permission-menu]');
    await page.waitForFunction(() => document.querySelector('[data-ui-permission-selector]'));
    const initialCsp = await page.evaluate(() => window.proofCsp.slice());
    await trigger.click();
    await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-modes.png`) });
    assert.equal(await entry.evaluate(node => { const children = [...node.children].map(child => child.getBoundingClientRect()); return Math.max(...children.map(rect => rect.y + rect.height / 2)) - Math.min(...children.map(rect => rect.y + rect.height / 2)) < 1; }), true, 'Folder count and arrow stay inline');
    await entry.focus(); await page.keyboard.press('ArrowRight');
    await panel.waitFor();
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-ui-folder-back'));
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-folder-select') === 'grant_icon');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-folder-remove') === 'grant_icon');
    const bounds = await popup.boundingBox();
    assert(bounds.x >= 11 && bounds.x + bounds.width <= width - 11, 'Popup fits viewport');
    assert.equal(await page.locator('[role="menu"]').isVisible(), width > 640);
    await panel.getByText('Icon 4', { exact: true }).click();
    assert.deepEqual(await page.evaluate(() => window.permissionProof.ledger()), [], 'Folder name never changes access');
    const access = panel.locator('[data-ui-folder-grant="grant_downloads"] select');
    await access.focus();
    await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-access-focus.png`) });
    await access.selectOption('read_write');
    await page.waitForFunction(() => document.querySelector('[data-ui-folder-row="grant_downloads"]')?.getAttribute('data-ui-workspace-folder') === 'read_write');
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-folder-select') === 'grant_downloads');
    assert(await panel.isVisible(), 'Successful edits retain panel');
    const first = await page.evaluate(() => window.permissionProof.ledger()[0]);
    assert.deepEqual({ ...first, input: { ...first.input, idempotencyKey: 'key' } }, { type: 'set-workspace-folder-access', input: { sessionId: 'session_react', grantId: 'grant_downloads', access: 'read_write', idempotencyKey: 'key' } });
    await page.evaluate(() => window.permissionProof.failNext());
    await access.selectOption('read');
    await panel.locator('[data-ui-folder-row="grant_downloads"] [role="alert"]').waitFor();
    assert.equal(await panel.locator('[data-ui-folder-row="grant_downloads"]').getAttribute('data-ui-workspace-folder'), 'read_write');
    assert(!(await page.locator('body').textContent()).includes('Private upstream'), 'Raw diagnostics never appear anywhere on the page');
    await access.selectOption('read');
    await page.waitForFunction(() => document.querySelector('[data-ui-folder-row="grant_downloads"]')?.getAttribute('data-ui-workspace-folder') === 'read');
    await panel.locator('[data-ui-action="grant-workspace-folder"]').click();
    await panel.locator('[data-ui-folder-row="grant_new"]').waitFor();
    assert.equal(await panel.getByText('Icon 4', { exact: true }).count(), 2, 'Same-name folders remain separate');
    const paths = panel.locator('[data-ui-folder-path]');
    assert.deepEqual(await paths.allTextContents(), ['/Users/person/Design/Icon 4', '/Users/person/Downloads', '/Users/person/工作项目/客户交付/这是一个很长的文件夹路径用于验证完整显示/Archive/Icon 4']);
    for (const path of await paths.all()) {
      assert(await path.evaluate(node => {
        const style = getComputedStyle(node), rect = node.getBoundingClientRect();
        const row = node.closest('[data-ui-folder-row]').getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && style.textOverflow !== 'ellipsis' && style.webkitLineClamp === 'none' && node.scrollWidth <= node.clientWidth + 1 && node.scrollHeight <= node.clientHeight + 1 && rect.right <= row.right + 1;
      }), 'Entire path is readable without clipping or a hover tooltip');
    }
    assert.equal(await panel.locator('[data-ui-folder-select="grant_new"]').getAttribute('aria-describedby'), await panel.locator('[data-ui-folder-path="grant_new"]').getAttribute('id'), 'Same-name action is described by its full path');
    await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-folders.png`) });
    await popup.screenshot({ path: resolve(output, `${width}-${theme}-${language}-panel.png`) });
    if (width === 390) {
      for (const selector of ['[data-ui-folder-back]', '[data-ui-folder-access] select', '[data-ui-folder-remove]', '[data-ui-action="grant-workspace-folder"]']) {
        const target = await panel.locator(selector).first().boundingBox(); assert(target.height >= 44);
      }
    }
    await panel.locator('[data-ui-folder-remove="grant_new"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-ui-folder-row="grant_new"]').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-ui-folder-back'));
    await access.focus();
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-folder-select') === 'grant_downloads');
    await page.keyboard.press('Escape');
    await panel.waitFor({ state: 'detached' });

    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-action') === 'manage-workspace-folders');
    await page.keyboard.press('Escape');
    await popup.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.hasAttribute('data-ui-permission-selector'));
    await trigger.click(); await entry.click(); await panel.locator('[data-ui-folder-back]').click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-ui-action') === 'manage-workspace-folders');
    await page.mouse.click(width - 12, 12);
    await popup.waitFor({ state: 'detached' });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.proofCsp), initialCsp, 'Permission interactions add no CSP violations');
    receipt.cases.push({ width, theme, language, status: 'passed', initialCsp, actions: await page.evaluate(() => window.permissionProof.ledger()) });
    await context.close();
  }
  receipt.status = 'passed';
} catch (error) { receipt.status = 'failed'; receipt.error = String(error.stack ?? error); throw error; }
finally { await browser.close(); await new Promise(done => server.close(done)); await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipt, null, 2)); }
console.log(`Permission acceptance ${receipt.status}: ${output}`);
