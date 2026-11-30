import { launchInstalledDesktop, assertAcceptanceIsolation } from "../session.mjs";
import { test, expect } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { connectDesktopPage } from './connection.mjs'
import { exerciseWorkspace } from './workspace.mjs'
import {
  WANEX_DESKTOP_PROOF_RELAUNCH_HEADING as heading,
  WANEX_DESKTOP_PROOF_RELAUNCH_CODE as code,
  WANEX_DESKTOP_PROOF_RELAUNCH_TEXT as originalText,
  WANEX_DESKTOP_PROOF_RELAUNCH_RESPONSE as response,
  WANEX_DESKTOP_PROOF_RELAUNCH_FOLLOW_UP as followUp,
  WANEX_DESKTOP_PROOF_RELAUNCH_MODEL_ID as modelId,
} from '../../src/acceptance/embedded/proof-contract.ts'

test('installed Desktop restores its conversation and sends a follow-up', async () => {
  const startedAt = Date.now()
  const mark = phase => process.stderr.write(`[relaunch-chat +${Date.now() - startedAt}ms] ${phase}\n`)
  const required = key => {
    const value = process.env[key]
    if (!value) throw new Error(`${key} is required`)
    return value
  }
  const receiptPath = required('WANEX_DESKTOP_PROOF_RECEIPT')
  const userDataDir = required('WANEX_DESKTOP_PROOF_USER_DATA')
  const profileId = required('WANEX_DESKTOP_PROOF_PROFILE_ID')
  const directImage = JSON.parse(await readFile(join(dirname(receiptPath), 'direct-image-fixture.json'), 'utf8'))

  mark('launch:start')
  const application = await launchInstalledDesktop({ executablePath: required("WANEX_DESKTOP_E2E_EXECUTABLE"), userDataDir, profileId, env: process.env })
  const child = application.process()
  child.once('exit', (code, signal) => mark(`child:exit code=${code} signal=${signal}`))
  let browser
  let runtime
  try {
    mark('connect:start')
    const connected = await connectDesktopPage(application, userDataDir)
    mark('connect:done')
    browser = connected.browser
    const page = connected.page
    page.setDefaultTimeout(10000)
    const security = await application.evaluate(({ app, BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences()
      return { packaged: app.isPackaged, sandbox: p.sandbox, contextIsolation: p.contextIsolation,
        nodeIntegration: p.nodeIntegration, webSecurity: p.webSecurity }
    })
    expect(security).toEqual({ packaged: true, sandbox: true, contextIsolation: true,
      nodeIntegration: false, webSecurity: true })
    const shell = page.locator('[data-ui-assistant-shell]')
    await expect(shell).toHaveAttribute('data-theme', 'dark')
    await expect(shell).toHaveAttribute('data-density', 'compact')
    await page.locator('[data-ui-action="open-settings"]').click()
    await page.locator('[data-ui-settings-nav="models"]').click()
    await expect(page.locator('[data-ui-provider]')).toHaveCount(2)
    await page.locator('[data-ui-action="close-settings"]').click()
    await expect(page.locator('[data-ui-settings-panel]')).toHaveCount(0)
    await expect(page.locator('[data-ui-provider-state="ready"]')).toHaveCount(1)
    await expect(page.locator('[data-ui-model-selector]')).toContainText(modelId)
    const selected = page.locator('[data-ui-session-select][aria-current="true"]')
    await expect(selected).toHaveCount(1)
    const sessionId = await selected.getAttribute('data-ui-session-select')
    expect(sessionId).toBeTruthy()
    await expect(page.locator('[data-ui-session-list] [data-ui-session][data-ui-session-archived="false"]')).toHaveCount(1)
    await expect(page.locator('[data-ui-selected-session-title]')).toHaveText(heading)
    await expect(selected.locator('[data-ui-session-title]')).toHaveText(heading)
    const users = page.locator('[data-ui-conversation-row][data-ui-role="user"]')
    const assistants = page.locator('[data-ui-conversation-row][data-ui-role="assistant"]')
    await expect(users.filter({ hasText: heading }).filter({ hasText: code })).toHaveCount(1)
    await expect(assistants.filter({ hasText: response })).toHaveCount(1)
    const nativeWindowVerified = process.env.WANEX_DESKTOP_ACCEPTANCE_SUITE === "native"
      ? await application.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0]
        return window.isVisible() && window.isFocused()
      }) : false
    if (process.env.WANEX_DESKTOP_ACCEPTANCE_SUITE === "native") expect(nativeWindowVerified).toBe(true)
    const clipboardEvidence = await exerciseClipboard({ application, page, users, assistants })
    expect(sessionId).toBe(directImage.sessionId)
    const imageRow = assistants.filter({ hasText: 'Installed direct image before' })
    await expect(imageRow).toContainText('Installed direct image after')
    const resource = imageRow.locator(`[data-ui-resource=${JSON.stringify(directImage.resourceId)}]`)
    await expect(resource).toHaveAttribute('data-ui-resource-sha256', directImage.sha256)
    await expect(resource).toHaveAttribute('data-ui-resource-size', String(directImage.sizeBytes))
    const previewContainer = imageRow.locator(`[data-ui-resource=${JSON.stringify(directImage.resourceId)}][data-ui-resource-preview][data-ui-preview-state="ready"], [data-ui-resource=${JSON.stringify(directImage.resourceId)}] [data-ui-resource-preview][data-ui-preview-state="ready"]`)
    const preview = previewContainer.locator('img')
    await expect(preview).toBeVisible()
    expect(await preview.evaluate(img => img.complete && img.naturalWidth === 1 && img.naturalHeight === 1)).toBe(true)
    const rowIds = rows => rows.evaluateAll(items => items.map(item => item.getAttribute('data-ui-conversation-row')))
    const oldUsers = await rowIds(users)
    const oldAssistants = await rowIds(assistants)
    const input = page.locator('[data-ui-composer] textarea[name="text"]')
    const send = page.locator('[data-ui-composer] button[type="submit"]')
    await input.fill('')
    await expect(send).toBeDisabled()
    await input.fill(followUp)
    await expect(send).toBeEnabled()
    const settlementDeadline = Date.now() + 10000
    const settlementTimeout = () => {
      const timeout = settlementDeadline - Date.now()
      if (timeout <= 0) throw new Error('Conversation settlement exceeded 10000ms')
      return { timeout }
    }
    await send.click()
    await expect(users).toHaveCount(oldUsers.length + 1, settlementTimeout())
    await expect(assistants).toHaveCount(oldAssistants.length + 1, settlementTimeout())
    const newUsers = (await rowIds(users)).filter(id => !oldUsers.includes(id))
    const newAssistants = (await rowIds(assistants)).filter(id => !oldAssistants.includes(id))
    expect(newUsers).toHaveLength(1)
    expect(newAssistants).toHaveLength(1)
    await expect(page.locator(`[data-ui-conversation-row=${JSON.stringify(newUsers[0])}]`)).toContainText(followUp, settlementTimeout())
    await expect(page.locator(`[data-ui-conversation-row=${JSON.stringify(newAssistants[0])}]`)).toContainText(response, settlementTimeout())
    await expect(selected).toHaveAttribute('data-ui-session-select', sessionId, settlementTimeout())
    mark('workspace:start')
    const workspace = await test.step('exercise workspace folders, edits, undo/reapply, and conflicts', async () =>
      await exerciseWorkspace({ application, page, directory: dirname(receiptPath), sessionId, mark }))
    mark('privacy:start')
    await test.step('verify privacy and isolation invariants', async () => {
      const html = await page.content()
      expect(html).not.toContain('desktop-private-image-signature')
      await expect(preview).toBeVisible()
      expect(html).not.toContain('secretRef')
      expect(html).not.toContain('wanex-desktop-proof-')
      expect(html).not.toContain(userDataDir)
      expect(html).not.toContain('wanex-system-service')
      for (const password of await page.locator('input[type="password"]').all()) {
        await expect(password).toHaveValue('')
      }
      expect(await page.evaluate(() => ({ require: typeof window.require,
        electron: typeof window.electron, storage: typeof window.storageClient })))
        .toEqual({ require: 'undefined', electron: 'undefined', storage: 'undefined' })
    })
    mark('isolation:start')
    runtime = {
      kind: 'wanex.desktop.runtime-receipt', ok: true, proofStep: 'relaunch-chat',
      driver: 'playwright-cdp', security,
      renderer: {
        ok: true, step: 'relaunch-chat', initialConfiguredProviderCount: 2,
        configuredProviderCount: 2, providerConfigured: true, providerReady: true,
        modelId, sessionId, appearanceRestored: true, initialTranscriptVisible: true,
        initialResponseVisible: true, conversationSubmitted: true, userVisible: true,
        assistantVisible: true, responseVisible: true, followUpSessionPreserved: true,
        followUpResponseVisible: true, providerEvidenceRedacted: true,
        directImageRestored: true, directImagePreviewVisible: true,
        ...clipboardEvidence, nativeWindowVerified,
        ...workspace,
      },
      acceptance: await test.step('assert acceptance isolation', async () => await assertAcceptanceIsolation(application)),
      privacy: { exposesStorePath: false, exposesServiceBinaryPath: false,
        exposesSecrets: false, exposesRawStorageClient: false, exposesElectronApi: false },
    }
    mark('isolation:done')
  } finally {
    await test.step('close CDP browser and Desktop application', async () => {
      try {
        mark('close:browser:start')
        await browser?.close()
        mark('close:browser:done')
      } finally {
        mark('close:application:start')
        await application.close()
        mark('close:application:done')
      }
    })
  }
  mark('write-receipt:start')
  expect(child.exitCode).toBe(0)
  await writeFile(receiptPath, JSON.stringify(runtime, null, 2))
  mark('done')
})

async function exerciseClipboard({ application, page, users, assistants }) {
  const native = process.env.WANEX_DESKTOP_ACCEPTANCE_SUITE === "native"
  // Keep native clipboard data in the test process only; never in logs or receipts.
  // Electron 45 replaced sync clipboard.readHTML/readRTF/readImage with async W3C-aligned read()/readText()/write().
  const saved = native ? await application.evaluate(async ({ clipboard }) => {
    try {
      const items = await clipboard.read()
      const entries = []
      for (const item of items) {
        const record = {}
        for (const type of item.types) {
          const value = await item.getType(type)
          if (value && typeof value.arrayBuffer === "function") {
            record[type] = { kind: "blob", base64: Buffer.from(await value.arrayBuffer()).toString("base64") }
          } else if (value !== undefined) {
            record[type] = { kind: "bookmark", value }
          }
        }
        if (Object.keys(record).length > 0) entries.push(record)
      }
      return entries
    } catch {
      return []
    }
  }) : undefined
  let lastCopied
  try {
    for (const [button, expected] of [
      [users.filter({ hasText: heading }).locator('[data-ui-copy-message]'), originalText],
      [assistants.filter({ hasText: response }).locator('xpath=ancestor::article[@data-ui-assistant-response]').locator('[data-ui-copy-message]'), response],
      [users.filter({ hasText: heading }).locator('[data-ui-copy-code]'), `${code}\n`],
    ]) {
      // Reveal the actual footer/code owner after scrolling, which can lose article hover.
      await button.scrollIntoViewIfNeeded()
      const owner = button.locator('..')
      await owner.hover()
      await expect(owner).toHaveCSS('opacity', '1')
      await expect(button).toHaveCSS('opacity', '1')
      await expect(button).toHaveCSS('pointer-events', 'auto')
      await button.click()
      await expect(button).toHaveAttribute('data-ui-copy-state', 'succeeded')
      lastCopied = expected
      if (native) {
        const actual = await application.evaluate(async ({ clipboard }) => await clipboard.readText())
        expect(process.platform === 'win32' ? actual.replace(/\r\n/g, '\n') : actual).toBe(expected)
      } else expect(await page.evaluate(() => window.__wanexAcceptanceClipboard.at(-1))).toBe(expected)
    }
    expect(await page.evaluate(async () => {
      try { await navigator.clipboard.readText(); return false } catch { return true }
    })).toBe(true)
    return { clipboardCopyVerified: true, clipboardReadDenied: true, nativeClipboardVerified: native, clipboardMode: native ? "native" : "virtual" }
  } finally {
    if (native) await application.evaluate(async ({ clipboard, ClipboardItem }, { saved, lastCopied }) => {
      // Do not overwrite a new clipboard value copied by the user during the test.
      const raw = await clipboard.readText()
      const current = process.platform === 'win32' ? raw.replace(/\r\n/g, '\n') : raw
      if (lastCopied === undefined || current !== lastCopied) return
      if (!saved || saved.length === 0) {
        clipboard.clear()
        return
      }
      await clipboard.write(saved.map((record) => {
        const payload = {}
        for (const [type, entry] of Object.entries(record)) {
          payload[type] = entry.kind === "blob"
            ? new Blob([Buffer.from(entry.base64, "base64")], { type })
            : entry.value
        }
        return new ClipboardItem(payload)
      }))
    }, { saved, lastCopied })
  }
}
