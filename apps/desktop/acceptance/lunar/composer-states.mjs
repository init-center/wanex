import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: composer-states.mjs <fixtures> <output>');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
// The composer derives upload availability from the selected assistant's real
// endpoint capabilities, not the preprojected view flags in the base fixture.
for (const endpoint of base.modelEndpoints.value.endpoints) endpoint.model.inputModalities = ['text', 'image', 'document'];
base.descriptor.value.commands.push({ command: 'prepareConversationAttachment' });
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], errors: [], externalRequests: [], scope: 'production renderer under Host CSP, controlled queue/upload/prediction ports; no model, native picker, user store or OS effects' };
const imageBytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aSw0AAAAASUVORK5CYII=','base64');
const imageResource={resourceId:'composer-image',sha256:createHash('sha256').update(imageBytes).digest('hex'),kind:'image',mediaType:'image/png',sizeBytes:imageBytes.length,label:'参考图.png'};
const fixtureResources={...JSON.parse(await readFile(join(fixtures,'resources.json'),'utf8')),[imageResource.resourceId]:imageResource};
let active;
const mutations = calls => calls.filter(call => !['read-group-folders', 'list-assistants', 'read-context-compaction', 'read-workspace-change'].includes(call.type));
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (name==='resources.json'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(fixtureResources));}
    if (['assistants.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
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
const attachment = { kind: 'assistant.attachment', resourceId: 'md', sha256: 'bd6746c9302dfeefda5bed5c9c6a27db26d58b99fa498893ba4155963225339e', resourceKind: 'file', mediaType: 'text/markdown', previewKind: 'file', label: '设计规范.md', sizeBytes: 117, state: 'available', addedAt: 1 };
const queue = [{ kind: 'assistant.conversation-queue.item', operationId: 'queued-1959', sessionId: 'session_react', text: '随后再检查设置页面', revision: 3, mutable: true, canSteer: true, attachmentCount: 0, state: 'queued', createdAt: 1, updatedAt: 1 }];
function running(snapshot, state = 'running') {
  const next = structuredClone(snapshot), live = state === 'running';
  next.conversation.state = next.view.conversationState = state;
  next.conversation.canCancel = next.view.conversationCanCancel = live;
  next.conversation.canSubmit = next.view.conversationCanSubmit = !live;
  next.conversation.canQueueFollowUp = next.view.conversationCanQueueFollowUp = live;
  if (next.conversation.operation) { next.conversation.operation.state = state; next.conversation.operation.finishedAt = live ? undefined : Date.now(); next.conversation.operation.capabilities = { terminal: !live, regeneratable: !live, cancellable: live, steerable: live }; }
  return next;
}
async function response(page, action, snapshot, ok = true, hold = false) { await page.evaluate(({action,snapshot,ok,hold}) => window.__lunarRespondActions(action, [{ ok, action, snapshot, hold, ...(ok ? {} : { message: 'PRIVATE_COMPOSER_FAILURE' }) }]), {action,snapshot,ok,hold}); }
try {
  for (const config of configs) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: config.locale, theme: config.mode, motion: 'reduce', composerPredictions: false };
    active.status.value.state.preferences = preferences; active.settings.value.renderer.preferences = preferences; active.view.theme = config.mode; active.view.motion = 'reduce'; active.view.conversationAttachments = [attachment]; active.view.conversationAttachmentAccept = 'image/*,text/*';
    const context = await browser.newContext({ viewport: { width: config.width, height: config.height ?? 960 }, hasTouch: !!config.touch, reducedMotion: 'reduce' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), prefix = `${config.width}${config.height ? 'x' + config.height : ''}-${config.mode}-${config.locale}`;
    page.on('pageerror', error => evidence.errors.push(error.message)); page.on('console', message => { if (message.type() === 'error') evidence.errors.push(message.text()); });
    await page.goto(origin + '?composer-flow');
    const draft = page.locator('[data-ui-composer] textarea'); await draft.fill('保留输入草稿');
    const reference = await context.newPage(), url = pathToFileURL(referencePath); url.search = `quiet=1&motion=reduce&mode=${config.mode}`;
    await reference.goto(url.href); await reference.waitForFunction(() => !!window.WX_APP);
    await reference.evaluate(() => window.WX_APP.addAttachment({ name: '设计规范.md', ext: 'MD' }));
    await compare(page, reference, config, 'attachments', [
      ['tray', '[aria-label="' + label(config, '附件', 'Attachments') + '"]', '#attachments'],
      ...(!config.touch ? [['attachment', '[data-ui-attachment]', '#attachments .att'], ['remove', '[data-ui-action="remove-conversation-attachment"]', '#attachments .icon-btn']] : []),
      ['paper', '[data-ui-attachment] > [data-kind]', '#attachments .paper'],
    ]);
    await photo(page, prefix + '-attachment'); await photo(reference, prefix + '-attachment-reference');
    assert.equal(await page.locator('[data-ui-attachment] small').evaluate(node => node.getBoundingClientRect().height), 1, 'secondary metadata remains available without a second visual row');
    const removed = structuredClone(active); removed.view.conversationAttachments = [];
    await response(page, 'remove-conversation-attachment', removed, true, true);
    const remove = page.locator('[data-ui-action="remove-conversation-attachment"]');
    await remove.evaluate(node => { node.click(); node.click(); }); await expect(remove).toBeDisabled();
    await page.evaluate(() => window.__lunarReleaseAction('remove-conversation-attachment'));
    await expect(page.locator('[data-ui-attachment]')).toHaveCount(0); await expect(draft).toHaveValue('保留输入草稿');
    assert.deepEqual((await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'remove-conversation-attachment'), [{ type: 'remove-conversation-attachment', input: { resourceId: 'md', sessionId: 'session_react' } }]);
    if (config.width === 1440 || config.touch) {
      const bytes = await readFile(join(fixtures, 'md.bytes'));
      const input = page.locator('[data-ui-attachment-input]');
      await page.evaluate(() => window.__lunarRespondProviders('upload', [{ ok: false, message: 'PRIVATE_UPLOAD_FAILURE', hold: true }]));
      await input.setInputFiles({ name: '设计规范.md', mimeType: 'text/markdown', buffer: bytes });
      await expect(page.locator('[data-ui-action="open-add-menu"]')).toBeDisabled().catch(async error => {
        await writeFile(join(out, prefix + '-upload-diagnostic.json'), JSON.stringify(await page.evaluate(() => ({ calls: window.__lunarProviderCalls, input: document.querySelector('[data-ui-attachment-input]')?.outerHTML, error: document.querySelector('[data-ui-error]')?.textContent, text: document.body.textContent })), null, 2));
        throw error;
      });
      await page.evaluate(() => window.__lunarReleaseProvider('upload'));
      await expect(page.locator('[data-ui-error]')).toContainText(label(config, '附件上传失败', 'Attachment upload failed'));
      await expect(draft).toHaveValue('保留输入草稿'); await photo(page, prefix + '-upload-failed');
      await page.evaluate(snapshot => window.__lunarRespondProviders('upload', [{ ok: true, hold: true, result: { kind: 'web.attachment-uploaded', attachment: snapshot.view.conversationAttachments[0], attachments: { kind: 'assistant.conversation-attachments', draftKey: 'session_react', sessionId: 'session_react', attachments: snapshot.view.conversationAttachments }, snapshot } }]), active);
      await input.setInputFiles({ name: '设计规范.md', mimeType: 'text/markdown', buffer: bytes });
      await expect(page.locator('[data-ui-action="open-add-menu"]')).toBeDisabled(); await photo(page, prefix + '-upload-pending');
      await page.evaluate(() => window.__lunarReleaseProvider('upload'));
      await expect(page.locator('[data-ui-attachment]')).toBeVisible(); await expect(draft).toHaveValue('保留输入草稿');
      const uploads = (await page.evaluate(() => window.__lunarProviderCalls)).filter(call => call.method === 'upload');
      assert.equal(uploads.length, 2, 'one upload per explicit selection');
      for (const upload of uploads) assert.deepEqual(upload.request, { label: '设计规范.md', mediaType: 'text/markdown', sessionId: 'session_react', content: Array.from(bytes) }, 'exact draft bytes and target');
      await photo(page, prefix + '-upload-success');
      let imageMode='hold',imageGets=0,releaseImage;
      await context.route(origin+'/bytes/composer-image',async route=>{imageGets++;if(imageMode==='hold')await new Promise(done=>{releaseImage=done;});await route.fulfill({status:200,contentType:'image/png',headers:{'Cache-Control':'no-store'},body:imageBytes});});
      const imageSnapshot=structuredClone(active);imageSnapshot.view.conversationAttachments=[{...attachment,...imageResource,kind:'assistant.attachment',resourceKind:'image',previewKind:'image'}];
      await publish(page,imageSnapshot);
      const thumbnail=page.locator('[data-ui-attachment="composer-image"] [data-ui-resource-preview]');
      await expect(thumbnail).toHaveAttribute('data-ui-preview-state','loading');
      await page.waitForFunction(()=>!!document.querySelector('[data-ui-attachment="composer-image"] img'));
      const measure=()=>page.locator('[data-ui-composer-surface]').evaluate(node=>{const r=node.getBoundingClientRect(),f=node.querySelector('[data-ui-attachment] > [data-ui-resource-preview]').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,thumbWidth:f.width,thumbHeight:f.height};});
      await thumbnail.evaluate(node=>Promise.all(node.closest('[data-ui-attachment]').getAnimations().map(a=>a.finished.catch(()=>{}))));
      const pendingGeometry=await measure();await photo(page,prefix+'-image-loading');
      await expect.poll(()=>!!releaseImage).toBe(true);imageMode='good';releaseImage();await expect(thumbnail).toHaveAttribute('data-ui-preview-state','ready');
      assert.deepEqual(await measure(),pendingGeometry,'image completion does not move the composer');
      const thumb=await thumbnail.locator('img').evaluate(node=>({width:node.getBoundingClientRect().width,height:node.getBoundingClientRect().height,radius:getComputedStyle(node).borderRadius,fit:getComputedStyle(node).objectFit}));
      assert.deepEqual(thumb,{width:30,height:30,radius:'10px',fit:'cover'});await photo(page,prefix+'-image-ready');
      await publish(page,active);await expect(thumbnail).toHaveCount(0);
      await page.evaluate(()=>window.__lunarRespondResources([{ok:false,message:'PRIVATE_PREVIEW_FAILURE'}]));await publish(page,imageSnapshot);await expect(thumbnail).toHaveAttribute('data-ui-preview-state','failed');
      await expect(thumbnail.locator('button')).toHaveAttribute('data-ui-resource-preview-retry','composer-image');
      await thumbnail.evaluate(node=>Promise.all(node.closest('[data-ui-attachment]').getAnimations().map(a=>a.finished.catch(()=>{}))));
      assert.deepEqual(await measure(),pendingGeometry,'image failure does not move the composer');await photo(page,prefix+'-image-failed');
      assert.equal(await page.getByText('PRIVATE_PREVIEW_FAILURE',{exact:false}).count(),0);
      await thumbnail.locator('button').focus();await page.keyboard.press('Enter');await expect(thumbnail).toHaveAttribute('data-ui-preview-state','ready');
      const prepared=await page.evaluate(()=>window.__lunarResourceCalls.filter(call=>call.resourceId==='composer-image'));
      assert.deepEqual(prepared,Array.from({length:3},()=>({resourceId:imageResource.resourceId,sha256:imageResource.sha256,purpose:'preview',sessionId:'session_react'})),'one initial preview, one failed preparation and one explicit retry');
      assert.ok(imageGets>=1 && imageGets<=2,'decoded image reuse does not start new speculative requests');await expect(draft).toHaveValue('保留输入草稿');
      const owner=structuredClone(imageSnapshot);owner.conversation.sessionId='session_other';owner.conversation.operation=undefined;owner.conversation.operationId=undefined;owner.view.conversationAttachments=[];
      await publish(page,owner);await expect(page.locator('[data-ui-attachment="composer-image"]')).toHaveCount(0);await expect.poll(()=>page.evaluate(()=>window.__lunarResourceReleases.filter(call=>call.resourceId==='composer-image').length)).toBe(2);await publish(page,active);

    }
    active = running(removed); active.conversation.queuedMessages = queue;
    await publish(page, active);
    await reference.evaluate(() => { const slot = document.querySelector('#queue-slot'); slot.innerHTML = '<div class="queue"><div class="queue-head">待发送消息 1 条</div><div class="queued"><span class="grow truncate">随后再检查设置页面</span><button class="btn btn-sm btn-ghost">引导当前回复</button><button class="icon-btn icon-btn-sm">×</button></div></div>'; });
    const item = page.locator('[data-ui-queued-message]'); await expect(item).toBeVisible();
    if (!config.touch) await compare(page, reference, config, 'queue', [['heading', '[data-ui-conversation-queue] > div', '#queue-slot .queue-head'], ['row', '[data-ui-queued-message]', '#queue-slot .queued'], ['guide', '[data-ui-action="guide-queued-message"]', '#queue-slot .btn']]);
    await photo(page, prefix + '-queue');
    await page.locator('[data-ui-action="edit-queued-message"]').click(); const editor = item.locator('textarea'); await expect(editor).toBeFocused();
    await editor.fill('保存我的队列草稿');
    await response(page, 'mutate-queued-message', active, false, true);
    const save = page.locator('[data-ui-action="save-queued-message"]'); await save.evaluate(node => { node.click(); node.click(); });
    await expect(save).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('mutate-queued-message'));
    await expect(editor).toHaveValue('保存我的队列草稿'); await expect(save).toBeEnabled();
    await expect(item.getByRole('alert')).toContainText(label(config, '未能确认队列更新', 'Could not confirm the queue update'));
    assert.equal(await page.locator('[data-ui-error]').count(), 0, 'queue owns its feedback'); await photo(page, prefix + '-queue-failed');
    const revised = structuredClone(active); revised.conversation.queuedMessages = [{ ...queue[0], revision: 4 }]; await publish(page, revised);
    await expect(save).toBeDisabled(); await expect(editor).toHaveValue('保存我的队列草稿'); await photo(page, prefix + '-queue-conflict');
    await editor.press('Escape'); await expect(page.locator('[data-ui-action="edit-queued-message"]')).toBeFocused();
    await page.locator('[data-ui-action="edit-queued-message"]').click(); await editor.fill('使用最新版本');
    const changed = structuredClone(revised); changed.conversation.queuedMessages[0].text = '使用最新版本'; changed.conversation.queuedMessages[0].revision = 5;
    await response(page, 'mutate-queued-message', changed); await save.click(); await expect(editor).toHaveCount(0); await expect(page.locator('[data-ui-action="edit-queued-message"]')).toBeFocused();
    const empty = structuredClone(changed); empty.conversation.queuedMessages = [];
    await response(page, 'mutate-queued-message', empty, true, true);
    const guide = page.locator('[data-ui-action="guide-queued-message"]'); await guide.focus(); await guide.evaluate(node => { node.click(); node.click(); }); await expect(guide).toBeDisabled(); await page.evaluate(() => window.__lunarReleaseAction('mutate-queued-message'));
    await expect(item).toHaveCount(0); await expect(draft).toBeFocused();
    const calls = (await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'mutate-queued-message');
    assert.deepEqual(calls, [
      { type: 'mutate-queued-message', input: { sessionId: 'session_react', itemId: 'queued-1959', expectedRevision: 3, action: 'edit', text: '保存我的队列草稿' } },
      { type: 'mutate-queued-message', input: { sessionId: 'session_react', itemId: 'queued-1959', expectedRevision: 4, action: 'edit', text: '使用最新版本' } },
      { type: 'mutate-queued-message', input: { sessionId: 'session_react', itemId: 'queued-1959', expectedRevision: 5, action: 'steer', operationId: 'operation_react' } },
    ]);
    await expect(draft).toHaveValue('保留输入草稿');
    // A prediction must follow an observed completion; reopening history makes no request.
    await draft.fill(''); const live = running(empty); live.status.value.state.preferences.composerPredictions = live.settings.value.renderer.preferences.composerPredictions = true;
    await page.bringToFront(); await publish(page, live); await expect(page.locator('[data-ui-action="cancel-conversation"]')).toBeVisible(); await expect(page.locator('[data-ui-composer-prediction]')).toHaveCount(0);
    const completed = running(live, 'succeeded'); await publish(page, completed);
    const hint = page.locator('[data-ui-composer-prediction]'); await expect(hint).toBeVisible(); await expect(draft).toHaveAttribute('placeholder', '把方案整理成实施步骤'); await expect(draft).toHaveValue('');
    await reference.evaluate(() => { document.querySelector('#predict-hint').hidden = false; document.querySelector('#attachments').replaceChildren(); });
    await compare(page, reference, config, 'prediction', [...(!config.touch ? [['hint', '[data-ui-composer-prediction]', '#predict-hint']] : []), ['keycap', '[data-ui-composer-prediction] kbd', '#predict-hint .kbd']].filter(([name]) => !(config.touch && name === 'keycap')));
    await photo(page, prefix + '-prediction');
    await draft.focus(); await draft.press('Shift+Tab'); await expect(hint).toBeVisible(); await draft.focus(); await draft.press('Tab');
    await expect(draft).toHaveValue('把方案整理成实施步骤'); await expect(draft).toBeFocused(); await expect(hint).toHaveCount(0);
    assert.equal((await page.evaluate(() => window.__lunarActions)).filter(a => a.type === 'submit-conversation').length, 0, 'prediction adoption never sends');
    assert.equal((await page.evaluate(() => window.__lunarPredictions)).filter(a => a.type === 'request').length, 1);
    assert.equal(await page.locator('body').textContent().then(text => text.includes('PRIVATE_')), false);
    if (config.touch) for (const button of await page.locator('[data-ui-conversation-queue] button:visible, [data-ui-attachment] button:visible').all()) { const box = await button.boundingBox(); assert.ok(box.height >= 44, 'coarse input action'); }
    evidence.paths.push({ config, checks: ['prototype attachment/queue/prediction', 'controlled attachment removal', 'queue exact CAS/double lock/failed/conflict/retained drafts', 'editor focus/cancel/save', 'explicit steer', 'observed completion prediction', 'Tab adoption and no submit'] }); await context.close();
  }
  for (const width of [1440, 390]) {
    active = structuredClone(base);
    const preferences = { ...active.status.value.state.preferences, language: 'zh-CN', theme: 'light', motion: 'full', composerPredictions: false };
    active.status.value.state.preferences = active.settings.value.renderer.preferences = preferences; active.view.theme = 'light'; active.view.motion = 'full'; active.view.conversationAttachments = []; active.conversation.queuedMessages = [];
    const context = await browser.newContext({ viewport: { width, height: 960 }, reducedMotion: 'no-preference' });
    await context.route('**/*', route => { const url = route.request().url(); if (/^(?:file:|data:|blob:)/u.test(url) || url.startsWith(origin)) return route.continue(); evidence.externalRequests.push(url); return route.abort(); });
    const page = await context.newPage(), reference = await context.newPage();
    page.on('pageerror', error => evidence.errors.push(error.message));
    await page.goto(origin + '?composer-flow');
    await reference.goto(pathToFileURL(referencePath).href + '?quiet=1&motion=full&mode=light'); await reference.waitForFunction(() => !!window.WX_APP);
    const freeze = async (target, selector) => target.locator(selector).first().evaluate(node => { window.__composerMotion = node.getAnimations().find(a => a.constructor.name === 'CSSAnimation'); if (!window.__composerMotion) throw new Error('Missing composer entry motion'); window.__composerMotion.pause(); });
    // The prototype's filled entry leaves scale:1 underneath its unfilled exit;
    // production retires that entry. Both are the identical unit scale at t=end.
    const sample = (target, fraction) => target.evaluate(fraction => { const a = window.__composerMotion, timing = a.effect.getTiming(); a.currentTime = Number(timing.duration) * fraction; const style = getComputedStyle(a.effect.target); return { duration: timing.duration, easing: timing.easing === 'linear' ? a.effect.getKeyframes()[0].easing : timing.easing, opacity: Number(style.opacity), scale: style.scale === 'none' ? '1' : style.scale, transform: style.transform }; }, fraction);
    const attached = structuredClone(active); attached.view.conversationAttachments = [attachment]; await publish(page, attached);
    await freeze(page, '[data-ui-attachment]');
    await reference.evaluate(() => window.WX_APP.addAttachment({ name: '设计规范.md', ext: 'MD' })); await freeze(reference, '#attachments .att');
    for (const fraction of [0, .25, .5, .75, 1]) { const actual = await sample(page, fraction), expected = await sample(reference, fraction); assert.deepEqual(actual, expected, 'attachment entry'); evidence.comparisons.push({ width, motion: 'attachment entry', fraction, actual, expected }); await photo(page, `${width}-attachment-${fraction}`); await photo(reference, `${width}-attachment-reference-${fraction}`); }
    await page.evaluate(() => window.__composerMotion.finish()); await reference.evaluate(() => window.__composerMotion.finish());
    const queued = structuredClone(attached); queued.conversation.queuedMessages = queue; await publish(page, queued); await freeze(page, '[data-ui-queued-message]');
    await reference.evaluate(() => { document.querySelector('#queue-slot').innerHTML = '<div class="queue"><div class="queued">随后再检查设置页面</div></div>'; }); await freeze(reference, '#queue-slot .queued');
    for (const fraction of [0, .25, .5, .75, 1]) { const actual = await sample(page, fraction), expected = await sample(reference, fraction); assert.deepEqual(actual, expected, 'queue entry'); evidence.comparisons.push({ width, motion: 'queue entry', fraction, actual, expected }); await photo(page, `${width}-queue-${fraction}`); await photo(reference, `${width}-queue-reference-${fraction}`); }
    await page.evaluate(() => window.__composerMotion.finish()); await reference.evaluate(() => window.__composerMotion.finish());
    // A confirmed removal keeps only a noninteractive presentation until the exact authored exit ends.
    await page.locator('[data-ui-action="remove-conversation-attachment"]').focus();
    await page.evaluate(() => {
      const original=Element.prototype.animate;
      Element.prototype.animate=function(...args){const a=original.apply(this,args);if(this.matches?.('[data-ui-attachment-exiting]')){a.pause();window.__composerMotion=a;}return a;};
    });
    const detached=structuredClone(queued);detached.view.conversationAttachments=[];
    await response(page,'remove-conversation-attachment',detached,true,true);
    await page.locator('[data-ui-action="remove-conversation-attachment"]').evaluate(node=>{node.click();node.click();});
    assert.equal(await page.locator('[data-ui-attachment]').getAttribute('data-ui-attachment-exiting'),null,'pending acknowledgement does not retire a file');
    await page.evaluate(()=>window.__lunarReleaseAction('remove-conversation-attachment'));
    await expect(page.locator('[data-ui-attachment-exiting]')).toHaveAttribute('inert','');
    await expect(page.locator('[data-ui-attachment-exiting] button')).toBeDisabled();
    await expect(page.locator('[data-ui-composer] textarea')).toBeFocused();
    await reference.locator('#attachments [data-action="remove-att"]').evaluate(node=>{
      const original=Element.prototype.animate;Element.prototype.animate=function(...args){const a=original.apply(this,args);if(this.matches?.('.att')){a.pause();window.__composerMotion=a;}return a;};node.click();
    });
    for(const fraction of [0,.25,.5,.75,1]){const actual=await sample(page,fraction),expected=await sample(reference,fraction);assert.deepEqual(actual,expected,'attachment exit');evidence.comparisons.push({width,motion:'attachment exit',fraction,actual,expected});await photo(page,`${width}-attachment-exit-${fraction}`);await photo(reference,`${width}-attachment-exit-reference-${fraction}`);}
    await page.evaluate(()=>window.__composerMotion.finish());await reference.evaluate(()=>window.__composerMotion.finish());await expect(page.locator('[data-ui-attachment]')).toHaveCount(0);
    assert.deepEqual(mutations(await page.evaluate(()=>window.__lunarActions)),[{type:'remove-conversation-attachment',input:{resourceId:'md',sessionId:'session_react'}}],'one explicit removal only');
    await page.emulateMedia({ reducedMotion: 'reduce', forcedColors: 'active' }); await publish(page, active); await publish(page, attached); await expect(page.locator('[data-ui-attachment]')).toBeVisible();
    assert.ok(await page.locator('[data-ui-attachment]').evaluate(node => node.getAnimations().every(a => Number(a.effect.getTiming().duration) <= .01)), 'reduced attachment entry has no movement delay');
    await photo(page, `${width}-input-reduced-forced`); const actions = await page.evaluate(() => window.__lunarActions); assert.equal(mutations(actions).length, 1, 'motion adds no execution beyond the explicit removal');
    evidence.paths.push({ width, checks: ['attachment and queue 0/25/50/75/100% entry', 'acknowledged attachment 140ms exit with inert/focus/one exact removal', 'reduced motion', 'forced colors', 'no execution'] }); await context.close();
  }
  assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.externalRequests, []);
  console.log(JSON.stringify({ paths: evidence.paths.length, comparisons: evidence.comparisons.length, screenshots: evidence.screenshots.length, errors: evidence.errors, externalRequests: evidence.externalRequests }));
} catch (error) { evidence.failure = String(error.stack ?? error); throw error; }
finally { await writeFile(join(out, 'composer-states.json'), JSON.stringify(evidence, null, 2)); await browser.close(); await new Promise(done => server.close(done)); }
