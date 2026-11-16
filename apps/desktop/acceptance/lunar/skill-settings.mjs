import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: skill-settings.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer, actual CSP, controlled SkillLibraryPort; no user store or OS effects' };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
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
const rows = ['PDF 处理', '表格分析', '周报模板'].map((name, index) => ({ id: `skill-${index}`, name, description: ['读取、合并、拆分和填写 PDF', '清洗表格数据并计算', '按团队格式整理进展'][index], scope: 'personal', path: `/fixture/skills/${index}/SKILL.md`, revision: 1, enabled: index !== 2 }));
const library = { skills: rows, projects: [{ id: 'docs', name: 'Docs', path: '/fixture/docs' }] };
const detail = { ...rows[0], instructions: Array.from({ length: 60 }, (_, n) => `${n + 1}. 按工作需要读取文件，保留来源并整理结果。`).join('\n'), files: ['SKILL.md', 'references/guide.md'] };
const preview = { token: 'preview-fixture-exact', name: 'PDF 处理', description: '导入预览', instructions: detail.instructions, files: detail.files, byteLength: 2000 };
async function respond(page, method, responses) { await page.evaluate(({ method, responses }) => window.__lunarRespondSkills(method, responses), { method, responses }); }
async function calls(page, method) { return page.evaluate(method => window.__lunarSkillCalls.filter(call => call.method === method), method); }
async function navigate(page, section) {
  const toggle = page.locator('[data-ui-settings-navigation-open]');
  if (await toggle.isVisible()) await toggle.click();
  await page.locator(`[data-ui-settings-nav="${section}"]`).click();
}
async function photo(page, name) {
  await page.evaluate(async () => { await document.fonts.ready; await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))); });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
  for (const bounds of await page.locator('[data-ui-skill-dialog], [data-ui-settings-confirmation]').evaluateAll(nodes => nodes.filter(n => n.getClientRects().length && !n.closest('[inert]')).map(n => { const rect = n.getBoundingClientRect(), footer = n.querySelector('footer').getBoundingClientRect(); return { top: rect.top, bottom: rect.bottom, footerTop: footer.top, footerBottom: footer.bottom, height: innerHeight }; }))) {
    assert.ok(bounds.top >= 0 && bounds.bottom <= bounds.height && bounds.footerBottom <= bounds.height && bounds.footerTop >= bounds.top, name + ': all actions visible ' + JSON.stringify(bounds));
  }
  await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name);
}
const inspect = node => { const s = getComputedStyle(node); return { radius: s.borderRadius, padding: s.padding, color: s.color, background: s.backgroundColor, size: s.fontSize, weight: s.fontWeight, line: s.lineHeight, gap: s.gap === 'normal' ? '0px' : s.gap }; };
try {
  for (const config of [{ width: 1440, mode: 'light', locale: 'zh-CN' }, { width: 1181, mode: 'dark', locale: 'en' }, { width: 1180, mode: 'light', locale: 'zh-CN' }, { width: 861, mode: 'dark', locale: 'en' }, { width: 860, mode: 'light', locale: 'zh-CN' }, { width: 561, mode: 'dark', locale: 'en' }, { width: 560, mode: 'light', locale: 'zh-CN' }, { width: 390, mode: 'dark', locale: 'en' }, { width: 390, height: 480, mode: 'light', locale: 'zh-CN', touch: true }]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', msg => { if (msg.type() === 'error') evidence.errors.push(msg.text()); });
    await page.goto(origin); await page.locator('[data-ui-composer] textarea').fill('保留主对话草稿');
    if (config.width <= 860) await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="open-settings"]').click();
    await respond(page, 'list', [{ ok: false }]); await navigate(page, 'skills'); await page.locator('[data-ui-skill-list-retry]').waitFor(); await photo(page, prefix + '-read-error');
    await respond(page, 'list', [{ ok: true, result: library }]); await page.locator('[data-ui-skill-list-retry]').click(); await page.locator('[data-ui-skill-row]').first().waitFor();
    const referenceUrl = pathToFileURL(referencePath); referenceUrl.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(referenceUrl.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    if (await reference.locator('.app').getAttribute('data-sidebar') === 'closed') await reference.locator('#sheet-head [data-action="toggle-sidebar"]').click();
    await reference.locator('[data-action="open-settings"]').click(); await reference.locator('#settings-nav [data-section="skills"]').click(); await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
    for (const [name, actual, expected] of [['title', '[data-ui-skills-settings] h2', '#settings-page h1'], ['import', '[data-ui-skill-add]', '#settings-page .page-head .btn-primary'], ['tray', '[data-ui-skill-list]', '#settings-page .tray'], ['row', '[data-ui-skill-row]', '#settings-page .set-row'], ['name', '[data-ui-skill-row] strong', '#settings-page .t-medium'], ['description', '[data-ui-skill-row] button > span', '#settings-page .set-row p']]) {
      const a = await page.locator(actual).first().evaluate(inspect), e = await reference.locator(expected).first().evaluate(inspect);
      assert.deepEqual(a, e, `${prefix}: ${name}`); evidence.comparisons.push({ config, name, actual: a, expected: e });
    }
    const gap = await page.locator('[data-ui-skills-settings]').evaluate(node => node.querySelector('[data-ui-skill-group]').getBoundingClientRect().top - node.querySelector('header').getBoundingClientRect().bottom);
    assert.equal(gap, 20, 'one heading gap, without a second legacy margin');
    assert.equal(await page.locator('[data-ui-skill-group]').evaluate(node => getComputedStyle(node).gap), await reference.locator('#settings-page .set-group').evaluate(node => getComputedStyle(node).gap));
    await photo(page, prefix + '-list'); const row = page.locator('[data-ui-skill-id="skill-0"]');
    const before = await row.boundingBox(); await row.evaluate(node => { window.__skillOriginalRow = node; });
    await respond(page, 'detail', [{ ok: false, hold: true }]); await row.click(); const dialog = page.locator('[data-ui-skill-dialog]'); await dialog.waitFor();
    await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('Escape'); await expect(dialog).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseSkill('detail')); await page.locator('[data-ui-skill-detail-retry]').waitFor(); await photo(page, prefix + '-detail-error');
    const listReads = (await calls(page, 'list')).length;
    await respond(page, 'detail', [{ ok: true, result: detail }]); await page.locator('[data-ui-skill-detail-retry]').click(); await expect(dialog).toContainText(detail.instructions.slice(0, 40));
    assert.equal((await calls(page, 'list')).length, listReads, 'detail retry does not read list');
    assert.equal(await row.evaluate(node => window.__skillOriginalRow === node), true, 'background list retains DOM');
    assert.deepEqual(await row.boundingBox(), before, 'background list retains geometry'); await photo(page, prefix + '-detail');
    await page.evaluate(() => { window.__skillCopies = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__skillCopies.push(text); throw new Error('Controlled clipboard failure'); } } }); });
    await page.locator('[data-ui-skill-copy]').click(); await dialog.locator('[role="alert"]').waitFor();
    assert.equal(await page.locator('[data-ui-skill-copy]').evaluate(node => { const rect = node.getBoundingClientRect(), body = node.closest('[data-ui-skill-dialog]').firstElementChild.getBoundingClientRect(); return rect.top >= body.top && rect.bottom <= body.bottom; }), true, 'copy failure keeps the focused control inside its reader');
    await photo(page, prefix + '-copy-error');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__skillCopies.push(text); } } }));
    await page.locator('[data-ui-skill-copy]').click(); await expect(dialog.locator('[role="alert"]')).toHaveCount(0);
    await expect(page.locator('[data-ui-skill-copy]')).toHaveAttribute('aria-label', config.locale === 'en' ? 'Path copied' : '路径已复制');
    assert.deepEqual(await page.evaluate(() => window.__skillCopies), [detail.path, detail.path], 'controlled clipboard only, exact path');
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' }); await expect(row).toBeFocused();
    await respond(page, 'detail', [{ ok: true, result: detail }]); await row.click(); await page.locator('[data-ui-skill-remove]').click();
    const removal = page.locator('[data-ui-settings-confirmation="skill-remove"]'), confirm = removal.locator('[data-ui-settings-confirm-action]');
    await respond(page, 'remove', [{ ok: true, result: { kind: 'skill.conflict' } }]); await confirm.click(); await expect(confirm).toBeDisabled();
    await respond(page, 'detail', [{ ok: true, result: { ...detail, revision: 4 } }]); await page.locator('[data-ui-skill-remove-refresh]').click(); await expect(confirm).toBeEnabled();
    assert.equal((await calls(page, 'remove')).length, 1, 'refresh never repeats remove'); await photo(page, prefix + '-remove-conflict-read');
    await respond(page, 'remove', [{ ok: false, hold: true }]); await confirm.click(); await page.keyboard.press('Escape'); await expect(removal).toBeVisible();
    await page.evaluate(() => window.__lunarReleaseSkill('remove')); await removal.locator('[role="alert"]').waitFor(); await photo(page, prefix + '-remove-error');
    await respond(page, 'remove', [{ ok: true, result: { kind: 'skill.saved' } }]); await respond(page, 'list', [{ ok: false }]); await confirm.click();
    await dialog.waitFor({ state: 'hidden' }); await expect(page.locator('[data-ui-skill-add]')).toBeFocused();
    await respond(page, 'list', [{ ok: true, result: library }]); await page.locator('[data-ui-skill-list-retry]').click();
    assert.equal((await calls(page, 'remove')).length, 3); assert.equal((await calls(page, 'remove'))[2].request.expectedRevision, 4);
    await respond(page, 'preview', [{ ok: true, result: preview }]);
    // Controlled DOM FileList: no operating-system picker or real user folder.
    await page.locator('[data-ui-skills-settings] input[type="file"]').evaluate(input => {
      const transfer = new DataTransfer(), file = new File(['Rules'], 'SKILL.md', { type: 'text/markdown' });
      Object.defineProperty(file, 'webkitRelativePath', { value: 'review/SKILL.md' });
      transfer.items.add(file); input.files = transfer.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.locator('[data-ui-skill-import]').waitFor();
    assert.deepEqual((await calls(page, 'preview'))[0].request.files, [{ path: 'SKILL.md', content: 'UnVsZXM=' }]);
    await expect(row).toBeAttached(); await photo(page, prefix + '-preview');
    await page.evaluate(() => { window.__skillKeys = []; document.addEventListener('keydown', event => { if (event.key === 'Escape') window.__skillKeys.push({ target: event.target.outerHTML?.slice(0, 350), active: document.activeElement?.outerHTML?.slice(0, 350), dialogs: document.querySelectorAll('[role="alertdialog"]').length }); }, true); });
    await page.keyboard.press('Escape'); const discard = page.locator('[data-ui-settings-confirmation="skill-discard"]'); await discard.waitFor(); await page.keyboard.press('Escape');
    try { await discard.waitFor({ state: 'detached' }); } catch (error) { await photo(page, prefix + '-discard-failed'); console.log(JSON.stringify(await page.evaluate(() => window.__skillKeys))); throw error; }
    await expect(dialog).toBeVisible();
    await respond(page, 'import', [{ ok: true, result: { kind: 'skill.conflict' } }]); await respond(page, 'list', [{ ok: true, result: library }]); await page.locator('[data-ui-skill-import]').click();
    const replacement = page.locator('[data-ui-settings-confirmation="skill-replace"]'); await replacement.waitFor(); await photo(page, prefix + '-replace');
    await respond(page, 'import', [{ ok: false }]); await replacement.locator('[data-ui-settings-confirm-action]').click(); await replacement.locator('[role="alert"]').waitFor(); await photo(page, prefix + '-replace-error');
    await respond(page, 'import', [{ ok: true, result: { kind: 'skill.saved' } }]); await respond(page, 'list', [{ ok: true, result: library }]); await replacement.locator('[data-ui-settings-confirm-action]').click();
    await dialog.waitFor({ state: 'hidden' }); await expect(page.locator('[data-ui-skill-add]')).toBeFocused();
    assert.deepEqual((await calls(page, 'import')).map(call => call.request.expectedRevision), [null, 1, 1]);
    const toggles = page.locator('[data-ui-skill-row] input[role="switch"]');
    await respond(page, 'setEnabled', [{ ok: false }]); await toggles.first().click(); await page.locator('[data-ui-skills-settings] > [role="alert"]').waitFor(); await expect(toggles.first()).toBeChecked();
    await respond(page, 'setEnabled', [{ ok: true, result: { kind: 'skill.saved' } }]); await respond(page, 'list', [{ ok: true, result: { ...library, skills: [{ ...rows[0], enabled: false, revision: 2 }, ...rows.slice(1)] } }]);
    await toggles.first().click(); await expect(toggles.first()).not.toBeChecked();
    assert.deepEqual((await calls(page, 'setEnabled')).map(call => call.request), [0, 1].map(() => ({ id: 'skill-0', enabled: false, expectedRevision: 1 })));
    const projectSkill = { ...rows[0], id: 'project-skill', name: '项目校对', scope: 'project', projectId: 'docs', path: '/fixture/docs/SKILL.md', revision: 7 };
    const projectLibrary = { ...library, skills: [...rows, projectSkill] };
    await respond(page, 'list', [{ ok: true, result: projectLibrary }]);
    await page.locator('[data-ui-select="skillScope"]').click(); await page.locator('[data-ui-select-option="project:docs"]').click(); await page.locator('[data-ui-skill-id="project-skill"]').waitFor();
    assert.deepEqual((await calls(page, 'list')).at(-1).request, { projectId: 'docs' });
    await page.locator('[data-ui-skill-group] [role="group"] button').nth(2).click(); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(1); await photo(page, prefix + '-project-scope');
    assert.equal(await page.locator('[data-ui-skill-group] [role="group"]').evaluate(node => getComputedStyle(node).alignSelf), 'flex-start', 'scope filter fits content like the prototype');
    await respond(page, 'detail', [{ ok: true, result: { ...projectSkill, instructions: detail.instructions, files: detail.files } }]);
    await page.locator('[data-ui-skill-id="project-skill"]').click(); await page.locator('[data-ui-skill-dialog]').waitFor();
    assert.deepEqual((await calls(page, 'detail')).at(-1).request, { id: 'project-skill', projectId: 'docs' });
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    const many = { ...library, skills: Array.from({ length: 7 }, (_, index) => ({ ...rows[0], id: 'many-' + index, name: 'Skill ' + index })) };
    await respond(page, 'list', [{ ok: true, result: many }]); await page.locator('[data-ui-select="skillScope"]').click(); await page.locator('[data-ui-select-option="personal"]').click();
    const search = page.locator('[data-ui-skills-settings] input[type="search"]'); await search.fill('no match'); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(0); await photo(page, prefix + '-search-empty');
    await search.fill(''); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(7);
    await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, checks: 'load/retry, exact list design, stable detail/error/read retry, pending Escape, removal conflict/read/error/acknowledged readback, preview/discard, replacement failure/retry/exact CAS, toggle failure/success, project filter/exact detail scope, search empty, draft/focus' });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, 'skill-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors.length, externalRequests: evidence.externalRequests.length }));
