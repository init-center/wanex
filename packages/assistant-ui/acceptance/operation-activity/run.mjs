#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const ui = resolve(root, 'packages/assistant-ui');
const requireUi = createRequire(resolve(ui, 'package.json'));
const { build } = requireUi('esbuild'), ts = requireUi('typescript');
const { chromium } = createRequire(resolve(root, 'apps/desktop/package.json'))('@playwright/test');
const output = resolve(process.env.WANEX_ACTIVITY_PROOF_OUTPUT ?? '/tmp/wanex-operation-activity');
const baseline = process.argv.includes('--baseline');
const summaryProof = process.argv.includes('--summary');
await mkdir(output, { recursive: true });
const fixturePath = resolve(ui, 'test/client-renderer.test.tsx');
const source = ts.createSourceFile(fixturePath, await readFile(fixturePath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const fixtures = `export ${source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'baseSnapshot').getText(source)}`;
const result = await build({ absWorkingDir: ui, entryPoints: { app: resolve(ui, 'acceptance/operation-activity/fixture.tsx') }, bundle: true, write: false, outdir: output, platform: 'browser', format: 'iife', target: 'es2022', plugins: [{ name: 'pure-fixture', setup(builder) {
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
const receipt = { status: 'running', baseline, bundleSha256: createHash('sha256').update(js).digest('hex'), cases: [] };
const browser = await chromium.launch({ channel: 'chrome' });
try {
  for (const width of [1440, 768, 390]) for (const theme of ['light', 'dark']) for (const language of ['en', 'zh-CN']) {
    const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: theme, reducedMotion: 'reduce', hasTouch: width === 390 });
    await context.addInitScript(() => { window.proofCsp = []; document.addEventListener('securitypolicyviolation', event => window.proofCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI, source: event.sourceFile, line: event.lineNumber })); });
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/?theme=${theme}&lang=${language}${summaryProof ? '&summary=1' : ''}`);
    const row = key => page.locator(`[data-ui-tool-key="${key}"]`);
    await row('metadata').waitFor({ state: 'attached' });
    if (summaryProof) {
      const toggle = page.locator('[data-ui-process-summary] > button');
      const initialCsp = await page.evaluate(() => window.proofCsp.slice());
      const text = language === 'zh-CN' ? '已完成，用时 24秒' : 'Completed in 24s';
      await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-running.png`) });
      assert.equal(await toggle.locator('[data-ui-process-indicator="tools"] .lucide-folder-open').count(), 1);
      await toggle.focus(); await page.keyboard.press('Enter');
      await row('metadata').waitFor();
      await row('metadata').locator('summary').click();
      await row('metadata').locator('dd').first().waitFor();
      await toggle.focus();
      await page.evaluate(() => { window.summaryToggle = document.querySelector('[data-ui-process-summary] > button'); window.activityProof.summary('succeeded', 'tools'); });
      await page.waitForFunction(() => document.querySelector('[data-ui-process-summary] > button')?.textContent.includes('24'));
      await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-tool-completed.png`) });
      if (!baseline) {
        assert.equal(await toggle.textContent(), text);
        assert.equal(await toggle.locator('[data-ui-process-indicator]').count(), 0);
        assert.equal(await toggle.locator('svg').count(), 1);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        assert(await page.evaluate(() => window.summaryToggle === document.activeElement));
        assert.notEqual(await row('metadata').locator('details').getAttribute('open'), null);
        const geometry = await toggle.evaluate(node => { const label = node.firstElementChild.getBoundingClientRect(), arrow = node.lastElementChild.getBoundingClientRect(); return { right: arrow.left >= label.right, transform: getComputedStyle(node.lastElementChild).transform, opacity: getComputedStyle(node.lastElementChild).opacity }; });
        assert(geometry.right && geometry.opacity === '1');
        assert(geometry.transform.startsWith('matrix(-1'), 'Expanded arrow points up');
      }
      await page.evaluate(() => window.activityProof.summary('succeeded', 'model'));
      await page.waitForFunction(() => document.body.textContent.includes('Recorded analysis after the tool.'));
      await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-model-completed.png`) });
      if (!baseline) {
        assert.equal(await toggle.textContent(), text);
        assert.equal(await toggle.locator('[data-ui-process-indicator]').count(), 0);
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => window.summaryToggle.getAttribute('aria-expanded') === 'false');
        await page.mouse.move(width - 1, 1); await toggle.evaluate(node => node.blur());
        assert.equal(await toggle.locator('svg').evaluate(node => getComputedStyle(node).opacity), '1');
        const next = language === 'en' ? 'zh-CN' : 'en';
        await toggle.focus();
        await page.evaluate(next => window.activityProof.language(next), next);
        await page.waitForFunction(next => window.summaryToggle.textContent === (next === 'zh-CN' ? '已完成，用时 24秒' : 'Completed in 24s'), next);
        assert(await page.evaluate(() => window.summaryToggle === document.activeElement));
        await page.keyboard.press('Space');
        await row('metadata').locator('dd').first().waitFor();
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
        if (width === 390) assert((await toggle.boundingBox()).height >= 44);
        assert.deepEqual(await page.evaluate(() => window.activityProof.ledger()), []);
        assert.deepEqual(await page.evaluate(() => window.proofCsp), initialCsp);
        assert.deepEqual(errors, []);
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      receipt.cases.push({ width, theme, language, initialCsp, status: baseline ? 'captured' : 'passed' });
      await context.close(); continue;
    }
    if (!(await row('metadata').isVisible())) await page.locator('[data-ui-process-summary] > button').click();
    await row('metadata').waitFor();
    const initialCsp = await page.evaluate(() => ({ events: window.proofCsp.slice(), inlineStyles: [...document.querySelectorAll('style')].map(node => node.textContent) }));
    await writeFile(resolve(output, `${width}-${theme}-${language}-csp.json`), JSON.stringify(initialCsp, null, 2));
    // Existing Radix viewport suppression is blocked; production ships these
    // rules externally. Admit only this exact baseline, never arbitrary CSP errors.
    assert.deepEqual(initialCsp.inlineStyles, ['[data-radix-scroll-area-viewport]{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch;}[data-radix-scroll-area-viewport]::-webkit-scrollbar{display:none}']);
    assert.deepEqual(initialCsp.events.map(({ directive, blocked }) => ({ directive, blocked })), [{ directive: 'style-src-elem', blocked: 'inline' }]);
    await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-collapsed.png`) });
    if (!baseline) {
      assert.equal(await row('metadata').locator('details').count(), 1, 'Metadata has a disclosure');
      assert.equal(await row('metadata').locator('details').getAttribute('open'), null);
      assert.equal(await row('metadata').locator('dd').first().isVisible(), false);
      assert.equal(await row('empty').locator('details').count(), 0, 'No empty toggle');
      assert(await row('failure').getByRole('status').isVisible(), 'Failure stays visible');
      assert.deepEqual(await page.evaluate(() => window.activityProof.ledger()), [], 'No eager detail reads');
      await row('metadata').locator('summary').focus(); await page.keyboard.press('Enter');
      await row('metadata').locator('dd').first().waitFor();
      assert((await row('metadata').innerText()).includes('image/png'));
      await row('rich').locator('summary').focus(); await page.keyboard.press('Enter');
      await row('rich').locator('[data-ui-operation-detail="loading"]').waitFor();
      await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-loading.png`) });
      await row('rich').locator('[data-ui-operation-detail="ready"]').waitFor();
      const reads = await page.evaluate(() => window.activityProof.ledger());
      await page.evaluate(() => { window.readerDetail = document.querySelector('[data-ui-tool-key="rich"] details'); });
      const next = language === 'en' ? 'zh-CN' : 'en';
      await page.evaluate(next => window.activityProof.language(next), next);
      await page.waitForFunction(next => document.querySelector('[data-ui-tool-key="rich"] summary')?.textContent.includes(next === 'zh-CN' ? '读取图片' : 'Read image'), next);
      assert(await page.evaluate(() => window.readerDetail === document.querySelector('[data-ui-tool-key="rich"] details') && window.readerDetail.open));
      assert.deepEqual(await page.evaluate(() => window.activityProof.ledger()), reads, 'Locale does not reload details');
      await row('unavailable').locator('summary').click();
      await row('unavailable').locator('[data-ui-operation-detail="failed"]').waitFor();
      assert(!(await page.locator('body').textContent()).includes('PRIVATE_AUTHORITY_ERROR'));
      if (width === 390) {
        const retry = await row('unavailable').getByRole('button').boundingBox();
        assert(retry.width >= 44 && retry.height >= 44, 'Touch retry has a 44px target');
      }
      await page.screenshot({ path: resolve(output, `${width}-${theme}-${language}-details.png`) });
      await page.evaluate(() => window.activityProof.allowRetry());
      await row('unavailable').getByRole('button').click();
      await row('unavailable').locator('[data-ui-operation-detail="ready"]').waitFor();
      await row('metadata').locator('summary').click();
      await page.evaluate(() => window.activityProof.settle());
      await page.waitForFunction(() => document.querySelector('[data-ui-tool-key="failure"]')?.getAttribute('data-ui-tool-state') === 'succeeded');
      assert.equal(await row('metadata').locator('details').getAttribute('open'), null, 'Closed choice survives settlement');
      assert.notEqual(await row('rich').locator('details').getAttribute('open'), null, 'Open choice survives settlement');
      assert((await page.evaluate(() => window.activityProof.ledger())).every(action => action.type === 'read-operation-detail'));
      if (width === 390) assert((await row('metadata').locator('summary').boundingBox()).height >= 44);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(await page.evaluate(() => window.proofCsp), initialCsp.events, 'Detail interactions add no CSP violations');
      assert.deepEqual(errors, []);
    }
    receipt.cases.push({ width, theme, language, initialCsp, status: baseline ? 'captured' : 'passed' });
    await context.close();
  }
  receipt.status = baseline ? 'captured' : 'passed';
} catch (error) { receipt.status = 'failed'; receipt.error = String(error.stack ?? error); throw error; }
finally { await browser.close(); await new Promise(done => server.close(done)); await writeFile(resolve(output, 'receipt.json'), JSON.stringify(receipt, null, 2)); }
console.log(`Operation activity ${receipt.status}: ${output}`);
