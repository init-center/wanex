import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { createPackagedServer } from '../../scripts/packaged-server.mjs'

assert.ok(process.argv[2], 'Pass the freshly packaged Desktop executable')
const output = await mkdtemp(join(tmpdir(), 'wanex-locations-'))
const screenshots = join(output, 'screenshots'), userDataDir = join(output, 'profile')
await mkdir(screenshots)
const credential = `locations-${randomUUID()}`, requests = [], failures = [], errors = []
let releaseB, held = new Promise(resolve => { releaseB = resolve })
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.headers.authorization, `Bearer ${credential}`)
    const name = /^\/(a|b)\/v1\/chat\/completions$/.exec(request.url)?.[1]
    assert.ok(name)
    const chunks = []; for await (const chunk of request) chunks.push(chunk)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const prompt = body.messages.findLast(message => message.role === 'user')?.content
    requests.push({ name, prompt })
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = delta => response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`)
    send({ content: `Started on ${name}. ` })
    if (prompt === 'Hold B') await held
    send({ content: `Verified ${prompt} on ${name}.` })
    response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`)
  } catch (error) { failures.push(error.stack); if (!response.headersSent) response.writeHead(500); response.end('fixture failed') }
})
await new Promise(resolve => provider.listen(0, '127.0.0.1', resolve))
const base = `http://127.0.0.1:${provider.address().port}`
let a, b, app, browser, page, bClosed = false
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('WANEX_DESKTOP_') && key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'))
async function launch(caPath) {
  app = await electron.launch({ executablePath: resolve(process.argv[2]), chromiumSandbox: true, timeout: 10000,
    env: { ...environment, NODE_EXTRA_CA_CERTS: caPath, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: 'locations-proof' } })
  ;({ browser, page } = await connectDesktopPage(app, userDataDir)); page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 900))
  await expect(page.locator('[data-ui-assistant-shell]')).toBeVisible()
  assert.deepEqual(await app.evaluate(({ app, BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return [app.isPackaged, p.sandbox, p.contextIsolation, p.nodeIntegration] }), [true, true, true, false])
}
async function close() { await browser?.close(); browser = undefined; if (app) { const child = app.process(); await app.close(); app = undefined; assert.equal(child.exitCode, 0) } }
async function closeSettings() { if (await page.locator('[data-ui-action="close-settings"]').isVisible()) await page.locator('[data-ui-action="close-settings"]').click() }
async function addServer(id, server) {
  await closeSettings()
  await page.locator('[data-ui-assistant-location-control]').click()
  await page.locator('[data-ui-action="manage-server-connections"]').click()
  await page.locator('[data-ui-server-profile-action="add"]').click()
  const form = page.locator('[data-ui-server-profile-form]')
  for (const [field, value] of Object.entries({ 'profile-id': id, name: `Server ${id.toUpperCase()}`, 'server-url': server.serverUrl, credential: server.credential })) await form.locator(`[data-ui-server-profile-field="${field}"]`).fill(value)
  await form.locator('button[type="submit"]').click(); await expect(form).toHaveCount(0)
  await closeSettings()
}
async function inspectConnectionSettings() {
  await page.locator('[data-ui-action="open-settings"]').click()
  const settings = page.locator('[data-ui-settings-panel]')
  for (const [locale, theme] of [['zh-CN', 'light'], ['zh-CN', 'dark'], ['en', 'dark']]) {
    await page.locator('[data-ui-settings-nav="general"]').click()
    await page.locator('[data-ui-select="language"]').click(); await page.locator(`[data-ui-select-option="${locale}"]`).click()
    await expect(page.locator('html')).toHaveAttribute('lang', locale)
    await page.locator('[data-ui-settings-nav="appearance"]').click()
    const themeButton = page.locator(`[data-ui-preference="theme"][data-ui-preference-value="${theme}"]`)
    if (await themeButton.getAttribute('aria-pressed') !== 'true') await themeButton.click()
    await expect(themeButton).toHaveAttribute('aria-pressed', 'true')
    const connections = page.locator('[data-ui-settings-nav="connections"]')
    await connections.focus(); await page.keyboard.press('Enter')
    await expect(connections).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-ui-connections-section]')).toBeVisible()
    await expect(settings.locator('[role="dialog"]')).toHaveCount(0)
    assert.equal(await connections.getAttribute('class'), await page.locator('[data-ui-settings-nav="models"]').getAttribute('class'))
    const cdp = await page.context().newCDPSession(page)
    for (const width of [1280, 768, 390]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false })
      await expect(settings).toHaveAttribute('data-ui-settings-section', 'connections')
      await connections.scrollIntoViewIfNeeded()
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
      await page.screenshot({ path: join(screenshots, `settings-connections-${locale}-${theme}-${width}.png`) })
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.detach()
  }
  await page.locator('[data-ui-server-profile-action="edit"]').click()
  await page.locator('[data-ui-server-profile-field="name"]').fill('Unsubmitted draft')
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-ui-server-profile-form]')).toHaveCount(0)
  await expect(settings).toHaveAttribute('data-ui-settings-section', 'connections')
  await page.keyboard.press('Escape')
  await expect(settings).toHaveCount(0)
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server A')
}
async function choose(id) {
  await page.locator('[data-ui-assistant-location-control]').click()
  await page.locator(`[data-ui-location="server:${id}"]`).click()
  await expect(page.locator('[data-ui-location-key]')).toHaveAttribute('data-ui-location-key', `server:${id}`)
}
async function send(text) {
  await page.locator('[data-ui-composer] textarea').fill(text)
  await page.locator('[data-ui-composer] button[type="submit"]').click()
}
const selected = () => page.locator('[data-ui-session-reference]').filter({ has: page.locator('[data-ui-session-select][aria-current="true"]') })
const row = reference => page.locator(`[data-ui-session-reference=${JSON.stringify(reference)}] [data-ui-session-select]`)
async function newChat() { await page.locator('[data-ui-action="new-conversation"]').click(); await expect(page.locator('[data-ui-assistant-location-control]')).toBeVisible() }
try {
  a = await createPackagedServer({ provider: { baseUrl: `${base}/a/v1`, credential } })
  b = await createPackagedServer({ provider: { baseUrl: `${base}/b/v1`, credential }, artifactRoot: a.artifactRoot })
  const ca = join(output, 'certificates.pem'); await writeFile(ca, `${await readFile(a.caPath, 'utf8')}\n${await readFile(b.caPath, 'utf8')}`)
  await launch(ca)
  await addServer('a', a); await addServer('b', b)
  await choose('a'); await send('A first')
  await expect(page.locator('[data-ui-assistant-response]')).toContainText('Verified A first on a.')
  await expect(page.locator('[data-ui-assistant-location-control]')).toHaveCount(0)
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server A')
  const aRef = await selected().getAttribute('data-ui-session-reference'); assert.ok(aRef)
  await inspectConnectionSettings()
  await page.locator('[data-ui-composer] textarea').fill('A preserved draft')
  await newChat(); await choose('b'); await send('Hold B')
  await expect(page.locator('[data-ui-assistant-response]')).toContainText('Started on b.')
  const bRef = await selected().getAttribute('data-ui-session-reference'); assert.ok(bRef)
  await row(aRef).click()
  await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('A preserved draft')
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server A')
  releaseB()
  await row(bRef).click()
  await expect(page.locator('[data-ui-assistant-response]')).toContainText('Verified Hold B on b.')
  await page.locator('[data-ui-composer] textarea').fill('B preserved draft')
  await row(aRef).click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('A preserved draft')
  await row(bRef).click(); await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('B preserved draft')
  await page.screenshot({ path: join(screenshots, 'unified-history.png') })
  // Keyboard and narrow-layout navigation use the same scoped rows.
  await row(aRef).focus(); await page.keyboard.press('Enter')
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server A')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(780, 850))
  await expect(page.locator('[data-ui-session-drawer]')).toHaveCSS('visibility', 'hidden')
  await page.screenshot({ path: join(screenshots, 'narrow.png') })
  await page.locator('[data-ui-action="open-conversations"]').click()
  await expect(row(bRef)).toBeVisible()
  await row(bRef).click()
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server B')
  await expect(page.locator('[data-ui-session-drawer]')).toHaveCSS('visibility', 'hidden')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 900))
  await page.locator('[data-ui-action="open-settings"]').click()
  await page.locator('[data-ui-settings-nav="general"]').click()
  await page.locator('[data-ui-select="language"]').click(); await page.locator('[data-ui-select-option="en"]').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.locator('[data-ui-settings-nav="appearance"]').click()
  await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click()
  await closeSettings()
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeEnabled()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await expect(page.locator('[data-ui-session-drawer]')).toHaveCSS('visibility', 'hidden')
  await page.waitForFunction(() => document.querySelector('[data-ui-conversation-main]').getBoundingClientRect().left >= -1)
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
  await page.screenshot({ path: join(screenshots, 'english-dark-390.png') })
  await cdp.send('Emulation.clearDeviceMetricsOverride'); await cdp.detach()
  await expect(row(aRef)).toBeVisible()
  await b.close(); bClosed = true
  await expect(page.locator('.location-status-list')).toContainText('Server B')
  await row(bRef).click()
  await expect(page.locator('[data-ui-assistant-response]')).toContainText('Verified Hold B on b.')
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeDisabled()
  await page.locator('.location-status-list button').click()
  await expect(page.locator('.assistant-location-error')).toBeVisible()
  await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server B')
  await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('B preserved draft')
  await expect(page.locator('[data-ui-assistant-response]')).toContainText('Verified Hold B on b.')
  await page.screenshot({ path: join(screenshots, 'offline-cached.png') })
  await page.locator('[data-ui-action="new-conversation"]').click()
  await expect(page.locator('.assistant-location-error [data-ui-assistant-location-control]')).toBeVisible()
  await page.screenshot({ path: join(screenshots, 'offline-new-location.png') })
  await page.locator('.assistant-location-error [data-ui-assistant-location-control]').click()
  await page.locator('[data-ui-location="server:a"]').click()
  await expect(page.locator('.assistant-location-error')).toHaveCount(0)
  await expect(page.locator('[data-ui-composer] textarea')).toHaveValue('')
  await row(aRef).click(); await expect(page.locator('[data-ui-conversation-location]')).toContainText('Server A'); await send('A remains online')
  await expect(page.locator('[data-ui-assistant-response]').last()).toContainText('Verified A remains online on a.')
  await close(); await launch(ca); await closeSettings()
  await expect(row(bRef)).toBeVisible()
  await expect(page.locator('.location-status-list')).toContainText('Server B')
  await row(aRef).click(); await expect(page.locator('[data-ui-assistant-response]').last()).toContainText('Verified A remains online on a.')
  await page.screenshot({ path: join(screenshots, 'relaunch-index.png') })
  assert.deepEqual(requests, [{ name: 'a', prompt: 'A first' }, { name: 'b', prompt: 'Hold B' }, { name: 'a', prompt: 'A remains online' }])
  assert.deepEqual(failures, []); assert.deepEqual(errors, [])
  // Remove only the proof's credentials through the existing owner.
  await page.evaluate(async () => { await window.wanexServer.removeProfile('a'); await window.wanexServer.removeProfile('b') })
  await writeFile(join(output, 'result.json'), JSON.stringify({ passed: true, requests, errors, failures, aRef, bRef, screenshots }, null, 2))
  console.log(JSON.stringify({ passed: true, output, requests: requests.length }))
} catch (error) {
  if (page) await page.screenshot({ path: join(screenshots, 'failure.png') }).catch(() => {})
  console.error(JSON.stringify({ output, requests, errors, failures })); throw error
} finally {
  releaseB();
  if (page && app) await page.evaluate(async () => { for (const profile of await window.wanexServer.listProfiles()) await window.wanexServer.removeProfile(profile.profileId) }).catch(() => {})
  await close(); if (a) await a.close(); if (b && !bClosed) await b.close()
  provider.closeAllConnections(); await new Promise(resolve => provider.close(resolve))
}
