import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
import { buildTerminalFrame } from '../../scripts/terminal-frame.mjs';
import { sendTerminalDocument, sendTerminalCss, sendDiagramScript } from '../../../assistant-host/src/web-host/response.ts';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: member-terminal.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const terminal = await buildTerminalFrame(process.cwd(), join(out, 'terminal'));
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const assistants = JSON.parse(await readFile(join(fixtures, 'assistants.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer and xterm frame under actual Host CSP; controlled Client/bridge/clipboard, no shell, picker, OS clipboard, model or user store' };
let active;
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (name === 'assets/terminal.html') return sendTerminalDocument(res);
    if (name === 'assets/terminal.js') return sendDiagramScript(res, terminal.script);
    if (name === 'assets/terminal.css') return sendTerminalCss(res, terminal.stylesheet);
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
const pane = page => page.locator('[data-ui-team-context]');
const mutations = calls => calls.filter(call => !['read-group-folders', 'list-assistants', 'read-context-compaction', 'read-memories', 'configure-memory'].includes(call.type));
async function photo(page, name) { await page.screenshot({ path: join(out, name + '.png') }); evidence.screenshots.push(name); }
async function compare(page, reference, config, stage, mappings) {
  await page.mouse.move(0, 0); await reference.mouse.move(0, 0);
  for (const target of [page, reference]) await target.evaluate(async () => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  for (const [name, a, e] of mappings) {
    const actual = await page.locator(a).first().evaluate(inspect), expected = await reference.locator(e).first().evaluate(inspect);
    assert.deepEqual(actual, expected, `${config.width} ${stage} ${name}`); evidence.comparisons.push({ config, stage, name, actual, expected });
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'no document overflow');
}
async function publish(page, snapshot) { await page.evaluate(snapshot => window.__lunarPublishSnapshot(snapshot), snapshot); }
function fixture(config, group = true) {
  const snapshot = structuredClone(base);
  const preferences = { ...snapshot.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce' };
  snapshot.status.value.state.preferences = preferences; snapshot.settings.value.renderer.preferences = preferences; snapshot.view.theme = config.mode; snapshot.view.motion = 'reduce';
  if (!group) return snapshot;
  const conversation = { ...snapshot.team.conversations[0], coordinatorParticipantId: 'member-0' };
  snapshot.team.state = 'ready'; snapshot.team.conversationId = conversation.conversationId;
  snapshot.team.page = { kind: 'assistant.team-conversation-page', conversation, assistants, observedAt: 1, work: [], messages: [], rounds: [], deliveries: [],
    participants: [
      { participantId: 'member-0', kind: 'agent', state: 'active', displayName: '通用助手', role: '日常问答、写作和文件处理', assistant: { id: 'asst_0', revision: 1 }, avatarId: 'pearl', createdAt: 1, updatedAt: 1 },
      { participantId: 'member-1', kind: 'agent', state: 'active', displayName: '写作润色', role: '改写、精简、统一语气', assistant: { id: 'asst_1', revision: 1 }, avatarId: 'vangogh', createdAt: 1, updatedAt: 1 },
      { participantId: 'member-2', kind: 'agent', state: 'active', displayName: '代码审查', role: '读代码、找问题、给出修改建议', assistant: { id: 'asst_2', revision: 1 }, avatarId: 'ada', createdAt: 1, updatedAt: 1 },
    ] };
  snapshot.status.value.state.selection = { kind: 'team', conversationId: conversation.conversationId };
  snapshot.view.selection = snapshot.status.value.state.selection; snapshot.view.title = conversation.title; snapshot.view.groupCount = snapshot.team.conversations.length; snapshot.view.teamState = 'ready'; snapshot.view.team = snapshot.team;
  snapshot.teamList = { ok: true, value: { kind: 'assistant.team-conversation-list', availability: snapshot.team.availability, conversations: snapshot.team.conversations } };
  return snapshot;
}
async function bridge(context) {
  await context.addInitScript(() => {
    const calls = [], listeners = new Set();
    window.__workbenchCalls = calls;
    window.__workbenchEvent = event => { for (const listen of listeners) listen(event); };
    window.wanexWorkbench = { subscribe: listen => { listeners.add(listen); return () => listeners.delete(listen); }, request: async input => {
      calls.push(input);
      if (input.type === 'terminal-open') {
        if (window.__holdTerminalOpen) await new Promise(done => { window.__releaseTerminalOpen = done; });
        return { cwd: '/fixture/project' };
      }
    } };
    window.__clipboardWrites = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__clipboardWrites.push(text); } } });
  });
}
try {
  for (const config of process.argv.includes('--motion-only') ? [] : configs) {
    active = fixture(config);
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await bridge(context);
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin);
    await page.locator('[data-ui-action="toggle-group-details"]').click(); await expect(pane(page)).toBeVisible();
    const memoryScope = { kind: 'group', id: 'team-0' };
    const memory = { scope: memoryScope, id: 'mem_group_conclusion', revision: 1, state: 'saved', text: 'Keep the shared interface small.', updatedAt: 1 };
    const memoryResult = settings => ({ ok: true, action: 'read-memories', snapshot: active, output: { kind: 'web.memory', result: { kind: 'assistant.memory-page', scope: memoryScope, settings, records: [memory], history: [] } } });
    await page.locator('[data-ui-close-workbench]').click();
    await expect(pane(page)).toBeHidden();
    await page.evaluate(response => window.__lunarRespondActions('read-memories', [response]), memoryResult({ revision: 1, recall: true, suggestions: true, useUserMemory: false }));
    await page.locator('[data-ui-action="toggle-group-details"]').click();
    const groupMemory = pane(page).locator('[data-ui-team-memory]');
    await expect(groupMemory).toContainText(memory.text);
    const useYourMemory = groupMemory.getByRole('switch', { name: label(config, '使用你的记忆', 'Use your memory'), exact: true });
    await expect(useYourMemory).not.toBeChecked();
    await page.evaluate(({ snapshot }) => window.__lunarRespondActions('configure-memory', [{ ok: true, action: 'configure-memory', snapshot, output: { kind: 'web.memory', result: { kind: 'assistant.memory-settings.saved', settings: { revision: 2, recall: true, suggestions: true, useUserMemory: true } } } }]), { snapshot: active });
    await useYourMemory.check(); await expect(useYourMemory).toBeChecked();
    assert.deepEqual((await page.evaluate(() => window.__lunarActions)).filter(call => call.type === 'configure-memory').at(-1).input, { scope: memoryScope, useUserMemory: true, expectedRevision: 1, recall: true, suggestions: true });
    await photo(page, prefix + '-group-memory');
    const reference = await context.newPage(), url = pathToFileURL(referencePath); url.search = `quiet=1&motion=reduce&mode=${config.mode}&conv=g-weekly&panel=members`;
    await reference.goto(url.href); await reference.waitForFunction(() => !!window.WX_APP);
    await compare(page, reference, config, 'members', [
      ['heading', '[data-ui-team-context] h3', '[data-pane="members"] h3'],
      ['tray', '[data-ui-team-context] ul', '[data-pane="members"] .tray'],
      ['member', '[data-ui-team-participant]', '[data-pane="members"] .member-row'],
      ['name', '[data-ui-team-participant] strong', '[data-pane="members"] .member-row .t-medium'],
      ['role', '[data-ui-team-participant] small', '[data-pane="members"] .member-row .sub'],
      ['coordinator', '[data-ui-team-coordinator] > span:nth-child(3)', '[data-pane="members"] .tag-accent'],
      ['assign', '[data-ui-assign-coordinator]', '[data-pane="members"] .btn-ghost'],
      ['add', '[data-ui-add-team-member]', '[data-pane="members"] .pane-foot button'],
    ]);
    await photo(page, prefix + '-members'); await photo(reference, prefix + '-members-reference');
    assert.equal(await pane(page).locator('h2').count(), 0, 'no duplicated group title');
    assert.equal(await pane(page).locator('[data-ui-team-mode] button').count(), 0, 'no unsupported mode switching');
    await page.evaluate(snapshot => window.__lunarRespondActions('set-team-coordinator', [{ ok: false, action: 'set-team-coordinator', snapshot, message: 'PRIVATE_CONFLICT', hold: true }]), active);
    const assign = page.locator('[data-ui-assign-coordinator="member-1"]');
    await assign.evaluate(node => { node.click(); node.click(); }); await expect(assign).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('set-team-coordinator'));
    await expect(pane(page).getByRole('alert')).toBeVisible();
    await photo(page, prefix + '-coordinator-conflict');
    const changed = structuredClone(active); changed.team.page.conversation.coordinatorParticipantId = 'member-1';
    await page.evaluate(snapshot => window.__lunarRespondActions('set-team-coordinator', [{ ok: true, action: 'set-team-coordinator', snapshot }]), changed);
    await assign.click(); await expect(page.locator('[data-ui-team-participant="member-1"]')).toHaveAttribute('data-ui-team-coordinator', 'true');
    assert.deepEqual(mutations(await page.evaluate(() => window.__lunarActions)), Array.from({ length: 2 }, () => ({ type: 'set-team-coordinator', input: { conversationId: 'team-0', expectedCoordinatorParticipantId: 'member-0', coordinatorParticipantId: 'member-1' } })), 'one exact CAS per explicit press');
    await page.locator('[data-ui-add-team-member]').click(); await expect(page.locator('[data-ui-team-member-form] [role="combobox"]')).toBeFocused();
    await photo(page, prefix + '-add-member');
    const memberSelect = await page.locator('[data-ui-team-member-form] [role="combobox"]').boundingBox(); assert.ok(memberSelect.y >= 0 && memberSelect.y + memberSelect.height <= (config.height ?? 960), 'member picker visible after expansion');
    await page.locator('[data-ui-cancel-member]').click(); await expect(page.locator('[data-ui-add-team-member]')).toBeFocused();
    await page.locator('[data-ui-group-menu-trigger]').click(); await page.getByRole('menuitem', { name: label(config, '关闭群组', 'Close group'), exact: true }).click();
    const confirm = page.getByRole('alertdialog'); await expect(confirm).toBeVisible();
    await page.evaluate(snapshot => window.__lunarRespondActions('close-team-conversation', [{ ok: false, action: 'close-team-conversation', snapshot, message: 'PRIVATE_CLOSE', hold: true }]), changed);
    const close = confirm.getByRole('button', { name: label(config, '关闭群组', 'Close group'), exact: true });
    await close.evaluate(node => { node.click(); node.click(); }); await expect(close).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('close-team-conversation'));
    await expect(confirm.getByRole('alert')).toBeVisible(); await photo(page, prefix + '-close-failed');
    await confirm.getByRole('button', { name: label(config, '保持打开', 'Keep open'), exact: true }).click();
    await expect(page.locator('[data-ui-group-menu-trigger]')).toBeFocused();
    assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_')), false, 'safe local feedback does not expose raw action failures');
    // Re-enter the member pane with a real linked-project response. It owns no
    // file authority; the controlled Client only exercises the existing CAS.
    const project = { id: `prj_${'a'.repeat(64)}`, name: 'Project A', displayPath: '/fixture/project' };
    const projectPage = { kind: 'assistant.group-folders', canPick: false, folders: [project], link: { revision: 1, folder: project } };
    await page.getByRole('tab', { name: label(config, '成果', 'Results'), exact: true }).click();
    await page.evaluate(({ snapshot, result }) => window.__lunarRespondActions('read-group-folders', [{ ok: true, action: 'read-group-folders', snapshot, output: { kind: 'web.group-folders', result } }]), { snapshot: changed, result: projectPage });
    await page.getByRole('tab', { name: label(config, '成员', 'Members'), exact: true }).click();
    const projects = page.locator('[data-ui-group-project]');
    await projects.getByRole('button', { name: /Project A/u }).click();
    const unlink = projects.getByRole('button', { name: label(config, '解除关联', 'Unlink folder'), exact: true });
    await unlink.click();
    await page.evaluate(snapshot => window.__lunarRespondActions('link-group-folder', [{ ok: false, action: 'link-group-folder', snapshot, message: 'PRIVATE_PROJECT', hold: true }]), changed);
    const unlinkConfirm = page.getByRole('alertdialog');
    await unlinkConfirm.getByRole('button', { name: label(config, '解除关联', 'Unlink folder'), exact: true }).evaluate(node => { node.click(); node.click(); });
    await expect(unlinkConfirm.getByRole('button', { name: label(config, '解除关联', 'Unlink folder'), exact: true })).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('link-group-folder')); await expect(unlinkConfirm.getByRole('alert')).toBeVisible();
    await photo(page, prefix + '-unlink-failed');
    await unlinkConfirm.getByRole('button', { name: label(config, '取消', 'Cancel'), exact: true }).click(); await expect(unlink).toBeFocused();
    assert.deepEqual((await page.evaluate(() => window.__lunarActions)).filter(call => call.type === 'link-group-folder'), [{ type: 'link-group-folder', input: { conversationId: 'team-0', folderId: null, expectedRevision: 1 } }]);
    await page.evaluate(({ snapshot, result }) => window.__lunarRespondActions('read-group-folders', [{ ok: true, action: 'read-group-folders', snapshot, output: { kind: 'web.group-folders', result } }]), { snapshot: changed, result: projectPage });
    await page.locator('[data-ui-action="open-team-sources"]').click();
    const sources = page.locator('[data-ui-team-sources]'); await expect(sources).toBeVisible();
    await expect(sources.getByRole('tab', { name: label(config, '文件夹知识', 'Folder knowledge'), exact: true })).toBeEnabled();
    await sources.getByRole('tab', { name: label(config, '记忆', 'Memory'), exact: true }).click();
    await sources.locator('textarea').fill('保留群组结论草稿');
    await sources.getByRole('tab', { name: label(config, '资料', 'Sources'), exact: true }).click();
    const discard = page.locator('[data-ui-settings-confirmation="memory-discard"]');
    await expect(discard).toBeVisible(); await photo(page, prefix + '-sources-dirty');
    await discard.getByRole('button', { name: label(config, '继续编辑', 'Keep editing'), exact: true }).click();
    await expect(sources.locator('textarea')).toHaveValue('保留群组结论草稿');
    await sources.getByRole('tab', { name: label(config, '文件夹知识', 'Folder knowledge'), exact: true }).click();
    await discard.getByRole('button', { name: label(config, '放弃更改', 'Discard changes'), exact: true }).click();
    await expect(sources.getByRole('tab', { name: label(config, '文件夹知识', 'Folder knowledge'), exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(sources.locator('textarea')).toHaveValue(''); await photo(page, prefix + '-project-knowledge');
    await sources.getByRole('button', { name: label(config, '关闭记忆', 'Close memory'), exact: true }).click(); await expect(sources).toHaveCount(0);
    await expect(page.locator('[data-ui-action="open-team-sources"]')).toBeFocused();
    await publish(page, fixture(config, false)); await page.locator('[data-ui-close-workbench]').click();
    await page.locator('[data-ui-action="open-results"]').click();
    await page.locator('[data-ui-result-section="deliveries"] li > button').filter({ hasText: '设计规范.md' }).click();
    await expect(page.locator('[data-ui-copy-resource]')).toBeEnabled();
    await page.locator('[data-ui-copy-resource]').click();
    assert.deepEqual(await page.evaluate(() => window.__clipboardWrites), [await readFile(join(fixtures, 'md.bytes'), 'utf8')]);
    const fileUrl = pathToFileURL(referencePath); fileUrl.search = `quiet=1&motion=reduce&mode=${config.mode}&panel=results`;
    await reference.goto(fileUrl.href); await reference.locator('[data-pane="results"] [data-action="preview"]').first().click();
    await compare(page, reference, config, 'file header', [
      ['header', '[data-ui-results-reader] > header', '[data-pane="detail"] .pane-title'],
      ['copy', '[data-ui-copy-resource]', '[data-pane="detail"] .pane-title [data-copy]'],
    ]);
    await photo(page, prefix + '-file-copy'); await photo(reference, prefix + '-file-reference');
    await page.locator('[data-ui-workbench-add]').click(); await page.getByRole('menuitem', { name: label(config, '终端', 'Terminal'), exact: true }).click();
    const clear = page.locator('.workbench-terminal-clear'); await expect(clear).toBeEnabled();
    await page.getByRole('button', { name: label(config, '选择工作目录', 'Choose folder'), exact: true }).click();
    await expect(page.locator('.workbench-terminal-cwd')).toHaveText('/fixture/project');
    const id = (await page.evaluate(() => window.__workbenchCalls)).find(call => call.type === 'terminal-open').id;
    const frame = page.frameLocator('.workbench-terminal-frame');
    await page.evaluate(id => window.__workbenchEvent({ kind: 'output', id, sequence: 1, data: 'BEFORE_CLEAR\r\n中文输出\r\n❯ ' }), id);
    await expect(frame.locator('.xterm-rows')).toContainText('BEFORE_CLEAR');
    const before = await page.evaluate(() => window.__workbenchCalls.filter(call => call.type === 'terminal-input').length);
    await clear.click(); await expect(frame.locator('.xterm-rows')).not.toContainText('BEFORE_CLEAR');
    assert.equal(await page.evaluate(() => window.__workbenchCalls.filter(call => call.type === 'terminal-input').length), before, 'clear sends no shell input');
    await expect(page.locator('.workbench-terminal-frame')).toBeFocused();
    await page.evaluate(id => window.__workbenchEvent({ kind: 'output', id, sequence: 2, data: '\r\nAFTER_CLEAR\r\n' }), id);
    await expect(frame.locator('.xterm-rows')).toContainText('AFTER_CLEAR');
    await expect.poll(() => page.evaluate(() => window.__workbenchCalls.filter(call => call.type === 'terminal-ack').map(call => call.sequence))).toEqual([1, 2]);
    await page.evaluate(id => window.__workbenchEvent({ kind: 'output', id, sequence: 2, data: 'DUPLICATE' }), id);
    await page.evaluate(id => window.__workbenchEvent({ kind: 'output', id: id + '-other', sequence: 3, data: 'FOREIGN' }), id);
    await expect(frame.locator('.xterm-rows')).not.toContainText('DUPLICATE'); await expect(frame.locator('.xterm-rows')).not.toContainText('FOREIGN');
    const acknowledgements = await page.evaluate(() => window.__workbenchCalls.filter(call => call.type === 'terminal-ack'));
    await page.evaluate(id => window.postMessage({ kind: 'terminal.ack', id, sequence: 99 }, '*'), id);
    await expect.poll(() => page.evaluate(() => window.__workbenchCalls.filter(call => call.type === 'terminal-ack'))).toEqual(acknowledgements);
    await reference.evaluate(() => window.WX_APP.openTool('terminal'));
    await compare(page, reference, config, 'terminal', [
      ['surface', '[data-ui-terminal-tool]', '.pane[data-active="true"] .term'],
      ['toolbar', '.workbench-terminal-bar', '.pane[data-active="true"] .term-bar'],
      ['dots', '.workbench-terminal-dots', '.pane[data-active="true"] .term-dots'],
      ['dot', '.workbench-terminal-dots i', '.pane[data-active="true"] .term-dots i'],
      ['title', '.workbench-terminal-title', '.pane[data-active="true"] .term-title'],
      ['cwd', '.workbench-terminal-cwd', '.pane[data-active="true"] .term-cwd'],
      ['clear', '.workbench-terminal-clear', '.pane[data-active="true"] [data-clear]'],
    ]);
    assert.equal(await frame.locator('body').evaluate(node => getComputedStyle(node).backgroundColor), await page.locator('[data-ui-terminal-tool]').evaluate(node => getComputedStyle(node).backgroundColor), 'opaque frame matches parent palette');
    await photo(page, prefix + '-terminal'); await photo(reference, prefix + '-terminal-reference');
    await page.evaluate(id => window.__workbenchEvent({ kind: 'exit', id, code: 3 }), id); await expect(page.locator('.workbench-terminal-exit')).toBeVisible();
    await clear.click(); await expect(clear).toBeEnabled();
    await photo(page, prefix + '-terminal-exit');
    assert.equal((await page.evaluate(() => window.__workbenchCalls)).filter(call => call.type === 'terminal-open').length, 1, 'one controlled shell admission');
    if (config.width === 1440) {
      const switched = fixture({ ...config, mode: 'dark' }, false);
      await page.evaluate(id => window.__workbenchEvent({ kind: 'output', id, sequence: 3, data: '\r\nTHEME_CONTENT\r\n' }), id);
      await expect(frame.locator('.xterm-rows')).toContainText('THEME_CONTENT');
      await publish(page, switched); await expect(frame.locator('.xterm-rows')).toContainText('THEME_CONTENT');
      await expect.poll(() => frame.locator('body').evaluate(node => getComputedStyle(node).backgroundColor)).toBe(await page.locator('[data-ui-terminal-tool]').evaluate(node => getComputedStyle(node).backgroundColor));
      await page.locator('[data-ui-workbench-add]').click(); await page.getByRole('menuitem', { name: '终端', exact: true }).click();
      await page.evaluate(() => { window.__holdTerminalOpen = true; });
      await page.getByRole('button', { name: '选择工作目录', exact: true }).click();
      const goal = page.getByRole('tab', { name: '目标', exact: true }); await goal.click(); await expect(goal).toBeFocused();
      await page.evaluate(() => window.__releaseTerminalOpen());
      await expect(page.locator('.workbench-terminal-cwd').last()).toHaveText('/fixture/project');
      await expect(goal).toBeFocused();
      assert.equal((await page.evaluate(() => window.__workbenchCalls)).filter(call => call.type === 'terminal-open').length, 2, 'one request for each explicit terminal open');
    }
    assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_')), false);
    evidence.paths.push({ config, checks: ['prototype member/file/terminal attributes', 'coordinator exact CAS/lock/error/retry', 'close confirm error/cancel/focus', 'member expansion/focus', 'project unlink exact CAS/lock/local error/cancel focus', 'sources/project tabs/dirty draft/discard/focus', 'verified copy', 'real opaque xterm output/clear/exact ack/foreign-source and duplicate rejection/exit'] });
    await context.close();
  }
  for (const width of [1440, 390]) {
    active = fixture({ mode: 'light', locale: 'zh-CN' });
    active.status.value.state.preferences.motion = active.settings.value.renderer.preferences.motion = active.view.motion = 'full';
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await bridge(context);
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin); await page.locator('[data-ui-action="toggle-group-details"]').click();
    const url = pathToFileURL(referencePath); url.search = 'quiet=1&motion=full&mode=light';
    await reference.goto(url.href); await reference.waitForFunction(() => !document.querySelector('[data-booting]'));
    const freeze = async (target, selector) => {
      try { await target.waitForFunction(selector => document.querySelector(selector)?.getAnimations().filter(a => ['opacity', 'transform'].includes(a.transitionProperty) && !a.effect.pseudoElement).length === 2, selector); }
      catch (error) {
        await writeFile(join(out, `motion-failure-${width}.json`), JSON.stringify(await target.evaluate(selector => { const n = document.querySelector(selector); return { html: n?.outerHTML, shell: document.querySelector('[data-ui-assistant-shell]')?.outerHTML.slice(0, 800), style: n ? { opacity: getComputedStyle(n).opacity, transform: getComputedStyle(n).transform, transition: getComputedStyle(n).transition } : null, animations: n?.getAnimations().map(a => ({ property: a.transitionProperty, timing: a.effect.getTiming(), pseudo: a.effect.pseudoElement })) }; }, selector), null, 2)); throw error;
      }
      await target.locator(selector).evaluate(node => { window.__sourcesAllMotion = node.getAnimations(); window.__sourcesMotion = window.__sourcesAllMotion.filter(a => ['opacity', 'transform'].includes(a.transitionProperty) && !a.effect.pseudoElement); window.__sourcesAllMotion.forEach(a => a.pause()); });
    };
    const sample = (target, time) => target.evaluate(time => {
      window.__sourcesAllMotion.forEach(a => { a.currentTime = time; });
      return window.__sourcesMotion.map(animation => {
        const timing = animation.effect.getTiming(), property = animation.transitionProperty, style = getComputedStyle(animation.effect.target);
        const value = property === 'transform' && style.display === 'none' ? animation.effect.getKeyframes().at(-1)[property] : style.getPropertyValue(property);
        return { property, duration: timing.duration, delay: timing.delay, easing: timing.easing, progress: animation.effect.getComputedTiming().progress, value: property === 'transform' ? Array.from(new DOMMatrix(value === 'none' ? undefined : value).toFloat64Array(), value => Number(value.toFixed(6))) : value };
      }).sort((a, b) => a.property.localeCompare(b.property));
    }, time);
    for (const direction of ['open', 'close']) {
      if (direction === 'open') { await page.locator('[data-ui-action="open-team-sources"]').click(); await freeze(page, '[data-ui-team-sources]'); await reference.evaluate(() => document.querySelector('#d-assistant').showModal()); }
      else { await page.locator('[data-ui-team-sources] > header button').click(); await freeze(page, '[data-ui-team-sources]'); await reference.evaluate(() => document.querySelector('#d-assistant').close()); }
      await freeze(reference, '#d-assistant');
      for (const fraction of [0, .25, .5, .75, 1]) {
        const time = fraction * (direction === 'open' ? 380 : 140), actual = await sample(page, time), expected = await sample(reference, time);
        assert.deepEqual(actual, expected, `${width} sources ${direction} at ${fraction}`); evidence.comparisons.push({ width, stage: 'generic dialog motion', direction, fraction, actual, expected });
        await photo(page, `${width}-sources-${direction}-${fraction}`); await photo(reference, `${width}-dialog-reference-${direction}-${fraction}`);
      }
      await page.evaluate(() => window.__sourcesAllMotion.forEach(a => a.finish())); await reference.evaluate(() => window.__sourcesAllMotion.forEach(a => a.finish()));
    }
    await expect(page.locator('[data-ui-team-sources]')).toHaveCount(0);
    await expect(page.locator('[data-ui-action="open-team-sources"]')).toBeFocused();
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' });
    await page.locator('[data-ui-action="open-team-sources"]').click();
    assert.equal(await page.locator('[data-ui-team-sources]').evaluate(node => node.getAnimations().length), 0);
    await photo(page, `${width}-sources-reduced-forced`);
    await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-team-sources]')).toHaveCount(0);
    evidence.paths.push({ width, checks: ['generic dialog open/close at 0/25/50/75/100%', 'actual exit retention and final focus', 'system reduced motion and forced colors'] });
    await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
} catch (error) { evidence.failure = String(error.stack ?? error); throw error; }
finally { await writeFile(join(out, 'member-terminal.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
