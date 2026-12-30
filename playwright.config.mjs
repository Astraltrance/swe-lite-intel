import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'tests', testMatch: '*.spec.mjs', fullyParallel: true, retries: process.env.CI ? 2 : 0, timeout: 20_000, reporter: 'line',
  use: { baseURL: 'http://127.0.0.1:4173/swe-lite-intel/', serviceWorkers: 'block', trace: 'off', channel: process.env.CI ? 'chrome' : undefined, viewport: { width: 390, height: 844 } },
  webServer: { command: 'node tests/server.mjs', url: 'http://127.0.0.1:4173/swe-lite-intel/', reuseExistingServer: false }
})
