import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { workspacePrompt, workspaceResponse, workspaceLongLine, workspaceFolderNames, defaultWorkspacePrompt, defaultWorkspaceResponse } from '../../scripts/workspace-fixture.mjs'

export async function exerciseWorkspace({ application, page, directory, sessionId, mark = () => {} }) {
  const roots = workspaceFolderNames.map(name => join(directory, name))
  const files = roots.map(root => join(root, 'note.txt'))
  const execFileAsync = promisify(execFile)
  const macl = '0100' + '66'.repeat(16) + '00'.repeat(54)
  const sentinel = join(directory, 'ungranted-note.txt')
  await writeFile(sentinel, 'not authorized\n')
  for (const root of roots) {
    await mkdir(root)
    await writeFile(join(root, 'note.txt'), 'before\n')
  }
  if (process.platform === 'darwin') {
    for (const file of files) await execFileAsync('/usr/bin/xattr', ['-wx', 'com.apple.macl', macl, file])
  }
  const assertFiles = async expected => {
    if (process.platform === 'darwin') {
      for (const file of files) expect((await execFileAsync('/usr/bin/xattr', ['-px', 'com.apple.macl', file])).stdout.replace(/\s/g, '').toLowerCase()).toBe(macl)
    }
    expect(await Promise.all(files.map(file => readFile(file, 'utf8')))).toEqual(expected)
    expect(await readFile(sentinel, 'utf8')).toBe('not authorized\n')
  }
  const folders = page.locator('[data-ui-workspace-folder]')
  const permission = page.locator('[data-ui-permission-selector]')
  const assertFolders = async count => {
    await expect(page.locator('[data-ui-add-menu]')).toHaveCount(0)
    await expect(permission).toBeEnabled()
    await permission.click()
    await expect(page.locator('[data-ui-permission-folders-menu]')).toBeVisible()
    await expect(folders).toHaveCount(count)
    for (const name of workspaceFolderNames.slice(0, count)) {
      await expect(folders.filter({ hasText: name })).toHaveAttribute('data-ui-workspace-folder', 'read_write')
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-ui-permission-menu]')).toHaveCount(0)
  }
  await assertFolders(0)
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(defaultWorkspacePrompt)
  await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="assistant"]').filter({ hasText: defaultWorkspaceResponse })).toHaveCount(1)
  const defaultReply = page.locator('[data-ui-assistant-response]').filter({hasText: defaultWorkspaceResponse})
  const defaultProcess = defaultReply.locator('[data-ui-process-summary] > button')
  await expect(defaultProcess).toHaveAttribute('aria-label', /^Completed/)
  if (await defaultProcess.getAttribute('aria-expanded') !== 'true') await defaultProcess.click()
  await expect(defaultProcess).toHaveAttribute('aria-expanded', 'true')
  const directoryActivity = defaultReply.locator('[data-ui-tool="workspace_list_directory"]')
  await expect(directoryActivity.locator('[data-ui-tool-action="list"]')).toHaveCount(1)
  await directoryActivity.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]').click()
  await expect(directoryActivity.locator('[data-ui-operation-detail]')).toHaveAttribute('data-ui-operation-detail', 'ready')
  await expect(directoryActivity).toContainText('Directory is empty.')
  // Rich details expose the captured body directly, without a metadata disclosure.
  await expect(directoryActivity).toHaveAttribute('data-ui-tool-state', 'succeeded')
  await expect(directoryActivity.locator('[data-ui-operation-detail] li')).toHaveCount(0)
  await assertFolders(0)
  await assertFiles(['before\n', 'before\n'])
  // Script only the OS picker; grant actions, IPC and Host authority remain real.
  await application.evaluate(({ app }, paths) => {
    for (const path of paths) app.__wanexAcceptance.enqueueDialog("open", { canceled: false, filePaths: [path] })
  }, roots)
  for (const [index] of workspaceFolderNames.entries()) {
    await page.locator('[data-ui-action="open-add-menu"]').press('ArrowDown')
    await page.locator('[data-ui-add-menu] [data-ui-action="grant-workspace-folder"]').click()
    await assertFolders(index + 1)
    await assertFiles(['before\n', 'before\n'])
  }
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(workspacePrompt)
  await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="assistant"]').filter({ hasText: workspaceResponse })).toHaveCount(1)
  mark('ws:apply-reply:done')
  const reader = page.locator('[data-ui-results-reader]')
  const closeResults = async () => {
    if (await reader.count()) await page.locator('[data-ui-workbench] [data-ui-close-workbench]').click()
    await expect(reader).toHaveCount(0)
    await expect(page.locator('[data-ui-workbench]')).toBeHidden()
  }
  const openChanges = async (name, hasConflict = false) => {
    await closeResults()
    await expect(page.locator('[data-ui-permission-menu]')).toHaveCount(0)
    // Each root has its own grouped entry. Choose the exact folder in Results.
    await page.locator('[data-ui-workspace-change-group] > button').first().click()
    await expect(reader).toBeVisible()
    await reader.getByRole('button', { name: 'All results', exact: true }).click()
    const entries = reader.locator('[data-ui-result-section="changes"] [data-ui-result-entry]')
    await expect(entries).toHaveCount(hasConflict ? 3 : 2)
    for (const [index, folder] of workspaceFolderNames.entries()) {
      await expect(reader.locator(`[data-ui-result-entry][data-ui-result-folder="${folder}"]`)).toHaveCount(hasConflict && index === 0 ? 2 : 1)
    }
    const selected = reader.locator(`[data-ui-result-entry][data-ui-result-folder="${name}"]`)
    // A conflict is an explicit transaction result beside its observed net files.
    await (hasConflict && name === workspaceFolderNames[0]
      ? selected.and(page.locator('[data-ui-result-attention="true"]')) : selected).click()
    const history = reader.locator('[data-ui-disclosure]').filter({ has: page.getByText('Edit history', { exact: true }) })
    if (await history.count() && await history.getAttribute('data-open') === null) await history.locator(':scope > [data-ui-disclosure-trigger]').click()
    const card = reader.locator('[data-ui-workspace-change="direct"]')
    await expect(card).toHaveCount(1)
    const review = card.getByRole('button', { name: 'Review changes', exact: true })
    if (await review.count()) await review.click()
    await expect(card.locator('[data-ui-workspace-review-state]')).toHaveAttribute('data-ui-workspace-review-state', 'ready')
  }
  await expect(page.locator('[data-ui-workspace-change-group]')).toHaveCount(2)
  await openChanges(workspaceFolderNames[0])
  const assertActivity = async expectedStatuses => {
    await closeResults()
    const reply = page.locator('[data-ui-assistant-response]').filter({hasText: workspaceResponse})
    await expect(reply).toHaveCount(1)
    const geometry = await page.locator('[data-ui-conversation-timeline]').evaluate(viewport => {
      const content = viewport.querySelector('[data-ui-conversation-column]')
      const column = content.getBoundingClientRect()
      const box = viewport.getBoundingClientRect(), style = getComputedStyle(viewport)
      const available = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      const contentWidth = parseFloat(getComputedStyle(content).maxWidth)
      return { width: viewport.clientWidth, scrollWidth: viewport.scrollWidth, left: viewport.scrollLeft,
        columnWidth: column.width, expectedWidth: Math.min(contentWidth, available),
        columnLeft: column.left, expectedLeft: box.left + parseFloat(style.paddingLeft) + (available - Math.min(contentWidth, available)) / 2 }
    })
    expect(geometry.scrollWidth).toBe(geometry.width)
    expect(geometry.left).toBe(0)
    expect(Math.abs(geometry.columnWidth - geometry.expectedWidth)).toBeLessThanOrEqual(1)
    expect(Math.abs(geometry.columnLeft - geometry.expectedLeft)).toBeLessThanOrEqual(1)
    const longCode = reply.locator('[data-ui-rich-text] pre').first()
    await expect(longCode.locator('code')).toHaveText(workspaceLongLine + '\n')
    expect(await longCode.evaluate(pre => pre.scrollWidth > pre.clientWidth)).toBe(true)
    const process = reply.locator('[data-ui-process-summary] > button')
    if (await process.getAttribute('aria-expanded') !== 'true') await process.click()
    const group = reply.locator('[data-ui-tool-activity="group"] > button')
    await expect(group).toHaveText('1 listing · 1 change operation')
    if (await group.getAttribute('aria-expanded') !== 'true') await group.click()
    const folderList = reply.locator('[data-ui-tool="workspace_list_folders"] [data-ui-tool-details]')
    await folderList.locator(':scope > [data-ui-disclosure-trigger]').waitFor({state: 'visible'}).catch(async error => {
      await writeFile(join(directory, 'workspace-activity-diagnostic.json'), JSON.stringify(await folderList.evaluate(node => {
        const ancestors = []; for (let parent = node; parent && ancestors.length < 10; parent = parent.parentElement) ancestors.push({ tag: parent.tagName, classes: parent.className, hidden: parent.hidden, rect: parent.getBoundingClientRect().toJSON(), display: getComputedStyle(parent).display });
        const reply = node.closest('[data-ui-assistant-response]');
        return {ancestors, toggles: [...reply.querySelectorAll('[aria-expanded]')].map(button => ({text: button.textContent, expanded: button.getAttribute('aria-expanded')}))};
      }), null, 2)); throw error;
    })
    if (await folderList.getAttribute('data-open') === null) await folderList.locator(':scope > [data-ui-disclosure-trigger]').click()
    await expect(folderList.locator('[data-ui-operation-detail]')).toHaveAttribute('data-ui-operation-detail', 'ready')
    await expect(folderList.getByRole('region', { name: 'Conversation folders' }).locator('li')).toHaveText(workspaceFolderNames)
    await expect(folderList).not.toContainText('Only the captured operation summary')
    const apply = reply.locator('[data-ui-tool="workspace_apply_changeset"]')
    await expect(apply.locator('[data-ui-tool-action="edit"]')).toHaveCount(1)
    const applySummary = apply.locator('[data-ui-tool-details] > [data-ui-disclosure-trigger]')
    await expect(applySummary.locator('code')).toHaveText('note.txt')
    await expect(applySummary.locator('code + span')).toHaveText('+1')
    const disclosure = apply.locator('[data-ui-tool-details]')
    if (await disclosure.getAttribute('data-open') === null) await disclosure.locator(':scope > [data-ui-disclosure-trigger]').click()
    await expect(disclosure.locator('[data-ui-operation-detail]')).toHaveAttribute('data-ui-operation-detail', 'ready')
    const capturedDiffs = disclosure.locator('[data-ui-diff-file="note.txt"]')
    await expect(capturedDiffs).toHaveCount(2)
    for (const [index, diff] of (await capturedDiffs.all()).entries()) {
      await expect(diff).toContainText('before')
      await expect(diff).toContainText(`after-${index}`)
      await expect(diff).not.toContainText('external-user-change')
      await expect(diff.getByRole('cell')).toHaveText(['before', `after-${index}`])
    }
    await expect(apply).toHaveAttribute('data-ui-tool-state', 'succeeded')
    const operationChanges = disclosure.getByRole('region', { name: 'Operation changes', exact: true })
    await expect(operationChanges).toHaveCount(2)
    for (const [index, status] of expectedStatuses.entries()) {
      await expect(operationChanges.nth(index).getByText(status, { exact: true })).toBeVisible()
    }
    await expect(reply.locator('[data-ui-message-actions]')).toHaveCount(1)
  }
  mark('ws:activity-1:start')
  await assertActivity(['applied', 'applied'])
  mark('ws:read-only:start')
  await assertFiles(['after-0\n', 'after-1\n'])
  const expected = ['after-0\n', 'after-1\n']
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'workspace_edit')
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'View only', exact: true }).click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'read_only')
  for (const name of workspaceFolderNames) {
    await openChanges(name)
    await expect(reader.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
  }
  await assertFiles(['after-0\n', 'after-1\n'])
  mark('ws:reload-1:start')
  await page.reload()
  mark('ws:full-access:start')
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'read_only')
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'Full access', exact: true }).click()
  await expect(page.locator('[data-ui-confirm-dialog="full-access"]')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'read_only')
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'Full access', exact: true }).click()
  await page.locator('[data-ui-confirm-dialog="full-access"]').getByRole('checkbox').check()
  await page.locator('[data-ui-confirm-action="full-access"]').click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'full_access')
  mark('ws:reload-2:start')
  await page.reload()
  mark('ws:undo-reapply:start')
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'full_access')
  await assertFiles(['after-0\n', 'after-1\n'])
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'Edit workspace', exact: true }).click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'workspace_edit')
  for (const [index, name] of workspaceFolderNames.entries()) {
    mark(`ws:undo-reapply-${index}:open`)
    await openChanges(name)
    const card = reader.locator('[data-ui-workspace-change="direct"]')
    await expect(card).toHaveCount(1)
    await expect(card.locator('[data-ui-workspace-review-state]')).toHaveAttribute('data-ui-workspace-review-state', 'ready')
    const diff = card.locator('[data-ui-diff-file="note.txt"]')
    await expect(diff).toContainText('before')
    await expect(diff).toContainText(`after-${index}`)
    await closeResults()
    await openChanges(name)
    await card.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(card.getByRole('button', { name: 'Reapply', exact: true })).toBeEnabled()
    expected[index] = 'before\n'
    await assertFiles(expected)
    await card.getByRole('button', { name: 'Reapply', exact: true }).click()
    await expect(card.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
    expected[index] = `after-${index}\n`
    await assertFiles(expected)
  }
  mark('ws:conflict:start')
  await writeFile(files[0], 'external-user-change\n')
  await openChanges(workspaceFolderNames[0])
  await reader.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(reader.locator('[data-ui-workspace-conflicts]')).toContainText('note.txt')
  await assertFiles(['external-user-change\n', 'after-1\n'])
  mark('ws:reload-3:start')
  await page.reload()
  mark('ws:after-reload-3:start')
  await expect(page.locator('[data-ui-session-select][aria-current="true"]')).toHaveAttribute('data-ui-session-select', sessionId)
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: workspacePrompt })).toHaveCount(1)
  await assertFolders(2)
  await openChanges(workspaceFolderNames[0], true)
  await expect(reader.locator('[data-ui-workspace-change="direct"]')).toContainText('Conflict')
  await openChanges(workspaceFolderNames[1], true)
  // The remaining settled transaction retains its own mutation authority.
  await expect(reader.locator('[data-ui-workspace-change="direct"]')).toHaveCount(1)
  await expect(reader.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  mark('ws:activity-2:start')
  await assertActivity(['conflicted', 'applied'])
  await assertFiles(['external-user-change\n', 'after-1\n'])
  mark('ws:done')
  return { defaultWorkspaceVerified: true, workspaceFoldersGranted: true, workspaceFilesApplied: true, workspaceDiffReviewed: true,
    workspaceUndoReapplyVerified: true, workspaceConflictProtected: true, workspaceHistoryRestored: true }
}
