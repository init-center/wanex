import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './desktop',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  retries: 0,
  // Software-rendered hidden DWM frames on windows-2025 and Xvfb on ubuntu-24.04 pace
  // ~110 Playwright clicks at ~1.5-2.2s/click; per-action and expect timeouts remain strict at 10s.
  // Parent enforces 390s (win32/linux) / 180s (darwin).
  timeout: process.platform === 'darwin' ? 170000 : 360000,
  expect: { timeout: 10000 },
  reporter: 'line',
  outputDir: process.env.WANEX_DESKTOP_E2E_OUTPUT,
})
