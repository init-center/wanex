import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { workspacePrompt, workspaceResponse, workspaceLongLine, workspaceFolderNames, defaultWorkspacePrompt, defaultWorkspaceResponse } from '../../scripts/workspace-fixture.mjs'

export async function exerciseWorkspace({ application, page, directory, sessionId }) {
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
    await permission.click()
    await page.locator('[data-ui-action="manage-workspace-folders"]').click()
    await expect(page.locator('[data-ui-permission-folders-menu]')).toBeVisible()
    await expect(folders).toHaveCount(count)
    for (const name of workspaceFolderNames.slice(0, count)) {
      await expect(folders.filter({ hasText: name })).toHaveAttribute('data-ui-workspace-folder', 'read_write')
    }
    // Escape returns from folder management, then closes the permission popover.
    await page.keyboard.press('Escape')
    await expect(page.locator('[data-ui-permission-folders-menu]')).toHaveCount(0)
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
  await directoryActivity.locator('[data-ui-tool-details] > summary').click()
  await expect(directoryActivity.locator('[data-ui-operation-detail]')).toHaveAttribute('data-ui-operation-detail', 'ready')
  await expect(directoryActivity).toContainText('Directory is empty.')
  // Rich details expose the captured body directly, without a metadata disclosure.
  await expect(directoryActivity).toHaveAttribute('data-ui-tool-state', 'succeeded')
  await expect(directoryActivity.locator('[data-ui-operation-detail] li')).toHaveCount(0)
  await assertFolders(0)
  await assertFiles(['before\n', 'before\n'])
  // Replace only the OS picker, not the grant action, IPC or trusted Host.
  await application.evaluate(({ dialog }, paths) => {
    const original = dialog.showOpenDialog
    let index = 0
    dialog.showOpenDialog = async (...args) => {
      const options = args.at(-1)
      if (options.title !== 'Add folder to conversation' || !options.properties.includes('openDirectory')) {
        throw new Error('Unexpected directory selection')
      }
      const path = paths[index++]
      if (!path) throw new Error('Unexpected extra directory selection')
      if (index === paths.length) dialog.showOpenDialog = original
      return { canceled: false, filePaths: [path] }
    }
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
  const cards = page.locator('[data-ui-workspace-change="direct"]')
  await expect(cards).toHaveCount(2)
  const assertActivity = async expectedStatuses => {
    const reply = page.locator('[data-ui-assistant-response]').filter({hasText: workspaceResponse})
    await expect(reply).toHaveCount(1)
    const geometry = await page.locator('[data-ui-conversation-timeline]').evaluate(viewport => {
      const column = viewport.firstElementChild.firstElementChild.getBoundingClientRect()
      const box = viewport.getBoundingClientRect(), style = getComputedStyle(viewport)
      const available = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return { width: viewport.clientWidth, scrollWidth: viewport.scrollWidth, left: viewport.scrollLeft,
        columnWidth: column.width, expectedWidth: Math.min(760, available),
        columnLeft: column.left, expectedLeft: box.left + parseFloat(style.paddingLeft) + (available - Math.min(760, available)) / 2 }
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
    if (await folderList.getAttribute('open') === null) await folderList.locator(':scope > summary').click()
    await expect(folderList.locator('[data-ui-operation-detail]')).toHaveAttribute('data-ui-operation-detail', 'ready')
    await expect(folderList.getByRole('region', { name: 'Conversation folders' }).locator('li')).toHaveText(workspaceFolderNames)
    await expect(folderList).not.toContainText('Only the captured operation summary')
    const apply = reply.locator('[data-ui-tool="workspace_apply_changeset"]')
    await expect(apply.locator('[data-ui-tool-action="edit"]')).toHaveCount(1)
    const applySummary = apply.locator('[data-ui-tool-details] > summary')
    await expect(applySummary.locator('code')).toHaveText('note.txt')
    await expect(applySummary.locator('code + span')).toHaveText('+1')
    const disclosure = apply.locator('[data-ui-tool-details]')
    if (await disclosure.getAttribute('open') === null) await disclosure.locator(':scope > summary').click()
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
  await assertActivity(['applied', 'applied'])
  await assertFiles(['after-0\n', 'after-1\n'])
  const expected = ['after-0\n', 'after-1\n']
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'workspace_edit')
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'View only', exact: true }).click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'read_only')
  await expect(cards.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0)
  await assertFiles(['after-0\n', 'after-1\n'])
  await page.reload()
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
  await page.reload()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'full_access')
  await assertFiles(['after-0\n', 'after-1\n'])
  await permission.click()
  await page.getByRole('menuitemradio', { name: 'Edit workspace', exact: true }).click()
  await expect(permission).toHaveAttribute('data-ui-permission-selector', 'workspace_edit')
  for (const [index, name] of workspaceFolderNames.entries()) {
    const card = cards.filter({ hasText: name })
    await expect(card).toHaveCount(1)
    await card.getByRole('button', { name: 'Review changes', exact: true }).click()
    const diff = card.locator('[data-ui-diff-file="note.txt"]')
    await expect(diff).toContainText('before')
    await expect(diff).toContainText(`after-${index}`)
    await card.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(card.getByRole('button', { name: 'Reapply', exact: true })).toBeEnabled()
    expected[index] = 'before\n'
    await assertFiles(expected)
    await card.getByRole('button', { name: 'Reapply', exact: true }).click()
    await expect(card.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
    expected[index] = `after-${index}\n`
    await assertFiles(expected)
  }
  await writeFile(files[0], 'external-user-change\n')
  await cards.filter({ hasText: workspaceFolderNames[0] }).getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(cards.filter({ hasText: workspaceFolderNames[0] }).locator('[data-ui-workspace-conflicts]')).toContainText('note.txt')
  await assertFiles(['external-user-change\n', 'after-1\n'])
  await page.reload()
  await expect(page.locator('[data-ui-session-select][aria-current="true"]')).toHaveAttribute('data-ui-session-select', sessionId)
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="user"]').filter({ hasText: workspacePrompt })).toHaveCount(1)
  await expect(cards).toHaveCount(2)
  await assertFolders(2)
  await expect(cards.filter({ hasText: workspaceFolderNames[0] })).toContainText('Conflict')
  await expect(cards.filter({ hasText: workspaceFolderNames[1] }).getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await assertActivity(['conflicted', 'applied'])
  await assertFiles(['external-user-change\n', 'after-1\n'])
  return { defaultWorkspaceVerified: true, workspaceFoldersGranted: true, workspaceFilesApplied: true, workspaceDiffReviewed: true,
    workspaceUndoReapplyVerified: true, workspaceConflictProtected: true, workspaceHistoryRestored: true }
}
