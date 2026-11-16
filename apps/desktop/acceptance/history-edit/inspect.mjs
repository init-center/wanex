import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { _electron as electron, expect } from '@playwright/test'
import { connectDesktopPage } from '../desktop/connection.mjs'
import { historyFixture, prompts, fileText } from './fixture.mjs'
import { removeHistoryFixtureProvider } from './cleanup.mjs'

const executablePath = process.argv[2]
assert.ok(executablePath, 'pass the newly packaged .app executable')
const output = await mkdtemp(join(tmpdir(), 'wanex-history-edit-desktop-'))
const userDataDir = join(output, 'profile'), folder = join(output, 'files'), screenshots = join(output, 'screenshots')
await mkdir(folder); await mkdir(screenshots)
const credential = `history-proof-${randomUUID()}`, provider = await historyFixture(credential)
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('WANEX_DESKTOP_') && key !== 'WANEX_SYSTEM_SERVICE_BINARY' && key !== 'ELECTRON_RUN_AS_NODE'))
let app, browser, page
async function launch() {
  app = await electron.launch({ executablePath: resolve(executablePath), chromiumSandbox: true, timeout: 10000,
    env: { ...env, WANEX_DESKTOP_PROOF_USER_DATA: userDataDir, WANEX_DESKTOP_PROFILE_ID: 'history-edit-proof' } })
  ;({ browser, page } = await connectDesktopPage(app, userDataDir))
  page.setDefaultTimeout(10000)
  await expect(page.locator('[data-ui-assistant-shell]')).toBeVisible()
  assert.deepEqual(await app.evaluate(({ app, BrowserWindow }) => { const p = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences(); return [app.isPackaged, p.sandbox, p.contextIsolation, p.nodeIntegration] }), [true, true, true, false])
}
async function close() {
  await browser?.close(); browser = undefined
  if (app) { const child = app.process(); await app.close(); app = undefined; assert.equal(child.exitCode, 0) }
}
async function send(text, answer) {
  await page.locator('[data-ui-composer] textarea[name="text"]').fill(text)
  await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: answer })).toHaveCount(1)
  await expect(page.locator('[data-ui-composer] button[type="submit"]')).toBeDisabled()
}
async function language(locale) {
  await page.locator('[data-ui-action="open-settings"]').click()
  await page.locator('[data-ui-settings-nav="general"]').click()
  await page.locator('[data-ui-select="language"]').click()
  await page.locator(`[data-ui-select-option="${locale}"]`).click()
  await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', locale)
  await page.locator('[data-ui-action="close-settings"]').click()
}
try {
  console.log(`Proof artifacts: ${output}`)
  await launch()
  const form = page.locator('[data-ui-provider-form]')
  if (!await form.isVisible()) await page.locator('[data-ui-action="open-settings"]').click()
  await expect(form).toBeVisible()
  await form.locator('[data-ui-select="presetId"]').click()
  await page.locator('[data-ui-select-option="openai-compatible"]').click()
  await form.locator('[name="baseUrl"]').fill(provider.url)
  await form.locator('[name="credential"]').fill(credential)
  await form.locator('[data-ui-action="discover-models"]').click()
  await form.locator('[data-ui-select="conversationModelId"]').press('ArrowDown')
  await page.locator('[data-ui-select-option="history-fixture-model"]').click()
  await form.locator('[data-ui-provider-advanced] > [data-ui-disclosure-trigger]').click()
  await form.locator('[name="conversationToolCalling"]').check()
  await form.locator('button[type="submit"]').click()
  await expect(form).toHaveCount(0)
  if (await page.locator('[data-ui-action="close-settings"]').isVisible()) await page.locator('[data-ui-action="close-settings"]').click()
  await language('en')
  await send(prompts.plain, '你好。')
  const plain = page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: prompts.plain })
  await plain.hover(); await plain.locator('[data-ui-edit-question]').click()
  await expect(page.locator('[data-ui-question-editor]')).not.toContainText('automatically undone')
  await page.locator('[data-ui-cancel-question]').click()
  await app.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }) }, folder)
  await page.locator('[data-ui-action="open-add-menu"]').press('ArrowDown')
  await page.locator('[data-ui-action="grant-workspace-folder"]').click()
  await send(prompts.create, '文件已创建。')
  const file = join(folder, 'history-note.md'), createdAt = (await stat(file)).mtimeMs
  assert.equal(await readFile(file, 'utf8'), fileText)
  const source = page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: prompts.create })
  await source.hover(); await source.locator('[data-ui-edit-question]').click()
  await expect(page.locator('[data-ui-question-editor]')).toContainText('will not be automatically undone')
  assert.equal(await page.locator('[data-ui-question-editor] button[type="submit"]').evaluate(button => getComputedStyle(button).borderRadius), '8px')
  await page.locator('[data-ui-edit-operations] > [data-ui-disclosure-trigger]').click()
  await expect(page.locator('[data-ui-edit-operations] [data-ui-workspace-change]')).toHaveCount(1)
  await page.screenshot({ path: join(screenshots, 'english-editor.png') })
  await page.locator('[data-ui-question-editor] textarea').fill(prompts.edit)
  await page.locator('[data-ui-question-editor] button[type="submit"]').click()
  await expect(page.locator('[data-ui-question-editor]')).toHaveCount(0)
  await expect(page.locator('[data-ui-assistant-response]').filter({ hasText: '没有重复写入' })).toHaveCount(1)
  assert.equal(await readFile(file, 'utf8'), fileText); assert.equal((await stat(file)).mtimeMs, createdAt)
  assert.equal(provider.failures.length, 0)
  await page.locator('[data-ui-replaced-history] > [data-ui-disclosure-trigger]').click()
  const card = page.locator('[data-ui-replaced-history] [data-ui-workspace-change="direct"]')
  await expect(card).toHaveCount(1)
  await card.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Reapply', exact: true })).toBeEnabled()
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await card.getByRole('button', { name: 'Reapply', exact: true }).click()
  await expect(card.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  assert.equal(await readFile(file, 'utf8'), fileText)
  await writeFile(file, 'manual later edit\n')
  await card.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(card.locator('[data-ui-workspace-conflicts]')).toContainText('history-note.md')
  assert.equal(await readFile(file, 'utf8'), 'manual later edit\n')
  await page.screenshot({ path: join(screenshots, 'undo-conflict.png') })
  await language('zh-CN')
  const edited = page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: prompts.edit })
  await edited.hover(); await edited.locator('[data-ui-edit-question]').click()
  await expect(page.locator('[data-ui-question-editor]')).toContainText('不会自动撤销')
  await expect(page.locator('[data-ui-edit-operations] > [data-ui-disclosure-trigger]')).toHaveText('查看原操作')
  await page.screenshot({ path: join(screenshots, 'chinese-editor.png') })
  await page.locator('[data-ui-cancel-question]').click()
  await page.locator('[data-ui-action="open-settings"]').click()
  await page.locator('[data-ui-settings-nav="appearance"]').click()
  await page.locator('[data-ui-preference="theme"][data-ui-preference-value="dark"]').click()
  await page.locator('[data-ui-action="close-settings"]').click()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(480, 800))
  await edited.scrollIntoViewIfNeeded(); await edited.hover(); await edited.locator('[data-ui-edit-question]').click()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  const geometry = await page.locator('[data-ui-question-editor]').evaluate(form => ({ form: form.getBoundingClientRect().toJSON(), textarea: form.querySelector('textarea').getBoundingClientRect().toJSON(), button: form.querySelector('button[type="submit"]').getBoundingClientRect().toJSON(), width: innerWidth }))
  assert.ok(geometry.form.x >= 0 && geometry.form.right <= geometry.width && geometry.textarea.right <= geometry.form.right && geometry.button.right <= geometry.form.right)
  await page.screenshot({ path: join(screenshots, 'dark-narrow-editor.png') })
  await page.locator('[data-ui-cancel-question]').click()
  await close(); await launch()
  await expect(page.locator('[data-ui-product-renderer]')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: prompts.edit })).toHaveCount(1)
  await send(prompts.after, '已有记录可供核对。')
  const last = provider.requests.at(-1).messages.find(message => message.role === 'system' && typeof message.content === 'string' && message.content.startsWith('These are historical operation records'))
  assert.ok(last.content.includes('conflicted'))
  assert.equal(await readFile(file, 'utf8'), 'manual later edit\n')
  assert.deepEqual(provider.failures, [])
  assert.equal(provider.requests.flatMap(body => body.messages.slice(body.messages.findLastIndex(message => message.role === 'user') + 1)).filter(message => message.role === 'assistant').flatMap(message => message.tool_calls ?? []).filter(call => call.function.name === 'workspace_apply_changeset').length > 0, true)
  await page.screenshot({ path: join(screenshots, 'restarted.png') })
  await removeHistoryFixtureProvider(page)
  const receipt = { ok: true, packaged: true, sandbox: true, isolatedProfile: true, paidRequests: 0, controlledRequests: provider.requests.length,
    inlineEdit: true, retainedEvidenceReachedProvider: true, fileNotRewritten: true, independentUndoReapply: true, laterEditProtected: true, restartPersisted: true, bilingual: true, credentialCleanup: true, output }
  await writeFile(join(output, 'receipt.json'), JSON.stringify(receipt, null, 2)); console.log(JSON.stringify(receipt))
} catch (error) {
  if (page) { await page.screenshot({ path: join(screenshots, 'failure.png') }).catch(() => {}); await writeFile(join(output, 'failure.html'), await page.content()).catch(() => {}) }
  await writeFile(join(output, 'fixture-failures.json'), JSON.stringify(provider.failures, null, 2))
  throw error
} finally { await close(); await provider.close() }
