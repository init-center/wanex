import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const fixtures = resolve('target/1936-lunar-repair'), out = resolve(process.argv[2] ?? 'target/1970-lunar-settings-motion/current');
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
async function photo(page,name){await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});evidence.screenshots.push(name);}
async function pause(list){await list.evaluate(n=>{for(const row of n.children){row._listMotion=row.getAnimations().filter(a=>a.effect.getKeyframes().some(k=>k.transform));row._listMotion.forEach(a=>a.pause());}});}
async function compareMotion(a,e,name,displacement){
 const timing=n=>n._listMotion.map(a=>{const t=a.effect.getTiming();return {...t,easing:t.easing==='linear'?a.effect.getKeyframes()[0].easing:t.easing};});const aTiming=await a.evaluate(timing),eTiming=await e.evaluate(timing);assert.equal(aTiming.length,1,name);assert.deepEqual(aTiming,eTiming,name+' timing');const frames=[];
 for(const p of [0,.25,.5,.75,1]){const sample=(n,p)=>{for(const a of n._listMotion){const t=a.effect.getTiming();a.currentTime=t.delay+Number(t.duration)*p;}const s=getComputedStyle(n);return{opacity:s.opacity,transform:s.transform==='none'?'matrix(1, 0, 0, 1, 0, 0)':s.transform};};const actual=await a.evaluate(sample,p),expected=await e.evaluate(sample,p);if(displacement){const y=s=>Number(s.transform.split(',').at(-1).replace(')',''));assert.equal(actual.opacity,expected.opacity);assert(Math.abs(y(actual)/displacement.actual-y(expected)/displacement.expected)<.00001,name+' proportional travel '+p);}else assert.deepEqual(actual,expected,name+' '+p);frames.push({p,actual,expected});}
 evidence.motion.push({name,timing:aTiming,frames});
}
async function finish(list){await list.evaluate(n=>{for(const row of n.children)row._listMotion?.forEach(a=>a.finish());});}
// Use the real section and canonical record changes. Prototype empty schedules
// are seeded through its form, rather than inferring motion from screenshots.
const definition = { kind:'assistant.schedule-definition',scheduleId:'schedule_morning',title:'每日邮件摘要',prompt:'整理昨天的邮件。',trigger:{kind:'cron',expression:'0 9 * * *',timeZone:'Asia/Shanghai'},enabled:true,revision:3,createdAt:1,updatedAt:2,sessionPolicy:{kind:'isolated'},modelPolicy:{kind:'active'},overlapPolicy:'skip_if_running',misfirePolicy:'skip' };
const status = {kind:'assistant.schedule-status',scheduleId:definition.scheduleId,definitionRevision:3,state:'scheduled',nextAt:Date.UTC(2026,10,16,1)};
const schedule={...definition,kind:'assistant.schedule-summary',status};
const install=base.view.settings.plugins.installs[0];
const archived=base.view.recentSessions[0];
const collections=[
 {name:'skills',ref:'skills',list:'[data-ui-skill-list]',count:3},
 {name:'tool-servers',ref:'tools',list:'[data-ui-mcp-servers]',count:2},
 {name:'models',ref:'models',list:'[data-ui-provider-list]',count:1},
 {name:'schedules',ref:'schedules',list:'[data-ui-schedule-list]',count:2,records:'schedules'},
 {name:'extensions',ref:'extensions',list:'[data-ui-extension-list]',count:2,records:'extensions'},
 {name:'archived',ref:'archived',list:'[data-ui-archived-sessions]',count:2,records:'archives'},
 {name:'connections',ref:'connections',list:'.connections-list',count:2},
];
function records(x,kind,ids){
 if(kind==='schedules') {const rows=ids.map(id=>({...schedule,scheduleId:id,status:{...status,scheduleId:id}}));for(const s of [x.view.settings,x.settings.value])s.schedules={...s.schedules,schedules:rows};x.scheduleList.value.schedules=rows;}
 if(kind==='extensions') {const installs=ids.map(id=>({...install,pluginId:id}));x.view.settings.plugins={state:'ready',revision:'motion-records',installs};x.pluginManagement={...x.pluginManagement,ok:true,value:{kind:'plugin.management.snapshot',revision:'motion-records',installs}};}
 if(kind==='archives') x.view.archivedSessions=ids.map(id=>({...archived,sessionId:id,label:'已归档的对话 '+id}));
 return x;
}
async function navigate(page,name){const toggle=page.locator('[data-ui-settings-navigation-open]');if(await toggle.isVisible())await toggle.click();await page.locator(`[data-ui-settings-nav="${name}"]`).click();}
async function publish(page,next){active=next;await page.evaluate(next=>window.__lunarPublishSnapshot(next),next);}
async function referenceSection(ref,name){
 await ref.evaluate(name=>document.querySelector(`[data-section="${name}"]`).click(),name);
 if(name==='schedules'){
  await ref.locator('#settings-page [data-dialog="d-schedule"]').click();await ref.locator('#sc-name').fill('每日摘要');await ref.locator('#sc-prompt').fill('整理昨天的邮件');await ref.locator('#sc-save').click();
 }
 const list=ref.locator('#settings-page .tray').first();await list.waitFor();return list;
}
try{
 for(const cfg of [{width:1440,mode:'light',locale:'zh-CN'},{width:861,mode:'dark',locale:'en'},{width:390,height:480,touch:true,mode:'light',locale:'zh-CN'}]){
  active=fixture(cfg);for(const kind of ['schedules','extensions','archives'])records(active,kind,['first','second']);
  const ctx=await browser.newContext({viewport:{width:cfg.width,height:cfg.height??960},hasTouch:!!cfg.touch}),page=currentPage=await ctx.newPage(),ref=await ctx.newPage(),prefix=`${cfg.width}${cfg.height?'x'+cfg.height:''}-${cfg.mode}`;
  await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():(evidence.external.push(r.request().url()),r.abort()));page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
  await page.addInitScript(()=>{window._csp=[];document.addEventListener('securitypolicyviolation',e=>window._csp.push(e.effectiveDirective));});
  await page.goto(origin);const draft=page.locator('[data-ui-composer] textarea');await draft.fill('不要修改主对话草稿');
  if(await page.locator('[data-ui-action="open-conversations"]').isVisible())await page.locator('[data-ui-action="open-conversations"]').click();await page.locator('[data-ui-action="open-settings"]').click();
  await ref.goto(referenceURL);await ref.waitForFunction(()=>window.WX);await ref.evaluate(mode=>{document.documentElement.dataset.mode=mode;document.documentElement.dataset.theme='moon';document.querySelector('[data-action="open-settings"]').click();},cfg.mode);
  for(const item of collections){
   await navigate(page,item.name);const list=page.locator(item.list);await expect(list.locator('>[data-ui-list-item]')).toHaveCount(item.count);await pause(list);
   const original=await referenceSection(ref,item.ref);await pause(original);
   await compareMotion(list.locator('>[data-ui-list-item]').first(),original.locator(':scope > *').first(),prefix+'-'+item.name+'-enter');
   if(item.count>1&&await original.locator(':scope > *').count()>1)await compareMotion(list.locator('>[data-ui-list-item]').nth(1),original.locator(':scope > *').nth(1),prefix+'-'+item.name+'-stagger');
   await finish(list);await finish(original);await settle(page);await settle(ref);
   await list.evaluate(n=>window._collectionNodes=[...n.children]);
   const repeated=structuredClone(active);await publish(page,repeated);await settle(page);
   assert.equal(await list.evaluate(n=>window._collectionNodes.every((row,i)=>row===n.children[i])),true,item.name+' stable DOM');assert.equal(await list.evaluate(n=>n.getAnimations({subtree:true}).filter(a=>a.effect.getKeyframes().some(k=>k.transform)).length),0,item.name+' no replay on unchanged snapshot');
   if(item.records){
    const next=records(structuredClone(active),item.records,['new','first','second']);await publish(page,next);await expect(list.locator('>[data-ui-list-item]')).toHaveCount(3);await pause(list);
    // WX.flip owns prototype list insertions. Content and row pitch may differ;
    // compare the real travel normalized to each actual, recorded row pitch.
    await original.evaluate(n=>window.WX.flip(n,()=>{const row=n.firstElementChild.cloneNode(true);row.classList.remove('enter');n.prepend(row);}));await pause(original);await original.evaluate(n=>{for(const row of [...n.children].slice(1))row._listMotion=row._listMotion.filter(a=>a.constructor.name!=='CSSAnimation');});
    const distances={actual:await list.evaluate(n=>n.children[1].offsetTop-n.children[0].offsetTop),expected:await original.evaluate(n=>n.children[1].offsetTop-n.children[0].offsetTop)};
    await compareMotion(list.locator('>[data-ui-list-item]').first(),original.locator(':scope > *').first(),prefix+'-'+item.name+'-insert');
    await compareMotion(list.locator('>[data-ui-list-item]').nth(1),original.locator(':scope > *').nth(1),prefix+'-'+item.name+'-move',distances);evidence.comparisons.push({name:prefix+'-'+item.name+'-pitch',distances});
    assert.equal(await list.evaluate(n=>window._collectionNodes.every((row,i)=>row===n.children[i+1])),true,item.name+' retained controls');await finish(list);await finish(original);await settle(page);
    const focused=list.locator('>[data-ui-list-item]').last().locator('button').first();await focused.focus();await focused.evaluate(n=>window._collectionFocused=n);
    await publish(page,records(structuredClone(active),item.records,['new','second']));await expect(list.locator('>[data-ui-list-item]')).toHaveCount(2);assert.equal(await page.evaluate(()=>document.activeElement===window._collectionFocused),true,item.name+' surviving focus');
    assert.equal(await list.evaluate(n=>window._collectionNodes[0].isConnected),false,item.name+' removed action gone immediately');await settle(page);
   }
   if(item.name==='archived'){
    const search=page.locator('[data-ui-archived-settings] input[type=search]');await search.fill(' ');
    await expect(search).toBeFocused();assert.equal(await list.evaluate(n=>n.getAnimations({subtree:true}).length),0,'equivalent search does not replay or move retained rows');
   }
   await photo(page,prefix+'-'+item.name);evidence.comparisons.push({name:prefix+'-'+item.name+'-stable'});
  }
  await navigate(page,'skills');await settle(page);const skillList=page.locator('[data-ui-skill-list]');await page.evaluate(()=>window.__lunarRespondSkills('setEnabled',[{ok:false,message:'PRIVATE_TOGGLE_FAILURE'}]));await skillList.locator('[data-ui-skill-menu]').first().click();await page.locator('[data-ui-skill-toggle]').click();await expect(page.locator('[data-ui-skills-settings] [role=alert]')).toBeVisible();await settle(page);assert.equal(await skillList.evaluate(n=>n.getAnimations({subtree:true}).length),0,'failed switch does not replay rows');assert.equal(await page.locator('body').textContent().then(s=>s.includes('PRIVATE_TOGGLE_FAILURE')),false,'safe feedback');
  const reduced=structuredClone(active);reduced.view.motion=reduced.status.value.state.preferences.motion=reduced.settings.value.renderer.preferences.motion='reduce';await publish(page,reduced);await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-motion','reduce');await navigate(page,'extensions');await expect(page.locator('[data-ui-extension-list]')).toBeVisible();assert.equal(await page.locator('[data-ui-extension-list]').evaluate(n=>n.getAnimations({subtree:true}).length),0,'reduced entry');
  assert.equal(await draft.inputValue(),'不要修改主对话草稿');const actions=await page.evaluate(()=>window.__lunarActions);assert.equal(actions.filter(a=>!['list-assistants','read-context-compaction'].includes(a.type)).length,0,'no model/mutation/replay');assert.deepEqual(await page.evaluate(()=>window.__lunarSkillCalls.filter(c=>c.method!=='list')),[{method:'setEnabled',request:{id:'skill-0',enabled:false,expectedRevision:1}}]);assert.equal(await page.evaluate(()=>window.__lunarConnectionCalls.length),0,'connection entry is read-only');assert.equal(await page.evaluate(()=>window.__lunarProviderCalls.filter(c=>!['list','catalog'].includes(c.method)).length),0,'model entry is read-only');
  evidence.csp.push(...await page.evaluate(()=>window._csp));evidence.configurations.push(cfg);await ctx.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.external,[]);assert.deepEqual(evidence.csp,[]);await writeFile(join(out,'collection-motion.json'),JSON.stringify(evidence,null,2));console.log(JSON.stringify({passed:true,configurations:evidence.configurations.length,motion:evidence.motion.length,screenshots:evidence.screenshots.length}));
}catch(error){if(currentPage&&!currentPage.isClosed()){await currentPage.screenshot({path:join(out,'failure.png')});await writeFile(join(out,'failure.html'),await currentPage.content());}throw error;}finally{await browser.close();await new Promise(done=>server.close(done));}
