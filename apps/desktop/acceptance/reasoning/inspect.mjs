import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { reasoningFixture } from './fixture.mjs'

assert.ok(process.argv[2], 'pass the newly packaged .app executable')
const output = await mkdtemp(join(tmpdir(), 'wanex-reasoning-desktop-'))
const screenshots = join(output, 'screenshots'), userDataDir = join(output, 'profile')
await mkdir(screenshots)
const credential = `reasoning-proof-${randomUUID()}`, provider = await reasoningFixture(credential)
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('WANEX_DESKTOP_') && key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'))
let app, browser, page
async function launch() {
  app = await electron.launch({ executablePath: resolve(process.argv[2]), chromiumSandbox: true, timeout: 10000,
    env: { ...env, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: 'reasoning-proof' } })
  ;({ browser, page } = await connectDesktopPage(app, userDataDir)); page.setDefaultTimeout(10000)
  await expect(page.locator('[data-ui-assistant-shell]')).toBeVisible()
  assert.deepEqual(await app.evaluate(({ app, BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return [app.isPackaged, p.sandbox, p.contextIsolation, p.nodeIntegration] }), [true, true, true, false])
}
async function close() { await browser?.close(); browser = undefined; if (app) { const child = app.process(); await app.close(); app = undefined; assert.equal(child.exitCode, 0) } }
async function addProvider(name) {
  const form = page.locator('[data-ui-provider-form]')
  if (!await form.isVisible()) {
    await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="models"]').click()
    if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
    await page.locator('[data-ui-action="add-provider"]').click()
  }
  await expect(form).toBeVisible()
  await form.locator('[data-ui-select="presetId"]').click(); await page.locator('[data-ui-select-option="openai-compatible"]').click()
  await form.locator('[name="baseUrl"]').fill(provider.url(name)); await form.locator('[name="credential"]').fill(credential)
  await form.locator('[data-ui-action="discover-models"]').click(); await form.locator('[data-ui-select="conversationModelId"]').click()
  await page.locator(`[data-ui-select-option="reasoning-${name}"]`).click()
  await form.locator('[data-ui-provider-advanced] [data-ui-disclosure-trigger]').click(); await form.locator('[name="conversationToolCalling"]').check()
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0)
  if (await page.locator('[data-ui-action="close-settings"]').isVisible()) await page.locator('[data-ui-action="close-settings"]').click()
}
async function choose(option, expectedText) {
  await page.locator('[data-ui-reasoning-selector]').click()
  await page.locator(`[data-ui-reasoning-option="${option}"]`).click()
  await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText(expectedText)
  await expect(page.locator('[data-ui-reasoning-selector]')).toBeEnabled()
}
async function model(name) {
  await page.locator('[data-ui-model-selector]').click()
  await page.locator('[data-ui-endpoint]').filter({ hasText: `reasoning-${name}` }).click()
  await expect(page.locator('[data-ui-model-selector]')).toContainText(`reasoning-${name}`)
}
async function send(prompt, effort, name = 'a') {
  await expect(page.locator('[data-ui-assistant-shell]')).not.toHaveAttribute('data-ui-conversation-state', /^(running|queued|waiting|cancel_requested)$/)
  await page.locator('[data-ui-composer] textarea[name="text"]').fill(prompt); await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: `verified:${prompt}:reasoning-${name}:${effort}` })).toHaveCount(1)
}
async function language(locale) {
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="general"]').click()
  await page.locator('[data-ui-select="language"]').click(); await page.locator(`[data-ui-select-option="${locale}"]`).click()
  await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', locale)
  await page.locator('[data-ui-action="close-settings"]').click()
}
try {
  console.log(`Proof artifacts: ${output}`)
  await launch(); await addProvider('a'); await language('en')
  await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('Model default')
  await send('default', 'default')
  await page.locator('[data-ui-reasoning-selector]').press('ArrowDown')
  await expect(page.locator('[data-ui-reasoning-option]')).toHaveCount(3)
  await expect(page.locator('[data-ui-reasoning-option="medium"]')).toHaveCount(0)
  await page.screenshot({ animations: 'disabled', path: join(screenshots, 'english-options.png') })
  await page.keyboard.press('Escape'); await expect(page.locator('[data-ui-reasoning-selector]')).toBeFocused()
  await choose('high', 'High')
  await page.locator('[data-ui-composer] textarea[name="text"]').fill('freeze'); await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect.poll(() => provider.requests.length).toBe(2)
  await choose('low', 'Low'); provider.release()
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: 'verified:freeze:reasoning-a:high' })).toHaveCount(1)
  assert.equal(provider.requests[2].reasoning_effort, 'high', 'follow-up tool iteration must retain admitted choice')
  await send('next', 'low')
  await addProvider('b'); await model('b'); await choose('max', 'Maximum'); await send('other', 'max', 'b')
  await model('a'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('Low')
  await addProvider('unknown'); await model('unknown'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveCount(0); await send('unknown', 'default', 'unknown')
  async function editUnknown(mode) {
    await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="models"]').click()
    if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
    const card = page.locator('[data-ui-provider][data-ui-conversation-model-id="reasoning-unknown"]'), id = await card.getAttribute('data-ui-provider')
    await page.locator(`[data-ui-provider-select="${id}"]`).click(); await page.locator(`[data-ui-provider-edit="${id}"]`).click()
    const form = page.locator('[data-ui-provider-form]'); await form.locator('[data-ui-provider-advanced] [data-ui-disclosure-trigger]').click()
    if (mode === 'none') {
      await expect(form.locator('[data-ui-select="conversationReasoningKind"]')).toHaveText('OpenAI reasoning_effort')
      await expect(form.locator('[name="conversationReasoningValues"]')).toHaveValue('low, high')
    }
    await form.locator('[data-ui-select="conversationReasoningKind"]').click(); await page.locator(`[data-ui-select-option="${mode}"]`).click()
    if (mode === 'openai-effort') { await form.locator('[name="conversationReasoningValues"]').fill('low, high'); await page.screenshot({ animations: 'disabled', path: join(screenshots, 'manual-declaration.png') }) }
    await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0)
    await page.locator('[data-ui-action="close-settings"]').click()
  }
  await editUnknown('openai-effort'); await choose('high', 'High'); await send('manual', 'high', 'unknown')
  await editUnknown('none'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveCount(0); await send('manual-disabled', 'default', 'unknown')
  await model('b'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('Maximum')
  await language('zh-CN'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('最高')
  await page.locator('[data-ui-reasoning-selector]').click(); await expect(page.getByRole('menu', { name: '思考强度' })).toBeVisible()
  await page.screenshot({ animations: 'disabled', path: join(screenshots, 'chinese-options.png') }); await page.keyboard.press('Escape')
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="general"]').click()
  await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click(); await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('data-theme', 'dark'); await page.locator('[data-ui-action="close-settings"]').click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(760, 800))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  await page.locator('[data-ui-reasoning-selector]').click(); await page.screenshot({ animations: 'disabled', path: join(screenshots, 'dark-narrow.png') }); await page.keyboard.press('Escape')
  await close(); await launch(); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('最高')
  await model('a'); await expect(page.locator('[data-ui-reasoning-selector]')).toHaveText('低')
  await choose('default', '模型默认'); await send('reset', 'default')
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="models"]').click()
  for (const name of ['a', 'b', 'unknown']) {
    if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
    const card = page.locator(`[data-ui-provider][data-ui-conversation-model-id="reasoning-${name}"]`), id = await card.getAttribute('data-ui-provider')
    await page.locator(`[data-ui-provider-select="${id}"]`).click(); await page.locator(`[data-ui-provider-remove="${id}"]`).click()
    const removed = page.waitForResponse(response => response.request().method() === 'DELETE')
    await page.locator(`[data-ui-provider-remove-confirm="${id}"]`).click()
    const response = await removed; assert.ok(response.ok()); assert.equal((await response.json()).result.credentialCleanupPending, false)
  }
  await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
  assert.deepEqual(provider.failures, []); assert.deepEqual(provider.discoveries, ['a', 'b', 'unknown']); assert.equal(provider.requests.length, 9)
  await writeFile(join(output, 'receipt.json'), JSON.stringify({ packaged: true, requests: provider.requests.map(({ model, reasoning_effort }) => ({ model, reasoning_effort: reasoning_effort ?? null })), discoveries: provider.discoveries, screenshots, credentialCleanupPending: false }, null, 2))
  console.log('PASS: packaged macOS reasoning selection, wire values, frozen tool loop, model switching, unknown capability, bilingual menus, narrow dark layout, restart and credential cleanup')
} catch (error) { await writeFile(join(output, 'failure-receipt.json'), JSON.stringify({ failures: provider.failures, requests: provider.requests.map(({ model, reasoning_effort }) => ({ model, reasoning_effort: reasoning_effort ?? null })) }, null, 2)); if (page) await page.screenshot({ animations: 'disabled', path: join(screenshots, 'failure.png') }).catch(() => {}); throw error }
finally { await close(); await provider.close() }
