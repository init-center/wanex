import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';
const [fixtureDir, outputDir] = process.argv.slice(2);
assert(fixtureDir && outputDir, 'Usage: navigation-process.mjs <fixtures> <output>');
const fixtures=resolve(fixtureDir), out=resolve(outputDir); await mkdir(out,{recursive:true});
await buildBrowser({root:process.cwd(),entry:resolve('apps/desktop/acceptance/lunar/entry.tsx'),outDir:out,fileName:'app.js',format:'es'});
const base=JSON.parse(await readFile(join(fixtures,'fixture.json'),'utf8'));
const assistants=JSON.parse(await readFile(join(fixtures,'assistants.json'),'utf8'));
let active;
const evidence={cases:[],frames:[],comparisons:[],errors:[],externalRequests:[]};
const server=createServer(async(req,res)=>{try{
 const name=req.url.slice(1).split('?')[0];
 if(name==='fixture.json'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(active));}
 if(['assistants.json','resources.json'].includes(name)){res.setHeader('Content-Type','application/json');return res.end(await readFile(join(fixtures,name)));}
 if(['app.js','app.css'].includes(name)){res.setHeader('Content-Type',name.endsWith('css')?'text/css':'application/javascript');return res.end(await readFile(join(out,name)));}
 res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-src 'self'");
 res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
}catch(e){res.statusCode=500;res.end(String(e));}});
await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${server.address().port}`;
const {chromium,expect}=createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser=await chromium.launch({channel:'chrome',headless:true});
const reference=pathToFileURL('/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html').href;
const tools=[0,1].map(i=>({key:`tool-${i}`,type:'tool',name:'workspace_exec',state:'succeeded',presentation:{summary:'运行命令',action:'execute',targets:[`pwd ${i}`],details:[{label:'Output',value:'result'}]}}));
function fixture(mode,language){
 const x=structuredClone(base),prefs={...x.status.value.state.preferences,theme:mode,language,motion:'system'};
 x.status.value.state.preferences=prefs;x.settings.value.renderer.preferences=prefs;x.view.theme=mode;
 x.view.recentSessions.forEach(r=>r.updatedAt=Date.now());
 x.team.conversations.forEach(group=>group.memberPreviews=[{assistantId:"one",avatarId:"pearl"},{assistantId:"two",avatarId:"mona"}]);
 const row=x.conversation.historyRows.at(-1);row.parts=[row.parts[0],...tools,{key:'answer',type:'text',text:'已核对命令与上下文。'}];
 row.process={key:'process',state:'succeeded',createdAt:Date.now()-25000,finishedAt:Date.now(),modelId:'gpt-example'};
 x.conversation.operation.transcript.rows.at(-1).parts=row.parts;
 x.conversation.operation.statistics={scope:'session',turns:1,steps:2,providerInvocations:1,reportedInvocations:1,totalTokens:1000,contextUsage:{inputTokens:37000,contextWindowTokens:1000000,systemPromptTokens:1000,toolDefinitionTokens:6000,conversationTokens:30000}};
 return x;
}
async function publish(page,x){await page.evaluate(x=>window.__lunarPublishSnapshot(x),x);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));}
async function response(page,type,x,hold=false){await page.evaluate(({type,x,hold})=>window.__lunarRespondActions(type,[{ok:true,action:type,snapshot:x,hold}]),{type,x,hold});}
async function photo(page,name){await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);}
try{
 for(const cfg of [{width:1440,mode:'light',language:'zh-CN'},{width:768,mode:'dark',language:'en'},{width:390,mode:'light',language:'zh-CN'},{width:390,height:480,mode:'dark',language:'en'}]){
  active=fixture(cfg.mode,cfg.language);const context=await browser.newContext({viewport:{width:cfg.width,height:cfg.height??960},reducedMotion:'no-preference'}),page=await context.newPage();
  page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
  await page.route('**/*',r=>{if(r.request().url().startsWith(origin+'/'))return r.continue();evidence.externalRequests.push(r.request().url());return r.abort();});
  await page.goto(origin);const composer=page.locator('[data-ui-composer] textarea');await composer.fill('保留草稿');
  // Opening a library must not adopt the action's unrelated/stale transcript snapshot.
  const stale=structuredClone(active);stale.conversation.historyRows=[];stale.conversation.operation.transcript.rows=[];
  await page.evaluate(({stale,assistants})=>window.__lunarRespondActions('list-assistants',[{ok:true,action:'list-assistants',snapshot:stale,hold:true,output:{kind:'web.assistant-library',result:{kind:'assistant.library',available:true,assistants}}}]),{stale,assistants});
  const geometry=()=>page.evaluate(()=>{const v=document.querySelector('[data-ui-conversation-timeline]');const c=document.querySelector('[data-ui-composer]').getBoundingClientRect();const last=[...document.querySelectorAll('[data-ui-conversation-row]')].at(-1);return {composer:c.y,viewport:v.getBoundingClientRect().y,scroll:v.scrollTop,last:last?.getBoundingClientRect().y};});
  const before=await geometry();
  await page.evaluate(()=>{window.__pickerFrames=[];window.__samplePicker=true;function frame(){const c=document.querySelector('[data-ui-composer]').getBoundingClientRect();const pop=document.querySelector('[data-ui-assistant-popup]');const v=document.querySelector('[data-ui-conversation-timeline]'),last=[...document.querySelectorAll('[data-ui-conversation-row]')].at(-1);const style=pop&&getComputedStyle(pop),matrix=new DOMMatrix(style?.transform==='none'?undefined:style?.transform),originY=Number.parseFloat(style?.transformOrigin.split(' ')[1]??'0');const motionY=pop?matrix.f+(pop.offsetHeight-originY)*(matrix.d-1):0;window.__pickerFrames.push({composer:c.y,viewport:v.getBoundingClientRect().y,scroll:v.scrollTop,last:last?.getBoundingClientRect().y,popup:pop?.getBoundingClientRect().bottom,motionY,anchor:document.querySelector('[data-ui-assistant-selector]').getBoundingClientRect().top});if(window.__samplePicker)requestAnimationFrame(frame);}requestAnimationFrame(frame);});
  await page.locator('[data-ui-assistant-selector]').click();await expect(page.locator('[data-ui-assistant-popup]')).toBeVisible();
  await page.waitForTimeout(180);await page.evaluate(()=>window.__lunarReleaseAction('list-assistants'));await expect(page.locator('[data-ui-assistant-option="asst_lunar_0"]')).toBeVisible();
  await page.waitForTimeout(500);await photo(page,`${cfg.width}${cfg.height?'-short':''}-assistant-picker`);await page.keyboard.press('Escape');await page.evaluate(()=>window.__samplePicker=false);
  assert.deepEqual(await geometry(),before,'assistant read preserves transcript geometry');
  const frames=await page.evaluate(()=>window.__pickerFrames);for(const key of ['composer','viewport','scroll','last'])assert(frames.every(f=>Math.abs(f[key]-before[key])<.5),`no ${key} movement while opening picker`);
  await expect(composer).toHaveValue('保留草稿');for(const f of frames.filter(f=>f.popup>0))assert(Math.abs(f.popup-(f.anchor-8+f.motionY))<.5,'picker stays anchored through async height changes, apart from its independently verified entry/exit transform');evidence.frames.push({cfg,kind:'assistant',samples:frames});
  await page.locator('[data-ui-assistant-selector]').focus();await page.keyboard.press('ArrowDown');const search=page.locator('[data-ui-assistant-popup] input');await expect(search).toBeFocused();await search.fill('审阅');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(page.locator('[data-ui-assistant-popup]')).toBeHidden();await expect(page.locator('[data-ui-assistant-selector]')).toBeFocused();await expect(page.locator('[data-ui-assistant-selector]')).toContainText('审阅助手');await expect(composer).toHaveValue('保留草稿');
  // Exercise streaming mark exclusivity, completed steps, and the terminal-only model footer.
  const running=structuredClone(active);Object.assign(running.conversation,{state:'running',canCancel:true});Object.assign(running.conversation.operation,{state:'running',finishedAt:undefined,capabilities:{terminal:false,cancellable:true}});
  running.conversation.historyRows.at(-1).process={...running.conversation.historyRows.at(-1).process,state:'running',finishedAt:undefined};
  running.conversation.transientAssistant={attemptId:'attempt',updatedAt:Date.now(),phase:'reasoning',parts:[{type:'reasoning',text:'正在流式思考。'.repeat(50)}]};
  await publish(page,running);const process=page.locator('[data-ui-process-summary] > button').last();await process.hover();await process.focus();
  const marks=await process.evaluate(node=>[...node.querySelectorAll('[class*="process-symbol"], [class*="process-arrow"]')].map(n=>({cls:n.className,opacity:getComputedStyle(n).opacity})));
  assert.equal(marks.find(m=>m.cls.includes('process-arrow')).opacity,'0');assert.equal(marks.find(m=>m.cls.includes('process-symbol')).opacity,'1');
  await expect(page.locator('[data-ui-response-model]')).toHaveCount(0);
  const thought=page.locator('[data-ui-reasoning][aria-busy="true"]');await expect(thought).toHaveAttribute('data-ui-reasoning-expanded','true');
  assert.equal(await thought.evaluate(n=>n.parentElement.querySelector('[class*="reasoning-expand"]')!==null),false);
  await photo(page,`${cfg.width}${cfg.height?'-short':''}-running`);await publish(page,active);
  await process.click();await expect(page.locator('[data-ui-tool-success]')).toHaveCount(2);await expect(page.locator('[data-ui-response-model]')).toHaveText('gpt-example');
  await page.locator('[data-ui-statistics-trigger="context"]').hover();const popup=page.locator('[data-ui-statistics-details]');await expect(popup).toHaveAttribute('data-open','');await page.waitForTimeout(500);await expect(popup.locator('[data-ui-moon][data-size="40"]')).toBeVisible();
  await photo(page,`${cfg.width}${cfg.height?'-short':''}-context`);
  const ref=await context.newPage();await ref.goto(reference+`?quiet=1&mode=${cfg.mode}&motion=reduce`);await ref.waitForFunction(()=>window.WX);
  const props=['font-size','line-height','font-weight','color'];
  const actualStyle=await popup.locator('h2').evaluate((n,props)=>Object.fromEntries(props.map(p=>[p,getComputedStyle(n).getPropertyValue(p)])),props);
  const expectedStyle=await ref.locator('.ctx-pct').evaluate((n,props)=>Object.fromEntries(props.map(p=>[p,getComputedStyle(n).getPropertyValue(p)])),props);
  assert.deepEqual(actualStyle,expectedStyle,'context headline matches approved prototype');evidence.comparisons.push({cfg,actualStyle,expectedStyle});
  for(const [actual,expected,properties] of [
    ['[data-ui-session-title]', '.conv .title', props],
    ['[data-ui-recency-group]', '.sb-section', props],
    ['[data-ui-team-portraits] [data-ui-avatar]', '.avatar-stack .avatar', ['box-shadow','width','height']],
    ['[data-ui-context-swatch="system"]', '.ctx-row[data-k="system"] i', ['background-color','border-radius','width','height']],
    ['[data-ui-context-swatch="tools"]', '.ctx-row[data-k="tools"] i', ['background-color','border-radius','width','height']],
    ['[data-ui-context-swatch="messages"]', '.ctx-row[data-k="messages"] i', ['background-color','border-radius','width','height']],
  ]) {
    const measure=(n,properties)=>Object.fromEntries(properties.map(p=>[p,getComputedStyle(n).getPropertyValue(p)]));
    const actualStyle=await page.locator(actual).first().evaluate(measure,properties), expectedStyle=await ref.locator(expected).first().evaluate(measure,properties);
    assert.deepEqual(actualStyle,expectedStyle,`${actual} matches approved prototype`);evidence.comparisons.push({cfg,actual,actualStyle,expectedStyle});
  }
  await ref.close();
  await page.keyboard.press('Escape');
  if(cfg.width<=860)await page.locator('[data-ui-action="open-conversations"]').click();
  const row=page.locator('[data-ui-session="session_2"]');await row.hover();await row.locator('[data-ui-session-menu-trigger]').click();
  const pinned=structuredClone(active);pinned.view.recentSessions.find(r=>r.sessionId==='session_2').pinned=true;
  await response(page,'update-preferences',pinned);
  await row.evaluate(n=>window.__pinRow=n);const oldY=await row.evaluate(n=>n.getBoundingClientRect().y);
  await page.getByRole('menuitem',{name:cfg.language==='zh-CN'?'置顶':'Pin',exact:true}).click();
  assert(await row.evaluate(n=>n===window.__pinRow),'pin keeps the exact row DOM');
  const animation=await row.evaluate(n=>n.getAnimations().map(a=>({duration:a.effect.getTiming().duration,frames:a.effect.getKeyframes()})));
  assert(animation.length>0,'pin moves with FLIP animation');await page.waitForTimeout(550);assert((await row.evaluate(n=>n.getBoundingClientRect().y))<oldY);
  await photo(page,`${cfg.width}${cfg.height?'-short':''}-pinned`);
  const reduced=structuredClone(pinned);reduced.view.motion='reduce';reduced.status.value.state.preferences.motion='reduce';reduced.settings.value.renderer.preferences.motion='reduce';
  await publish(page,reduced);const unpinned=structuredClone(reduced);unpinned.view.recentSessions.find(r=>r.sessionId==='session_2').pinned=false;
  await publish(page,unpinned);assert.equal(await row.evaluate(n=>n.getAnimations().length),0,'app reduced motion omits row travel');
  evidence.cases.push({...cfg,pinAnimation:animation,marks});await photo(page,`${cfg.width}${cfg.height?'-short':''}-reduced`);await context.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.externalRequests,[]);
 await writeFile(join(out,'navigation-process.json'),JSON.stringify(evidence,null,2));console.log('navigation/process transitions passed',evidence.cases.length);
}finally{await browser.close();await new Promise(done=>server.close(done));}
