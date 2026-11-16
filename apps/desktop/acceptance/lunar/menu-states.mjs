import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory, mode] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: menu-states.mjs <fixtures> <output> [inspect]');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], differences: [], errors: [], externalRequests: [], scope: 'production renderer under Host CSP, controlled menus only; no model, notifications, user store or native effects' };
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
const assistants = JSON.parse(await readFile(join(fixtures, 'assistants.json'), 'utf8'));
const configs = [{width:1440,mode:'light',locale:'zh-CN'}, {width:1181,mode:'dark',locale:'en'}, {width:1180,mode:'light',locale:'zh-CN'}, {width:861,mode:'dark',locale:'en'}, {width:860,mode:'light',locale:'zh-CN'}, {width:561,mode:'dark',locale:'en'}, {width:560,mode:'light',locale:'zh-CN'}, {width:390,mode:'dark',locale:'en'}, {width:390,height:480,mode:'light',locale:'zh-CN',touch:true}];
const inspect = node => { const s=getComputedStyle(node); return { radius:s.borderRadius,padding:s.padding,color:s.color,background:s.backgroundColor,size:s.fontSize,weight:s.fontWeight,line:s.lineHeight,border:s.borderWidth,shadow:s.boxShadow }; };
async function photo(page,name) { await page.screenshot({path:join(out,name+'.png')}); evidence.screenshots.push(name); }
async function compare(page,reference,config,name,a,e,keys) {
  const actual=await page.locator(a).first().evaluate(inspect),expected=await reference.locator(e).first().evaluate(inspect);
  const pick=value=>keys?Object.fromEntries(keys.map(key=>[key,value[key]])):value;
  evidence.comparisons.push({config,name,actual:pick(actual),expected:pick(expected)});
  if(JSON.stringify(pick(actual))!==JSON.stringify(pick(expected))) { evidence.differences.push({config,name,actual:pick(actual),expected:pick(expected)}); if(mode!=='inspect') assert.deepEqual(pick(actual),pick(expected),name); }
}
async function openReference(page,id) {
  await page.evaluate(id=>{const old=document.querySelector('.menu:popover-open');if(old)old.hidePopover();window.WX.openMenu(document.querySelector(`[data-menu="${id}"]`),false);},id);
  await page.mouse.move(0,0);
}
async function checkBounds(locator,config) {const b=await locator.boundingBox();assert(b.x>=0 && b.y>=0 && b.x+b.width<=config.width+1 && b.y+b.height<=(config.height??960)+1,'menu remains in viewport');}
async function settledPopup(locator) {
  await expect(locator).not.toHaveAttribute('data-starting-style','');
  await locator.evaluate(node=>Promise.all(node.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{}))));
}
async function respond(page,action,result) { await page.evaluate(({action,result})=>window.__lunarRespondActions(action,[result]),{action,result}); }
function configure(config,motion='reduce') {
  const next=structuredClone(base), prefs={...next.status.value.state.preferences,language:config.locale,theme:config.mode,motion};
  next.view.theme=config.mode;next.view.motion=motion;next.status.value.state.preferences=next.settings.value.renderer.preferences=prefs;
  const endpoint=structuredClone(next.modelEndpoints.value.endpoints[0]);endpoint.id='endpoint_next';endpoint.model.id='gpt-next';endpoint.active=false;
  next.modelEndpoints.value.endpoints.push(endpoint);next.settings.value.profile.endpoints.push(endpoint);next.settings.value.profile.endpointCount=2;
  return next;
}
async function navigate(page,section) {const toggle=page.locator('[data-ui-settings-navigation-open]');if(await toggle.isVisible())await toggle.click();await page.locator(`[data-ui-settings-nav="${section}"]`).click();}
try {
  for(const config of mode==='motion-only'?[]:configs) {
    active=configure(config);
    const context=await browser.newContext({viewport:{width:config.width,height:config.height??960},hasTouch:!!config.touch,reducedMotion:'reduce'});
    await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage(),prefix=`${config.width}${config.height?'x'+config.height:''}-${config.mode}-${config.locale}`;
    page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
    await page.goto(origin+'?menu-flow');await reference.goto(pathToFileURL(referencePath).href+`?quiet=1&motion=reduce&mode=${config.mode}`);await reference.waitForFunction(()=>!!window.WX_APP);
    const draft=page.locator('[data-ui-composer] textarea');await draft.fill('菜单背后的草稿');
    const model=page.locator('[data-ui-model-selector]'),modelPopup=page.locator('[data-ui-composer-model-popup]'),search=page.locator('[data-ui-composer-model-search]');
    await model.click();await expect(search).toBeFocused();await settledPopup(modelPopup);await page.mouse.move(0,0);await openReference(reference,'m-model');
    await compare(page,reference,config,'model surface','[data-ui-composer-model-popup]','#m-model');
    assert.equal(await modelPopup.evaluate(n=>n.getBoundingClientRect().width),await reference.locator('#m-model').evaluate(n=>n.getBoundingClientRect().width),'model menu width');
    await compare(page,reference,config,'model search','[data-ui-composer-model-search]','#m-model input');
    await compare(page,reference,config,'model row','[data-ui-endpoint="endpoint_next"]','#m-model .item:nth-of-type(2)');
    await checkBounds(modelPopup,config);await photo(page,prefix+'-model');await photo(reference,prefix+'-model-reference');
    await search.fill('no-matching-configured-model');await expect(page.locator('[data-ui-composer-model-empty]')).toBeVisible();await checkBounds(modelPopup,config);await photo(page,prefix+'-model-empty');
    await search.fill('gpt-next');await search.dispatchEvent('keydown',{key:'Enter',isComposing:true});assert.equal((await page.evaluate(()=>window.__lunarActions)).filter(a=>a.type==='set-active-model-endpoint').length,0,'IME never selects model');
    await page.keyboard.press('Escape');await expect(model).toBeFocused();await expect(modelPopup).toBeHidden();
    await model.click();await search.fill('gpt-next');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(modelPopup).toBeHidden();await expect(model).toBeFocused();
    await expect(model).toHaveAttribute('data-ui-active-endpoint','endpoint_next');
    const modelWrites=(await page.evaluate(()=>window.__lunarActions)).filter(a=>a.type==='set-active-model-endpoint');assert.deepEqual(modelWrites,[],'assistant model override stays in its draft until submit');
    await model.click();await page.keyboard.press('Tab');await expect(modelPopup).toBeHidden();assert.notEqual(await page.evaluate(()=>document.activeElement?.hasAttribute('data-ui-composer-model-search')),true,'forward Tab leaves popup');
    const effort=page.locator('[data-ui-reasoning-selector]');
    assert.equal(await effort.isVisible(),await reference.locator('[data-menu="m-effort"]').isVisible(),'effort follows the prototype composer container breakpoint');
    if(await effort.isVisible()) {
    await effort.click();await page.mouse.move(0,0);await openReference(reference,'m-effort');
    const effortPopup=page.getByRole('menu');await expect(effortPopup).toBeVisible();
    await settledPopup(effortPopup);
    await compare(page,reference,config,'effort surface','[role="menu"]','#m-effort');
    await compare(page,reference,config,'effort label','[role="menu"] [class*="menuLabel"]','#m-effort .menu-label');
    await compare(page,reference,config,'effort default','[data-ui-reasoning-option="default"]','#m-effort .item');
    await photo(page,prefix+'-effort');await page.keyboard.press('Escape');await expect(effort).toBeFocused();
    }
    const assistant=page.locator('[data-ui-assistant-selector]'),assistantPopup=page.locator('[data-ui-assistant-popup]');
    await respond(page,'list-assistants',{action:'list-assistants',ok:true,snapshot:active,hold:true,output:{kind:'web.assistant-library',result:{kind:'assistant.library',available:true,assistants}}});
    const geometry=()=>page.evaluate(()=>{const c=document.querySelector('[data-ui-composer]').getBoundingClientRect(),v=document.querySelector('[data-ui-conversation-timeline]').getBoundingClientRect();return {composer:c.y,viewport:v.y,scroll:document.querySelector('[data-ui-conversation-timeline]').scrollTop};});
    const before=await geometry();await assistant.click();await expect(assistantPopup.getByRole('status')).toBeVisible();
    await settledPopup(assistantPopup);
    const bottom=(await assistantPopup.boundingBox()).y+(await assistantPopup.boundingBox()).height;
    await page.evaluate(()=>window.__lunarReleaseAction('list-assistants'));await expect(page.locator('[data-ui-assistant-option="asst_lunar_1"]')).toBeVisible();
    assert.deepEqual(await geometry(),before,'assistant async results never move transcript/composer');assert.ok(Math.abs((await assistantPopup.boundingBox()).y+(await assistantPopup.boundingBox()).height-bottom)<1,'assistant keeps trigger-facing edge anchored');
    await page.mouse.move(0,0);await openReference(reference,'m-assistant');await compare(page,reference,config,'assistant surface','[data-ui-assistant-popup]','#m-assistant');
    await compare(page,reference,config,'assistant row','[data-ui-assistant-option="asst_lunar_1"]','#m-assistant .item:nth-of-type(2)');
    assert.equal(await page.locator('[data-ui-assistant-option="asst_lunar_1"] [data-ui-avatar]').evaluate(n=>n.getBoundingClientRect().width),24);
    await checkBounds(assistantPopup,config);await photo(page,prefix+'-assistant');
    const assistantSearch=assistantPopup.locator('input');await assistantSearch.fill('表达');await expect(page.locator('[data-ui-assistant-option="asst_lunar_1"]')).toBeVisible();await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(assistantPopup).toBeHidden();await expect(assistant).toBeFocused();await expect(assistant).toContainText('写作助手');
    await expect(draft).toHaveValue('菜单背后的草稿');
    // Run location is shown only on an unsent draft, matching its real product owner.
    const empty=structuredClone(active);Object.assign(empty.conversation,{state:'idle',historyRows:[],queuedMessages:[],canSubmit:true});
    delete empty.conversation.sessionId;delete empty.conversation.operationId;delete empty.conversation.operation;
    await respond(page,'start-new-conversation',{action:'start-new-conversation',ok:true,snapshot:empty});
    if(config.width<=860)await page.locator('[data-ui-action="open-conversations"]').click();
    await page.locator('[data-ui-action="new-conversation"]').click();
    const location=page.locator('[data-ui-assistant-location-control]');await expect(location).toBeVisible();await location.click();await page.mouse.move(0,0);await openReference(reference,'m-location');
    await settledPopup(page.getByRole('menu'));
    await compare(page,reference,config,'location surface','[role="menu"]','#m-location');
    await compare(page,reference,config,'location row','[data-ui-location="server:workstation"]','#m-location .item:nth-of-type(2)');
    await photo(page,prefix+'-location');await page.locator('[data-ui-location="server:workstation"]').click();await expect(location).toContainText('工作站');
    assert.deepEqual(await page.evaluate(()=>window.__lunarLocationCalls),[{type:'select',value:'server:workstation'}]);
    if(config.width<=860)await page.locator('[data-ui-action="open-conversations"]').click();await page.locator('[data-ui-action="open-settings"]').click();await navigate(page,'general');
    const language=page.locator('[data-ui-select="language"]');await language.click();await page.mouse.move(0,0);
    await settledPopup(page.locator('[data-ui-select-popup]'));
    await reference.goto(pathToFileURL(referencePath).href+`?quiet=1&motion=reduce&mode=${config.mode}&view=settings&section=general`);await reference.waitForFunction(()=>!!window.WX_APP);await openReference(reference,'m-lang');
    await compare(page,reference,config,'language surface','[data-ui-select-popup]','#m-lang');
    const languageRow=config.locale==='en'?'zh-CN':'en', referenceRow=config.locale==='en'?'#m-lang .item:nth-child(2)':'#m-lang .item:last-child';
    await compare(page,reference,config,'language unhighlighted row',`[data-ui-select-option="${languageRow}"]`,referenceRow,['radius','color','background','size','weight','line','border','shadow']);
    await photo(page,prefix+'-language');await page.keyboard.press('Escape');await expect(language).toBeFocused();
    assert.equal((await page.evaluate(()=>window.__lunarActions)).filter(a=>a.type==='submit-conversation').length,0,'menus never submit');
    evidence.paths.push({config,checks:['prototype model/assistant/effort/location/language surfaces and rows','search/empty/IME/exact model identity','Tab and Escape focus','async assistant anchored edge and stable transcript','description search and explicit assistant adoption','exact location identity','zero inference/submission']});await context.close();
  }
  for(const width of [1440,390]) {
    active=configure({locale:'zh-CN',mode:'light'},'full');
    Object.assign(active.conversation,{state:'idle',historyRows:[],queuedMessages:[],canSubmit:true});
    delete active.conversation.sessionId;delete active.conversation.operationId;delete active.conversation.operation;
    const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'no-preference'});
    await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage();page.on('pageerror',e=>evidence.errors.push(e.message));
    await page.goto(origin+'?menu-flow');await reference.goto(pathToFileURL(referencePath).href+'?quiet=1&motion=full&mode=light');await reference.waitForFunction(()=>!!window.WX_APP);
    const settle=target=>target.evaluate(()=>Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect?.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{}))));await settle(page);await settle(reference);
    // The prototype calls showPopover before place(), so a fresh menu's first
    // starting-style captures its fallback +4px before its directional ±6px is
    // known. Compare the authored, placed state on both sides after one open.
    await page.locator('[data-ui-assistant-location-control]').click();await expect(page.getByRole('menu')).toBeVisible();await settle(page);await page.keyboard.press('Escape');await expect(page.getByRole('menu')).toHaveCount(0);
    await openReference(reference,'m-add');await settle(reference);await reference.evaluate(()=>document.querySelector('#m-add').hidePopover());await settle(reference);
    evidence.paths.push({width,checks:['first placement on both sides before motion sampling'],prototypeLimitation:'showPopover before place captures fallback +4px on the first open; subsequent placement uses directional ±6px; product consistently uses the resolved direction'});
    const freeze=async(target,selector,entrySelector)=>{
      await target.waitForFunction(selector=>document.querySelector(selector)?.getAnimations().filter(a=>['opacity','transform'].includes(a.transitionProperty)).length===2,selector);
      return target.evaluate(async({selector,entrySelector})=>{
      const node=document.querySelector(selector);
      const root=node.getAnimations().filter(a=>['opacity','transform'].includes(a.transitionProperty)).sort((a,b)=>a.transitionProperty.localeCompare(b.transitionProperty));
      if(root.length!==2)throw new Error('Missing menu opacity/transform transition: '+root.map(a=>a.transitionProperty));
      const entries=entrySelector?[...node.querySelectorAll(entrySelector)].slice(0,4).map(child=>{
        const a=child.getAnimations().find(a=>a.constructor.name==='CSSAnimation');if(!a)throw new Error('Missing staggered menu entry');return a;
      }):[];
      window.__menuRoot=node;window.__menuMotion={root,entries};
      const all=node.getAnimations({subtree:true});all.forEach(a=>a.pause());await Promise.all(all.map(a=>a.ready));
    },{selector,entrySelector});};
    const sample=(target,time)=>target.evaluate(time=>{
      const {root,entries}=window.__menuMotion;[...root,...entries].forEach(a=>a.currentTime=time);
      const timing=a=>{const t=a.effect.getTiming();return {duration:t.duration,delay:t.delay,easing:t.easing==='linear'?a.effect.getKeyframes()[0].easing:t.easing};};
      const value=node=>{const s=getComputedStyle(node),m=new DOMMatrix(s.transform==='none'?undefined:s.transform);return {opacity:Number(s.opacity),translate:s.translate,transform:[m.a,m.b,m.c,m.d,m.e,m.f].map(n=>Number(n.toFixed(6)))};};
      return {root:root.map(timing),surface:value(window.__menuRoot),entries:entries.map(a=>({timing:timing(a),value:value(a.effect.target)}))};
    },time);
    const location=page.locator('[data-ui-assistant-location-control]');await location.click();await freeze(page,'[role="menu"]','[data-ui-menu-entry]');await page.mouse.move(0,0);
    await openReference(reference,'m-add');await freeze(reference,'#m-add',':scope > .menu-label, :scope > .item, :scope > .menu-sep');
    for(const fraction of [0,.25,.5,.75,1]) {
      const actual=await sample(page,334*fraction),expected=await sample(reference,334*fraction);assert.deepEqual(actual,expected,'location opening surface and sequential entries');evidence.comparisons.push({width,motion:'location open',fraction,actual,expected});
      await photo(page,`${width}-menu-open-${fraction}`);await photo(reference,`${width}-menu-reference-open-${fraction}`);
    }
    await page.evaluate(()=>{const m=window.__menuMotion;[...m.root,...m.entries].forEach(a=>a.finish());});await reference.evaluate(()=>{const m=window.__menuMotion;[...m.root,...m.entries].forEach(a=>a.finish());});
    await page.keyboard.press('Escape');await freeze(page,'[role="menu"]');await reference.evaluate(()=>document.querySelector('#m-add').hidePopover());await freeze(reference,'#m-add');
    for(const fraction of [0,.25,.5,.75,1]) {
      const actual=await sample(page,140*fraction),expected=await sample(reference,140*fraction);assert.deepEqual(actual,expected,'location close');evidence.comparisons.push({width,motion:'location close',fraction,actual,expected});
      await photo(page,`${width}-menu-close-${fraction}`);await photo(reference,`${width}-menu-reference-close-${fraction}`);
    }
    await page.evaluate(()=>window.__menuMotion.root.forEach(a=>a.finish()));await reference.evaluate(()=>window.__menuMotion.root.forEach(a=>a.finish()));await expect(location).toBeFocused();
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});const reduced=structuredClone(active);reduced.view.motion='reduce';reduced.status.value.state.preferences.motion='reduce';reduced.settings.value.renderer.preferences.motion='reduce';await page.evaluate(next=>window.__lunarPublishSnapshot(next),reduced);
    await location.click();await expect(page.getByRole('menu')).toBeVisible();assert.ok(await page.getByRole('menu').evaluate(node=>node.getAnimations({subtree:true}).every(a=>Number(a.effect.getTiming().duration)<=.01)),'reduce has no delayed menu movement');await photo(page,`${width}-menu-reduced-forced`);await page.keyboard.press('Escape');
    assert.equal((await page.evaluate(()=>window.__lunarActions)).filter(a=>a.type==='set-active-model-endpoint'||a.type==='submit-conversation').length,0,'menu animation never executes');
    evidence.paths.push({width,checks:['menu surface open/close 0/25/50/75/100%', 'radio wrappers preserve complete sequential stagger', 'Escape restores focus','reduced/forced colors','zero model writes/submission']});await context.close();
  }
  assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.externalRequests,[]);
  console.log(JSON.stringify({paths:evidence.paths.length,comparisons:evidence.comparisons.length,differences:evidence.differences.length,screenshots:evidence.screenshots.length,errors:evidence.errors,externalRequests:evidence.externalRequests}));
} catch(error){evidence.failure=String(error.stack??error);throw error;}
finally{await writeFile(join(out,'menu-states.json'),JSON.stringify(evidence,null,2));await browser.close();await new Promise(done=>server.close(done));}
