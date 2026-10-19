#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const directory = dirname(fileURLToPath(import.meta.url))
const repository = resolve(directory, '../../../..')
const packageRoot = resolve(directory, '../..')
const requireUi = createRequire(resolve(packageRoot, 'package.json'))
const requireDesktop = createRequire(resolve(repository, 'apps/desktop/package.json'))
const { build } = requireUi('esbuild')
const ts = requireUi('typescript')
const { chromium, expect: playwrightExpect } = requireDesktop('@playwright/test')
const expect = playwrightExpect.configure({ timeout: 10000 })
const output = resolve(process.env.WANEX_MODEL_SELECTION_PROOF_OUTPUT ?? '/Users/asuna/workspace/tmp/1839-browser')
const withinRepository = relative(repository, output)
assert.ok(withinRepository === '..' || withinRepository.startsWith(`..${sep}`) || isAbsolute(withinRepository), 'Browser evidence must be outside the repository')
const fixturePath = resolve(directory, 'fixture.tsx')
const modelsPath = resolve(packageRoot, 'src/ui/settings/models.tsx')
const hostPath = resolve(repository, 'apps/assistant-host/src/web-host/response.ts')
const [fixtureSource, modelsSource, hostSource, runnerSource] = await Promise.all(
  [fixturePath, modelsPath, hostPath, fileURLToPath(import.meta.url)].map(path => readFile(path, 'utf8')),
)
const bundle = await build({ absWorkingDir: packageRoot, entryPoints: [fixturePath], bundle: true,
  outfile: resolve(output, 'build/app.js'), write: false, platform: 'browser', format: 'iife',
  target: 'es2022', minify: true, legalComments: 'none', metafile: true,
})
const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js'))?.text
const stylesheet = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text
assert.ok(javascript && stylesheet, 'Actual ModelsSection and production external CSS must compile')
assert.ok(Object.keys(bundle.metafile.inputs).some(path => path.endsWith('src/ui/settings/models.tsx')))
assert.ok(Object.keys(bundle.metafile.inputs).some(path => path.includes('@radix-ui/react-select')))
assert.ok(Object.keys(bundle.metafile.inputs).some(path => path.includes('@base-ui/react/combobox')))
await mkdir(resolve(output, 'build'), { recursive: true })
await Promise.all([
  writeFile(resolve(output, 'build/app.js'), javascript),
  writeFile(resolve(output, 'build/app.css'), stylesheet),
])
// Execute the actual Host response writer without importing the Host runtime.
const hostJs = ts.transpileModule(hostSource, { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022,
} }).outputText
const host = await import(`data:text/javascript;base64,${Buffer.from(hostJs).toString('base64')}`)
const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Wanex model selection acceptance</title><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js" defer></script></body></html>'
const requests = []
const server = createServer((request, response) => {
  const path = new URL(request.url, 'http://127.0.0.1').pathname
  requests.push({ method: request.method, path })
  if (request.method !== 'GET') {
    host.setWebSecurityHeaders(response)
    response.writeHead(405).end()
  } else if (path === '/') host.sendHtml(response, html)
  else if (path === '/app.js') host.sendJavascript(response, javascript)
  else if (path === '/app.css') host.sendCss(response, stylesheet)
  else { host.setWebSecurityHeaders(response); response.writeHead(404).end() }
})
await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done) })
const origin = `http://127.0.0.1:${server.address().port}`
const receipt = { kind: 'wanex.model-selection-browser-proof', startedAt: new Date().toISOString(), status: 'running',
  source: { modelsPath, modelsSha256: hash(modelsSource), hostPath, hostSha256: hash(hostSource),
    fixturePath, fixtureSha256: hash(fixtureSource), runnerSha256: hash(runnerSource),
    bundleSha256: hash(javascript), stylesheetSha256: hash(stylesheet) },
  coverage: ['actual ModelsSection', 'production external CSS', 'actual Host CSP', 'Base UI Combobox keyboard selection',
    'popup-only search', 'no-result Enter cannot submit', 'open-search locale/focus continuity', 'Escape/Tab and touch selection',
    'catalog search', 'explicit custom discovery', 'explicit manual entry and return to selection',
    'refresh candidates consumed', 'missing saved IDs retained', 'locale draft/focus/DOM continuity',
    'address/credential/Client stale discovery fences', 'exact provider save payloads', 'no automatic discovery or inference'],
  limitations: ['Injected safe Client is not real Host authority or Keychain acceptance',
    'Only the actual ModelsSection is mounted; no App, execution, file or resource operations',
    'Locale changes belong to the test composition I18n provider, not a substitute Settings UI',
    'Expected native Radix inline style-element CSP refusals are recorded; other violations fail'],
  cases: [],
}
let browser
let activePage
try {
  browser = await chromium.launch({ headless: true, channel: process.env.WANEX_MODEL_SELECTION_BROWSER_CHANNEL ?? 'chrome' })
  receipt.browser = { version: browser.version(), channel: process.env.WANEX_MODEL_SELECTION_BROWSER_CHANNEL ?? 'chrome' }
  for (const theme of ['light', 'dark']) for (const width of [320, 390, 1440]) {
    const result = { theme, width, languages: ['en', 'zh-CN'], status: 'running', screenshots: [], checkpoints: [], resetStates: [] }
    receipt.cases.push(result)
    const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: theme, hasTouch: width === 320,
      locale: 'en-US', reducedMotion: 'reduce' })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(10000)
    const errors = []
    const remoteRequests = []
    await context.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      remoteRequests.push(route.request().url())
      return route.abort('blockedbyclient')
    })
    await page.addInitScript(() => {
      window.modelSelectionCsp = []
      document.addEventListener('securitypolicyviolation', event => window.modelSelectionCsp.push({
        directive: event.effectiveDirective, blockedURI: event.blockedURI, disposition: event.disposition,
      }))
    })
    page.on('pageerror', error => errors.push(error.message))
    const response = await page.goto(`${origin}/?theme=${theme}`)
    assert.ok(response.ok())
    const headers = response.headers()
    assert.equal(headers['content-security-policy'], "default-src 'none'; base-uri 'none'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'")
    for (const [name, value] of Object.entries({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()' })) assert.equal(headers[name], value)
    result.headers = headers
    await expect(page.locator('[data-ui-provider-settings]')).toHaveAttribute('data-ui-provider-count', '0')
    const form = page.locator('[data-ui-provider-form]')
    const picker = page.locator('[data-ui-model-picker="conversationModelId"]')
    const search = page.locator('input[data-ui-model-search]')
    const model = picker.locator('[data-ui-select="conversationModelId"]')
    await expect(model).toBeVisible()
    await expect(form.locator('input:not([aria-hidden="true"])[name="conversationModelId"]')).toHaveCount(0)
    await expect(search).toBeHidden()
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    assert.equal(discoveries(await inspect(page)).length, 0)
    await bounds(page, result, 'en-catalog')
    await shot(page, result, 'en-catalog')

    if (width === 320) {
      await model.tap()
      await page.locator('[data-ui-select-option="gpt-test"]').tap()
      await expect(model).toContainText('gpt-test')
      await expect(search).toBeHidden()
      assert.equal(saves(await inspect(page)).length, 0)
    }

    await model.press('ArrowDown')
    await expect(search).toBeFocused()
    await search.fill('alternative')
    await expect(page.locator('[data-ui-select-option="gpt-test-alternative"]')).toBeVisible()
    await expect(page.locator('[data-ui-select-option="gpt-unrelated"]')).toBeHidden()
    await bounds(page, result, 'en-search-options')
    await shot(page, result, 'en-search-options')
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    await expect(model).toBeFocused()
    await expect(search).toBeHidden()
    await model.press('ArrowDown')
    await search.fill('no-such-model')
    await expect(page.getByText('No matching models.', { exact: true })).toBeVisible()
    await expect(page.locator('[role="option"]')).toHaveCount(0)
    await remember(page, 'search', '[data-ui-model-search]')
    const beforeSearchLocale = await inspect(page)
    await locale(page, 'zh-CN')
    await same(page, 'search', '[data-ui-model-search]')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('no-such-model')
    await expect(search).toHaveAttribute('placeholder', '搜索模型')
    await expect(page.getByText('没有匹配的模型。', { exact: true })).toBeVisible()
    await locale(page, 'en')
    assert.deepEqual((await inspect(page)).ledger, beforeSearchLocale.ledger)
    await shot(page, result, 'en-no-matches')
    await search.press('Enter')
    await expect(model).toContainText('gpt-test-alternative')
    await expect(search).toBeFocused()
    await expect(model).toHaveAttribute('aria-expanded', 'true')
    assert.equal(saves(await inspect(page)).length, 0)
    await search.press('Escape')
    await expect(model).toBeFocused()
    await model.press('ArrowDown')
    await expect(search).toHaveValue('')
    await search.press('Escape')
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    await expect(model).toBeFocused()
    await model.press('ArrowDown')
    await search.press('Tab')
    await expect(picker.locator('[data-ui-action="enter-model-id"]')).toBeFocused()
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    await choose(page, model, 'gpt-test')
    await model.press('ArrowDown')
    await search.fill('alternative')
    await form.locator('[name="credential"]').click()
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    await expect(form.locator('[name="credential"]')).toBeFocused()
    await expect(model).toContainText('gpt-test')
    for (let round = 0; round < 3; round++) {
      await model.press('ArrowDown')
      await search.press('Tab')
      await expect(picker.locator('[data-ui-action="enter-model-id"]')).toBeFocused()
      await model.press('ArrowDown')
      await search.press('Shift+Tab')
      await expect(model).toBeFocused()
      await model.press('Shift+Tab')
      await expect(form.locator('[name="credential"]')).toBeFocused()
      await model.press('ArrowDown')
      await search.fill('alternative')
      const beforeRepeatedLocale = await inspect(page)
      await locale(page, 'zh-CN')
      await locale(page, 'en')
      assert.deepEqual((await inspect(page)).ledger, beforeRepeatedLocale.ledger)
      await search.press('Escape')
      await expect(model).toBeFocused()
      await expect(model).toHaveAttribute('aria-expanded', 'false')
      await expect(search).toBeHidden()
      await expect(model).toContainText('gpt-test')
    }
    await form.locator('[name="credential"]').fill('catalog-browser-fixture')
    await submitProvider(form)
    await savedCount(page, 1, result)
    assert.deepEqual(saves(await inspect(page))[0].input, { presetId: 'openai', conversationModelId: 'gpt-test',
      credential: 'catalog-browser-fixture', makeConversationActive: true })

    const knownProvider = page.locator('[data-ui-provider][data-ui-conversation-model-id="gpt-test"]')
    const knownConnection = await knownProvider.getAttribute('data-ui-provider')
    await knownProvider.locator('[data-ui-provider-edit]').click()
    await expect(model).toContainText('gpt-test')
    await page.getByRole('button', { name: 'Update model catalog', exact: true }).click()
    await expect(page.locator('[data-ui-provider-status]')).toBeVisible()
    await expect(model).toContainText('gpt-test')
    await model.press('ArrowDown')
    await expect(page.locator('[data-ui-select-option="gpt-test"]')).toBeVisible()
    await expect(page.locator('[data-ui-select-option="gpt-test-refreshed"]')).toBeVisible()
    await shot(page, result, 'en-refreshed-with-saved-id')
    await page.locator('[data-ui-select-option="gpt-test-refreshed"]').click()
    await submitProvider(form)
    await savedCount(page, 2, result)
    assert.deepEqual(saves(await inspect(page))[1].input, { connectionId: knownConnection, presetId: 'openai',
      conversationModelId: 'gpt-test-refreshed', makeConversationActive: true })
    assert.equal((await inspect(page)).ledger.filter(entry => entry.method === 'refreshModelCatalog').length, 1)

    await form.locator('[name="credential"]').fill('must-clear-on-preset')
    await customConnection(page, 'http://127.0.0.1:1839/original/v1', 'custom-browser-fixture')
    assert.equal(discoveries(await inspect(page)).length, 0, 'Changing preset/address/credential must not discover automatically')
    const firstDiscovery = await discover(page)
    assert.deepEqual(firstDiscovery.request, { presetId: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:1839/original/v1', credential: 'custom-browser-fixture' })
    await resolveDiscovery(page, firstDiscovery.id, ['custom-browser-model', 'custom-browser-alternative',
      ...Array.from({ length: 7 }, (_, index) => `custom-extra-${index}`)])
    await choose(page, model, 'custom-browser-model')
    await expect(form.locator('input:not([aria-hidden="true"])[name="conversationModelId"]')).toHaveCount(0)
    await remember(page, 'form', '[data-ui-provider-form]')
    await remember(page, 'base', '[data-ui-provider-form] input[name="baseUrl"]')
    await remember(page, 'credential', '[data-ui-provider-form] input[name="credential"]')
    await remember(page, 'model', '[data-ui-select="conversationModelId"]')
    const beforeLocale = await inspect(page)
    await locale(page, 'zh-CN')
    for (const [name, selector] of [['form', '[data-ui-provider-form]'], ['base', 'input[name="baseUrl"]'],
      ['credential', 'input[name="credential"]'], ['model', '[data-ui-select="conversationModelId"]']]) await same(page, name, selector)
    await expect(model).toBeFocused()
    await expect(model).toContainText('custom-browser-model')
    await expect(form.locator('[name="baseUrl"]')).toHaveValue('http://127.0.0.1:1839/original/v1')
    await expect(form.locator('[name="credential"]')).toHaveValue('custom-browser-fixture')
    assert.deepEqual((await inspect(page)).ledger, beforeLocale.ledger, 'Locale changes must not replay Client calls')
    await bounds(page, result, 'zh-discovered-draft')
    await shot(page, result, 'zh-discovered-draft')
    await model.press('ArrowDown')
    await search.fill('alternative')
    await expect(page.locator('[data-ui-select-option="custom-browser-alternative"]')).toBeVisible()
    await shot(page, result, 'zh-custom-search-options')
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(search).toBeHidden()
    await choose(page, model, 'custom-browser-model')
    assert.equal(saves(await inspect(page)).length, 2, 'Discovery and selection must never save implicitly')
    await submitProvider(form)
    await savedCount(page, 3, result)
    assert.deepEqual(saves(await inspect(page))[2].input, customSave('custom-browser-model',
      'http://127.0.0.1:1839/original/v1', 'custom-browser-fixture'))

    await customConnection(page, 'http://127.0.0.1:1839/manual/v1', 'manual-browser-fixture')
    await picker.locator('[data-ui-action="enter-model-id"]').click()
    const manual = form.locator('input:not([aria-hidden="true"])[name="conversationModelId"]')
    await manual.fill('manual-browser-model')
    await remember(page, 'manual', 'input[name="conversationModelId"]')
    const beforeManualLocale = await inspect(page)
    await locale(page, 'en')
    await same(page, 'manual', 'input[name="conversationModelId"]')
    await expect(manual).toBeFocused()
    await expect(manual).toHaveValue('manual-browser-model')
    await expect(form.locator('[name="baseUrl"]')).toHaveValue('http://127.0.0.1:1839/manual/v1')
    await expect(form.locator('[name="credential"]')).toHaveValue('manual-browser-fixture')
    assert.deepEqual((await inspect(page)).ledger, beforeManualLocale.ledger)
    await bounds(page, result, 'en-manual-draft')
    await shot(page, result, 'en-manual-draft')
    await picker.locator('[data-ui-action="select-model-id"]').click()
    await expect(model).toBeVisible()
    await expect(manual).toHaveCount(0)
    await picker.locator('[data-ui-action="enter-model-id"]').click()
    await manual.fill('manual-browser-model')
    await submitProvider(form)
    await savedCount(page, 4, result)
    assert.deepEqual(saves(await inspect(page))[3].input, customSave('manual-browser-model',
      'http://127.0.0.1:1839/manual/v1', 'manual-browser-fixture'))

    const manualProvider = page.locator('[data-ui-provider][data-ui-conversation-model-id="manual-browser-model"]')
    const manualConnection = await manualProvider.getAttribute('data-ui-provider')
    await form.locator('[name="credential"]').fill('must-clear-on-edit')
    await manualProvider.locator('[data-ui-provider-edit]').click()
    await expect(model).toContainText('manual-browser-model')
    await expect(manual).toHaveCount(0)
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await model.press('ArrowDown')
    await expect(page.locator('[data-ui-select-option="manual-browser-model"]')).toBeVisible()
    await page.locator('[data-ui-select-option="manual-browser-model"]').click()
    await shot(page, result, 'en-missing-saved-custom-id')
    await form.locator('[name="credential"]').fill('must-clear-on-cancel')
    await form.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await manualProvider.locator('[data-ui-provider-edit]').click()
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(model).toContainText('manual-browser-model')

    const savedBeforeStale = (await inspect(page)).providers
    await form.locator('[name="credential"]').fill('old-source-browser-fixture')
    const addressLookup = await discover(page)
    await form.locator('[name="baseUrl"]').fill('http://127.0.0.1:1839/changed/v1')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await resolveDiscovery(page, addressLookup.id, ['late-address-model'])
    await rejectsStale(page, model, 'late-address-model')
    await form.locator('[name="credential"]').fill('address-source-browser-fixture')
    const credentialLookup = await discover(page)
    await form.locator('[name="credential"]').fill('new-source-browser-fixture')
    await resolveDiscovery(page, credentialLookup.id, ['late-credential-model'])
    await rejectsStale(page, model, 'late-credential-model')
    const oldClientLookup = await discover(page)
    await page.evaluate(() => window.modelSelectionProof.replaceClient())
    await page.waitForFunction(() => window.modelSelectionProof.inspect().ledger.some(entry =>
      entry.method === 'readModelCatalog' && entry.source === 1))
    await resolveDiscovery(page, oldClientLookup.id, ['late-client-model'])
    await expect(form.locator('[name="baseUrl"]')).toHaveCount(0)
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await model.press('ArrowDown')
    await expect(page.locator('[data-ui-select-option="late-client-model"]')).toHaveCount(0)
    await expect(page.locator('[data-ui-select-option="manual-browser-model"]')).toHaveCount(0)
    await expect(page.locator('[data-ui-select-option="gpt-new-source"]')).toBeVisible()
    await model.press('Escape')
    await expect(model).toHaveAttribute('aria-expanded', 'false')
    assert.equal(discoveries(await inspect(page)).length, 4)
    assert.equal(saves(await inspect(page)).length, 4)
    assert.deepEqual((await inspect(page)).providers, savedBeforeStale, 'Stale discovery must not mutate configured providers')
    await manualProvider.locator('[data-ui-provider-edit]').click()
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(model).toContainText('manual-browser-model')
    await form.locator('[name="baseUrl"]').fill('http://127.0.0.1:1839/changed/v1')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await form.locator('[name="credential"]').fill('new-source-browser-fixture')
    const freshLookup = await discover(page)
    assert.equal(freshLookup.source, 1)
    assert.deepEqual(freshLookup.request, { connectionId: manualConnection, presetId: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:1839/changed/v1', credential: 'new-source-browser-fixture' })
    await resolveDiscovery(page, freshLookup.id, ['fresh-source-model'])
    await choose(page, model, 'fresh-source-model')
    await submitProvider(form)
    await savedCount(page, 5, result)
    assert.deepEqual(saves(await inspect(page))[4].input, { connectionId: manualConnection,
      ...customSave('fresh-source-model', 'http://127.0.0.1:1839/changed/v1', 'new-source-browser-fixture') })
    await locale(page, 'zh-CN')
    await bounds(page, result, 'zh-final')
    await shot(page, result, 'zh-final')

    const final = await inspect(page)
    assert.equal(final.failure, undefined)
    assert.equal(final.snapshotNotifications, 5)
    assert.equal(final.pending.length, 0)
    assert.equal(discoveries(final).length, 5)
    assert.equal(saves(final).length, 5)
    assert.ok(final.ledger.every(entry => ['listProviders', 'readModelCatalog', 'refreshModelCatalog',
      'discoverProviderModels', 'saveProvider'].includes(entry.method)), 'Only setup/read-only fixture operations are permitted')
    assert.deepEqual(remoteRequests, [])
    assert.deepEqual(errors, [])
    result.csp = await page.evaluate(() => window.modelSelectionCsp)
    assert.ok(result.csp.every(violation => violation.directive === 'style-src-elem' &&
      violation.blockedURI === 'inline' && violation.disposition === 'enforce'), 'No script/attribute/other CSP bypass is permitted')
    result.ledger = final.ledger
    result.providers = final.providers
    result.snapshotNotifications = final.snapshotNotifications
    await page.evaluate(() => window.modelSelectionProof.unmount())
    await expect(page.locator('[data-ui-provider-settings]')).toHaveCount(0)
    await expect(page.locator('[role="listbox"]')).toHaveCount(0)
    result.status = 'passed'
    await context.close()
    activePage = undefined
  }
  assert.ok(requests.every(request => request.method === 'GET' && ['/', '/app.js', '/app.css', '/favicon.ico'].includes(request.path)))
  receipt.httpRequests = requests
  receipt.status = 'passed'
  receipt.finishedAt = new Date().toISOString()
} catch (error) {
  receipt.status = 'failed'
  receipt.error = error instanceof Error ? error.stack : String(error)
  if (activePage) {
    receipt.failureState = await inspect(activePage).catch(() => undefined)
    receipt.failureFocus = await activePage.evaluate(() => ({ tag: document.activeElement?.tagName,
      modelTrigger: document.activeElement?.getAttribute('data-ui-select'),
      search: document.activeElement?.hasAttribute('data-ui-model-search') })).catch(() => undefined)
    await activePage.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {})
    await writeFile(resolve(output, 'failure.html'), await activePage.content().catch(() => '')).catch(() => {})
  }
  throw error
} finally {
  try {
    if (activePage) await activePage.evaluate(() => window.modelSelectionProof?.unmount()).catch(() => {})
    await browser?.close()
  } finally {
    const closed = new Promise(done => server.close(done))
    server.closeAllConnections()
    await closed
    await writeFile(resolve(output, 'receipt.json'), `${JSON.stringify(receipt, null, 2)}\n`)
    process.stdout.write(`${receipt.status}: ${resolve(output, 'receipt.json')}\n`)
  }
}

function hash(source) { return createHash('sha256').update(source).digest('hex') }
function inspect(page) { return page.evaluate(() => window.modelSelectionProof.inspect()) }
function discoveries(state) { return state.ledger.filter(entry => entry.method === 'discoverProviderModels') }
function saves(state) { return state.ledger.filter(entry => entry.method === 'saveProvider') }
function customSave(conversationModelId, baseUrl, credential) {
  return { presetId: 'openai-compatible', conversationModelId, baseUrl, credential,
    conversationInputModalities: ['text'], conversationFeatures: [], makeConversationActive: true }
}
async function locale(page, value) {
  await page.evaluate(locale => window.modelSelectionProof.locale(locale), value)
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('lang', value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
  await expect(page.getByRole('button', { name: value === 'en' ? 'Update model catalog' : '更新模型目录', exact: true })).toBeVisible()
}
async function choose(page, trigger, id) {
  await trigger.press('ArrowDown')
  const option = page.locator(`[role="option"][data-ui-select-option="${id}"]`)
  await expect(option).toBeVisible()
  await option.click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await expect(trigger).toContainText(id)
  await expect(trigger).toBeFocused()
}
async function customConnection(page, baseUrl, credential) {
  const preset = page.locator('[data-ui-select="presetId"]')
  await preset.press('ArrowDown')
  await page.locator('[role="option"][data-ui-select-option="openai-compatible"]').press('Enter')
  await expect(preset).toHaveAttribute('aria-expanded', 'false')
  const form = page.locator('[data-ui-provider-form]')
  await expect(form.locator('input[name="credential"]')).toHaveValue('')
  await form.locator('input[name="baseUrl"]').fill(baseUrl)
  await expect(form.locator('input[name="credential"]')).toHaveValue('')
  await form.locator('input[name="credential"]').fill(credential)
}
async function discover(page) {
  const before = discoveries(await inspect(page)).length
  await page.locator('[data-ui-action="discover-models"]').click()
  await page.waitForFunction(count => window.modelSelectionProof.inspect().pending.length === 1 &&
    window.modelSelectionProof.inspect().ledger.filter(entry => entry.method === 'discoverProviderModels').length === count + 1, before)
  return (await inspect(page)).pending[0]
}
async function resolveDiscovery(page, id, ids) {
  await page.evaluate(({ id, ids }) => window.modelSelectionProof.resolve(id, ids), { id, ids })
  await paint(page)
}
async function rejectsStale(page, trigger, id) {
  await expect(trigger).toContainText('manual-browser-model')
  await trigger.press('ArrowDown')
  await expect(page.locator(`[data-ui-select-option="${id}"]`)).toHaveCount(0)
  await expect(page.locator('[data-ui-select-option="manual-browser-model"]')).toBeVisible()
  await page.locator('[data-ui-select-option="manual-browser-model"]').click()
}
async function savedCount(page, count, result) {
  await page.waitForFunction(count => window.modelSelectionProof.inspect().ledger.filter(entry =>
    entry.method === 'saveProvider').length === count && window.modelSelectionProof.inspect().snapshotNotifications === count, count)
  await expect(page.locator('[data-ui-provider-form]')).toHaveAttribute('data-ui-provider-saving', 'false')
  await expect(page.locator('[data-ui-model-picker="conversationModelId"] [data-ui-action="enter-model-id"]')).toBeEnabled()
  await expect(page.locator('[data-ui-provider-form] input[name="credential"]')).toHaveValue('')
  const form = page.locator('[data-ui-provider-form]')
  result.resetStates.push({ afterSave: count,
    saving: await form.getAttribute('data-ui-provider-saving'),
    submitEnabled: await form.locator('button[type="submit"]').isEnabled(),
    conversationModelId: await form.locator('[name="conversationModelId"]').inputValue(),
  })
  await expect(form.locator('[name="conversationModelId"]'), `Save ${count} must reset the model selection`).toHaveValue('')
  await expect(form.locator('button[type="submit"]'), `Save ${count} must leave blank selection invalid`).toBeDisabled()
}
async function submitProvider(form) {
  await expect(form).toHaveAttribute('data-ui-provider-saving', 'false')
  await expect(form.locator('button[type="submit"]')).toBeEnabled()
  await form.locator('button[type="submit"]').click()
}
function paint(page) { return page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))) }
function remember(page, name, selector) { return page.evaluate(({ name, selector }) => window.modelSelectionProof.remember(name, selector), { name, selector }) }
async function same(page, name, selector) {
  assert.equal(await page.evaluate(({ name, selector }) => window.modelSelectionProof.same(name, selector), { name, selector }), true,
    `Locale must retain the actual ${name} DOM control`)
}
async function shot(page, result, label) {
  await paint(page)
  const path = resolve(output, `${result.theme}-${result.width}-${label}.png`)
  const pixels = await page.screenshot({ path })
  assert.ok(pixels.length > 1000, 'Screenshot must contain a rendered UI')
  result.screenshots.push(path)
}
async function bounds(page, result, label) {
  const geometry = await page.evaluate(() => {
    const controls = [...document.querySelectorAll('[data-ui-provider-settings], [data-ui-model-picker], [role="listbox"], [role="option"], button, input:not([type="hidden"])')]
      .filter(element => {
        const bounds = element.getBoundingClientRect()
        return bounds.width > 0 && bounds.height > 0 && getComputedStyle(element).visibility !== 'hidden'
      }).map(element => {
        const bounds = element.getBoundingClientRect()
        return { tag: element.tagName, name: element.getAttribute('name') ?? element.getAttribute('data-ui-select') ?? element.getAttribute('data-ui-action'),
          left: bounds.left, right: bounds.right, width: bounds.width,
          clipped: element instanceof HTMLButtonElement && element.scrollWidth > element.clientWidth + 1 }
      })
    return { viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth, controls }
  })
  result.checkpoints.push({ label, ...geometry })
  assert.ok(geometry.document <= geometry.viewport + 1 && geometry.body <= geometry.viewport + 1,
    `${label}: document must fit horizontally: ${JSON.stringify(geometry)}`)
  assert.ok(geometry.controls.every(control => control.left >= -1 && control.right <= geometry.viewport + 1),
    `${label}: controls and native Radix options must fit: ${JSON.stringify(geometry.controls)}`)
  assert.deepEqual(geometry.controls.filter(control => control.clipped), [], `${label}: button labels must fit`)
}
