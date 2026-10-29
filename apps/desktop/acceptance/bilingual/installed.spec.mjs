import { test, expect, _electron as electron } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// Run serially after the original 46-request proof against a parent-owned,
// configured local-fixture profile. This test never submits model work.
test('installed Desktop restores Chinese and localizes native and renderer controls', async () => {
  const required = key => {
    const value = process.env[key]
    if (!value) throw new Error(`${key} is required`)
    return value
  }
  const userDataDir = required('WANEX_DESKTOP_BILINGUAL_USER_DATA')
  const profileId = required('WANEX_DESKTOP_BILINGUAL_PROFILE_ID')
  const executablePath = required('WANEX_DESKTOP_E2E_EXECUTABLE')
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !key.startsWith('WANEX_DESKTOP_PROOF_') && !key.startsWith('WANEX_DESKTOP_E2E_') &&
    key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'
  ))
  let application
  let browser
  let page
  const modelRequests = []
  const screenshots = process.env.WANEX_DESKTOP_BILINGUAL_SCREENSHOTS
  if (screenshots) await mkdir(screenshots, { recursive: true })
  async function capture(name) {
    if (screenshots) await page.screenshot({ path: join(screenshots, `${name}.png`) })
  }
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
      if (['/v1/responses', '/v1/chat/completions', '/v1/messages'].some(path => url.pathname.endsWith(path))) {
        modelRequests.push(url.pathname)
        return route.abort()
      }
      if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
        throw new Error('Bilingual acceptance forbids external network requests')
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
        expect(child.exitCode).toBe(0)
        application = undefined
      }
    }
  }
  async function appearance() {
    await page.locator('[data-ui-action="open-settings"]').click()
    await page.locator('[data-ui-settings-nav="appearance"]').click()
  }
  async function language(locale) {
    await page.locator('[data-ui-select="language"]').click()
    await page.locator(`[data-ui-select-option="${locale}"]`).click()
    if (locale !== 'system') await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', locale)
  }
  async function nativeCopyLabel() {
    return application.evaluate(({ Menu }) => {
      const flatten = menu => menu.items.flatMap(item => [item, ...(item.submenu ? flatten(item.submenu) : [])])
      return flatten(Menu.getApplicationMenu()).find(item => item.role === 'copy')?.label
    })
  }
  async function cancelPicker(trigger, title, buttonLabel) {
    await application.evaluate(({ dialog }) => {
      const original = dialog.showOpenDialog
      globalThis.__wanexBilingualPicker = undefined
      dialog.showOpenDialog = async (...args) => {
        const options = args.at(-1)
        globalThis.__wanexBilingualPicker = { title: options.title, buttonLabel: options.buttonLabel, properties: options.properties }
        dialog.showOpenDialog = original
        return { canceled: true, filePaths: [] }
      }
    })
    await trigger()
    await expect.poll(() => application.evaluate(() => globalThis.__wanexBilingualPicker)).toEqual({
      title, buttonLabel, properties: ['openDirectory', 'dontAddToRecent'],
    })
  }
  try {
    await launch()
    if (await page.locator('[data-ui-settings-panel][data-ui-settings-section="models"] [data-ui-provider-form]').isVisible()) {
      const form = page.locator('[data-ui-provider-form]')
      await form.locator('[data-ui-select="presetId"]').click()
      await page.locator('[data-ui-select-option="openai-compatible"]').click()
      await form.locator('[name="baseUrl"]').fill(required('WANEX_DESKTOP_BILINGUAL_PROVIDER_URL'))
      await form.locator('[name="credential"]').fill('isolated-bilingual-fixture-only')
      await form.locator('[data-ui-model-picker="conversationModelId"] [data-ui-action="enter-model-id"]').click()
      await form.locator('[name="conversationModelId"]').fill('bilingual-fixture-model')
      await form.locator('button[type="submit"]').click()
      await expect(page.locator('[data-ui-settings-nav="appearance"]')).toBeVisible()
      await page.locator('[data-ui-action="close-settings"]').click()
    }
    // A configured fixture profile exposes Appearance without contacting a Provider.
    await appearance()
    await language('en')
    await capture('english-appearance')
    await expect.poll(nativeCopyLabel).toBe('Copy')
    await page.locator('[data-ui-settings-nav="extensions"]').click()
    await cancelPicker(() => page.locator('[data-ui-extension-add]').click(), 'Add local extension', 'Review extension')
    await page.locator('[data-ui-settings-nav="appearance"]').click()
    await language('zh-CN')
    await capture('chinese-appearance')
    await expect.poll(nativeCopyLabel).toBe('复制')
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
    await expect(page.locator('[data-app-root]')).toHaveAttribute('lang', 'zh-CN')
    await page.locator('[data-ui-settings-nav="extensions"]').click()
    await cancelPicker(() => page.locator('[data-ui-extension-add]').click(), '添加本地扩展', '审查扩展')
    await page.locator('[data-ui-action="close-settings"]').click()
    await expect(page.locator('[data-ui-assistant-location-control]')).toHaveAccessibleName('对话运行位置')
    await cancelPicker(async () => {
      await page.locator('[data-ui-action="open-add-menu"]').press('ArrowDown')
      await page.locator('[data-ui-add-menu] [data-ui-action="grant-workspace-folder"]').click()
    }, '向对话添加文件夹', '添加文件夹')
    await page.locator('[data-ui-assistant-location-control]').press('ArrowDown')
    await page.locator('[data-ui-action="manage-server-connections"]').click()
    await expect(page.locator('[data-ui-settings-nav="connections"]')).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('[data-ui-connections-section] h2')).toHaveText('连接')
    await page.locator('[data-ui-server-profile-action="add"]').click()
    await expect(page.locator('[data-ui-server-profile-form]')).toContainText('服务器 URL')
    await page.locator('[data-ui-server-profile-field="name"]').fill('User-owned 中文 name')
    await expect(page.locator('[data-ui-server-profile-field="name"]')).toHaveValue('User-owned 中文 name')
    await capture('chinese-server-form')
    const bounds = await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds())
    await application.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(480, 800))
    await expect(page.locator('[data-ui-server-profile-field="name"]')).toHaveValue('User-owned 中文 name')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await capture('chinese-server-form-narrow')
    await application.evaluate(({ BrowserWindow }, previous) => BrowserWindow.getAllWindows()[0].setBounds(previous), bounds)
    await page.getByRole('button', { name: '关闭连接窗口', exact: true }).click()
    await close()
    await launch()
    await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', 'zh-CN')
    await expect.poll(nativeCopyLabel).toBe('复制')
    await appearance()
    await expect(page.locator('[data-ui-select="language"]')).toContainText('简体中文')
    await capture('chinese-restored')
    await language('system')
    const expectedSystem = await application.evaluate(({ app }) => {
      for (const candidate of [...app.getPreferredSystemLanguages(), app.getLocale()]) {
        try {
          const locale = new Intl.Locale(candidate)
          if (locale.language === 'en') return 'en'
          if (locale.language === 'zh' && locale.maximize().script === 'Hans') return 'zh-CN'
        } catch { /* Invalid OS candidates cannot select a locale. */ }
      }
      return 'en'
    })
    await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', expectedSystem)
    await expect.poll(async () => (await page.evaluate(() => window.wanexLocalization.readState())).locale).toBe(expectedSystem)
    expect(modelRequests).toEqual([])
    // Remove this proof's credential through its existing owner before cleanup.
    await page.locator('[data-ui-settings-nav="models"]').click()
    await page.locator('[data-ui-provider-remove]').click()
    await page.locator('[data-ui-provider-details]').getByRole('button', { name: expectedSystem === 'zh-CN' ? '移除' : 'Remove', exact: true }).click()
    await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
  } finally { await close() }
})
