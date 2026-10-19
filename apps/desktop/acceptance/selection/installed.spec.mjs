import { test, expect, _electron as electron } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { selectableModelIds } from './fixture.mjs'

// Separate isolated profile, serially after the original installed proof. No inference.
test('installed Desktop discovers, selects and restores an exact model across languages', async () => {
  const required = key => {
    const value = process.env[key]
    if (!value) throw new Error(`${key} is required`)
    return value
  }
  const userDataDir = required('WANEX_DESKTOP_SELECTION_USER_DATA')
  const executablePath = required('WANEX_DESKTOP_E2E_EXECUTABLE')
  const profileId = required('WANEX_DESKTOP_SELECTION_PROFILE_ID')
  const credential = required('WANEX_DESKTOP_SELECTION_CREDENTIAL')
  const baseUrl = required('WANEX_DESKTOP_SELECTION_PROVIDER_URL')
  const screenshots = required('WANEX_DESKTOP_SELECTION_SCREENSHOTS')
  await mkdir(screenshots, { recursive: true })
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith('WANEX_DESKTOP_PROOF_') && !key.startsWith('WANEX_DESKTOP_E2E_') &&
    key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'
  ))
  let application
  let browser
  let page
  let savedConnectionId
  let cleanupAttempted = false
  const forbiddenRequests = []
  const modelId = selectableModelIds[0]
  const conversationSearch = '[aria-label="Model"] [data-ui-model-search], [aria-label="模型"] [data-ui-model-search]'
  async function launch() {
    application = await electron.launch({ executablePath,
      env: { ...env, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: profileId },
      chromiumSandbox: true, timeout: 10000 })
    const connection = await connectDesktopPage(application, userDataDir)
    browser = connection.browser
    page = connection.page
    page.setDefaultTimeout(10000)
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if ((['http:', 'https:'].includes(url.protocol) &&
           !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) ||
          /\/(responses|chat\/completions|messages|images\/generations)$/.test(url.pathname)) {
        forbiddenRequests.push(url.pathname)
        return route.abort()
      }
      await route.continue()
    })
    await expect(page.locator('[data-ui-assistant-shell]')).toBeVisible()
    expect(await application.evaluate(({ app }) => app.isPackaged)).toBe(true)
  }
  async function close() {
    try { await browser?.close() } finally {
      browser = undefined
      if (application) {
        const child = application.process()
        await application.close()
        application = undefined
        expect(child.exitCode).toBe(0)
      }
    }
  }
  async function language(locale) {
    await page.locator('[data-ui-settings-nav="appearance"]').click()
    await page.locator('[data-ui-select="language"]').click()
    await page.locator(`[data-ui-select-option="${locale}"]`).click()
    await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', locale)
    await page.locator('[data-ui-settings-nav="models"]').click()
  }
  async function saved(endpointId) {
    const provider = page.locator(`[data-ui-provider][data-ui-conversation-model-id="${modelId}"]`)
    await expect(page.locator('[data-ui-provider]')).toHaveCount(1)
    await expect(provider).toHaveCount(1)
    const connectionId = await provider.getAttribute('data-ui-provider')
    await expect(page.locator('[data-ui-provider-form]')).toHaveCount(0)
    if (!await page.locator(`[data-ui-provider-details="${connectionId}"]`).isVisible()) await selectProvider(connectionId)
    await expect(page.locator(`[data-ui-provider-details="${connectionId}"]`)).toBeVisible()
    await expect(page.locator(`[data-ui-provider-details="${connectionId}"]`)).toContainText(modelId)
    if (endpointId) await expect(provider).toHaveAttribute('data-ui-conversation-endpoint-id', endpointId)
    await expect(page.locator('[data-ui-provider-state]')).toHaveAttribute('data-ui-provider-state', 'ready')
    return provider
  }
  async function selectProvider(connectionId) {
    const select = page.locator(`[data-ui-provider-select="${connectionId}"]`)
    if (!await select.isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
    await expect(select).toBeVisible()
    await select.click()
    await expect(page.locator('[data-ui-provider-form]')).toHaveCount(0)
    await expect(page.locator(`[data-ui-provider-details="${connectionId}"]`)).toBeVisible()
  }
  async function removeFixtureProvider() {
    cleanupAttempted = true
    if (!await page.locator('[data-ui-settings-panel]').isVisible()) {
      await page.locator('[data-ui-action="open-settings"]').click()
    }
    if (!await page.locator('[data-ui-provider-settings]').isVisible()) {
      await page.locator('[data-ui-settings-nav="models"]').click()
    }
    const form = page.locator('[data-ui-provider-form]')
    if (await form.count()) {
      await form.locator('[data-ui-action="cancel-provider-edit"]').click()
      await page.waitForFunction(() => !document.querySelector('[data-ui-provider-form]') ||
        document.querySelector('[data-ui-action="discard-provider-draft"]'))
      const discard = page.locator('[data-ui-action="discard-provider-draft"]')
      if (await discard.isVisible()) await discard.click()
    }
    await selectProvider(savedConnectionId)
    const path = await page.locator('script[data-app-client]').getAttribute('data-provider-management-path')
    expect(path).toBeTruthy()
    await page.locator(`[data-ui-provider-remove="${savedConnectionId}"]`).click()
    const removed = page.waitForResponse(response => response.request().method() === 'DELETE' &&
      new URL(response.url()).pathname === new URL(path, page.url()).pathname)
    await page.locator(`[data-ui-provider-remove-confirm="${savedConnectionId}"]`).click()
    const response = await removed
    expect(response.ok()).toBe(true)
    expect((await response.json()).result).toMatchObject({
      kind: 'assistant-host.provider.removed', connectionId: savedConnectionId, credentialCleanupPending: false,
    })
    await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
    await expect(page.locator('[data-ui-provider-status]')).toHaveText('已移除服务商')
    await expect(page.locator('[data-ui-provider-state]')).toHaveAttribute('data-ui-provider-state', 'blocked')
  }
  try {
    await launch()
    let form = page.locator('[data-ui-provider-form]')
    await expect(form).toBeVisible()
    await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
    await expect(form.locator('[data-ui-action="discover-models"]')).toHaveCount(0)
    await form.locator('[data-ui-provider-advanced] > summary').click()
    const imageSelector = form.locator('[data-ui-select="imageGenerationModelId"]')
    await expect(imageSelector).toBeEnabled()
    await imageSelector.click()
    const imageSearch = page.locator('[data-ui-model-search]:visible')
    await expect(imageSearch).toBeFocused()
    await expect(imageSearch.locator('..').locator('svg')).toHaveCount(0)
    await imageSearch.fill('gpt-image-1')
    await page.locator('[data-ui-select-option="gpt-image-1"]').click()
    await expect(imageSelector).toContainText('gpt-image-1')
    await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
    await page.screenshot({ path: join(screenshots, 'optional-image-model.png') })
    await form.locator('[data-ui-action="clear-image-model"]').click()
    await expect(imageSelector).not.toContainText('gpt-image-1')
    await form.locator('[data-ui-select="presetId"]').click()
    await page.locator('[data-ui-select-option="openai-compatible"]').click()
    await expect(form.locator('[data-ui-action="discover-models"]')).toHaveCount(0)
    await form.locator('[name="baseUrl"]').fill(baseUrl)
    await expect(form.locator('[data-ui-action="discover-models"]')).toBeVisible()
    await form.locator('[name="credential"]').fill(credential)
    await expect(form.locator('input:not([aria-hidden="true"])[name="conversationModelId"]')).toHaveCount(0)
    await expect(page.locator(conversationSearch)).toBeHidden()
    await form.locator('[data-ui-action="discover-models"]').click()
    const selector = form.locator('[data-ui-select="conversationModelId"]')
    await expect(selector).toBeEnabled()
    await selector.press('ArrowDown')
    await expect(page.locator(`[data-ui-select-option="${selectableModelIds[1]}"]`)).toBeVisible()
    const search = page.locator(conversationSearch)
    await expect(search).toBeFocused()
    await search.fill(modelId)
    await expect(page.locator(`[data-ui-select-option="${selectableModelIds[1]}"]`)).toHaveCount(0)
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(selector).toHaveAttribute('aria-expanded', 'false')
    await expect(selector).toContainText(modelId)
    await expect(form.locator('[name="credential"]')).toHaveValue(credential)
    await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
    await page.screenshot({ path: join(screenshots, 'discovered-selected.png') })
    const managementPath = await page.locator('script[data-app-client]').getAttribute('data-provider-management-path')
    expect(managementPath).toBeTruthy()
    const savedResponse = page.waitForResponse(response => response.request().method() === 'POST' &&
      new URL(response.url()).pathname === new URL(managementPath, page.url()).pathname)
    await form.locator('button[type="submit"]').click()
    const saveResponse = await savedResponse
    savedConnectionId = (await saveResponse.json()).result?.provider?.connectionId
    expect(saveResponse.ok()).toBe(true)
    expect(savedConnectionId).toBeTruthy()
    const provider = await saved()
    await expect(provider).toHaveAttribute('data-ui-provider', savedConnectionId)
    const endpointId = await provider.getAttribute('data-ui-conversation-endpoint-id')
    expect(endpointId).toBeTruthy()
    await page.locator('[data-ui-action="add-provider"]').click()
    await expect(form).toHaveAttribute('data-ui-provider-saving', 'false')
    await expect(form.locator('[name="credential"]')).toHaveValue('')
    await expect(form.locator('[name="conversationModelId"]')).toHaveValue('')
    await expect(form.locator('[name="imageGenerationModelId"]')).toHaveValue('')
    await expect(form.locator('button[type="submit"]')).toBeDisabled()
    await page.screenshot({ path: join(screenshots, 'blank-explicit-add.png') })
    await form.locator('[data-ui-action="cancel-provider-edit"]').click()
    await expect(form).toHaveCount(0)
    await saved(endpointId)
    await language('en')
    await saved(endpointId)
    await page.screenshot({ path: join(screenshots, 'english-saved.png') })
    await language('zh-CN')
    await saved(endpointId)
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await page.screenshot({ path: join(screenshots, 'chinese-saved.png') })
    await close()
    await launch()
    form = page.locator('[data-ui-provider-form]')
    await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.locator('[data-ui-model-selector]')).toContainText(modelId)
    await page.locator('[data-ui-action="open-settings"]').click()
    await page.locator('[data-ui-settings-nav="models"]').click()
    const restored = await saved(endpointId)
    await expect(restored).toHaveAttribute('data-ui-provider', savedConnectionId)
    await selectProvider(savedConnectionId)
    await page.locator(`[data-ui-provider-edit="${savedConnectionId}"]`).click()
    await expect(page.locator('[data-ui-provider-form] [data-ui-select="conversationModelId"]')).toContainText(modelId)
    await expect(page.locator('[data-ui-provider-form] input:not([aria-hidden="true"])[name="conversationModelId"]')).toHaveCount(0)
    await expect(page.locator('[data-ui-provider-form] [name="credential"]')).toHaveValue('')
    const restoredSelector = page.locator('[data-ui-provider-form] [data-ui-select="conversationModelId"]')
    await restoredSelector.click()
    const restoredSearch = page.locator(conversationSearch)
    await expect(restoredSearch).toBeFocused()
    await restoredSearch.fill('no-such-model')
    await expect(page.getByText('没有匹配的模型。', { exact: true })).toBeVisible()
    await restoredSearch.press('Escape')
    await expect(restoredSelector).toBeFocused()
    await expect(restoredSelector).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('[data-ui-settings-panel]')).toBeVisible()
    await restoredSelector.press('ArrowDown')
    await restoredSearch.press('Shift+Tab')
    await expect(restoredSelector).toBeFocused()
    await restoredSelector.press('Shift+Tab')
    await expect(page.locator('[data-ui-provider-form] [name="credential"]')).toBeFocused()
    await restoredSelector.press('ArrowDown')
    await restoredSearch.fill('no-such-model')
    await restoredSearch.press('Escape')
    await expect(restoredSelector).toBeFocused()
    await expect(page.locator('[data-ui-settings-panel]')).toBeVisible()
    await expect(restoredSelector).toContainText(modelId)
    await restoredSelector.click()
    await expect(restoredSearch).toBeVisible()
    await restoredSearch.press('Tab')
    await expect(page.locator('[data-ui-model-picker] [data-ui-action="enter-model-id"]')).toBeFocused()
    await expect(restoredSelector).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('[data-ui-settings-panel]')).toBeVisible()
    await page.screenshot({ path: join(screenshots, 'chinese-restored-selection.png') })
    await form.locator('[name="credential"]').fill(credential)
    await form.locator('[data-ui-action="cancel-provider-edit"]').click()
    await expect(page.locator('[data-ui-action="discard-provider-draft"]')).toBeVisible()
    await page.locator('[data-ui-action="keep-provider-draft"]').click()
    await expect(form.locator('[name="credential"]')).toHaveValue(credential)
    await expect(restoredSelector).toContainText(modelId)
    await form.locator('[data-ui-action="cancel-provider-edit"]').click()
    await page.locator('[data-ui-action="discard-provider-draft"]').click()
    await expect(form).toHaveCount(0)
    await saved(endpointId)
    expect(forbiddenRequests).toEqual([])
    // Canonical removal owns credential cleanup; deleting the profile cannot clean Keychain.
    await removeFixtureProvider()
  } finally {
    try {
      if (savedConnectionId && !cleanupAttempted) await removeFixtureProvider()
    } finally { await close() }
  }
})
