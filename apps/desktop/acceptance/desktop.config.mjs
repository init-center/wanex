import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './desktop',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  retries: 0,
  // Software-rendered hidden DWM frames on windows-2025 pace ~110 Playwright clicks at ~2.2s/click;
  // per-action and expect timeouts remain strict at 10s. Parent enforces 390s (win32) / 180s (posix).
  timeout: process.platform === 'win32' ? 360000 : 170000,
  expect: { timeout: 10000 },
  reporter: 'line',
  outputDir: process.env.WANEX_DESKTOP_E2E_OUTPUT,
})
