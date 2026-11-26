import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { buildNode } from '../../../../scripts/toolchain/node-build.mjs';
import { resolveWorkspaceElectronExecutable } from '../../scripts/electron-runtime.mjs';
const out=resolve(process.argv[2]??'target/1994-response-recovery');
await mkdir(out,{recursive:true});
const run=await mkdtemp(join(tmpdir(),'wanex-response-recovery-'));
const {_electron,expect}=createRequire(new URL('../../package.json',import.meta.url))('@playwright/test');
const env={...process.env,HOME:run,WANEX_RECOVERY_ACCEPTANCE:run,WANEX_RECOVERY_SERVICE:resolve('target/debug/wanex-system-service')};
delete env.ELECTRON_RUN_AS_NODE;
let application;
const errors=[];
try {
 await buildNode({cwd:process.cwd(),entry:{main:resolve('apps/desktop/acceptance/lunar/response-recovery-main.ts')},outDir:out,format:'cjs',target:'es2022',entryFileNames:'[name].cjs',external:['electron']});
 application=await _electron.launch({executablePath:resolveWorkspaceElectronExecutable(),args:[join(out,'main.cjs')],env,timeout:60000});
 application.process().stderr.on('data',bytes=>process.stderr.write(bytes));
 const page=await application.firstWindow({timeout:60000});
 page.on('pageerror',error=>errors.push(error.message));
 const seed=await application.evaluate(()=>globalThis.__recoveryAcceptance.seed);
 const card=page.locator('[data-ui-incomplete-reply]:not([data-ui-historical-reply])');
 await expect(card.getByRole('button',{name:'继续',exact:true})).toBeEnabled();
 await expect(card.getByRole('button',{name:'重新生成',exact:true})).toBeEnabled();
 for(const theme of ['light','dark']) for(const width of [1280,390]) {
  await page.setViewportSize({width,height:900});
  await page.emulateMedia({colorScheme:theme,reducedMotion:width===390?'reduce':'no-preference'});
  if(theme==='dark' && width===1280) await page.locator('[data-ui-action="toggle-theme"]').click();
  await expect.poll(()=>card.evaluate(node=>getComputedStyle(node).backgroundColor==='rgb(243, 243, 240)')).toBe(theme==='light');
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button',{name:'继续',exact:true}).focus();
  await expect(card.getByRole('button',{name:'继续',exact:true})).toBeFocused();
  const fits=await card.evaluate(node=>{const r=node.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth+1&&node.scrollWidth<=node.clientWidth+1;});
  assert.equal(fits,true);
  await page.screenshot({path:join(out,`failure-${theme}-${width}.png`),animations:'disabled'});
 }
 await page.setViewportSize({width:1280,height:900});
 await card.getByRole('button',{name:'重新生成',exact:true}).click();
 await expect.poll(()=>application.evaluate(async()=>{
  const {host,seed}=globalThis.__recoveryAcceptance;
  const result=await host.shell.readTrackedConversationOperation({sessionId:seed[1]});return result.operation?.state;
 })).toBe('succeeded');
 await expect(page.getByText('任务已完成。',{exact:true})).toBeVisible();
 const row=page.locator(`[data-ui-session="${seed[0]}"] [data-ui-action="select-session"]`);
 if(await row.count()) await row.click();
 else await page.locator(`[data-ui-session="${seed[0]}"]`).getByRole('button').first().click();
 await expect(card.getByRole('button',{name:'继续',exact:true})).toBeEnabled();
 await card.getByRole('button',{name:'继续',exact:true}).focus();
 await page.keyboard.press('Enter');
 await expect.poll(()=>application.evaluate(async()=>{
  const {host,seed}=globalThis.__recoveryAcceptance;
  const result=await host.shell.readTrackedConversationOperation({sessionId:seed[0]});return result.operation?.state;
 })).toBe('succeeded');
 await expect(page.getByText('任务已完成。',{exact:true})).toBeVisible();
 const evidence=await application.evaluate(async()=>{
  const {host,seed,requests,evidence}=globalThis.__recoveryAcceptance;
  return {...evidence,requests,histories:await Promise.all(seed.map(sessionId=>host.shell.readSessionTranscript({sessionId})))};
 });
 assert.equal(evidence.shown,0);assert.equal(evidence.focused,0);
 for(const scenario of ['continue','regenerate']) {
  const requests=evidence.requests.filter(row=>row.scenario===scenario);
  assert.equal(requests.length,2);
  assert.equal(requests[1].continued,scenario==='continue');
 }
 assert.deepEqual(errors,[]);
 await writeFile(join(out,'evidence.json'),JSON.stringify({...evidence,errors},null,2));
 console.log('Hidden Electron: real HTTP provider -> Host -> native storage -> rendered Continue/Regenerate passed; zero window show/focus.');
} finally {await application?.close();await rm(run,{recursive:true,force:true});}
