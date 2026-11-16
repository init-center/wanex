import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [fixtureDirectory, outputDirectory, mode] = process.argv.slice(2);
assert(fixtureDirectory && outputDirectory, 'Usage: docked-cards.mjs <fixtures> <output> [inspect]');
const fixtures = resolve(fixtureDirectory), out = resolve(outputDirectory);
await mkdir(out, { recursive: true });
await buildBrowser({ root: process.cwd(), entry: resolve('apps/desktop/acceptance/lunar/entry.tsx'), outDir: out, fileName: 'app.js', format: 'es' });
const base = JSON.parse(await readFile(join(fixtures, 'fixture.json'), 'utf8'));
const referencePath = '/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const evidence = { paths: [], comparisons: [], screenshots: [], differences: [], errors: [], externalRequests: [], scope: 'production renderer under Host CSP, controlled approval/question cards only; no model, notifications, user store or native effects' };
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
function running(config,motion='reduce') {
  const next=configure(config,motion);
  Object.assign(next.conversation,{state:'running',canSubmit:false,canCancel:true,canSteer:false,canQueueFollowUp:false,canRegenerate:false});
  Object.assign(next.view,{conversationState:'running',conversationCanSubmit:false,conversationCanCancel:true,conversationCanSteer:false,conversationCanQueueFollowUp:false,conversationCanRegenerate:false});
  Object.assign(next.conversation.operation,{state:'running',finishedAt:undefined,approvals:{items:[],truncated:false},userInputs:[],capabilities:{terminal:false,cancellable:true,steerable:false,regeneratable:false}});
  next.conversation.historyRows=next.conversation.historyRows.filter(row=>row.role==='user');
  next.conversation.operation.transcript.rows=next.conversation.historyRows.map(({id,...row})=>({...row,key:id}));next.conversation.operation.transcript.totalRows=next.conversation.historyRows.length;
  next.conversation.queuedMessages=[];
  return next;
}
function approval(next,directory=false) {
  const result=structuredClone(next);
  result.conversation.operation.approvals.items=[{approvalId:'approval-fixture',approvalRevision:7,tool:{name:directory?'workspace_request_access':'workspace_exec',title:'清理构建产物',risk:'mutating',idempotent:false},presentation:{summary:'删除 build 和 dist 两个目录',summaryTruncated:false,details:[{label:directory?'Scope':'Command',value:directory?'turn':'rm -rf build dist',labelTruncated:false,valueTruncated:false}],detailsTruncated:false},attemptCount:1,createdAt:3,updatedAt:3,availableDecisions:['approve_once','deny']}];
  return result;
}
function question(next,id='question-fixture') {
  const result=structuredClone(next);
  result.conversation.operation.userInputs=[{requestId:id,state:'pending',questions:[{id:'installer',question:'14 个安装包怎么处理？',options:[{id:'move',label:'移到“安装包”文件夹'},{id:'delete',label:'直接删除'},{id:'keep',label:'保持不动'}]},{id:'archive',question:'按什么方式归档？',options:[{id:'type',label:'按类型'},{id:'month',label:'按月份'}]}]}];
  return result;
}
async function publish(page,next){await page.evaluate(next=>window.__lunarPublishSnapshot(next),next);}
async function mutations(page,type){return page.evaluate(type=>window.__lunarActions.filter(action=>action.type===type),type);}
try {
  for(const config of mode==='motion-only'?[]:configs) {
    const run=running(config);active=approval(run);
    const context=await browser.newContext({viewport:{width:config.width,height:config.height??960},hasTouch:!!config.touch,reducedMotion:'reduce'});
    await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage(),prefix=`${config.width}${config.height?'x'+config.height:''}-${config.mode}-${config.locale}`;
    page.on('pageerror',e=>evidence.errors.push(e.message));page.on('console',m=>{if(m.type()==='error')evidence.errors.push(m.text());});
    await page.goto(origin);await reference.goto(pathToFileURL(referencePath).href+`?quiet=1&motion=reduce&mode=${config.mode}&conv=clean`);await reference.locator('.dockcard').waitFor();
    const draft=page.locator('[data-ui-composer] textarea');await draft.fill('审批背后的草稿');
    assert.equal(await page.locator('[data-ui-goal-progress]').count(),0,'a docked request owns the slot before Goal progress');
    await compare(page,reference,config,'approval shell','[data-ui-approval]','.dockcard');
    await compare(page,reference,config,'approval header','[data-ui-approval] > div:first-child','.dockcard .card-head');
    await compare(page,reference,config,'approval question','[data-ui-approval] h3','.dockcard .ask-q');
    await compare(page,reference,config,'approval primary','[data-ui-approval-decision="approve_once"]','.dockcard [data-ok="yes"]',['radius','padding','color','background','size','weight','line','border','shadow']);
    await compare(page,reference,config,'approval deny','[data-ui-approval-decision="deny"]','.dockcard [data-ok="no"]',['radius','padding','color','background','size','weight','line','border','shadow']);
    const allow=page.locator('[data-ui-approval-decision="approve_once"]');
    await photo(page,prefix+'-approval');await photo(reference,prefix+'-approval-reference');
    await page.locator('[data-ui-approval-details] [data-ui-disclosure-trigger]').click();await expect(page.locator('[data-ui-approval-details] dd')).toHaveText('rm -rf build dist');
    await respond(page,'resolve-conversation-approval',{action:'resolve-conversation-approval',ok:false,snapshot:active,message:'private approval diagnostic',hold:true});
    await allow.evaluate(node=>{node.click();node.click();});assert.equal((await mutations(page,'resolve-conversation-approval')).length,1,'synchronous approval presses admit once');
    await expect(allow).toBeDisabled();await page.evaluate(()=>window.__lunarReleaseAction('resolve-conversation-approval'));
    await expect(page.locator('[data-ui-approval] [role="alert"]')).toBeVisible();await expect(allow).toBeEnabled();assert.equal(await page.locator('[data-ui-error]').count(),0,'approval failure belongs beside its action');assert.equal(await page.getByText('private approval diagnostic').count(),0);
    await photo(page,prefix+'-approval-failed');
    await respond(page,'resolve-conversation-approval',{action:'resolve-conversation-approval',ok:true,snapshot:run});await allow.click();await expect(page.locator('[data-ui-approval]')).toHaveCount(0);await expect(draft).toHaveValue('审批背后的草稿');
    const decisions=await mutations(page,'resolve-conversation-approval');assert.equal(decisions.length,2);assert.deepEqual(decisions[0],decisions[1],'explicit retry keeps exact session/approval/revision/scope');assert.equal(decisions[0].input.expectedApprovalRevision,7);
    // Directory grants expose both real scopes; neither is inferred from the title.
    const directory=approval(run,true);await publish(page,directory);await expect(page.locator('[data-ui-approval-scope="session"]')).toBeVisible();
    await respond(page,'resolve-conversation-approval',{action:'resolve-conversation-approval',ok:true,snapshot:run});await page.locator('[data-ui-approval-scope="session"]').click();assert.equal((await mutations(page,'resolve-conversation-approval')).at(-1).input.workspaceScope,'session');
    const asking=question(run);await publish(page,asking);const card=page.locator('[data-ui-user-input]'),body=page.locator('[data-ui-question-body]');await expect(card).toBeVisible();
    await reference.goto(pathToFileURL(referencePath).href+`?quiet=1&motion=reduce&mode=${config.mode}&conv=organize`);await reference.locator('.ask-opt').first().waitFor();
    await page.mouse.move(0,0);await reference.mouse.move(0,0);
    await compare(page,reference,config,'question shell','[data-ui-user-input]','.dockcard');
    await compare(page,reference,config,'question header','[data-ui-user-input] > div:first-child','.dockcard .card-head');
    await compare(page,reference,config,'question body','[data-ui-question-body]','.ask-body');
    await compare(page,reference,config,'question text','[data-ui-user-input] h2','.ask-q');
    await compare(page,reference,config,'question unhighlighted option','[data-ui-user-input] label:nth-of-type(2)','.ask-opt:nth-child(2)');
    await compare(page,reference,config,'question number','[data-ui-user-input] label > span:first-of-type','.ask-opt .kbd');
    await photo(page,prefix+'-question');await photo(reference,prefix+'-question-reference');
    await card.locator('h2').focus();await page.keyboard.press('2');await expect(card.locator('input[value="delete"]')).toBeChecked();
    await card.locator('textarea').fill('仅处理本轮文件');await page.keyboard.press('1');await expect(card.locator('input[value="delete"]')).toBeChecked();
    await card.locator('button[type="submit"]').click();await expect(card.locator('h2')).toHaveText('按什么方式归档？');await reference.locator('.ask-opt').nth(1).click();
    await expect(body).toHaveAttribute('data-direction','forward');await card.locator('h2').focus();await page.keyboard.press('1');await card.locator('button[type="submit"]').click();await reference.locator('.ask-opt').first().click();
    await expect(card.locator('[data-ui-question-review]')).toBeVisible();assert.equal((await mutations(page,'answer-conversation-question')).length,0,'multiple questions never dispatch before explicit review');
    await compare(page,reference,config,'question review row','[data-ui-question-review] li > button','.ask-review .ask-row');await photo(page,prefix+'-review');
    await card.locator('[data-ui-question-review] button').first().click();await expect(body).toHaveAttribute('data-direction','back');await expect(card.locator('input[value="delete"]')).toBeChecked();await expect(card.locator('textarea')).toHaveValue('仅处理本轮文件1');
    await card.locator('button[type="submit"]').click();await card.locator('button[type="submit"]').click();
    await respond(page,'answer-conversation-question',{action:'answer-conversation-question',ok:false,snapshot:asking,message:'private answer diagnostic',hold:true});
    await card.locator('button[type="submit"]').evaluate(node=>{node.click();node.click();});assert.equal((await mutations(page,'answer-conversation-question')).length,1);
    await page.evaluate(()=>window.__lunarReleaseAction('answer-conversation-question'));await expect(card.locator('[role="alert"]')).toBeVisible();await expect(card.locator('[data-ui-question-review]')).toContainText('仅处理本轮文件1');assert.equal(await page.locator('[data-ui-error]').count(),0);assert.equal(await page.getByText('private answer diagnostic').count(),0);
    await photo(page,prefix+'-answer-failed');
    await respond(page,'answer-conversation-question',{action:'answer-conversation-question',ok:true,snapshot:run});await card.locator('button[type="submit"]').click();await expect(card).toHaveCount(0);await expect(draft).toHaveValue('审批背后的草稿');
    const answers=await mutations(page,'answer-conversation-question');assert.equal(answers.length,2);assert.deepEqual(answers[0],answers[1]);assert.deepEqual(answers[0].input.response,{status:'answered',answers:[{questionId:'installer',optionId:'delete',text:'仅处理本轮文件1'},{questionId:'archive',optionId:'type'}]});
    const skipped=question(run,'skip-fixture');await publish(page,skipped);await respond(page,'answer-conversation-question',{action:'answer-conversation-question',ok:true,snapshot:run});await page.locator('[data-ui-user-input] > div:first-child button').nth(1).click();await expect(card).toHaveCount(0);assert.deepEqual((await mutations(page,'answer-conversation-question')).at(-1).input.response,{status:'skipped',answers:[]});
    const another=question(run,'collapse-fixture');await publish(page,another);await page.locator('[data-ui-user-input] > div:first-child button').last().click();await expect(page.locator('[data-ui-user-input-collapsed]')).toBeVisible();await page.locator('[data-ui-user-input-collapsed] button').first().click();await expect(card).toBeVisible();
    await checkBounds(card,config);await photo(page,prefix+'-restored');assert.equal((await mutations(page,'submit-conversation')).length,0);
    evidence.paths.push({config,checks:['actual prototype scripted approval/question/review states','local safe failure, synchronous locks, exact explicit retries','directory scope, skip and collapse','keyboard answers never intercept free text','review edit preserves options/text','background draft retained, Goal secondary slot hidden','zero model submit']});await context.close();
  }
  for(const width of [1440,390]) {
    const config={width,mode:'light',locale:'zh-CN'};active=question(running(config,'full'));
    const context=await browser.newContext({viewport:{width,height:960},reducedMotion:'no-preference'});
    await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
    const page=await context.newPage(),reference=await context.newPage();page.on('pageerror',e=>evidence.errors.push(e.message));
    await page.goto(origin);await page.locator('[data-ui-user-input]').waitFor();await reference.goto(pathToFileURL(referencePath).href+'?quiet=1&motion=full&mode=light&conv=organize');await reference.locator('.ask-opt').first().waitFor();
    const capture=(target,selectors)=>target.evaluate(selectors=>{
      window.__dockMotion=selectors.map(selector=>{
        const node=document.querySelector(selector),animation=node.getAnimations().find(a=>a.constructor.name==='CSSAnimation');
        if(!animation)throw new Error('Missing actual dock animation '+selector);
        animation.pause();return {node,animation};
      });
    },selectors);
    const sample=(target,time)=>target.evaluate(time=>window.__dockMotion.map(({node,animation})=>{
      animation.currentTime=time;const timing=animation.effect.getTiming(),style=getComputedStyle(node),m=new DOMMatrix(style.transform==='none'?undefined:style.transform);
      return {timing:{duration:timing.duration,delay:timing.delay,easing:timing.easing==='linear'?animation.effect.getKeyframes()[0].easing:timing.easing},opacity:Number(style.opacity),transform:[m.a,m.b,m.c,m.d,m.e,m.f].map(n=>Number(n.toFixed(6)))};
    }),time);
    async function motion(name,selectors,originals){
      await capture(page,selectors);await capture(reference,originals);
      for(const fraction of [0,.25,.5,.75,1]){
        const actual=await sample(page,380*fraction),expected=await sample(reference,380*fraction);assert.deepEqual(actual,expected,name);
        evidence.comparisons.push({width,motion:name,fraction,actual,expected});await photo(page,`${width}-${name}-${fraction}`);await photo(reference,`${width}-${name}-reference-${fraction}`);
      }
      await page.evaluate(()=>window.__dockMotion.forEach(({animation})=>animation.finish()));await reference.evaluate(()=>window.__dockMotion.forEach(({animation})=>animation.finish()));
    }
    await motion('dock-open',['[data-ui-user-input]','[data-ui-question-body]'],['.dockcard','.ask-body']);
    const card=page.locator('[data-ui-user-input]');await card.locator('h2').focus();await page.keyboard.press('2');await card.locator('button[type="submit"]').click();await reference.locator('.ask-opt').nth(1).click();
    await motion('question-forward',['[data-ui-question-body]'],['.ask-body']);
    await card.locator('[data-ui-question-back]').click();await reference.locator('[data-ask="back"]').click();
    await motion('question-back',['[data-ui-question-body]'],['.ask-body']);
    await compare(page,reference,config,'selected answer survives back','[data-ui-user-input] label:has(input:checked)','.ask-opt[aria-pressed="true"]',['radius','padding','color','background','size','weight','line','border']);
    await card.locator('button[type="submit"]').click();await reference.locator('.ask-opt').nth(1).click();await card.locator('h2').focus();await page.keyboard.press('1');await card.locator('button[type="submit"]').click();await reference.locator('.ask-opt').first().click();
    await motion('question-review',['[data-ui-question-body]'],['.ask-body']);
    await card.locator('[data-ui-question-review] button').first().click();await reference.locator('[data-goto="0"]').click();await motion('question-edit',['[data-ui-question-body]'],['.ask-body']);
    await page.emulateMedia({reducedMotion:'reduce',forcedColors:'active'});const reduced=structuredClone(active);reduced.view.motion='reduce';reduced.status.value.state.preferences.motion=reduced.settings.value.renderer.preferences.motion='reduce';await publish(page,reduced);
    await card.locator('input[value="delete"]').focus();assert.ok(await card.evaluate(node=>node.getAnimations({subtree:true}).every(a=>Number(a.effect.getTiming().duration)<=.01)),'reduce has no delayed dock motion');
    await photo(page,`${width}-question-reduced-forced`);assert.equal((await mutations(page,'answer-conversation-question')).length,0,'changing/reviewing answers never dispatches');assert.equal((await mutations(page,'submit-conversation')).length,0);
    evidence.paths.push({width,checks:['actual dock and question forward/back/review/edit frames 0/25/50/75/100%','selected answer styling and draft','reduced motion/forced colours','zero answer/model dispatch']});await context.close();
  }
  assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.externalRequests,[]);
  console.log(JSON.stringify({paths:evidence.paths.length,comparisons:evidence.comparisons.length,differences:evidence.differences.length,screenshots:evidence.screenshots.length,errors:evidence.errors,externalRequests:evidence.externalRequests}));
} catch(error){evidence.failure=String(error.stack??error);throw error;}
finally{await writeFile(join(out,'docked-cards.json'),JSON.stringify(evidence,null,2));await browser.close();await new Promise(done=>server.close(done));}
