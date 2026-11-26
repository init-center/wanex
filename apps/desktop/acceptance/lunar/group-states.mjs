import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1968-lunar-group/current');
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
let active, currentPage;
const evidence = { configurations: [], comparisons: [], motion: [], screenshots: [], errors: [], external: [], csp: [] };
const server = createServer(async (req, res) => {
  try {
    const name = req.url.slice(1).split('?')[0];
    if (name === 'fixture.json') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(active)); }
    if (['assistants.json', 'resources.json'].includes(name)) { res.setHeader('Content-Type', 'application/json'); return res.end(await readFile(join(fixtures, name))); }
    if (['app.js', 'app.css'].includes(name)) { res.setHeader('Content-Type', name.endsWith('css') ? 'text/css' : 'application/javascript'); return res.end(await readFile(join(out, name))); }
    res.setHeader('Content-Security-Policy', "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self'; frame-src 'self'");
    res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="app"></div><script type="module" src="/app.js"></script>');
  } catch (error) { res.statusCode = 500; res.end(String(error)); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const { chromium, expect } = createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const referenceURL = pathToFileURL('/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html').href;

const profiles = JSON.parse(await readFile(join(fixtures, 'assistants.json'), 'utf8'));
function snapshot(cfg) {
  const x = structuredClone(base), preferences = { ...x.status.value.state.preferences, theme: cfg.mode, language: cfg.locale, motion: 'full' };
  x.status.value.state.preferences = x.settings.value.renderer.preferences = preferences; Object.assign(x.view, preferences);
  return x;
}
const style = (n, props) => Object.fromEntries(props.map(p => [p, getComputedStyle(n).getPropertyValue(p)]));
async function compare(a, e, props, name) { const actual = await a.evaluate(style, props), expected = await e.evaluate(style, props); evidence.comparisons.push({ name, actual, expected }); assert.deepEqual(actual, expected, name); }
async function settle(page) { await page.evaluate(async () => { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); await Promise.all(document.getAnimations().filter(a => Number.isFinite(a.effect.getComputedTiming().endTime)).map(a => a.finished.catch(() => {}))); }); }
async function photo(page, name) { await settle(page); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false); await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' }); evidence.screenshots.push(name); }
async function respond(page, type, values) { await page.evaluate(({type, values}) => window.__lunarRespondActions(type, values), {type, values}); }
const result = (ok, hold = false) => ({ ok, hold, action: 'create-team-conversation', snapshot: active, ...(ok ? {} : { message: 'PRIVATE_CREATE_DIAGNOSTIC' }) });
async function open(page, zh) { if (await page.locator('[data-ui-action="open-conversations"]').isVisible()) await page.locator('[data-ui-action="open-conversations"]').click(); await page.getByRole('button', { name: zh ? '新建群组' : 'New group', exact: true }).click(); }
async function motion(actual, expected, name) {
  for (const n of [actual, expected]) await n.evaluate(n => { n._dialogMotion = n.getAnimations().filter(a => ['opacity', 'transform'].includes(a.transitionProperty)); n._dialogMotion.forEach(a => a.pause()); });
  const timing = n => n._dialogMotion.map(a => ({ property: a.transitionProperty, timing: a.effect.getTiming() })).sort((a,b) => a.property.localeCompare(b.property));
  const aTiming = await actual.evaluate(timing), eTiming = await expected.evaluate(timing); assert.equal(aTiming.length, 2, name); assert.deepEqual(aTiming, eTiming, name + ' timing');
  const frames = [];
  for (const p of [0,.25,.5,.75,1]) {
    const sample = (n, p) => { n._dialogMotion.forEach(a => a.currentTime = Number(a.effect.getTiming().duration) * p); const s = getComputedStyle(n); return { opacity: s.opacity, transform: s.transform }; };
    const a = await actual.evaluate(sample, p), e = await expected.evaluate(sample, p); assert.deepEqual(a, e, name + ' ' + p); frames.push({ p, actual: a, expected: e });
  }
  evidence.motion.push({ name, timing: aTiming, frames });
  for (const n of [actual, expected]) await n.evaluate(n => n._dialogMotion.forEach(a => a.finish()));
}
try {
 for (const cfg of [{ width:1440,mode:'light',locale:'zh-CN' },{ width:861,mode:'dark',locale:'en' },{ width:390,mode:'dark',locale:'en',touch:true },{ width:390,height:480,mode:'light',locale:'zh-CN',touch:true }]) {
  active=snapshot(cfg); const context=await browser.newContext({viewport:{width:cfg.width,height:cfg.height??960},hasTouch:!!cfg.touch});
  const page=currentPage=await context.newPage(), ref=await context.newPage(), zh=cfg.locale==='zh-CN', prefix=`${cfg.width}${cfg.height?'x'+cfg.height:''}-${cfg.mode}`;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(evidence.external.push(r.request().url()),r.abort()));
  page.on('pageerror',e=>evidence.errors.push(e.message)); page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
  await page.addInitScript(()=>{window._csp=[];document.addEventListener('securitypolicyviolation',e=>window._csp.push(e.effectiveDirective));});
  await page.goto(origin); const draft=page.locator('[data-ui-composer] textarea'); await draft.fill('保留主对话草稿');
  const background = await page.locator('[data-ui-conversation-timeline]').evaluate(n=>({top:n.scrollTop,y:n.getBoundingClientRect().y}));
  await ref.goto(referenceURL);await ref.waitForFunction(()=>window.WX);await ref.evaluate(mode=>{document.documentElement.dataset.mode=mode;document.documentElement.dataset.theme='moon';},cfg.mode);
  await open(page,zh);const dialog=page.locator('[data-ui-team-create-dialog]');await expect(dialog.locator('input[type="checkbox"]')).toHaveCount(3);
  await ref.locator('#d-group').evaluate(n=>n.showModal());
  await motion(dialog,ref.locator('#d-group'),prefix+'-open');await settle(page);await settle(ref);
  await dialog.locator('[data-ui-team-create-header] button').focus();await ref.locator('#d-group .dialog-head button').focus();await settle(page);await settle(ref);
  for(const [a,e,props] of [
   [dialog,ref.locator('#d-group'),['width','padding','border-radius','background-color','color']],
   [dialog.locator('[data-ui-team-create-header]'),ref.locator('#d-group .dialog-head'),['padding','gap']],
   [dialog.locator('h2').first(),ref.locator('#d-group h2'),['font-size','line-height','font-weight','color']],
   [dialog.locator('[data-ui-team-create-body]'),ref.locator('#d-group .dialog-body'),['padding','gap']],
   [dialog.locator('[data-ui-team-create-body]>label input'),ref.locator('#g-name'),['padding','border-radius','font-size','line-height','background-color']],
   [dialog.locator('[data-ui-team-member-picker]>label').first(),ref.locator('#g-members>label').first(),['min-height','padding','gap','border-radius']],
   [dialog.locator('[data-ui-member-count]'),ref.locator('#g-count'),['font-size','font-weight','color']],
   [dialog.locator('[data-ui-form-actions]'),ref.locator('#d-group .dialog-foot'),['padding','gap']],
  ]) await compare(a,e,props,prefix);
  const name=dialog.locator('[data-ui-team-create-body]>label input'); await name.fill('设计复核');
  await dialog.locator('input[type="checkbox"]').nth(0).check();await dialog.locator('input[type="checkbox"]').nth(1).check();
  await ref.locator('#g-members input').first().check();await page.mouse.move(0,0);await ref.mouse.move(0,0);await settle(page);await settle(ref);
  await compare(dialog.locator('[data-ui-team-member-picker]>label').first(),ref.locator('#g-members>label').first(),['background-color'],prefix+'-selected');
  await photo(page,prefix+'-selected');
  const footer=dialog.locator('[data-ui-form-actions]'), box=await footer.boundingBox(), bounds=await dialog.boundingBox(); assert(box.y>=bounds.y && box.y+box.height<=bounds.y+bounds.height+.5,'fixed actions stay inside dialog');
  // A held failure is one request even when submit is fired twice; retry retains the same admitted identity.
  await respond(page,'create-team-conversation',[result(false,true),result(true,true)]);
  await dialog.locator('form').evaluate(n=>{n.requestSubmit();n.requestSubmit();});
  await expect.poll(()=>page.evaluate(()=>window.__lunarActions.filter(a=>a.type==='create-team-conversation').length)).toBe(1);
  await page.keyboard.press('Escape');await expect(dialog).toBeVisible();await page.evaluate(()=>window.__lunarReleaseAction('create-team-conversation'));
  await expect(dialog.locator('[role="alert"]')).toBeVisible();assert.equal((await page.locator('body').innerText()).includes('PRIVATE_CREATE_DIAGNOSTIC'),false);await photo(page,prefix+'-failed');
  await expect(name).toHaveValue('设计复核');await expect(dialog.locator('input[type="checkbox"]:checked')).toHaveCount(2);
  await footer.locator('button[type="submit"]').click();await expect.poll(()=>page.evaluate(()=>window.__lunarActions.filter(a=>a.type==='create-team-conversation').length)).toBe(2);
  const requests=await page.evaluate(()=>window.__lunarActions.filter(a=>a.type==='create-team-conversation'));assert.deepEqual(requests[0],requests[1]);assert.deepEqual(requests[0].input.members,profiles.slice(0,2).map(p=>({assistantId:p.id,expectedRevision:p.revision})));
  await page.evaluate(()=>window.__lunarReleaseAction('create-team-conversation'));await expect(dialog).toBeHidden();await expect(draft).toHaveValue('保留主对话草稿');
  assert.deepEqual(await page.locator('[data-ui-conversation-timeline]').evaluate(n=>({top:n.scrollTop,y:n.getBoundingClientRect().y})),background);
  if(await page.locator('[data-ui-close-workbench]').isVisible()) await page.locator('[data-ui-close-workbench]').click();
  await ref.locator('#d-group').evaluate(n=>n.close());await settle(ref);await open(page,zh);await expect(dialog.locator('input[type="checkbox"]')).toHaveCount(3);await settle(page);await ref.locator('#d-group').evaluate(n=>n.showModal());await settle(ref);
  await dialog.locator('[data-ui-team-create-header] button').click();await ref.locator('#d-group').evaluate(n=>n.close());await motion(dialog,ref.locator('#d-group'),prefix+'-close');await expect(dialog).toBeHidden();
  assert.equal(await page.evaluate(()=>window.__lunarActions.filter(a=>!['read-context-compaction','read-group-folders','list-assistants','create-team-conversation'].includes(a.type)).length),0,'no inference, replay or unrelated action');
  evidence.csp.push(...await page.evaluate(()=>window._csp));evidence.configurations.push(cfg);await context.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.external,[]);assert.deepEqual(evidence.csp,[]);await writeFile(join(out,'group-states.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify({passed:true,configurations:evidence.configurations.length,comparisons:evidence.comparisons.length,motion:evidence.motion.length,screenshots:evidence.screenshots.length}));
} catch(error) { if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:join(out,'failure.png')});await writeFile(join(out,'failure.html'),await currentPage.content());} throw error; }
finally {await browser.close();await new Promise(done=>server.close(done));}
