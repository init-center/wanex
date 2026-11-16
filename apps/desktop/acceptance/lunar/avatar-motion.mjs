import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBrowser } from '../../../../scripts/toolchain/browser-build.mjs';

const [outputDirectory, mode] = process.argv.slice(2);
assert(outputDirectory, 'Usage: avatar-motion.mjs <output> [inspect]');
const out=resolve(outputDirectory); await mkdir(out,{recursive:true});
await buildBrowser({root:process.cwd(),entry:resolve('apps/desktop/acceptance/lunar/avatar-entry.tsx'),outDir:out,fileName:'app.js',format:'es'});
const evidence={comparisons:[],differences:[],paths:[],screenshots:[],errors:[],externalRequests:[],scope:'production avatar components and approved HTML, no Client, model, store or OS effects'};
const server=createServer(async(req,res)=>{
  const name=req.url.slice(1).split('?')[0];
  if(['app.js','app.css'].includes(name)){res.setHeader('Content-Type',name.endsWith('css')?'text/css':'application/javascript');return res.end(await readFile(join(out,name)));}
  res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:");
  res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/app.js"></script></body></html>');
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin=`http://127.0.0.1:${server.address().port}`;
const {chromium,expect}=createRequire(resolve('apps/desktop/package.json'))('@playwright/test');
const browser=await chromium.launch({channel:'chrome',headless:true});
const ids=['pearl','mona','leonardo','rembrandt','vangogh','ada','beethoven','newton'],sizes=[20,24,32,40,56,72];
const referencePath='/Users/asuna/workspace/study/agent-runtime-kernel-design/implementation/design/lunar/standalone/wanex-lunar-app.html';
const labCss=await readFile('apps/desktop/acceptance/lunar/avatar-lab.css','utf8');
async function photo(page,name){await page.screenshot({path:join(out,name+'.png'),fullPage:true});evidence.screenshots.push(name);}
function compare(name,actual,expected){evidence.comparisons.push({name,actual,expected});if(JSON.stringify(actual)!==JSON.stringify(expected)){evidence.differences.push({name,actual,expected});if(mode!=='inspect')assert.deepEqual(actual,expected,name);}}
const plate=node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return{width:r.width,height:r.height,radius:s.borderRadius,background:s.backgroundColor};};
const pose=node=>{const s=getComputedStyle(node);return{transform:s.transform,origin:s.transformOrigin,box:s.transformBox};};
async function samplePose(page,parent,selectors,time){return page.locator(parent).first().evaluate((node,{selectors,time})=>{
  const nodes=selectors.map(selector=>node.querySelector(selector));
  const animations=nodes.map(node=>node.getAnimations()[0]);
  for(const animation of animations){if(animation){animation.pause();animation.currentTime=time;}}
  return nodes.map((node,index)=>{const animation=animations[index];if(!animation)return null;const s=getComputedStyle(node),t=animation.effect.getTiming();return{duration:t.duration,easing:t.easing,delay:t.delay,iterations:t.iterations,transform:s.transform,origin:s.transformOrigin,box:s.transformBox};});
},{selectors,time});}
async function settle(page){await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));}
try{
 for(const config of [{width:1440,theme:'light'},{width:390,theme:'light'},{width:1440,theme:'dark'},{width:390,theme:'dark'}]){
  const context=await browser.newContext({viewport:{width:config.width,height:1100},reducedMotion:'no-preference'});
  await context.route('**/*',route=>{const url=route.request().url();if(/^(?:file:|data:|blob:)/u.test(url)||url.startsWith(origin))return route.continue();evidence.externalRequests.push(url);return route.abort();});
  const page=await context.newPage(),reference=await context.newPage();
  page.on('pageerror',error=>evidence.errors.push(error.message));page.on('console',message=>{if(message.type()==='error')evidence.errors.push(message.text());});
  await page.goto(origin+'?mode='+config.theme);await page.locator('[data-size="72"] [data-ui-avatar]').first().waitFor();
  const url=pathToFileURL(referencePath);url.search=`quiet=1&mode=${config.theme}`;await reference.goto(url.href);await reference.waitForFunction(()=>!!window.WX_APP);
  // Only the comparison tray is added; artwork and choreography remain the exact approved HTML assets/rules.
  await reference.addStyleTag({content:labCss});
  await reference.evaluate(({ids,sizes})=>{
   document.querySelector('.app').hidden=true;
   const lab=document.createElement('main');lab.className='avatar-lab';lab.id='avatar-reference';
   lab.innerHTML=sizes.map(size=>`<section data-size="${size}"><h2>${size}px</h2><div class="avatar-lab-row">${ids.map(id=>`<button type="button" data-character="${id}" data-greets><span class="avatar avatar-${size}" data-a="${id}"><svg viewBox="0 0 256 256" fill="none" aria-hidden="true">${window.WX_AVATARS[id]}</svg></span></button>`).join('')}</div></section>`).join('');
   document.body.append(lab);
  },{ids,sizes});await page.mouse.move(0,0);await reference.mouse.move(0,0);await settle(page);await settle(reference);
  for(const size of sizes)for(const id of ids){
   const actual=`[data-size="${size}"] [data-ui-avatar="${id}"]`,expected=`#avatar-reference [data-size="${size}"] .avatar[data-a="${id}"]`;
   compare(`${config.width}-${config.theme}-${size}-${id}-plate`,await page.locator(actual).evaluate(plate),await reference.locator(expected).evaluate(plate));
   const artBounds=(node)=>{const p=node.getBoundingClientRect(),figure=node.querySelector('[data-part="portrait"]')??node.querySelector('.av-body')??node.querySelector(':scope > g');const f=figure.getBoundingClientRect();return{x:Math.round((f.x-p.x)/p.width*1000)/1000,y:Math.round((f.y-p.y)/p.height*1000)/1000,width:Math.round(f.width/p.width*1000)/1000,height:Math.round(f.height/p.height*1000)/1000};};
   compare(`${config.width}-${config.theme}-${size}-${id}-art-placement`,await page.locator(actual).evaluate(artBounds),await reference.locator(expected).evaluate(artBounds));
  }
  await photo(page,`${config.width}-${config.theme}-portraits`);await photo(reference,`${config.width}-${config.theme}-reference`);
  // Every character uses the same approved greeting, including the salient crouch/hop/landing frames.
  for(const id of ids){
   const a=`[data-size="40"] [data-character="${id}"]`,e=`#avatar-reference [data-size="40"] [data-character="${id}"]`;
   await page.locator(a).hover();await reference.locator(e).hover();
   await expect(page.locator(a+' [data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting','');
   const actualParts=['[data-ui-avatar] > svg > g','[data-ui-avatar-part="look"]:has([data-part="eye-near"])','[data-part="eye-near"] [data-ui-avatar-part="eye"]'];
   const expectedParts=['.av-body','.av-look:has([data-part="eye-near"])','[data-part="eye-near"] .av-eye'];
   for(const fraction of [0,.08,.215,.25,.36,.48,.6,.7,.81,1]){
    compare(`${config.width}-${config.theme}-${id}-greeting-${fraction}`,await samplePose(page,a,actualParts,2400*fraction),await samplePose(reference,e,expectedParts,2400*fraction));
    if(id==='pearl' && [0,.36,.48,.6].includes(fraction)){await photo(page,`${config.width}-${config.theme}-greeting-${fraction}`);await photo(reference,`${config.width}-${config.theme}-greeting-reference-${fraction}`);}
   }
   // Finish current gesture before moving to another character.
   await page.evaluate(()=>{for(const a of document.getAnimations())if(a.effect?.target.closest?.('[data-ui-avatar]') && a.effect.getTiming().iterations!==Infinity)a.finish();});
   await reference.evaluate(()=>{for(const a of document.getAnimations())if(a.effect?.target.closest?.('#avatar-reference'))a.finish();});
  }
  for(const id of ids){
   const a=`[data-size="40"] [data-character="${id}"]`,e=`#avatar-reference [data-size="40"] [data-character="${id}"]`;
   await page.locator(a+' [data-ui-avatar]').evaluate(node=>{node.removeAttribute('data-ui-avatar-greeting');node.dataset.uiAvatarMotion='working';});
   await reference.locator(e+' .avatar').evaluate(node=>{node.removeAttribute('data-greet');node.dataset.motion='working';});
   for(const fraction of [0,.12,.34,.64,.67,.7,.73,1]){
     compare(`${config.width}-${config.theme}-${id}-work-${fraction}`,
       await samplePose(page,a,['[data-ui-avatar] > svg > g','[data-ui-avatar-part="look"]:has([data-part="eye-near"])','[data-part="eye-near"] [data-ui-avatar-part="eye"]'],12000*fraction),
       await samplePose(reference,e,['.av-body','.av-look:has([data-part="eye-near"])','[data-part="eye-near"] .av-eye'],12000*fraction));
   }
   await page.locator(a).hover();assert.equal(await page.locator(a+' [data-ui-avatar]').getAttribute('data-ui-avatar-greeting'),null);
  }
  await page.locator('[data-lab="member"] > span:not([data-ui-avatar])').hover();await expect(page.locator('[data-lab="member"] [data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting','');
  await page.locator('[data-lab="row"]').focus();await expect(page.locator('[data-lab="row"] [data-ui-avatar]')).toHaveAttribute('data-ui-avatar-greeting','');
  await page.locator('[data-lab="working"]').hover();assert.equal(await page.locator('[data-lab="working"] [data-ui-avatar]').getAttribute('data-ui-avatar-greeting'),null);
  assert.equal(await page.locator('[data-lab="static"] [data-ui-avatar]').evaluate(n=>n.getAnimations({subtree:true}).length),0);
  await page.locator('[data-lab="disabled"] [data-ui-avatar]').hover({force:true});assert.equal(await page.locator('[data-lab="disabled"] [data-ui-avatar]').getAttribute('data-ui-avatar-greeting'),null);
  await page.evaluate(()=>window.__avatarMotion('reduce'));await settle(page);
  assert.equal(await page.locator('[data-ui-avatar-greeting]').count(),0);
  assert.equal(await page.locator('[data-ui-avatar]').evaluateAll(nodes=>nodes.some(n=>n.getAnimations({subtree:true}).length>0)),false);
  await page.evaluate(()=>window.__avatarMotion('full'));await settle(page);assert.equal(await page.locator('[data-ui-avatar-greeting]').count(),0);
  await page.emulateMedia({reducedMotion:'reduce'});await settle(page);assert.equal(await page.locator('[data-ui-avatar]').evaluateAll(nodes=>nodes.some(n=>n.getAnimations({subtree:true}).length>0)),false);
  await page.emulateMedia({reducedMotion:'no-preference',forcedColors:'active'});await photo(page,`${config.width}-${config.theme}-forced-colors`);
  evidence.paths.push(config);await context.close();
 }
 assert.deepEqual(evidence.errors,[]);assert.deepEqual(evidence.externalRequests,[]);if(mode!=='inspect')assert.deepEqual(evidence.differences,[]);
 await writeFile(join(out,'avatar-motion.json'),JSON.stringify(evidence,null,2));process.stdout.write(JSON.stringify({paths:evidence.paths.length,comparisons:evidence.comparisons.length,differences:evidence.differences.length,screenshots:evidence.screenshots.length,errors:evidence.errors,externalRequests:evidence.externalRequests})+'\n');
}finally{await writeFile(join(out,'avatar-motion-diagnostics.json'),JSON.stringify(evidence,null,2));await browser.close();await new Promise(done=>server.close(done));}
