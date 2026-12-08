import { defineConfig } from '@playwright/test'

// End-to-end smoke test of the built app (npm run e2e after electron-vite build).
export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  workers: 1,
  reporter: 'list',
  use: { screenshot: 'only-on-failure', trace: 'retain-on-failure' }
})
