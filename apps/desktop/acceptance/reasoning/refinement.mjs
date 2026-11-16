import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { refinementFixture } from './refinement-fixture.mjs'
assert.ok(process.argv[2])
const output = await mkdtemp(join(tmpdir(), 'wanex-reasoning-refinement-')), screenshots = join(output, 'screenshots'), userDataDir = join(output, 'profile')
await mkdir(screenshots)
const credential = `reasoning-refinement-${randomUUID()}`, provider = await refinementFixture(credential)
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('WANEX_DESKTOP_') && key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'))
let app, browser, page, providerSaves = 0
async function launch() {
  app = await electron.launch({ executablePath: resolve(process.argv[2]), chromiumSandbox: true, timeout: 10000, env: { ...env, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: 'reasoning-proof' } })
  ;({ browser, page } = await connectDesktopPage(app, userDataDir)); page.setDefaultTimeout(10000)
  await expect(page.locator('[data-ui-assistant-shell]')).toBeVisible()
  assert.deepEqual(await app.evaluate(({ app, BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return [app.isPackaged, p.sandbox, p.contextIsolation, p.nodeIntegration] }), [true, true, true, false])
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/providers') && request.postDataJSON()?.action !== 'refresh-reasoning') providerSaves++ })
}
async function close() { await browser?.close(); browser = undefined; if (app) { const child = app.process(); await app.close(); app = undefined; assert.equal(child.exitCode, 0) } }
async function language(locale) {
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="general"]').click()
  await page.locator('[data-ui-select="language"]').click(); await page.locator(`[data-ui-select-option="${locale}"]`).click()
  await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', locale); await page.locator('[data-ui-action="close-settings"]').click()
}
async function detail() {
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="models"]').click()
  if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
  const id = await page.locator('[data-ui-provider][data-ui-conversation-model-id="reasoning-template-alias"]').getAttribute('data-ui-provider')
  await page.locator(`[data-ui-provider-select="${id}"]`).click(); return id
}
async function refresh(mode, fail = false) {
  provider.mode(mode); const id = await detail(), savesBefore = providerSaves
  await page.locator(`[data-ui-refresh-reasoning="${id}"]`).click()
  await expect(page.locator(fail ? '[role="alert"]' : '[data-ui-provider-status]')).toContainText(fail ? 'Could not refresh thinking options' : 'Thinking options refreshed')
  assert.equal(providerSaves, savesBefore, 'capability refresh must not save the provider or its credential')
  await page.locator('[data-ui-action="close-settings"]').click()
}
async function choose(value, label) { await page.locator('[data-ui-reasoning-selector]').click(); await page.locator(`[data-ui-reasoning-option="${value}"]`).click(); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText(label) }
async function send(prompt, effort) {
  await expect(page.locator('[data-ui-assistant-shell]')).not.toHaveAttribute('data-ui-conversation-state', /^(running|queued|waiting|cancel_requested)$/)
  await page.locator('[data-ui-composer] textarea[name="text"]').fill(prompt); await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: `verified:${prompt}:${effort}` })).toHaveCount(1)
}
async function manual(mode) {
  const id = await detail(); await page.locator(`[data-ui-provider-edit="${id}"]`).click()
  const form = page.locator('[data-ui-provider-form]'); await form.locator('[data-ui-provider-advanced] [data-ui-disclosure-trigger]').click()
  await expect(form.locator('[data-ui-select="conversationReasoningTemplate"]')).toContainText('gpt-5.2')
  await form.locator('[data-ui-select="conversationReasoningKind"]').click(); await page.locator(`[data-ui-select-option="${mode}"]`).click()
  if (mode === 'openai-effort') await form.locator('[name="conversationReasoningValues"]').fill('low, high')
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0); await page.locator('[data-ui-action="close-settings"]').click()
}
try {
  console.log(`Proof artifacts: ${output}`)
  await launch()
  const form = page.locator('[data-ui-provider-form]'); if (!await form.isVisible()) await page.locator('[data-ui-action="open-settings"]').click()
  await form.locator('[data-ui-select="presetId"]').click(); await page.locator('[data-ui-select-option="openai-compatible"]').click()
  await form.locator('[name="baseUrl"]').fill(provider.url); await form.locator('[name="credential"]').fill(credential)
  await form.locator('[data-ui-action="discover-models"]').click(); await form.locator('[data-ui-select="conversationModelId"]').click(); await page.locator('[data-ui-select-option="reasoning-template-alias"]').click()
  await form.locator('[data-ui-provider-advanced] [data-ui-disclosure-trigger]').click(); await form.locator('[name="conversationToolCalling"]').check()
  await form.locator('[data-ui-select="conversationReasoningTemplate"]').click(); await page.locator('[data-ui-select-option="openai:gpt-5.2"]').click()
  await page.screenshot({ path: join(screenshots, 'template.png'), animations: 'disabled' })
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0)
  if (await page.locator('[data-ui-action="close-settings"]').isVisible()) await page.locator('[data-ui-action="close-settings"]').click()
  await language('en'); await choose('high', 'High'); await send('template', 'high')
  await refresh('low-high')
  await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('High')
  await page.locator('[data-ui-reasoning-selector]').click(); await expect(page.locator('[data-ui-reasoning-option]')).toHaveCount(3); await expect(page.locator('[data-ui-reasoning-option="xhigh"]')).toHaveCount(0); await page.keyboard.press('Escape')
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-ui-conversation-state', 'succeeded')
  await page.locator('[data-ui-composer] textarea[name="text"]').fill('freeze'); await page.locator('[data-ui-composer] button[type="submit"]').click(); await expect.poll(() => provider.requests.length).toBe(2)
  await refresh('low-only'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('Model default')
  await expect(page.locator('[data-ui-reasoning-notice]')).toContainText('“High”')
  provider.release(); await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: 'verified:freeze:high' })).toHaveCount(1)
  assert.equal(provider.requests[2].reasoning_effort, 'high', 'admitted tool loop must retain its original effort after withdrawal')
  await send('after-withdrawal', 'default')
  await page.screenshot({ path: join(screenshots, 'withdrawal-en.png'), animations: 'disabled' })
  await close(); await launch(); await expect(page.locator('[data-ui-reasoning-notice]')).toContainText('“High”')
  await page.locator('[data-ui-reasoning-notice-dismiss]').click(); await expect(page.locator('[data-ui-reasoning-notice]')).toHaveCount(0)
  await manual('openai-effort'); await choose('high', 'High'); await refresh('unsupported')
  await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('High'); await expect(page.locator('[data-ui-reasoning-notice]')).toHaveCount(0)
  await refresh('failure', true); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('High'); await send('manual', 'high')
  await manual('automatic'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveCount(0); await expect(page.locator('[data-ui-reasoning-notice]')).toContainText('“High”')
  await send('cleared', 'default')
  await language('zh-CN'); await expect(page.locator('[data-ui-reasoning-notice]')).toContainText('“高”')
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="appearance"]').click(); await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click(); await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-theme', 'dark'); await page.locator('[data-ui-action="close-settings"]').click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 800))
  await expect(page.locator('[data-ui-reasoning-notice-dismiss]')).toBeVisible(); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.screenshot({ path: join(screenshots, 'withdrawal-zh-dark-narrow.png'), animations: 'disabled' })
  await page.locator('[data-ui-reasoning-notice-dismiss]').click(); await expect(page.locator('[data-ui-reasoning-notice]')).toHaveCount(0)
  await close(); await launch(); await expect(page.locator('[data-ui-reasoning-notice]')).toHaveCount(0)
  const id = await detail(); await page.locator(`[data-ui-provider-remove="${id}"]`).click(); const removed = page.waitForResponse(response => response.request().method() === 'DELETE'); await page.locator(`[data-ui-provider-remove-confirm="${id}"]`).click(); assert.equal((await (await removed).json()).result.credentialCleanupPending, false); await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
  assert.equal(providerSaves, 3); assert.equal(provider.requests.length, 6); assert.deepEqual(provider.failures, []); assert.deepEqual(provider.discoveries, ['id-only', 'low-high', 'low-only', 'unsupported', 'failure'])
  await writeFile(join(output, 'receipt.json'), JSON.stringify({ packaged: true, providerSaves, discoveries: provider.discoveries, requests: provider.requests.map(({ reasoning_effort }) => reasoning_effort ?? null), credentialCleanupPending: false, screenshots }, null, 2))
  console.log('PASS: real packaged templates, independent refresh, wire withdrawal, immutable tool loop, manual precedence, failure retention, persistent/acknowledged notice, bilingual dark/narrow and cleanup')
} catch (error) { await writeFile(join(output, 'failure.json'), JSON.stringify({ providerSaves, discoveries: provider.discoveries, failures: provider.failures, requests: provider.requests.map(({ reasoning_effort }) => reasoning_effort ?? null) }, null, 2)); if (page) await page.screenshot({ path: join(screenshots, 'failure.png'), animations: 'disabled' }).catch(() => {}); throw error }
finally { await close(); await provider.close() }
