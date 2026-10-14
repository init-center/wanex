import { expect } from '@playwright/test'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { workspacePrompt, workspaceResponse, workspaceFolderNames } from '../../scripts/workspace-fixture.mjs'

export async function exerciseWorkspace({ application, page, directory, sessionId }) {
  const roots = workspaceFolderNames.map(name => join(directory, name))
  const files = roots.map(root => join(root, 'note.txt'))
  const sentinel = join(directory, 'ungranted-note.txt')
  await writeFile(sentinel, 'not authorized\n')
  for (const root of roots) {
    await mkdir(root)
    await writeFile(join(root, 'note.txt'), 'before\n')
  }
  const assertFiles = async expected => {
    expect(await Promise.all(files.map(file => readFile(file, 'utf8')))).toEqual(expected)
    expect(await readFile(sentinel, 'utf8')).toBe('not authorized\n')
  }
  const folders = page.locator('[data-ui-workspace-folder]')
  await expect(folders).toHaveCount(0)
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
  for (const [index, name] of workspaceFolderNames.entries()) {
    await page.locator('[data-ui-action="open-add-menu"]').press('ArrowDown')
    await page.locator('[data-ui-add-menu] [data-ui-action="grant-workspace-folder"]').click()
    await expect(folders).toHaveCount(index + 1)
    await expect(folders.filter({ hasText: name })).toHaveAttribute('data-ui-workspace-folder', 'read_write')
    await assertFiles(['before\n', 'before\n'])
  }
  await page.getByRole('textbox', { name: 'Message', exact: true }).fill(workspacePrompt)
  await page.locator('[data-ui-composer] button[type="submit"]').click()
  await expect(page.locator('[data-ui-conversation-row][data-ui-role="assistant"]').filter({ hasText: workspaceResponse })).toHaveCount(1)
  const cards = page.locator('[data-ui-workspace-change="direct"]')
  await expect(cards).toHaveCount(2)
  await assertFiles(['after-0\n', 'after-1\n'])
  const expected = ['after-0\n', 'after-1\n']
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
  await expect(folders).toHaveCount(2)
  await expect(cards.filter({ hasText: workspaceFolderNames[0] })).toContainText('Conflict')
  await expect(cards.filter({ hasText: workspaceFolderNames[1] }).getByRole('button', { name: 'Undo', exact: true })).toBeEnabled()
  await assertFiles(['external-user-change\n', 'after-1\n'])
  return { workspaceFoldersGranted: true, workspaceFilesApplied: true, workspaceDiffReviewed: true,
    workspaceUndoReapplyVerified: true, workspaceConflictProtected: true, workspaceHistoryRestored: true }
}
