import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1971-lunar-archive-motion/current');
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

function fixture(cfg){const x=structuredClone(base),p={...x.status.value.state.preferences,theme:cfg.mode,language:cfg.locale,motion:'full'};x.status.value.state.preferences=x.settings.value.renderer.preferences=p;Object.assign(x.view,p);return x;}
async function settle(page){await page.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await Promise.all(document.getAnimations().filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).map(a=>a.finished.catch(()=>{})));});}
async function photo(page,name){await page.screenshot({path:join(out,name+'.png'),animations:'allow'});evidence.screenshots.push(name);}
async function pause(list){await list.evaluate(n=>{for(const row of n.children){row._listMotion=row.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.transform));row._listMotion.forEach(a=>a.pause());}});}
async function compareMotion(a,e,name,displacement){
 const timing=n=>n._listMotion.map(a=>{const t=a.effect.getTiming();return {...t,easing:t.easing==='linear'?a.effect.getKeyframes()[0].easing:t.easing};});const aTiming=await a.evaluate(timing),eTiming=await e.evaluate(timing);assert.equal(aTiming.length,1,name);assert.deepEqual(aTiming,eTiming,name+' timing');const frames=[];
 for(const p of [0,.25,.5,.75,1]){const sample=(n,p)=>{for(const a of n._listMotion){const t=a.effect.getTiming();a.currentTime=t.delay+Number(t.duration)*p;}const s=getComputedStyle(n);return{opacity:s.opacity,transform:s.transform==='none'?'matrix(1, 0, 0, 1, 0, 0)':s.transform};};const actual=await a.evaluate(sample,p),expected=await e.evaluate(sample,p);if(displacement){const y=s=>Number(s.transform.split(',').at(-1).replace(')',''));assert.equal(actual.opacity,expected.opacity);assert(Math.abs(y(actual)/displacement.actual-y(expected)/displacement.expected)<.00001,name+' proportional travel '+p);}else assert.deepEqual(actual,expected,name+' '+p);frames.push({p,actual,expected});}
 evidence.motion.push({name,timing:aTiming,frames});
}
async function finish(list){await list.evaluate(n=>{for(const row of n.children)row._listMotion?.forEach(a=>a.finish());});}
const archived=base.view.recentSessions[0];
const rows=['one','two'].map(id=>({...archived,sessionId:id,label:'归档对话 '+id,selected:false,status:'archived',archived:true}));
const timing=node=>node._exit.map(a=>({...a.effect.getTiming(),fill:undefined}));
async function sample(row,p){return row.evaluate((n,p)=>{for(const a of n._exit){a.currentTime=Number(a.effect.getTiming().duration)*p;}const s=getComputedStyle(n);return{height:s.height,opacity:s.opacity,paddingTop:s.paddingTop,paddingBottom:s.paddingBottom,marginTop:s.marginTop,marginBottom:s.marginBottom};},p);}
try{
 for(const cfg of [{width:1440,mode:'light',locale:'zh-CN'},{width:861,mode:'dark',locale:'en'},{width:390,height:480,touch:true,mode:'light',locale:'zh-CN'}]){
  active=fixture(cfg);active.view.archivedSessions=rows;const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height??960},hasTouch:!!cfg.touch}),page=currentPage=await ctx.newPage(),ref=await ctx.newPage(),prefix=`${cfg.width}${cfg.height?'x'+cfg.height:''}-${cfg.mode}`;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(evidence.external.push(r.request().url()),r.abort()));page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});await page.addInitScript(()=>{window._csp=[];document.addEventListener('securitypolicyviolation',e=>window._csp.push(e.effectiveDirective));});
  await page.goto(origin);await page.locator('[data-ui-composer] textarea').fill('保留草稿');if(await page.locator('[data-ui-action="open-conversations"]').isVisible())await page.locator('[data-ui-action="open-conversations"]').click();await page.locator('[data-ui-action="open-settings"]').click();if(await page.locator('[data-ui-settings-navigation-open]').isVisible())await page.locator('[data-ui-settings-navigation-open]').click();await page.locator('[data-ui-settings-nav="archived"]').click();await settle(page);
  await ref.goto(referenceURL);await ref.waitForFunction(()=>window.WX);await ref.evaluate(mode=>{document.documentElement.dataset.mode=mode;document.documentElement.dataset.theme='moon';document.querySelector('[data-action="open-settings"]').click();document.querySelector('[data-section="archived"]').click();},cfg.mode);await settle(ref);
  const list=page.locator('[data-ui-archived-sessions]'),row=list.locator('[data-ui-session="one"]'),restore=row.locator('button');
  await page.evaluate(next=>window.__lunarRespondActions('restore-session',[{ok:false,action:'restore-session',snapshot:next,message:'PRIVATE_RESTORE'}]),active);await restore.click();await expect(row.locator('[role=alert]')).toBeVisible();assert.equal(await list.locator('[data-ui-list-exiting]').count(),0);assert.equal(await row.textContent().then(x=>x.includes('PRIVATE_RESTORE')),false);await settle(page);
  const next=structuredClone(active);next.view.archivedSessions=rows.slice(1);await page.evaluate(next=>window.__lunarRespondActions('restore-session',[{ok:true,action:'restore-session',snapshot:next,hold:true}]),next);await restore.focus();await restore.click();await expect(restore).toBeDisabled();assert.equal(await list.locator('[data-ui-list-exiting]').count(),0,'pending restore retains live row');
  await page.evaluate(()=>{
   const observer=new MutationObserver(()=>{const row=document.querySelector('[data-ui-session="one"][data-ui-list-exiting]');if(!row)return;row._exit=row.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.height));if(row._exit.length){row._exit.forEach(a=>a.pause());observer.disconnect();}});
   observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-ui-list-exiting']});window.__lunarReleaseAction('restore-session');
  });await expect(row).toHaveAttribute('inert','');await expect(row).toHaveAttribute('aria-hidden','true');await expect(restore).toBeDisabled();await expect(list.locator('[data-ui-session="two"] button')).toBeFocused();
  await row.evaluate(n=>{n._exit=n.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.height));n._exit.forEach(a=>a.pause());});
  const original=ref.locator('#settings-page .set-row').first();await original.evaluate(n=>{window.WX.collapseOut(n);n._exit=n.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.height));n._exit.forEach(a=>a.pause());});assert.equal((await row.evaluate(timing)).length,1);assert.deepEqual(await row.evaluate(timing),await original.evaluate(timing));
  const frames=[];for(const p of [0,.25,.5,.75,.9999]){const a=await sample(row,p),e=await sample(original,p);assert.deepEqual(a,e,prefix+' collapse '+p);frames.push({p,actual:a,expected:e});}evidence.motion.push({name:prefix+'-restore-collapse',frames});await photo(page,prefix+'-exiting');
  await row.evaluate(n=>n._exit.forEach(a=>a.finish()));await original.evaluate(n=>n._exit.forEach(a=>a.finish()));await expect(row).toHaveCount(0);assert.equal(await list.locator('[data-ui-list-exiting]').count(),0);await expect(list.locator('button')).toBeFocused();await settle(page);
  const requests=await page.evaluate(()=>window.__lunarActions.filter(a=>a.type==='restore-session'));assert.equal(requests.length,2);assert.deepEqual(requests.map(x=>x.input),[{sessionId:'one',expectedRevision:1},{sessionId:'one',expectedRevision:1}]);
  // Reduced motion removes the last row immediately, preserving search focus.
  const reduce=structuredClone(next);reduce.view.motion=reduce.status.value.state.preferences.motion=reduce.settings.value.renderer.preferences.motion='reduce';reduce.view.archivedSessions=[];await page.evaluate(x=>window.__lunarPublishSnapshot(x),reduce);await expect(list).toHaveCount(0);await expect(page.locator('[data-ui-archived-settings] input')).toBeFocused();await photo(page,prefix+'-empty');
  assert.equal(await page.locator('[data-ui-composer] textarea').inputValue(),'保留草稿');assert.equal(await page.evaluate(()=>window.__lunarActions.filter(a=>!['list-assistants','read-context-compaction','restore-session'].includes(a.type)).length),0);evidence.csp.push(...await page.evaluate(()=>window._csp));evidence.configurations.push(cfg);await ctx.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.external,[]);assert.deepEqual(evidence.csp,[]);await writeFile(join(out,'archive-motion.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify({passed:true,configurations:evidence.configurations.length,motion:evidence.motion.length,screenshots:evidence.screenshots.length}));
}catch(error){if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:join(out,'failure.png')});await writeFile(join(out,'failure.html'),await currentPage.content());}throw error;}finally{await browser.close();await new Promise(done=>server.close(done));}
