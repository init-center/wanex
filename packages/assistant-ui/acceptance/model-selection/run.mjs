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
const conversationSearch = '[aria-label="Model"] input[data-ui-model-search], [aria-label="模型"] input[data-ui-model-search]'
const imageSearch = '[aria-label="Image generation model"] input[data-ui-model-search], [aria-label="图像生成模型"] input[data-ui-model-search]'
const output = resolve(process.env.WANEX_MODEL_SELECTION_PROOF_OUTPUT ?? '/Users/asuna/workspace/tmp/1845-browser')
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
    'refresh candidates consumed', 'deferred refresh pending/success/failure with editable draft and header feedback',
    'credential-gated discovery and keyless custom discovery', 'optional image choose/collapse/save/edit/clear/remove',
    'existing active default preserved', 'missing saved IDs retained', 'locale draft/focus/DOM continuity',
    'list/detail navigation and explicit add/edit', 'save unmounts form and selects saved identity',
    'dirty cancel/navigation keep/discard confirmation', 'mobile provider list and back navigation',
    'bundled decorative provider marks without duplicate cloud icons', 'rounded compact controls and inset search focus under CSP',
    'bilingual inline draft confirmation geometry and screenshots', 'icon-only refresh accessible name and stable loading geometry',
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
    assert.equal(headers['content-security-policy'], "default-src 'none'; base-uri 'none'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; frame-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; script-src 'self'; style-src 'self'")
    for (const [name, value] of Object.entries({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY', 'cross-origin-resource-policy': 'same-origin',
      'permissions-policy': 'camera=(), microphone=(), geolocation=()' })) assert.equal(headers[name], value)
    result.headers = headers
    await expect(page.locator('[data-ui-provider-settings]')).toHaveAttribute('data-ui-provider-count', '0')
    const form = page.locator('[data-ui-provider-form]')
    await expect(form).toBeVisible()
    const initialLedger = (await inspect(page)).ledger
    await page.evaluate(() => window.modelSelectionProof.onboarding(true))
    await paint(page)
    await expect(form).toBeVisible()
    await expect(form.locator('[name="credential"]')).toHaveAttribute('required', '')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await page.evaluate(() => window.modelSelectionProof.onboarding(false))
    await paint(page)
    await expect(form).toBeVisible()
    assert.deepEqual((await inspect(page)).ledger, initialLedger, 'Onboarding composition must expose the direct form without extra Client calls')
    const picker = page.locator('[data-ui-model-picker="conversationModelId"]')
    const search = page.locator(conversationSearch)
    const model = picker.locator('[data-ui-select="conversationModelId"]')
    const discovery = page.locator('[data-ui-action="discover-models"]')
    const refresh = page.locator('[data-ui-action="refresh-model-catalog"]')
    const feedback = page.locator('header [data-ui-catalog-feedback]')
    const advanced = form.locator('[data-ui-provider-advanced]')
    const imageModel = form.locator('[data-ui-select="imageGenerationModelId"]')
    await refreshAppearance(page, result, 'en-refresh-idle', false)
    await expect(form.locator('[name="credential"]')).toHaveCSS('border-radius', '8px')
    await expect(discovery).toBeHidden()
    await expect(model).toBeVisible()
    await expect(form.locator('input:not([aria-hidden="true"])[name="conversationModelId"]')).toHaveCount(0)
    await expect(search).toBeHidden()
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    assert.equal(discoveries(await inspect(page)).length, 0)
    await bounds(page, result, 'en-catalog')
    await shot(page, result, 'en-catalog')

    // Fast native traversal must not skip content during disclosure animation.
    await advanced.locator('summary').click()
    await page.keyboard.press('Tab')
    await expect(imageModel).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator(imageSearch)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(imageModel).toBeFocused()
    await advanced.locator('summary').click()
    await advanced.locator('summary').click()
    await imageModel.click()
    await expect(page.locator(imageSearch)).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(imageModel).toBeFocused()
    await advanced.locator('summary').click()
    assert.equal(saves(await inspect(page)).length, 0)

    if (width === 320) {
      await model.tap()
      await page.locator('[data-ui-select-option="gpt-test"]').tap()
      await expect(model).toContainText('gpt-test')
      await expect(search).toBeHidden()
      assert.equal(saves(await inspect(page)).length, 0)
    }

    await model.press('ArrowDown')
    await expect(search).toBeFocused()
    await expect(search.locator('..').locator('svg')).toHaveCount(0)
    await searchAppearance(page, result, search, 'en-search-focus')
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
    await expect(search.locator('../..').locator('[role="option"]')).toHaveCount(0)
    await remember(page, 'search', conversationSearch)
    const beforeSearchLocale = await inspect(page)
    await locale(page, 'zh-CN')
    await same(page, 'search', conversationSearch)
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
    await expect(discovery).toBeVisible()
    await form.locator('[name="credential"]').fill('')
    await expect(discovery).toBeHidden()
    await form.locator('[name="credential"]').fill('catalog-browser-fixture')
    await submitProvider(form)
    await savedCount(page, 1, result)
    assert.deepEqual(saves(await inspect(page))[0].input, { presetId: 'openai', conversationModelId: 'gpt-test',
      credential: 'catalog-browser-fixture', makeConversationActive: true })

    const knownProvider = page.locator('[data-ui-provider][data-ui-conversation-model-id="gpt-test"]')
    const knownConnection = await knownProvider.getAttribute('data-ui-provider')
    await editProvider(page, knownConnection)
    await expect(model).toContainText('gpt-test')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(discovery).toBeVisible()
    const beforeRefresh = await inspect(page)
    const refreshId = await startRefresh(page)
    await expect(refresh).toBeDisabled()
    await expect(refresh).toHaveAttribute('aria-busy', 'true')
    await refreshAppearance(page, result, 'en-refresh-loading', true)
    await expect(feedback).toContainText('Updating catalog')
    await expect(form).toHaveAttribute('data-ui-provider-saving', 'false')
    await form.locator('[name="credential"]').fill('editable-during-refresh')
    await choose(page, model, 'gpt-test-alternative')
    await choose(page, model, 'gpt-test')
    await remember(page, 'refresh-credential', '[data-ui-provider-form] input[name="credential"]')
    const pendingLedger = (await inspect(page)).ledger
    await locale(page, 'zh-CN')
    await same(page, 'refresh-credential', '[data-ui-provider-form] input[name="credential"]')
    await expect(refresh).toHaveAttribute('aria-busy', 'true')
    await expect(feedback).toContainText('正在')
    await refreshAppearance(page, result, 'zh-refresh-loading', true)
    await expect(form.locator('[name="credential"]')).toHaveValue('editable-during-refresh')
    assert.deepEqual((await inspect(page)).ledger, pendingLedger)
    await bounds(page, result, 'zh-refresh-pending-editable')
    await shot(page, result, 'zh-refresh-pending-editable')
    await locale(page, 'en')
    await settleRefresh(page, refreshId, true)
    await expect(feedback).toContainText('Model list updated')
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await refreshAppearance(page, result, 'en-refresh-success', false)
    await expect(form.locator('[name="credential"]')).toHaveValue('editable-during-refresh')
    assert.deepEqual((await inspect(page)).providers, beforeRefresh.providers)
    assert.equal(saves(await inspect(page)).length, 1)
    await form.locator('[name="credential"]').fill('')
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

    const beforeFailedRefresh = await inspect(page)
    const failedRefresh = await startRefresh(page)
    await form.locator('[name="credential"]').fill('failure-draft-preserved')
    await choose(page, model, 'gpt-test-refreshed')
    await settleRefresh(page, failedRefresh, false)
    await expect(feedback).toHaveAttribute('data-failed', 'true')
    await expect(feedback).toContainText('The catalog could not be updated')
    await refreshAppearance(page, result, 'en-refresh-failed', false)
    await expect(refresh).toBeEnabled()
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await expect(form.locator('[name="credential"]')).toHaveValue('failure-draft-preserved')
    await expect(model).toContainText('gpt-test-refreshed')
    await expect(form.locator('button[type="submit"]')).toBeEnabled()
    await expect(form.locator('[role="alert"]')).toHaveCount(0)
    assert.deepEqual((await inspect(page)).providers, beforeFailedRefresh.providers)
    assert.equal(saves(await inspect(page)).length, 2)
    await bounds(page, result, 'en-refresh-failed-editable')
    await shot(page, result, 'en-refresh-failed-editable')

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
    await searchAppearance(page, result, search, 'zh-search-focus')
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
    assert.deepEqual((await inspect(page)).providers.filter(provider => provider.active).map(provider => provider.connectionId), [knownConnection])

    await customConnection(page, 'http://127.0.0.1:1839/manual/v1', 'manual-browser-fixture')
    await advanced.locator('summary').click()
    const customImage = form.locator('input:not([aria-hidden="true"])[name="imageGenerationModelId"]')
    await expect(customImage).toBeVisible()
    await expect(customImage).not.toHaveAttribute('required', '')
    await customImage.fill('custom-image-manual-fixture')
    await advanced.locator('summary').click()
    await expect(customImage).toHaveValue('custom-image-manual-fixture')
    await advanced.locator('summary').click()
    await form.locator('[data-ui-action="clear-image-model"]').click()
    await expect(customImage).toHaveValue('')
    await advanced.locator('summary').click()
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
    const beforeDraftNavigation = (await inspect(page)).ledger
    await remember(page, 'dirty-form', '[data-ui-provider-form]')
    await requestDraftNavigation(page, manualConnection)
    await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toBeVisible()
    await draftAppearance(page, result, 'en-dirty-navigation-confirm', 'en')
    await bounds(page, result, 'en-dirty-navigation-confirm')
    await shot(page, result, 'en-dirty-navigation-confirm')
    await locale(page, 'zh-CN')
    await same(page, 'dirty-form', '[data-ui-provider-form]')
    await expect(form.locator('[name="credential"]')).toHaveValue('must-clear-on-edit')
    await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toBeVisible()
    await draftAppearance(page, result, 'zh-dirty-navigation-confirm', 'zh-CN')
    await bounds(page, result, 'zh-dirty-navigation-confirm')
    await shot(page, result, 'zh-dirty-navigation-confirm')
    await locale(page, 'en')
    await page.locator('[data-ui-action="keep-provider-draft"]').click()
    await expect(form.locator('[data-ui-select="presetId"]')).toBeFocused()
    await same(page, 'dirty-form', '[data-ui-provider-form]')
    await expect(form.locator('[name="credential"]')).toHaveValue('must-clear-on-edit')
    await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toHaveCount(0)
    await requestDraftNavigation(page, manualConnection)
    await page.locator('[data-ui-action="discard-provider-draft"]').click()
    await editProvider(page, manualConnection)
    assert.deepEqual((await inspect(page)).ledger, beforeDraftNavigation, 'Keep/discard/navigation must not issue Client calls')
    await expect(model).toContainText('manual-browser-model')
    await expect(manual).toHaveCount(0)
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await model.press('ArrowDown')
    await expect(page.locator('[data-ui-select-option="manual-browser-model"]')).toBeVisible()
    await page.locator('[data-ui-select-option="manual-browser-model"]').click()
    await shot(page, result, 'en-missing-saved-custom-id')
    await form.locator('[name="credential"]').fill('must-clear-on-cancel')
    await cancelProvider(page)
    await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toBeVisible()
    await page.locator('[data-ui-action="keep-provider-draft"]').click()
    await expect(form.locator('[name="baseUrl"]')).toBeFocused()
    await expect(form.locator('[name="credential"]')).toHaveValue('must-clear-on-cancel')
    await expect(model).toContainText('manual-browser-model')
    await cancelProvider(page)
    await draftAppearance(page, result, 'en-dirty-cancel-confirm', 'en')
    await shot(page, result, 'en-dirty-cancel-confirm')
    await page.locator('[data-ui-action="discard-provider-draft"]').click()
    await providerDetails(page, manualConnection)
    await addProvider(page)
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await editProvider(page, manualConnection)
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
    await expect(form).toHaveCount(0)
    await expect(page.locator(`[data-ui-provider-select="${knownConnection}"]`)).toHaveAttribute('aria-current', 'true')
    await selectProvider(page, knownConnection)
    await addProvider(page)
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
    await editProvider(page, manualConnection)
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

    await customConnection(page, 'http://127.0.0.1:1839/keyless/v1', '')
    await form.locator('[name="baseUrl"]').fill('not-a-url')
    await expect(discovery).toBeHidden()
    await form.locator('[name="baseUrl"]').fill('')
    await expect(discovery).toBeHidden()
    await form.locator('[name="baseUrl"]').fill('http://127.0.0.1:1839/keyless/v1')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(discovery).toBeVisible()
    const keyless = await discover(page)
    assert.deepEqual(keyless.request, { presetId: 'openai-compatible', baseUrl: 'http://127.0.0.1:1839/keyless/v1' })
    await resolveDiscovery(page, keyless.id, ['keyless-browser-model'])
    assert.equal(saves(await inspect(page)).length, 5)
    await page.locator('[data-ui-select="presetId"]').press('ArrowDown')
    await page.locator('[role="option"][data-ui-select-option="openai"]').press('Enter')
    await expect(discovery).toBeHidden()
    await locale(page, 'en')
    await form.locator('[name="credential"]').fill('image-browser-fixture')
    await choose(page, model, 'gpt-new-source')
    await expect(form.locator('[name="makeConversationActive"]')).not.toBeChecked()
    await expect(advanced).not.toHaveAttribute('open', '')
    await advanced.locator('summary').click()
    await expect(imageModel).toContainText('Not configured')
    await imageModel.press('ArrowDown')
    const imageQuery = page.locator(imageSearch)
    await expect(imageQuery).toBeFocused()
    await expect(imageQuery.locator('..').locator('svg')).toHaveCount(0)
    await expect(page.locator('[data-ui-select-option="gpt-image-fixture"]')).toHaveCount(0)
    await imageQuery.fill('refreshed')
    await remember(page, 'image-search', imageSearch)
    await remember(page, 'image-model', '[data-ui-select="imageGenerationModelId"]')
    const beforeImageLocale = await inspect(page)
    await locale(page, 'zh-CN')
    await same(page, 'image-search', imageSearch)
    await same(page, 'image-model', '[data-ui-select="imageGenerationModelId"]')
    await expect(imageQuery).toBeFocused()
    await expect(imageQuery).toHaveValue('refreshed')
    await expect(imageQuery).toHaveAttribute('placeholder', '搜索模型')
    await expect(advanced).toHaveAttribute('open', '')
    assert.deepEqual((await inspect(page)).ledger, beforeImageLocale.ledger)
    await bounds(page, result, 'zh-image-search-options')
    await shot(page, result, 'zh-image-search-options')
    await page.locator('[data-ui-select-option="gpt-image-refreshed"]').click()
    await expect(imageModel).toBeFocused()
    await expect(imageQuery).toBeHidden()
    await expect(imageModel).toContainText('gpt-image-refreshed')
    await advanced.locator('summary').click()
    await expect(imageModel).toBeHidden()
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('gpt-image-refreshed')
    await locale(page, 'en')
    await expect(advanced).not.toHaveAttribute('open', '')
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('gpt-image-refreshed')
    assert.deepEqual((await inspect(page)).ledger, beforeImageLocale.ledger, 'Image selection/collapse/locale must not save or infer')
    await shot(page, result, 'en-image-collapsed-draft')
    await submitProvider(form)
    await savedCount(page, 6, result)
    assert.deepEqual(saves(await inspect(page))[5].input, { presetId: 'openai', conversationModelId: 'gpt-new-source',
      credential: 'image-browser-fixture', imageGenerationModelId: 'gpt-image-refreshed', makeConversationActive: false })
    const imageProvider = page.locator('[data-ui-provider][data-ui-conversation-model-id="gpt-new-source"]')
    const imageConnection = await imageProvider.getAttribute('data-ui-provider')
    await expect(imageProvider).toHaveAttribute('data-ui-image-generation-model-id', 'gpt-image-refreshed')
    assert.deepEqual((await inspect(page)).providers.filter(provider => provider.active).map(provider => provider.connectionId), [knownConnection])
    await editProvider(page, imageConnection)
    await expect(advanced).not.toHaveAttribute('open', '')
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('gpt-image-refreshed')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(discovery).toBeVisible()
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await advanced.locator('summary').click()
    await expect(imageModel).toContainText('gpt-image-refreshed')
    await choose(page, imageModel, 'gpt-image-alternative')
    await choose(page, imageModel, 'gpt-image-refreshed')
    assert.equal(saves(await inspect(page)).length, 6, 'Editing image choices must not save implicitly')
    await shot(page, result, 'en-image-edit-preserved')
    await advanced.locator('summary').click()
    await submitProvider(form)
    await savedCount(page, 7, result)
    assert.deepEqual(saves(await inspect(page))[6].input, { connectionId: imageConnection, presetId: 'openai',
      conversationModelId: 'gpt-new-source', imageGenerationModelId: 'gpt-image-refreshed', makeConversationActive: false })
    await editProvider(page, imageConnection)
    await advanced.locator('summary').click()
    await form.locator('[data-ui-action="clear-image-model"]').click()
    await expect(imageModel).toContainText('Not configured')
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('')
    await expect(form.locator('[data-ui-action="clear-image-model"]')).toHaveCount(0)
    assert.equal(saves(await inspect(page)).length, 7)
    await expect(imageProvider).toHaveAttribute('data-ui-image-generation-model-id', 'gpt-image-refreshed')
    await locale(page, 'zh-CN')
    await bounds(page, result, 'zh-image-cleared-draft')
    await shot(page, result, 'zh-image-cleared-draft')
    await advanced.locator('summary').click()
    await submitProvider(form)
    await savedCount(page, 8, result)
    assert.deepEqual(saves(await inspect(page))[7].input, { connectionId: imageConnection, presetId: 'openai',
      conversationModelId: 'gpt-new-source', makeConversationActive: false })
    await expect(imageProvider).toHaveAttribute('data-ui-image-generation-model-id', '')
    assert.equal((await inspect(page)).providers.find(provider => provider.connectionId === imageConnection)
      .endpoints.some(endpoint => endpoint.model.operations.includes('image.generate')), false)
    await editProvider(page, imageConnection)
    await advanced.locator('summary').click()
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('')
    await cancelProvider(page)
    await providerDetails(page, imageConnection)
    await page.locator(`[data-ui-provider-remove="${imageConnection}"]`).click()
    await shot(page, result, 'zh-remove-provider-confirm')
    await page.locator(`[data-ui-provider-remove-confirm="${imageConnection}"]`).click()
    await expect(imageProvider).toHaveCount(0)
    await page.waitForFunction(() => window.modelSelectionProof.inspect().snapshotNotifications === 9)
    await expect(form).toHaveCount(0)
    await addProvider(page)
    await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await bounds(page, result, 'zh-image-removed')
    await shot(page, result, 'zh-image-removed')

    const final = await inspect(page)
    assert.equal(final.failure, undefined)
    assert.equal(final.snapshotNotifications, 9)
    assert.equal(final.pending.length, 0)
    assert.equal(final.pendingRefreshes.length, 0)
    assert.equal(discoveries(final).length, 6)
    assert.equal(saves(final).length, 8)
    assert.equal(final.ledger.filter(entry => entry.method === 'refreshModelCatalog').length, 2)
    assert.deepEqual(final.ledger.filter(entry => entry.method === 'removeProvider').map(entry => entry.input), [{ connectionId: imageConnection }])
    assert.deepEqual(final.providers.filter(provider => provider.active).map(provider => provider.connectionId), [knownConnection])
    assert.ok(final.ledger.every(entry => ['listProviders', 'readModelCatalog', 'refreshModelCatalog',
      'discoverProviderModels', 'saveProvider', 'removeProvider'].includes(entry.method)), 'Only setup/read-only fixture operations are permitted')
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
    conversationInputModalities: ['text'], conversationFeatures: [], makeConversationActive: false }
}
async function locale(page, value) {
  await page.evaluate(locale => window.modelSelectionProof.locale(locale), value)
  await expect(page.locator('[data-ui-assistant-shell]')).toHaveAttribute('lang', value)
  await expect(page.locator('html')).toHaveAttribute('lang', value)
  const refreshing = await page.locator('[data-ui-action="refresh-model-catalog"]').getAttribute('aria-busy') === 'true'
  await expect(page.getByRole('button', { name: refreshing
    ? value === 'en' ? 'Updating catalog...' : '正在更新目录…'
    : value === 'en' ? 'Update model catalog' : '更新模型目录', exact: true })).toBeVisible()
}
async function startRefresh(page) {
  const before = (await inspect(page)).ledger.filter(entry => entry.method === 'refreshModelCatalog').length
  await page.locator('[data-ui-action="refresh-model-catalog"]').click()
  await page.waitForFunction(count => window.modelSelectionProof.inspect().pendingRefreshes.length === 1 &&
    window.modelSelectionProof.inspect().ledger.filter(entry => entry.method === 'refreshModelCatalog').length === count + 1, before)
  return (await inspect(page)).pendingRefreshes[0].id
}
async function settleRefresh(page, id, success) {
  await page.evaluate(({ id, success }) => window.modelSelectionProof.settleRefresh(id, success), { id, success })
  await paint(page)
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
  const state = await inspect(page)
  const request = saves(state)[count - 1].input
  const provider = state.providers.find(provider => request.connectionId
    ? provider.connectionId === request.connectionId
    : provider.endpoints.some(endpoint => endpoint.model.operations.includes('conversation') && endpoint.model.id === request.conversationModelId))
  assert.ok(provider, `Save ${count} must expose its saved connection`)
  await providerDetails(page, provider.connectionId)
  await expect(page.locator(`[data-ui-provider-details="${provider.connectionId}"] [data-ui-provider-heading]`)).toBeFocused()
  await bounds(page, result, `saved-${count}-details`)
  await shot(page, result, `saved-${count}-details`)
  if (count === 1) {
    const beforeNavigation = (await inspect(page)).ledger
    await providerList(page)
    await expect(page.locator(`[data-ui-provider-select="${provider.connectionId}"]`)).toBeVisible()
    await shot(page, result, 'en-provider-list')
    await selectProvider(page, provider.connectionId)
    assert.deepEqual((await inspect(page)).ledger, beforeNavigation, 'Provider list/detail navigation must be read-only')
  }
  await addProvider(page)
  await expect(page.locator('[data-ui-model-picker="conversationModelId"] [data-ui-action="enter-model-id"]')).toBeEnabled()
  await expect(page.locator('[data-ui-provider-form] input[name="credential"]')).toHaveValue('')
  const form = page.locator('[data-ui-provider-form]')
  result.resetStates.push({ afterSave: count,
    savedConnectionId: provider.connectionId, savedConversationModelId: request.conversationModelId,
    formAbsentAfterSave: true,
    saving: await form.getAttribute('data-ui-provider-saving'),
    submitEnabled: await form.locator('button[type="submit"]').isEnabled(),
    conversationModelId: await form.locator('[name="conversationModelId"]').inputValue(),
  })
  await expect(form.locator('[name="conversationModelId"]'), `Save ${count} must reset the model selection`).toHaveValue('')
  await expect(form.locator('button[type="submit"]'), `Save ${count} must leave blank selection invalid`).toBeDisabled()
}
async function providerList(page) {
  const back = page.locator('[data-ui-action="back-to-providers"]')
  if (await back.isVisible()) {
    await back.click()
    await expect(page.locator('[data-ui-provider-detail-pane]')).toBeHidden()
    const current = page.locator('[data-ui-provider-select][aria-current="true"]')
    if (await current.count()) await expect(current).toBeFocused()
    else await expect(page.locator('[data-ui-provider-select]').first()).toBeFocused()
  }
}
async function providerDetails(page, connectionId) {
  await expect(page.locator('[data-ui-provider-form]')).toHaveCount(0)
  await expect(page.locator(`[data-ui-provider-details="${connectionId}"]`)).toBeVisible()
  await expect(page.locator(`[data-ui-provider-edit="${connectionId}"]`)).toBeVisible()
  await expect(page.locator(`[data-ui-provider="${connectionId}"]`)).toHaveCount(1)
  const provider = (await inspect(page)).providers.find(provider => provider.connectionId === connectionId)
  assert.ok(provider)
  const mark = ['openai', 'anthropic', 'deepseek'].includes(provider.presetId) ? provider.presetId : 'custom'
  const heading = page.locator(`[data-ui-provider-details="${connectionId}"] [data-ui-provider-heading]`)
  const row = page.locator(`[data-ui-provider-select="${connectionId}"]`)
  const name = await heading.textContent()
  assert.ok(name?.trim())
  await expect(heading).toHaveAccessibleName(name)
  await expect(row.locator('strong')).toHaveText(name)
  // Narrow layouts intentionally remove the inactive navigation pane from the accessibility tree.
  if (await row.isVisible()) await expect(row).toHaveAccessibleName(new RegExp(`^${RegExp.escape(name)}`))
  for (const identity of [row, heading.locator('..')]) {
    const svg = identity.locator('[data-ui-provider-mark]')
    await expect(svg).toHaveCount(1)
    await expect(svg.locator('..').locator('svg')).toHaveCount(1)
    await expect(svg).toHaveAttribute('data-ui-provider-mark', mark)
    await expect(svg).toHaveAttribute('aria-hidden', 'true')
    await expect(svg).toHaveAttribute('focusable', 'false')
    await expect(svg).toHaveAttribute('viewBox', '0 0 24 24')
    await expect(svg.locator('title, image, use')).toHaveCount(0)
    if (mark === 'custom') await expect(svg).toHaveClass(/lucide-unplug/)
    else {
      await expect(svg).toHaveAttribute('fill', 'currentColor')
      await expect(svg.locator('path')).toHaveCount(1)
    }
  }
  await expect(page.locator('[data-ui-provider-settings] .lucide-cloud')).toHaveCount(0)
}
async function selectProvider(page, connectionId) {
  const select = page.locator(`[data-ui-provider-select="${connectionId}"]`)
  if (!await select.isVisible()) await providerList(page)
  await select.click()
  await providerDetails(page, connectionId)
  await expect(page.locator(`[data-ui-provider-details="${connectionId}"] [data-ui-provider-heading]`)).toBeFocused()
}
async function requestDraftNavigation(page, connectionId) {
  const select = page.locator(`[data-ui-provider-select="${connectionId}"]`)
  if (await select.isVisible()) await select.click()
  else await page.locator('[data-ui-action="back-to-providers"]').click()
  await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toBeVisible()
}
async function editProvider(page, connectionId) {
  await selectProvider(page, connectionId)
  await page.locator(`[data-ui-provider-edit="${connectionId}"]`).click()
  await expect(page.locator('[data-ui-provider-form]')).toHaveAttribute('data-ui-provider-saving', 'false')
}
async function addProvider(page) {
  await page.locator('[data-ui-action="add-provider"]').click()
  const form = page.locator('[data-ui-provider-form]')
  await expect(form).toBeVisible()
  await expect(form).toHaveAttribute('data-ui-provider-saving', 'false')
  await expect(form.locator('[name="credential"]')).toHaveValue('')
  await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
  await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('')
  await expect(form.locator('button[type="submit"]')).toBeDisabled()
}
async function cancelProvider(page) {
  await page.locator('[data-ui-provider-form]').getByRole('button', { name: /^(Cancel|取消)$/ }).click()
}
async function submitProvider(form) {
  await expect(form).toHaveAttribute('data-ui-provider-saving', 'false')
  await expect(form.locator('button[type="submit"]')).toBeEnabled()
  await form.locator('button[type="submit"]').click()
}
function paint(page) { return page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))) }
async function refreshAppearance(page, result, label, pending) {
  const refresh = page.locator('[data-ui-action="refresh-model-catalog"]')
  const language = await page.locator('html').getAttribute('lang')
  await expect(refresh).toHaveAccessibleName(pending
    ? language === 'en' ? 'Updating catalog...' : '正在更新目录…'
    : language === 'en' ? 'Update model catalog' : '更新模型目录')
  await expect(refresh).toHaveText('')
  await expect(refresh).toHaveAttribute('aria-busy', String(pending))
  if (pending) await expect(refresh).toBeDisabled()
  else await expect(refresh).toBeEnabled()
  assert.ok((await refresh.getAttribute('title'))?.trim(), `${label}: refresh tooltip`)
  await expect(refresh.locator('svg')).toHaveCount(1)
  await expect(refresh.locator('svg')).toHaveAttribute('aria-hidden', 'true')
  await expect(refresh.locator(pending ? '.lucide-loader-circle' : '.lucide-refresh-cw')).toHaveCount(1)
  await expect(refresh.locator('svg')).toHaveCSS('stroke-width', '1.75px')
  await expect(refresh).toHaveCSS('border-radius', '8px')
  const geometry = await refresh.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return { width: rect.width, height: rect.height, coarse: matchMedia('(pointer: coarse)').matches }
  })
  assert.equal(geometry.width, geometry.coarse ? 44 : 34, `${label}: compact square refresh width`)
  assert.equal(geometry.height, geometry.width, `${label}: compact square refresh height`)
  const idle = result.checkpoints.find(checkpoint => checkpoint.label === 'en-refresh-idle')
  if (idle) assert.deepEqual(geometry, idle.geometry, `${label}: loading and locale must not resize the refresh button`)
  result.checkpoints.push({ label, geometry })
}
async function searchAppearance(page, result, search, label) {
  await expect(search).toBeFocused()
  await expect(search).toHaveCSS('border-radius', '8px')
  await expect(search).toHaveCSS('outline-style', 'solid')
  await expect(search).toHaveCSS('outline-width', '2px')
  await expect(search).toHaveCSS('outline-offset', '-2px')
  await expect(search).toHaveCSS('box-shadow', 'none')
  await expect(search.locator('..').locator('svg')).toHaveCount(0)
  const geometry = await search.evaluate(element => {
    const rect = element.getBoundingClientRect(), parent = element.parentElement.getBoundingClientRect()
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
      parentLeft: parent.left, parentRight: parent.right, parentTop: parent.top, parentBottom: parent.bottom,
      outlineColor: getComputedStyle(element).outlineColor, background: getComputedStyle(element).backgroundColor }
  })
  assert.ok(geometry.left >= geometry.parentLeft && geometry.right <= geometry.parentRight &&
    geometry.top >= geometry.parentTop && geometry.bottom <= geometry.parentBottom, `${label}: inset focus ring must fit its search container`)
  assert.notEqual(geometry.outlineColor, geometry.background, `${label}: focus ring must remain visible`)
  assert.notEqual(geometry.outlineColor, 'rgba(0, 0, 0, 0)', `${label}: focus ring must not be transparent`)
  result.checkpoints.push({ label, geometry })
}
async function draftAppearance(page, result, label, language) {
  const notice = page.getByRole('alertdialog', { name: language === 'en' ? 'Discard unsaved changes?' : '放弃未保存的修改？', exact: true })
  await expect(notice).toHaveCount(1)
  await expect(notice).toBeVisible()
  await expect(notice).toHaveAttribute('aria-modal', 'false')
  await expect(notice).toHaveCSS('display', 'flex')
  await expect(notice).toHaveCSS('border-radius', '12px')
  await expect(notice).toHaveCSS('padding', '12px 14px')
  await expect(notice.locator('button')).toHaveCount(2)
  await expect(notice.locator('svg, [role="dialog"], [role="alertdialog"]')).toHaveCount(0)
  await expect(notice.getByRole('button', { name: language === 'en' ? 'Keep editing' : '继续编辑', exact: true })).toBeFocused()
  await expect(notice.getByRole('button', { name: language === 'en' ? 'Discard changes' : '放弃修改', exact: true })).toBeEnabled()
  await expect(page.locator('[data-ui-provider-form] button[type="submit"]')).toBeDisabled()
  await expect(page.locator('[data-ui-provider-form] input[name="credential"]')).toBeDisabled()
  for (const button of await notice.locator('button').all()) await expect(button).toHaveCSS('border-radius', '8px')
  const geometry = await notice.evaluate(element => {
    const box = node => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height }
    }
    return { notice: box(element), children: [...element.children].map(box),
      buttons: [...element.querySelectorAll('button')].map(button => ({ ...box(button), clipped: button.scrollWidth > button.clientWidth + 1 })),
      coarse: matchMedia('(pointer: coarse)').matches }
  })
  assert.ok(geometry.notice.height <= (result.width === 1440 ? 120 : 220), `${label}: confirmation must remain a compact inline notice`)
  for (const child of [...geometry.children, ...geometry.buttons]) {
    assert.ok(child.left >= geometry.notice.left && child.right <= geometry.notice.right &&
      child.top >= geometry.notice.top && child.bottom <= geometry.notice.bottom, `${label}: confirmation contents must fit`)
  }
  const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
  assert.equal(overlaps(...geometry.children), false, `${label}: confirmation copy and actions must not overlap`)
  assert.equal(overlaps(...geometry.buttons), false, `${label}: confirmation buttons must not overlap`)
  assert.ok(geometry.buttons.every(button => !button.clipped && button.height >= (geometry.coarse ? 44 : 34) && button.height <= 48),
    `${label}: confirmation commands must be compact, readable, and touch-sized when needed`)
  result.checkpoints.push({ label: `${label}-geometry`, geometry })
}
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
    return { viewport: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth,
      settingsContentWidth: document.querySelector('[data-ui-settings-section="models"] main > div')?.getBoundingClientRect().width, controls }
  })
  result.checkpoints.push({ label, ...geometry })
  if (result.width === 1440) assert.equal(geometry.settingsContentWidth, 1120, `${label}: actual Models Settings content width`)
  assert.ok(geometry.document <= geometry.viewport + 1 && geometry.body <= geometry.viewport + 1,
    `${label}: document must fit horizontally: ${JSON.stringify(geometry)}`)
  assert.ok(geometry.controls.every(control => control.left >= -1 && control.right <= geometry.viewport + 1),
    `${label}: controls and native Radix options must fit: ${JSON.stringify(geometry.controls)}`)
  assert.deepEqual(geometry.controls.filter(control => control.clipped), [], `${label}: button labels must fit`)
}
