import { expect } from '@playwright/test'

export async function removeHistoryFixtureProvider(page) {
  await page.locator('[data-ui-action="open-settings"]').click()
  await page.locator('[data-ui-settings-nav="models"]').click()
  const provider = page.locator('[data-ui-provider][data-ui-conversation-model-id="history-fixture-model"]')
  await expect(provider).toHaveCount(1)
  const id = await provider.getAttribute('data-ui-provider')
  const select = page.locator(`[data-ui-provider-select="${id}"]`)
  if (!await select.isVisible()) await page.locator('[data-ui-action="back-to-providers"]').click()
  await select.click()
  await page.locator(`[data-ui-provider-remove="${id}"]`).click()
  const removed = page.waitForResponse(response => response.request().method() === 'DELETE')
  await page.locator(`[data-ui-provider-remove-confirm="${id}"]`).click()
  const response = await removed
  expect(response.ok()).toBe(true)
  expect((await response.json()).result).toMatchObject({ credentialCleanupPending: false })
  await expect(page.locator('[data-ui-provider]')).toHaveCount(0)
}
