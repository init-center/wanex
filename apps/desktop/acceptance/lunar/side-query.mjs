import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory, mode] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: side-query.mjs <fixtures> <output> [inspect]');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], differences: [], errors: [], externalRequests: [], scope: 'production renderer under Host CSP, controlled temporary question and full access confirmation only; no model, notifications, user store or native effects' };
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
const configs = [{width:1440,mode:'light',locale:'zh-CN'}, {width:1181,mode:'dark',locale:'en'}, {width:1180,mode:'light',locale:'zh-CN'}, {width:861,mode:'dark',locale:'en'}, {width:860,mode:'light',locale:'zh-CN'}, {width:561,mode:'dark',locale:'en'}, {width:560,mode:'light',locale:'zh-CN'}, {width:390,mode:'dark',locale:'en'}, {width:390,height:480,mode:'light',locale:'zh-CN',touch:true}];
const inspect = node => { const s=getComputedStyle(node); return { radius:s.borderRadius,padding:s.padding,color:s.color,background:s.backgroundColor,size:s.fontSize,weight:s.fontWeight,line:s.lineHeight,border:s.borderWidth,shadow:s.boxShadow }; };
async function photo(page,name) { await page.screenshot({path:join(out,name+'.png')}); evidence.screenshots.push(name); }
async function compare(page,reference,config,name,a,e,keys) {
  const actual=await page.locator(a).first().evaluate(inspect),expected=await reference.locator(e).first().evaluate(inspect);
  const pick=value=>keys?Object.fromEntries(keys.map(key=>[key,value[key]])):value;
  evidence.comparisons.push({config,name,actual:pick(actual),expected:pick(expected)});
  if(JSON.stringify(pick(actual))!==JSON.stringify(pick(expected))) { evidence.differences.push({config,name,actual:pick(actual),expected:pick(expected)}); if(mode!=='inspect') assert.deepEqual(pick(actual),pick(expected),name); }
}
async function checkBounds(locator,config) {const b=await locator.boundingBox();assert(b.x>=0 && b.y>=0 && b.x+b.width<=config.width+1 && b.y+b.height<=(config.height??960)+1,'menu remains in viewport');}
async function respond(page,action,result) { await page.evaluate(({action,result})=>window.__lunarRespondActions(action,[result]),{action,result}); }
function configure(config,motion='reduce') {
  const next=structuredClone(base), prefs={...next.status.value.state.preferences,language:config.locale,theme:config.mode,motion};
  next.view.theme=config.mode;next.view.motion=motion;next.status.value.state.preferences=next.settings.value.renderer.preferences=prefs;
  const endpoint=structuredClone(next.modelEndpoints.value.endpoints[0]);endpoint.id='endpoint_next';endpoint.model.id='gpt-next';endpoint.active=false;
  next.modelEndpoints.value.endpoints.push(endpoint);next.settings.value.profile.endpoints.push(endpoint);next.settings.value.profile.endpointCount=2;
  return next;
}
async function publish(page,next){await page.evaluate(next=>window.__lunarPublishSnapshot(next),next);}
async function mutations(page,type){return page.evaluate(type=>window.__lunarActions.filter(action=>action.type===type),type);}
async function openAside(page) {
  await page.locator('[data-ui-action="open-add-menu"]').click();
  await page.locator('[data-ui-action="open-aside"]').click();
  await expect(page.locator('[data-ui-conversation-action-panel="aside"]')).toBeVisible();
}
async function openOriginalAside(page) {
  await page.evaluate(()=>{window.WX.openMenu(document.querySelector('[data-menu="m-add"]'),false);});
  await page.locator('[data-add="aside"]').click();await page.locator('.aside').waitFor();
}
const aside='[data-ui-conversation-action-panel="aside"]';
function queryState(next,state,extra={}) { const result=structuredClone(next);result.sideQuery={kind:'web.side-query',state,queryId:'aside-fixture',sessionId:result.conversation.sessionId,question:'临时问题',...extra};result.view.sideQueryCanStart=state==='idle';return result; }
try {
  for(const config of mode==='motion-only'?[]:configs) {
    active=configure(config);active.view.sideQueryCanStart=true;active.sideQuery={kind:'web.side-query',state:'idle'};
    const context=await browser.newContext({viewport:{width:config.width,height:config.height??960},hasTouch:!!config.touch,reducedMotion:'reduce'});
    await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage(),prefix=`${config.width}${config.height?'x'+config.height:''}-${config.mode}-${config.locale}`;
    page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
    await page.goto(origin);await reference.goto(pathToFileURL(referencePath).href+`?quiet=1&motion=reduce&mode=${config.mode}&conv=weather`);
    const composer=page.locator('[data-ui-composer] textarea');await composer.fill('主问题草稿');
    const originalGeometry=await composer.boundingBox();await openAside(page);await openOriginalAside(reference);
    const input=page.locator('[data-ui-side-query-form] textarea');await expect(input).toBeFocused();await reference.locator('.aside input').focus();
    await page.mouse.move(0,0);await reference.mouse.move(0,0);
    await compare(page,reference,config,'temporary card',aside,'.aside');
    await compare(page,reference,config,'temporary header',aside+' > header','.aside .card-head');
    await compare(page,reference,config,'temporary form','[data-ui-side-query-form]','.aside-form');
    await compare(page,reference,config,'temporary field','[data-ui-side-query-form] textarea','.aside-form input');
    await compare(page,reference,config,'temporary close',aside+' > header button','.aside .card-head button');
    await compare(page,reference,config,'temporary send','[data-ui-side-query-form] button','.aside-form .send');
    const icon=await page.locator(aside+' > header > svg').evaluate(node=>({size:getComputedStyle(node).width,stroke:getComputedStyle(node).strokeWidth,paths:[...node.querySelectorAll('path')].map(p=>p.getAttribute('d'))}));
    const expectedIcon=await reference.locator('.aside .card-head > svg').evaluate(node=>({size:getComputedStyle(node).width,stroke:getComputedStyle(node).strokeWidth,paths:[...node.querySelectorAll('path')].map(p=>p.getAttribute('d'))}));assert.deepEqual(icon,expectedIcon,'same actual temporary question glyph');
    const actualInset=await page.locator(aside).evaluate(node=>{const composer=document.querySelector('[data-ui-composer-surface]').getBoundingClientRect(),card=node.getBoundingClientRect();return {left:card.left-composer.left,right:composer.right-card.right};});const expectedInset=await reference.locator('.aside').evaluate(node=>{const composer=document.querySelector('#composer').getBoundingClientRect(),card=node.getBoundingClientRect();return {left:card.left-composer.left,right:composer.right-card.right};});assert.deepEqual(actualInset,expectedInset,'aside uses the actual composer column, not its outer padded dock');
    await checkBounds(page.locator(aside),config);assert.deepEqual(await composer.boundingBox(),originalGeometry,'absolute aside does not move composer');
    await photo(page,prefix+'-aside');await photo(reference,prefix+'-aside-reference');
    await input.fill('临时问题');await page.keyboard.press('Escape');await expect(page.locator(aside)).toBeHidden();await expect(page.locator('[data-ui-action="open-add-menu"]')).toBeFocused();await openAside(page);await expect(input).toHaveValue('临时问题');await expect(input).toBeFocused();
    await respond(page,'start-side-query',{action:'start-side-query',ok:false,snapshot:active,message:'PRIVATE_ASIDE_FAILURE',hold:true});
    const form=page.locator('[data-ui-side-query-form]');await form.evaluate(node=>{node.requestSubmit();node.requestSubmit();});assert.equal((await mutations(page,'start-side-query')).length,1);await expect(form.locator('button')).toBeDisabled();
    await page.evaluate(()=>window.__lunarReleaseAction('start-side-query'));await expect(form.locator('[role="alert"]')).toBeVisible();assert.equal(await page.getByText('PRIVATE_ASIDE_FAILURE').count(),0);assert.equal(await page.locator('[data-ui-error]').count(),0);await expect(input).toHaveValue('临时问题');await photo(page,prefix+'-aside-failure');
    const runningQuery=queryState(active,'running');await respond(page,'start-side-query',{action:'start-side-query',ok:true,snapshot:runningQuery});await form.locator('button').click();await expect(page.locator('[data-ui-side-query-state="running"]')).toBeVisible();
    const starts=await mutations(page,'start-side-query');assert.equal(starts.length,2);assert.deepEqual(starts[0],starts[1]);
    await respond(page,'cancel-side-query',{action:'cancel-side-query',ok:false,snapshot:runningQuery,message:'PRIVATE_CANCEL_FAILURE'});await page.locator('[data-ui-action="cancel-side-query"]').click();await expect(page.locator(aside+' [role="alert"]')).toBeVisible();await photo(page,prefix+'-aside-running-failed');
    const succeeded=queryState(active,'succeeded',{answerText:'这是临时回答。\n\n**保留 Markdown 渲染**，不替代主问题。'});await publish(page,succeeded);await expect(page.locator('[data-ui-side-query-answer] strong')).toHaveText('保留 Markdown 渲染');
    await reference.locator('.aside input').fill('临时问题');await reference.locator('.aside-form').evaluate(node=>node.requestSubmit());await expect(reference.locator('.aside-q')).toHaveText('临时问题');
    await compare(page,reference,config,'temporary question bubble','[data-ui-side-query-question]','.aside-q');await photo(page,prefix+'-aside-answer');
    await page.locator('[data-ui-action="adopt-side-query"]').click();await expect(page.locator(aside)).toBeHidden();await expect(composer).toBeFocused();await expect(composer).toHaveValue('主问题草稿\n\n临时问题\n\n这是临时回答。\n\n**保留 Markdown 渲染**，不替代主问题。');assert.equal((await mutations(page,'submit-conversation')).length,0);
    await openAside(page);await respond(page,'dismiss-side-query',{action:'dismiss-side-query',ok:true,snapshot:active});await page.locator('[data-ui-action="dismiss-side-query"]').click();await expect(input).toHaveValue('');await expect(input).toBeFocused();await page.keyboard.press('Escape');
    // Full access preserves explicit acknowledgement, exact CAS, safe retry and current-scope invalidation.
    const openFull=async()=>{await page.locator('[data-ui-permission-selector]').click();await page.locator('[data-ui-permission-mode="full_access"] button').click();};
    await openFull();await reference.evaluate(()=>document.querySelector('#d-full-access').showModal());
    const confirmation=page.locator('[data-ui-confirm-dialog="full-access"]'),confirm=page.locator('[data-ui-confirm-action="full-access"]'),ack=page.locator('[data-ui-confirm-acknowledgement="full-access"] input');
    await expect(confirm).toBeDisabled();await compare(page,reference,config,'full access shell','[data-ui-confirm-dialog="full-access"]','#d-full-access');await compare(page,reference,config,'full access title','[data-ui-confirm-dialog="full-access"] h2','#d-full-title');await compare(page,reference,config,'full access acknowledgement','[data-ui-confirm-acknowledgement="full-access"]','#d-full-access .ack');
    await compare(page,reference,config,'full access confirm','[data-ui-confirm-action="full-access"]','#full-enable');
    await ack.check();await respond(page,'configure-workspace-permissions',{action:'configure-workspace-permissions',ok:false,snapshot:active,message:'PRIVATE_FULL_ACCESS_FAILURE',hold:true});await confirm.evaluate(node=>{node.click();node.click();});assert.equal((await mutations(page,'configure-workspace-permissions')).length,1);await page.keyboard.press('Escape');await expect(confirmation).toBeVisible();await page.evaluate(()=>window.__lunarReleaseAction('configure-workspace-permissions'));await expect(confirmation.locator('[role="alert"]')).toBeVisible();await expect(ack).toBeChecked();assert.equal(await page.locator('[data-ui-error]').count(),0);assert.equal(await page.getByText('PRIVATE_FULL_ACCESS_FAILURE').count(),0);await photo(page,prefix+'-permission-failed');
    const permitted=structuredClone(active);for(const value of [permitted.view.workspaceFolders,permitted.workspaceFolders.value]){value.permissions.preset='full_access';value.permissions.revision++;}
    await respond(page,'configure-workspace-permissions',{action:'configure-workspace-permissions',ok:true,snapshot:permitted});await confirm.click();await expect(confirmation).toBeHidden();await expect(page.locator('[data-ui-permission-selector]')).toHaveAttribute('data-ui-permission-selector','full_access');const permissionActions=await mutations(page,'configure-workspace-permissions');assert.equal(permissionActions.length,2);assert.deepEqual(permissionActions[0],permissionActions[1]);assert.equal(permissionActions[0].input.confirmFullAccess,true);assert.equal(permissionActions[0].input.expectedRevision,active.view.workspaceFolders.permissions.revision);
    await publish(page,active);await openFull();await expect(ack).not.toBeChecked();await ack.check();const changed=structuredClone(active);changed.view.workspaceFolders.permissions.revision++;await publish(page,changed);await expect(confirmation).toBeHidden();assert.equal((await mutations(page,'configure-workspace-permissions')).length,2);
    await openFull();await expect(ack).not.toBeChecked();await page.keyboard.press('Escape');await expect(confirmation).toBeHidden();
    evidence.paths.push({config,checks:['temporary question draft/focus/reopen','local failure and explicit retry','synchronous start lock and exact actions','running cancellation failure','safe Markdown answer and explicit draft adoption','dismiss acknowledgement','full permission acknowledgement/CAS/double press/busy escape/failure/retry/canonical label/revision invalidation','zero main conversation submission']});await context.close();
  }
  for(const width of [1440,390]) {
    const config={width,mode:'light',locale:'zh-CN'};active=configure(config,'full');active.view.sideQueryCanStart=true;active.sideQuery={kind:'web.side-query',state:'idle'};
    const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'no-preference'});await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage();page.on('pageerror',e=>evidence.errors.push(e.message));await page.goto(origin);await reference.goto(pathToFileURL(referencePath).href+'?quiet=1&motion=full&mode=light&conv=weather');
    await openAside(page);await openOriginalAside(reference);
    const capture=(target,selector)=>target.evaluate(selector=>{const node=document.querySelector(selector),animation=node.getAnimations().find(a=>a.constructor.name==='CSSAnimation');if(!animation)throw new Error('Missing animation '+selector);animation.pause();window.__asideMotion={node,animation};},selector);
    const sample=(target,time)=>target.evaluate(time=>{const {node,animation}=window.__asideMotion;animation.currentTime=time;const timing=animation.effect.getTiming(),style=getComputedStyle(node),m=new DOMMatrix(style.transform==='none'?undefined:style.transform);return {timing:{duration:timing.duration,easing:timing.easing==='linear'?animation.effect.getKeyframes()[0].easing:timing.easing},opacity:Number(style.opacity),transform:[m.a,m.b,m.c,m.d,m.e,m.f].map(n=>Number(n.toFixed(6)))};},time);
    async function motion(name,duration){await capture(page,aside);await capture(reference,'.aside');for(const fraction of [0,.25,.5,.75,1]){const actual=await sample(page,duration*fraction),expected=await sample(reference,duration*fraction);assert.deepEqual(actual,expected,name);evidence.comparisons.push({width,motion:name,fraction,actual,expected});await photo(page,`${width}-${name}-${fraction}`);await photo(reference,`${width}-${name}-reference-${fraction}`);}await page.evaluate(()=>window.__asideMotion.animation.finish());await reference.evaluate(()=>window.__asideMotion.animation.finish());}
    await motion('aside-open',380);
    await page.locator(aside+' > header button').evaluate(node=>node.click());await reference.locator('.aside [data-action="close-aside"]').evaluate(node=>node.click());await expect(page.locator(aside)).toHaveAttribute('inert','');await motion('aside-close',140);await expect(page.locator(aside)).toBeHidden();
    await openAside(page);await page.locator('[data-ui-side-query-form] textarea').fill('草稿保留');await page.locator(aside+' > header button').evaluate(node=>node.click());await openAside(page);await expect(page.locator('[data-ui-side-query-form] textarea')).toHaveValue('草稿保留');await expect(page.locator('[data-ui-side-query-form] textarea')).toBeFocused();
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});await page.keyboard.press('Escape');await expect(page.locator(aside)).toBeHidden();await openAside(page);await photo(page,`${width}-aside-reduce-forced`);assert.equal((await mutations(page,'start-side-query')).length,0);
    evidence.paths.push({width,checks:['actual open/close frames at 0/25/50/75/100%','exit inert','reverse reopen retains draft/focus','reduced/forced colours','zero query/model requests']});await context.close();
  }
  assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.externalRequests,[]);
  console.log(JSON.stringify({paths:evidence.paths.length,comparisons:evidence.comparisons.length,differences:evidence.differences.length,screenshots:evidence.screenshots.length,errors:evidence.errors,externalRequests:evidence.externalRequests}));
} catch(error){evidence.failure=String(error.stack??error);throw error;}
finally{await writeFile(join(out,'side-query.json'),JSON.stringify(evidence,null,2));await browser.close();await new Promise(done=>server.close(done));}
