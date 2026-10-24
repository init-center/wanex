import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { _electron as electron, expect } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
assert.ok(process.argv[2] && process.argv[3], 'pass packaged executable and the exact isolated proof profile')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('WANEX_DESKTOP_') && key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'))
let app, browser
try {
  const userDataDir = resolve(process.argv[3])
  app = await electron.launch({ executablePath: resolve(process.argv[2]), chromiumSandbox: true, timeout: 10000,
    env: { ...env, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: 'reasoning-proof' } })
  const connected = await connectDesktopPage(app, userDataDir); browser = connected.browser
  const page = connected.page; page.setDefaultTimeout(10000)
  await page.locator('[data-ui-action="open-settings"]').click(); await page.locator('[data-ui-settings-nav="models"]').click()
  while (await page.locator('[data-ui-provider]').count()) {
    if (await page.locator('[data-ui-action="back-to-providers"]').isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
    const card = page.locator('[data-ui-provider]').first(), model = await card.getAttribute('data-ui-conversation-model-id'), id = await card.getAttribute('data-ui-provider')
    assert.ok(model.startsWith('reasoning-'), 'only remove this proof fixture')
    await page.locator(`[data-ui-provider-select="${id}"]`).click(); await page.locator(`[data-ui-provider-remove="${id}"]`).click()
    const removed = page.waitForResponse(response => response.request().method() === 'DELETE')
    await page.locator(`[data-ui-provider-remove-confirm="${id}"]`).click()
    const response = await removed; assert.ok(response.ok()); assert.equal((await response.json()).result.credentialCleanupPending, false)
  }
  console.log('PASS: isolated reasoning fixture credentials removed')
} finally { await browser?.close(); if (app) { const child = app.process(); await app.close(); assert.equal(child.exitCode, 0) } }
