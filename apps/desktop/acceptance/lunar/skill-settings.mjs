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
const folderSkill = { ...rows[0], id: 'folder-skill', name: '文件夹校对', scope: 'folder', folderId: 'docs', path: '/fixture/docs/.agents/skills/review/SKILL.md', revision: 7 };
const library = { skills: [...rows, folderSkill], folders: [{ id: 'docs', name: 'Docs', path: '/fixture/docs' }] };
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
    const createBounds = await page.locator('[data-ui-skill-create]').boundingBox(), importBounds = await page.locator('[data-ui-skill-add]').boundingBox();
    assert.equal(createBounds.y, importBounds.y, 'heading actions remain paired at every width');
    const personalMenu = page.locator('[data-ui-skill-menu="skill-0"]');
    await personalMenu.focus(); await page.keyboard.press('Enter');
    await expect(page.getByRole('menu')).toBeVisible(); await photo(page, prefix + '-personal-menu');
    await page.getByRole('menuitem', { name: config.locale === 'zh-CN' ? '移除技能' : 'Remove skill', exact: true }).click();
    await expect(page.locator('[data-ui-settings-confirmation="skill-remove"]')).toBeVisible();
    await page.keyboard.press('Escape'); await expect(personalMenu).toBeFocused();
    assert.equal((await calls(page, 'remove')).length, 0, 'menu removal cancellation never dispatches a mutation');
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
    async function toggle(id = 'skill-0') {
      const trigger = page.locator(`[data-ui-skill-menu="${id}"]`);
      await trigger.focus(); await page.keyboard.press('Enter');
      await page.locator('[data-ui-skill-toggle]').click();
    }
    await respond(page, 'setEnabled', [{ ok: false }]); await toggle(); await page.locator('[data-ui-skills-settings] > [role="alert"]').waitFor();
    await expect(page.locator('[data-ui-skill-row]').filter({ has: row }).locator('[data-ui-skill-disabled]')).toHaveCount(0);
    await respond(page, 'setEnabled', [{ ok: true, result: { kind: 'skill.saved' } }]); await respond(page, 'list', [{ ok: true, result: { ...library, skills: [{ ...rows[0], enabled: false, revision: 2 }, ...rows.slice(1), folderSkill] } }]);
    await toggle(); await expect(page.locator('[data-ui-skill-row]').filter({ has: row }).locator('[data-ui-skill-disabled]')).toBeVisible();
    assert.deepEqual((await calls(page, 'setEnabled')).map(call => call.request), [0, 1].map(() => ({ id: 'skill-0', enabled: false, expectedRevision: 1 })));
    await expect(page.locator('[data-ui-skill-row]')).toHaveCount(4);
    await expect(page.locator('[data-ui-skill-group] [role="group"]')).toHaveCount(0);
    await expect(page.locator('[data-ui-skill-folder="docs"] h3')).toHaveText('Docs');
    const folderMenu = page.locator('[data-ui-skill-menu="folder-skill"]');
    await folderMenu.click(); await expect(page.getByRole('menu')).toBeVisible(); await expect(page.getByRole('menuitem', { name: config.locale === 'zh-CN' ? '移除技能' : 'Remove skill', exact: true })).toHaveCount(0);
    await photo(page, prefix + '-folder-menu');
    await page.keyboard.press('Escape'); await expect(folderMenu).toBeFocused();
    if (config.touch) assert.ok((await folderMenu.boundingBox()).height >= 44);
    await photo(page, prefix + '-folder-source');
    await respond(page, 'detail', [{ ok: true, result: { ...folderSkill, instructions: detail.instructions, files: detail.files } }]);
    await page.locator('[data-ui-skill-id="folder-skill"]').click(); await dialog.waitFor();
    assert.deepEqual((await calls(page, 'detail')).at(-1).request, { id: 'folder-skill', folderId: 'docs' });
    assert.equal(await dialog.locator('[data-ui-skill-remove]').count(), 0, 'folder source has no removal action');
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'hidden' });
    const many = { ...library, skills: Array.from({ length: 7 }, (_, index) => ({ ...rows[0], id: 'many-' + index, name: 'Skill ' + index })) };
    await respond(page, 'setEnabled', [{ ok: true, result: { kind: 'skill.saved' } }]); await respond(page, 'list', [{ ok: true, result: many }]); await toggle();
    const search = page.locator('[data-ui-skills-settings] input[type="search"]'); await search.fill('no match'); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(0); await photo(page, prefix + '-search-empty');
    await search.fill(''); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(7);
    // Creating is a real UTF-8 preview, with local failure feedback and retained draft.
    await page.locator('[data-ui-skill-create]').click();
    const create = page.locator('[data-ui-skill-create-form]');
    await create.locator('input').nth(0).fill('release-review');
    await create.locator('input').nth(1).fill('核对发布记录');
    await create.locator('textarea').fill('保留来源并核对更改。');
    const previewsBeforeCreate = (await calls(page, 'preview')).length;
    await respond(page, 'preview', [{ ok: false, message: 'PRIVATE_CREATE_ERROR' }]);
    await create.locator('button').last().click(); await expect(create.locator('[role="alert"]')).toBeVisible();
    await expect(create.locator('textarea')).toHaveValue('保留来源并核对更改。');
    await expect(page.locator('body')).not.toContainText('PRIVATE_CREATE_ERROR');
    const actionBounds = await create.locator('footer').evaluate(node => {
      const dialog = node.closest('[role="dialog"]').getBoundingClientRect();
      return [...node.querySelectorAll('button, [role="alert"]')].map(control => {
        const rect = control.getBoundingClientRect();
        return { visible: rect.top >= dialog.top && rect.bottom <= dialog.bottom && rect.left >= dialog.left && rect.right <= dialog.right, height: rect.height };
      });
    });
    assert.ok(actionBounds.every(control => control.visible && control.height > 0), 'creation feedback and actions stay inside short dialogs');
    await photo(page, prefix + '-create-failed');
    const expectedFile = { path: 'SKILL.md', content: Buffer.from('---\nname: release-review\ndescription: "核对发布记录"\n---\n保留来源并核对更改。\n').toString('base64') };
    assert.deepEqual((await calls(page, 'preview')).at(-1).request.files, [expectedFile]);
    await respond(page, 'preview', [{ ok: true, result: { ...preview, token: 'created-exact-token', name: 'release-review', description: '核对发布记录' } }]);
    await create.locator('button').last().click(); await create.waitFor({ state: 'detached' });
    await expect(dialog).toBeVisible();
    assert.equal((await calls(page, 'preview')).length, previewsBeforeCreate + 2, 'explicit preview retry only');
    await photo(page, prefix + '-created-preview');
    await respond(page, 'import', [{ ok: true, result: { kind: 'skill.saved' } }]);
    await respond(page, 'list', [{ ok: true, result: many }]);
    await page.locator('[data-ui-skill-import]').click(); await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual((await calls(page, 'import')).at(-1).request, { token: 'created-exact-token', expectedRevision: null });
    try { await expect(page.locator('[data-ui-skill-create]')).toBeFocused(); } catch (error) { console.log(JSON.stringify(await page.evaluate(() => ({ active: document.activeElement?.outerHTML?.slice(0, 500), create: document.querySelector('[data-ui-skill-create]')?.outerHTML })))); throw error; }
    // Real-length catalog descriptions must not turn scan rows into article cards.
    const longSkills = [
      { ...rows[0], name: 'design-taste-frontend', description: 'tasteskill v2, the anti-slop frontend skill. Art direction for websites, distilled from a study of 247 curated gallery sites (One Page Love, Awwwards Sites of the Day). Deals researched directions (idea, composition, type, palette, photographs, section blueprints) from a library, enforces a strict no-slop house style with a real-browser inspector, and runs a look-and-fix loop on screenshots. Use this whenever you build, design, redesign, restyle, polish or review a landing page, marketing site, portfolio, product page, one-pager, hero or any public-facing web page, in any stack (HTML/CSS, React, Next.js, Vue, Svelte, Astro, Tailwind) — also when the user says a page looks generic, templated, "AI-made", sloppy, or asks to make it look designed, premium, award-level or less like every other site. Also for app screens: dashboards, admin and analytics views, settings, inboxes and other screens people work in, with their own run and rules.' },
      { ...rows[1], name: 'find-skills', enabled: false, description: 'Helps users discover and install agent skills when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can...", or express interest in extending capabilities. This skill should be used when the user is looking for functionality that might exist as an installable skill.' },
      { ...rows[2], name: 'xclaw-mall', enabled: true, description: '选品网/西之月商城（mall）场景路由：销售/采购单、平台订单视图、商品、售后、发票、1688 店铺数据。用户询问商城订单、发票、商品或选品网时使用。不负责 CRM（xclaw-operate）、平台原生 OpenAPI（xclaw-platform）、供应链 MRP/SRM（xclaw-supply）或 CLI 安装登录（xclaw-cli-assistant）。' },
    ].map(skill => ({ ...skill, scope: 'shared' }));
    await respond(page, 'list', [{ ok: true, result: { skills: longSkills, folders: [] } }]);
    await navigate(page, 'general'); await navigate(page, 'skills');
    await expect(page.locator('[data-ui-skill-row]')).toHaveCount(3);
    await photo(page, prefix + '-long-descriptions');
    const geometry = await page.locator('[data-ui-skill-row]').evaluateAll(nodes => nodes.map(node => {
      const row = node.getBoundingClientRect(), button = node.querySelector('[data-ui-skill-id]'), menu = node.querySelector('[data-ui-skill-menu]').getBoundingClientRect();
      const lines = [...button.children].map(text => ({ height: text.getBoundingClientRect().height, line: parseFloat(getComputedStyle(text).lineHeight) }));
      return { height: row.height, lines, menuRight: menu.right, aligned: Math.abs(menu.y + menu.height / 2 - row.y - row.height / 2) < 1, contained: menu.right <= row.right && menu.left >= button.getBoundingClientRect().right };
    }));
    assert.ok(geometry.every(row => row.lines.every(text => text.height <= text.line + 1)), 'list names and previews stay one line: ' + JSON.stringify(geometry));
    assert.ok(geometry.every(row => Math.abs(row.height - geometry[0].height) < 1 && row.height <= 72 && row.aligned && row.contained && Math.abs(row.menuRight - geometry[0].menuRight) < 1), 'compact aligned rows: ' + JSON.stringify(geometry));
    await search.fill('xclaw-cli-assistant'); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(1);
    await search.fill(''); await expect(page.locator('[data-ui-skill-row]')).toHaveCount(3);
    const longRow = page.locator('[data-ui-skill-id="skill-0"]');
    await expect(longRow).toHaveAccessibleName('design-taste-frontend');
    await respond(page, 'detail', [{ ok: true, result: { ...longSkills[0], instructions: detail.instructions, files: detail.files } }]);
    await longRow.focus(); await page.keyboard.press('Enter'); await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(longSkills[0].description);
    await photo(page, prefix + '-long-detail');
    await page.keyboard.press('Escape'); await expect(longRow).toBeFocused();
    await personalMenu.focus(); await page.keyboard.press('Enter'); await expect(page.getByRole('menu')).toBeVisible();
    await photo(page, prefix + '-long-menu'); await page.keyboard.press('Escape'); await expect(personalMenu).toBeFocused();
    await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('保留主对话草稿');
    evidence.paths.push({ config, checks: 'load/retry, exact list design, stable detail/error/read retry, pending Escape, removal conflict/read/error/acknowledged readback, preview/discard, replacement failure/retry/exact CAS, toggle failure/success, project filter/exact detail scope, search empty, create/error/UTF-8/retry/exact import, draft/focus' });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} finally {
  await writeFile(join(out, 'skill-settings.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done));
}
console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors.length, externalRequests: evidence.externalRequests.length }));
