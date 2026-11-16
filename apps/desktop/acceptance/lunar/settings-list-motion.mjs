import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1969-lunar-list/current');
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

const profiles=JSON.parse(await readFile(join(fixtures,'assistants.json'),'utf8'));
function fixture(cfg){const x=structuredClone(base),p={...x.status.value.state.preferences,theme:cfg.mode,language:cfg.locale,motion:'full'};x.status.value.state.preferences=x.settings.value.renderer.preferences=p;Object.assign(x.view,p);return x;}
async function settle(page){await page.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));});}
async function photo(page,name){await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});evidence.screenshots.push(name);}
async function pause(list){await list.evaluate(n=>{for(const row of n.children){row._listMotion=row.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.transform));row._listMotion.forEach(a=>a.pause());}});}
async function compareMotion(a,e,name,displacement){
 const timing=n=>n._listMotion.map(a=>{const t=a.effect.getTiming();return {...t,easing:t.easing==='linear'?a.effect.getKeyframes()[0].easing:t.easing};});const aTiming=await a.evaluate(timing),eTiming=await e.evaluate(timing);assert.equal(aTiming.length,1,name);assert.deepEqual(aTiming,eTiming,name+' timing');const frames=[];
 for(const p of [0,.25,.5,.75,1]){const sample=(n,p)=>{for(const a of n._listMotion){const t=a.effect.getTiming();a.currentTime=t.delay+Number(t.duration)*p;}const s=getComputedStyle(n);return{opacity:s.opacity,transform:s.transform==='none'?'matrix(1, 0, 0, 1, 0, 0)':s.transform};};const actual=await a.evaluate(sample,p),expected=await e.evaluate(sample,p);if(displacement){const y=s=>Number(s.transform.split(',').at(-1).replace(')',''));assert.equal(actual.opacity,expected.opacity);assert(Math.abs(y(actual)/displacement.actual-y(expected)/displacement.expected)<.00001,name+' proportional travel '+p);}else assert.deepEqual(actual,expected,name+' '+p);frames.push({p,actual,expected});}
 evidence.motion.push({name,timing:aTiming,frames});
}
async function finish(list){await list.evaluate(n=>{for(const row of n.children)row._listMotion?.forEach(a=>a.finish());});}
async function respond(page,value){await page.evaluate(value=>window.__lunarRespondActions('save-assistant',[value]),value);}
const savedResult=p=>({ok:true,action:'save-assistant',snapshot:active,output:{kind:'web.assistant-library',result:{kind:'assistant.saved',assistant:p}}});
try{
 for(const cfg of [{width:1440,mode:'light',locale:'zh-CN'},{width:861,mode:'dark',locale:'en'},{width:390,height:480,touch:true,mode:'light',locale:'zh-CN'}]){
  active=fixture(cfg);const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height??960},hasTouch:!!cfg.touch}),page=currentPage=await ctx.newPage(),ref=await ctx.newPage(),prefix=`${cfg.width}${cfg.height?'x'+cfg.height:''}-${cfg.mode}`;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(evidence.external.push(r.request().url()),r.abort()));page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
  await page.addInitScript(()=>{window._csp=[];document.addEventListener('securitypolicyviolation',e=>window._csp.push(e.effectiveDirective));});await page.goto(origin);const draft=page.locator('[data-ui-composer] textarea');await draft.fill('不要修改主对话草稿');
  if(await page.locator('[data-ui-action="open-conversations"]').isVisible())await page.locator('[data-ui-action="open-conversations"]').click();await page.locator('[data-ui-action="open-settings"]').click();if(await page.locator('[data-ui-settings-navigation-open]').isVisible())await page.locator('[data-ui-settings-navigation-open]').click();await page.locator('[data-ui-settings-nav="assistants"]').click();
  const list=page.locator('[data-ui-assistant-list]');await expect(list.locator('>li')).toHaveCount(3);await pause(list);
  await ref.goto(referenceURL);await ref.waitForFunction(()=>window.WX);await ref.evaluate(mode=>{document.documentElement.dataset.mode=mode;document.documentElement.dataset.theme='moon';document.querySelector('[data-action="open-settings"]').click();document.querySelector('[data-section="assistants"]').click();},cfg.mode);const original=ref.locator('#assistant-list');await pause(original);
  await compareMotion(list.locator('>li').nth(0),original.locator('>div').nth(0),prefix+'-first-enter');await compareMotion(list.locator('>li').nth(2),original.locator('>div').nth(2),prefix+'-stagger');await finish(list);await finish(original);await settle(page);await settle(ref);
  await page.evaluate(()=>window._listNodes=[...document.querySelectorAll('[data-ui-assistant-list]>li')]);
  await page.locator('[data-ui-action="new-assistant"]').click();const editor=page.locator('[data-ui-editor-dialog]');await editor.locator('input[name="assistantName"]').fill('新的设计助手');
  await respond(page,{ok:false,action:'save-assistant',snapshot:active,message:'PRIVATE_SAVE'});await editor.locator('[data-ui-action="save-assistant"]').click();await expect(editor.locator('[role="alert"]')).toBeVisible();const request=await page.evaluate(()=>window.__lunarActions.find(a=>a.type==='save-assistant').input);
  assert.equal(await list.locator('>li').count(),3);const saved={id:request.id,...request.definition,archived:false,revision:1,updatedAt:2};await respond(page,savedResult(saved));await editor.locator('[data-ui-action="save-assistant"]').click();await expect(list.locator('>li')).toHaveCount(4);await pause(list);
  await ref.evaluate(()=>{const list=document.querySelector('#assistant-list');window.WX.flip(list,()=>{const row=list.firstElementChild.cloneNode(true);row.classList.remove('enter');row.querySelector('.grow p')?.remove();list.prepend(row);});});await pause(original);
  // Existing CSS stagger has already finished; compare only the new FLIP animation.
  await original.evaluate(n=>{for(const row of [...n.children].slice(1))row._listMotion=row._listMotion.filter(a=>a.constructor.name!=='CSSAnimation');});
  await compareMotion(list.locator('>li').first(),original.locator('>div').first(),prefix+'-insert');const distance=async n=>n.evaluate(n=>n.children[1].offsetTop-n.children[0].offsetTop);const displacement={actual:await distance(list),expected:await distance(original)};
  await compareMotion(list.locator('>li').nth(1),original.locator('>div').nth(1),prefix+'-move',cfg.touch?displacement:undefined);if(cfg.touch) evidence.comparisons.push({name:prefix+'-coarse-target-travel',displacement});
  assert.deepEqual(await list.locator('[data-ui-assistant-open]').evaluateAll(ns=>ns.map(n=>n.dataset.uiAssistantOpen)),[saved.id,...profiles.map(p=>p.id)]);
  assert.equal(await page.evaluate(()=>window._listNodes.every((n,i)=>n===document.querySelectorAll('[data-ui-assistant-list]>li')[i+1])),true,'existing row identity retained');
  await finish(list);await finish(original);await settle(page);await photo(page,prefix+'-inserted');
  await page.locator(`[data-ui-assistant-open="${profiles[1].id}"]`).click();await editor.locator('input[name="assistantName"]').fill('编辑后的写作助手');const edited={...profiles[1],name:'编辑后的写作助手',revision:2};await respond(page,savedResult(edited));await editor.locator('[data-ui-action="save-assistant"]').click();await expect(editor).toBeHidden();await settle(page);
  assert.deepEqual(await list.locator('[data-ui-assistant-open]').evaluateAll(ns=>ns.map(n=>n.dataset.uiAssistantOpen)),[saved.id,...profiles.map(p=>p.id)],'editing keeps canonical row position');assert.equal(await list.evaluate(n=>n.getAnimations({subtree:true}).length),0,'unchanged row layout does not replay');
  const reduced=structuredClone(active);reduced.view.motion=reduced.status.value.state.preferences.motion=reduced.settings.value.renderer.preferences.motion='reduce';await page.evaluate(x=>window.__lunarPublishSnapshot(x),reduced);await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-motion','reduce');await expect(list.locator('>li')).toHaveCount(4);
  const requests=await page.evaluate(()=>window.__lunarActions.filter(a=>a.type==='save-assistant'));assert.equal(requests.length,3);assert.deepEqual(requests[0].input,requests[1].input);assert.equal(requests[2].input.expectedRevision,1);
  assert.equal(await page.evaluate(()=>window.__lunarActions.filter(a=>!['list-assistants','read-context-compaction','save-assistant'].includes(a.type)).length),0,'no unrelated action or replay');
  evidence.csp.push(...await page.evaluate(()=>window._csp));evidence.configurations.push(cfg);await ctx.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.external,[]);assert.deepEqual(evidence.csp,[]);await writeFile(join(out,'list-motion.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify({passed:true,configurations:evidence.configurations.length,motion:evidence.motion.length,screenshots:evidence.screenshots.length}));
}catch(error){if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:join(out,'failure.png')});await writeFile(join(out,'failure.html'),await currentPage.content());}throw error;}finally{await browser.close();await new Promise(done=>server.close(done));}
