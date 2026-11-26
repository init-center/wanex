import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: workspace-review.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled exact review and mutation responses; no workspace writes, model, shell, user store or OS effects' };
let active;
const mutations = calls => calls.filter(call => !['read-group-folders', 'list-assistants', 'read-context-compaction', 'read-workspace-change'].includes(call.type));
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (name === 'assets/terminal.html') { res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html><html><body></body></html>'); }
    if (['app.js', 'app.css'].includes(name)) { res.setHeader('Content-Type', name.endsWith('css') ? 'text/css' : 'application/javascript'); return res.end(await readFile(join(out, name))); }
    if (name.startsWith('bytes/')) { res.setHeader('Content-Type', 'text/plain'); return res.end(await readFile(join(fixtures, name.slice(6) + '.bytes'))); }
    res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
    res.setHeader('Content-Type', 'text/html');
    res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const configs = [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }];
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, weight: s.fontWeight, line: s.lineHeight, gap: s.gap, display: s.display }; };
const label = (config, zh, en) => config.locale === 'zh-CN' ? zh : en;
const goalPane = page => page.locator('[data-ui-conversation-action-panel="goal"]');
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
async function compare(page, reference, config, stage, mappings) {
  await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
  for (const [name, a, e] of mappings) {
    const actual = await page.locator(a).first().evaluate(inspect), expected = await reference.locator(e).first().evaluate(inspect);
    assert.deepEqual(actual, expected, `${config.width} ${stage} ${name}`); evidence.comparisons.push({ config, stage, name, actual, expected });
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no horizontal document overflow');
}
async function publish(page, snapshot) { await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), snapshot); }
const summary = { kind: 'assistant.workspace-change', changeRef: 'proposal-1958', changeKind: 'proposal', folder: 'wanex', title: 'gen_report.py', status: 'proposed', available: true, actions: ['approve', 'reject'], totalFileCount: 1, files: [{ path: 'gen_report.py', kind: 'update' }] };
const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');
const after = before.replace('line 10', 'print("<script>safe text</script>")');
const preview = { ...summary, files: [{ ...summary.files[0], before: { text: before, truncated: false }, after: { text: after, truncated: false } }] };
const card = page => page.locator('[data-ui-results-reader] [data-ui-workspace-change]');
const actions = page => page.evaluate(() => window.__lunarActions.filter(call => /workspace-change$/u.test(call.type)));
function state(status, availableActions, overrides = {}) { return { ...summary, status, actions: availableActions, ...overrides }; }
function withChange(snapshot, change) {
  const next = structuredClone(snapshot);
  for (const row of next.conversation.historyRows) if (row.workspaceChanges?.length) row.workspaceChanges = [change];
  return next;
}
async function respond(page, type, result, snapshot, hold = false, ok = true) {
  await page.evaluate(({ type, result, snapshot, hold, ok }) => window.__lunarRespondActions(type, [{ ok, action: type, snapshot, hold, ...(ok ? { output: { kind: 'web.workspace-change-action', action: type, result } } : { message: 'PRIVATE_WORKSPACE_FAILURE' }) }]), { type, result, snapshot, hold, ok });
}
async function mutate(page, config, type, name, result, next) {
  await respond(page, type, result, next, true);
  const button = card(page).getByRole('button', { name, exact: true });
  const count = (await actions(page)).length;
  await button.evaluate(node => { node.click(); node.click(); });
  await expect(button).toBeDisabled();
  assert.equal((await actions(page)).length, count + 1, 'one request for double activation');
  await page.evaluate(type => window.__lunarReleaseAction(type), type);
  await expect(card(page).locator('[data-ui-diff-file]')).toContainText('<script>safe text</script>');
  const call = (await actions(page)).at(-1);
  assert.equal(call.type, type); assert.equal(call.input.sessionId, 'session_react'); assert.equal(call.input.changeRef, summary.changeRef);
  assert.equal(typeof call.input.idempotencyKey, 'string');
  return call;
}
try {
  for (const config of configs) {
    active = withChange(base, summary);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin);
    const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留审阅时的草稿');
    await respond(page, 'read-workspace-change', preview, active, true);
    await page.locator('[data-ui-action="open-results"]').click();
    const row = page.locator('[data-ui-result-section="changes"] li > button').filter({ hasText: 'gen_report.py' });
    await row.click();
    await expect(card(page).locator('[data-ui-workspace-review-state="loading"]')).toBeVisible();
    await photo(page, prefix + '-loading');
    await page.evaluate(() => window.__lunarReleaseAction('read-workspace-change'));
    await expect(card(page).locator('[data-ui-diff-file]')).toBeVisible();
    const reference = await context.newPage(), url = pathToFileURL(referencePath); url.search = `quiet=1&motion=reduce&mode=${config.mode}&panel=results`;
    await reference.goto(url.href); await reference.waitForFunction(() => !!window.WX_APP);
    await reference.locator('[data-action="diff"]').first().click();
    await compare(page, reference, config, 'diff', [
      ['diff', '[data-ui-diff-file]', '#detail-body .diff'],
      ['deleted line', '[data-ui-diff-kind="del"]', '#detail-body .diff .ln.d'],
      ['added line', '[data-ui-diff-kind="add"]', '#detail-body .diff .ln.a'],
      ['line number', '[data-ui-diff-kind="add"] > :first-child', '#detail-body .diff .ln.a > :first-child'],
      ['add marker', '[data-ui-diff-kind="add"] > :nth-child(2)', '#detail-body .diff .ln.a > :nth-child(2)'],
      ['context gap', '[role="table"] [role="row"]:first-child', '#detail-body .diff .hunk'],
      ['approve', '[data-ui-workspace-change] footer [data-variant="primary"]', '#d-full-access .btn-primary'],
    ]);
    assert.deepEqual(await card(page).locator('[data-ui-diff-kind="add"]').evaluate(node => { const s = getComputedStyle(node); return { columns: s.gridTemplateColumns.split(' ').slice(0, 2), padding: s.paddingInlineEnd }; }), { columns: ['36px', '16px'], padding: '12px' });
    assert.equal(await card(page).locator('script').count(), 0, 'diff remains escaped text');
    await photo(page, prefix + '-proposed'); await photo(reference, prefix + '-diff-reference');
    const approved = state('approved', ['apply']);
    const decision = await mutate(page, config, 'decide-workspace-change', label(config, '批准', 'Approve'), approved, withChange(active, approved));
    assert.equal(decision.input.decision, 'approve'); await photo(page, prefix + '-approved');
    const applied = state('applied', ['undo']);
    await mutate(page, config, 'apply-workspace-change', label(config, '应用更改', 'Apply changes'), { kind: 'assistant.workspace-change-mutation', outcome: 'applied', change: applied, conflicts: [], totalConflictCount: 0 }, withChange(active, applied));
    await photo(page, prefix + '-applied');
    const conflicted = state('conflicted', ['undo']);
    await mutate(page, config, 'undo-workspace-change', label(config, '撤销', 'Undo'), { kind: 'assistant.workspace-change-mutation', outcome: 'conflicted', change: conflicted, conflicts: [{ path: 'gen_report.py', reason: 'undo_target_changed' }], totalConflictCount: 1 }, withChange(active, conflicted));
    await expect(card(page).getByRole('alert')).toContainText(label(config, '文件在此次修改后又发生了变化', 'The file changed after this edit'));
    const statusColor = await card(page).locator('header [data-tone]').evaluate(node => {
      const probe = document.createElement('span'); probe.style.color = 'var(--color-danger)'; node.append(probe);
      const expected = getComputedStyle(probe).color; probe.remove();
      const style = getComputedStyle(node);
      return { tone: node.dataset.tone, color: style.color, expected,
        transitionProperty: style.transitionProperty };
    });
    evidence.comparisons.push({ config, stage: 'conflict semantic color', actual: statusColor });
    assert.equal(statusColor.tone, 'danger'); assert.equal(statusColor.color, statusColor.expected, 'conflict text and semantic colour update together');
    await photo(page, prefix + '-undo-conflict');
    const undone = state('undone', ['reapply']);
    await mutate(page, config, 'undo-workspace-change', label(config, '撤销', 'Undo'), { kind: 'assistant.workspace-change-mutation', outcome: 'undone', change: undone, conflicts: [], totalConflictCount: 0 }, withChange(active, undone));
    await expect(card(page).locator('[data-ui-workspace-conflicts]')).toHaveCount(0); await photo(page, prefix + '-undone');
    await respond(page, 'reapply-workspace-change', undefined, withChange(active, undone), true, false);
    const reapply = card(page).getByRole('button', { name: label(config, '重新应用', 'Reapply'), exact: true });
    await reapply.click(); await expect(reapply).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('reapply-workspace-change'));
    await expect(reapply).toBeEnabled();
    assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_WORKSPACE_FAILURE')), false);
    await expect(card(page).locator('[data-ui-workspace-mutation-error]')).toBeVisible();
    assert.equal((await actions(page)).filter(call => call.type === 'reapply-workspace-change').length, 1, 'failure is not automatically retried'); await photo(page, prefix + '-reapply-failed');
    await mutate(page, config, 'reapply-workspace-change', label(config, '重新应用', 'Reapply'), { kind: 'assistant.workspace-change-mutation', outcome: 'applied', change: applied, conflicts: [], totalConflictCount: 0 }, withChange(active, applied));
    await expect(card(page).locator('[data-ui-workspace-mutation-error]')).toHaveCount(0); await photo(page, prefix + '-reapplied');
    const captured = await actions(page);
    const keys = captured.flatMap(call => call.input.idempotencyKey ? [call.input.idempotencyKey] : []); assert.equal(new Set(keys).size, keys.length, 'each explicit attempt has its own idempotency key');
    await page.locator('[data-ui-action="all-results"]').click(); await expect(row).toBeFocused();
    await respond(page, 'read-workspace-change', { ...preview, ...applied, files: preview.files }, withChange(active, applied));
    await row.click(); await expect(card(page).locator('[data-ui-diff-file]')).toBeVisible();
    assert.equal((await actions(page)).length, captured.length + 1, 'reopen only reads; no mutation replay');
    await expect(draft).toHaveValue('保留审阅时的草稿');
    if (config.touch) for (const button of await card(page).locator('button:visible').all()) { const box = await button.boundingBox(); assert.ok(box.height >= 44, 'coarse review actions'); }
    if (config.width === 1440) {
      const long = { ...preview, ...applied, files: [{ ...preview.files[0], after: { text: 'long line ' + '字'.repeat(400) + '\n' + Array.from({ length: 80 }, (_, i) => `new line ${i}`).join('\n'), truncated: true } }] };
      await page.locator('[data-ui-action="all-results"]').click(); await respond(page, 'read-workspace-change', long, withChange(active, applied)); await row.click();
      const table = card(page).getByRole('table'); await expect(table).toBeVisible();
      assert.ok(await table.evaluate(node => node.scrollWidth > node.clientWidth && node.scrollHeight > node.clientHeight), 'full diff text scrolls in both axes');
      await table.focus(); await page.keyboard.press('End'); await expect(table).toBeFocused(); await photo(page, prefix + '-long-truncated');
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' }); await photo(page, prefix + '-forced-colors');
    }
    if (config.width === 1440 || config.touch) {
      // Independent admission exercises rejected/partial/unavailable states without
      // pretending an applied transaction can return to the proposal state.
      const partial = { ...summary, incomplete: true };
      active = withChange(active, partial);
      await page.goto(origin); await page.locator('[data-ui-action="open-results"]').click();
      await respond(page, 'read-workspace-change', undefined, active, false, false);
      await row.click();
      const readFailure = card(page).locator('[data-ui-workspace-review-state="error"]');
      await expect(readFailure).toContainText(label(config, '无法加载更改预览', 'Could not load the change preview'));
      assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_WORKSPACE_FAILURE')), false);
      await expect(card(page).getByRole('status')).toContainText(label(config, '此任务未完成', 'This task did not finish'));
      await photo(page, prefix + '-partial-read-failed');
      await respond(page, 'read-workspace-change', { ...preview, incomplete: true }, active, true);
      await readFailure.getByRole('button').click();
      await expect(card(page).getByRole('region')).toBeFocused();
      await page.evaluate(() => window.__lunarReleaseAction('read-workspace-change'));
      await expect(card(page).locator('[data-ui-diff-file]')).toBeVisible();
      const rejected = state('rejected', [], { incomplete: true });
      const rejection = await mutate(page, config, 'decide-workspace-change', label(config, '拒绝', 'Reject'), rejected, withChange(active, rejected));
      assert.equal(rejection.input.decision, 'reject');
      assert.equal(await card(page).locator('footer button').count(), 0, 'rejected changes have no fabricated action');
      await photo(page, prefix + '-rejected');
      await publish(page, withChange(active, { ...rejected, available: false }));
      await expect(card(page).locator('[data-ui-diff-file]')).toHaveCount(0);
      assert.equal(await card(page).locator('button').count(), 0, 'unavailable changes withdraw review authority');
      await photo(page, prefix + '-unavailable');
      const observed = state('observed', [], { changeKind: 'observed', observationPartial: true });
      active = withChange(active, observed); await page.goto(origin);
      await page.locator('[data-ui-action="open-results"]').click();
      await respond(page, 'read-workspace-change', { ...preview, ...observed, files: preview.files }, active);
      await row.first().click(); await expect(card(page).locator('[data-ui-diff-file]')).toBeVisible();
      assert.equal(await card(page).locator('footer button').count(), 0, 'observation does not gain undo');
      await expect(card(page)).toContainText(label(config, '部分文件未能检查', 'Some files could not be checked'));
      await photo(page, prefix + '-partial-observation');
      assert.deepEqual((await actions(page)).map(call => call.type), ['read-workspace-change'], 'observations make no mutation request');
    }
    // Reproduce the user's grouped-file path under full motion. A preview's
    // compact snapshot used to remove the net observation, remount the reader,
    // and start another read. It must remain evidence owned by this reader.
    const direct = state('applied', ['undo'], { changeKind: 'direct', changeRef: 'bounce-direct', groupRef: 'bounce-group', createdAt: 1 });
    const paths = ['build_doc.py', 'data/guangxi_raw.json', 'fetch_weather.py', '广西14市天气实况与预报.docx', '广西14市天气实况与预报.md'];
    const net = state('observed', [], { changeKind: 'observed', changeRef: 'bounce-observed', groupRef: 'bounce-group', createdAt: 2,
      totalFileCount: paths.length, files: paths.map(path => ({ path, kind: 'create' })) });
    active = structuredClone(base);
    for (const row of active.conversation.historyRows) if (row.workspaceChanges?.length) row.workspaceChanges = [direct, net];
    const prefs = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'full' };
    active.status.value.state.preferences = active.settings.value.renderer.preferences = prefs;
    active.view.theme = config.mode; active.view.motion = 'full';
    await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill('更改预览不扰动草稿');
    const compact = withChange(active, direct);
    const detail = { ...net, files: paths.map(path => ({ path, kind: 'create', after: { text: 'saved content\n' + path, truncated: false } })) };
    await respond(page, 'read-workspace-change', detail, compact, true);
    await page.locator('[data-ui-workspace-change-group] > button').first().click();
    await expect(page.locator('[data-ui-results-reader] [data-ui-workspace-review-state="loading"]')).toBeVisible();
    await page.waitForTimeout(600);
    await page.locator('[data-ui-results-reader]').evaluate(node => {
      window.__readerNode = node;
      window.__readerDetail = node.querySelector('[data-ui-workspace-change="observed"]');
      window.__readerMotion = [];
      window.__readerObserver = new MutationObserver(records => {
        window.__readerMotion.push(...records.flatMap(record => [...record.addedNodes].filter(node => node instanceof Element && (node.matches('[data-ui-results-reader], [data-ui-workspace-change]') || node.querySelector('[data-ui-workspace-change]'))).map(node => node.outerHTML.slice(0, 200))));
      });
      window.__readerObserver.observe(node.parentElement, { childList: true, subtree: true });
    });
    await page.evaluate(() => window.__lunarReleaseAction('read-workspace-change'));
    await expect(page.locator('[data-ui-results-reader] [data-ui-workspace-review-state="ready"]')).toBeVisible();
    await page.locator('[data-ui-results-reader] [data-ui-workspace-review-state="ready"]').focus();
    const stable = await page.locator('[data-ui-results-reader]').evaluate(node => { node.querySelector('[data-ui-result-detail]').scrollTop = 80; return node.getBoundingClientRect().y; });
    const samples = [];
    for (let i = 0; i < 5; i++) {
      await publish(page, structuredClone(active));
      await page.waitForTimeout(100);
      samples.push(await page.locator('[data-ui-results-reader]').evaluate(node => ({ sameReader: node === window.__readerNode,
        sameDetail: node.querySelector('[data-ui-workspace-change="observed"]') === window.__readerDetail,
        top: node.getBoundingClientRect().y, scroll: node.querySelector('[data-ui-result-detail]').scrollTop,
        focus: node.contains(document.activeElement), loading: node.querySelectorAll('[data-ui-workspace-review-state="loading"]').length,
        animations: [node, ...node.querySelectorAll('[data-ui-workspace-change]')].flatMap(element => element.getAnimations().filter(animation => animation.playState === 'running' && Number.isFinite(animation.effect.getComputedTiming().endTime))).length } )));
    }
    for (const sample of samples) { assert.equal(sample.sameReader, true); assert.equal(sample.sameDetail, true); assert.equal(sample.top, stable); assert.equal(sample.loading, 0); assert.equal(sample.animations, 0); assert.equal(sample.focus, true); }
    assert.equal(new Set(samples.map(sample => sample.scroll)).size, 1, 'reader scroll remains stable');
    const rebuilt = await page.evaluate(() => { window.__readerObserver.disconnect(); return window.__readerMotion; });
    assert.deepEqual(rebuilt, [], 'no remounted reader or change card');
    assert.deepEqual((await actions(page)).map(call => [call.type, call.input.changeRef]), [['read-workspace-change', 'bounce-observed']]);
    assert.equal(await page.locator('[data-ui-composer] textarea').inputValue(), '更改预览不扰动草稿');
    await photo(page, prefix + '-group-stable');
    evidence.paths.push({ config, checks: ['grouped preview with compact read snapshot', 'one exact read', 'five canonical refreshes retain reader/card/focus/scroll', 'no repeated loading or entry motion'], samples });
    evidence.paths.push({ config, checks: ['prototype diff and controls', 'loading', 'approve/apply/undo/reapply exact identity and duplicate locks', 'conflict retains review', 'failed request safe feedback and no replay', 'explicit retry', 'back focus and draft', 'escaped and scrollable full text'] });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
} catch (error) { evidence.failure = String(error.stack ?? error); throw error; }
finally { await writeFile(join(out, 'workspace-review.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
